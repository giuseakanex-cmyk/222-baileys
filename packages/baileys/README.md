# @itstheadvanced/baileys

[![npm version](https://img.shields.io/npm/v/@itstheadvanced/baileys.svg)](https://www.npmjs.com/package/@itstheadvanced/baileys)
[![npm downloads](https://img.shields.io/npm/dm/@itstheadvanced/baileys.svg)](https://www.npmjs.com/package/@itstheadvanced/baileys)
[![license](https://img.shields.io/npm/l/@itstheadvanced/baileys.svg)](https://github.com/itstheadvanced/baileys/blob/main/LICENSE)
[![node](https://img.shields.io/node/v/@itstheadvanced/baileys.svg)](https://nodejs.org)

**advanced, in every function.**

A complete WhatsApp Web protocol library for Node.js 20+ and Bun: the full
upstream Baileys surface, plus native-feeling interactive messages, AI Rich
and A2UI cards, username/LID identity tooling, sticker packs, scheduled and
event messages, socket health telemetry, a read-only Protocol Doctor and an
anonymized replay fixture kit for debugging without an account.

Version: 9.0.0 · ESM with TypeScript declarations ·
`createSocket` factory with extension helpers attached.

```bash
npm install @itstheadvanced/baileys
# or: pnpm add @itstheadvanced/baileys · bun add @itstheadvanced/baileys
```

## Why this fork

| Area | Upstream Baileys | @itstheadvanced/baileys |
| --- | --- | --- |
| Core socket, Signal, media, groups, newsletters | Yes | Yes, same wire behavior |
| Interactive buttons, lists, bottom-sheet menus | Manual payloads | `sendButtons`, `sendList`, `sendBottomSheetMenu` with text fallbacks |
| AI Rich / A2UI cards, tables, LaTeX, suggestion pills | No | `AIRichBuilder`, `sendRichMessage`, rich menu tabs |
| Native send options | No | `ghost`, `hidetag`, `perMember`, `typingMs` in `sendMessage` |
| Username, LID and phone-number identity | Protocol primitives | `resolveUsername`, `checkUsername`, `LidPnMap`, `IdentityRegistry` with collision refusal |
| Sticker packs and audio stickers | Manual | `sendStickerPack` (up to 60), `sendAudioSticker`, `reactSticker` |
| Scheduled messages and events | Manual | Scheduler, `sendEventInvite` with reminder and join link |
| Receipt/ACK tracking | Manual | Aggregated tracker, `waitForAck`, media upload de-duplication by hash |
| Socket health and telemetry | No | Opt-in Health Score snapshot, zero secrets or content |
| Environment diagnostics | No | `baileys-doctor` CLI, read-only, no session needed |
| Reproducible debugging | Logs | Anonymized Replay Engine and Fixture Kit for CI |
| API stability | Changelog | API Gate compares the public surface against a baseline on every release |
| Runtimes | Node.js | Node.js 20+ and Bun (smoke-tested from the packed tarball) |

Nothing here runs on its own: the library never sends messages, follows
channels or joins chats unless your code calls it. There is no autofollow,
no remote code fetch and no third-party "ban check" server.

## Security posture

- The December 2026 audit reviewed **13 published advisories** across the
  dependency and protocol surface: 10 were already covered by pinned
  overrides and code paths, and the 3 remaining gaps were fixed in 8.0.17
  (retry resend audience, history log leakage, ffmpeg argument whitelist).
- Dependency overrides are pinned in the monorepo root and reviewed before
  pruning; removing one can reintroduce a known CVE.
- Health snapshots and replay fixtures are secret-free by construction:
  counters, latencies, status codes and pseudonymized identities only.
- `checkNum`, `numcheck` and `contactIntegrity` report native WhatsApp
  protocol signals only. Results are **probabilistic**, never a guarantee
  about an account, and no data is sent to third-party check servers.
- Keep auth state, pairing material and environment files outside source
  control and never share them.
- Link previews use an internal OpenGraph parser (since 8.1.1): no
  `link-preview-js`, `cheerio` or `domutils` anywhere in the dependency
  tree. Fetching is SSRF-guarded on every redirect hop (loopback and
  private/link-local addresses refused, including at connect time), with
  a timeout, a 2 MB HTML cap and head-only parsing.
- No watermarking of credentials, no autofollow, no promotional banner
  code paths: nothing in this package acts on an account unless your
  code calls it.

## Five copy-paste examples

### 1. QR login

```js
import { createSocket, DisconnectReason, useMultiFileAuthState } from '@itstheadvanced/baileys'

const { state, saveCreds } = await useMultiFileAuthState('session')
const conn = createSocket({ auth: state, printQRInTerminal: true })

conn.ev.on('creds.update', saveCreds)
conn.ev.on('connection.update', ({ connection, lastDisconnect }) => {
  if (connection === 'open') console.log('Connected')
  if (connection === 'close') {
    const code = lastDisconnect?.error?.output?.statusCode
    console.log('Closed', code, code === DisconnectReason.loggedOut ? 'logged out' : 'reconnect')
  }
})
```

### 2. Pairing code (XXXX-XXXX)

```js
import { createSocket, formatPairingCode, normalizeE164, useMultiFileAuthState } from '@itstheadvanced/baileys'

const { state, saveCreds } = await useMultiFileAuthState('session')
const conn = createSocket({ auth: state })
conn.ev.on('creds.update', saveCreds)

const number = normalizeE164('+39 333 1234567')
if (!number.valid) throw new Error(`Bad number: ${number.reason}`)
const code = await conn.pairWithCode(number.digits)
console.log('Enter this code on the phone:', formatPairingCode(code))
```

### 3. Identity: username, LID and phone number without collisions

```js
import { IdentityRegistry, LidPnMap } from '@itstheadvanced/baileys'

const registry = new IdentityRegistry()
registry.learn({ lid: '123456789@lid', pn: '393331234567@s.whatsapp.net', username: '@ada' })

// A conflicting number for the same LID is reported, not silently stored:
const clash = registry.learn({ lid: '123456789@lid', pn: '393339999999@s.whatsapp.net' })
console.log(clash.ok, clash.conflict) // false, ['pn']

console.log(registry.resolve('@ada')) // { lid, pn, username }
console.log(registry.sameUser('123456789@lid', '@ada')) // true

const map = new LidPnMap()
map.learnFromParticipants([{ id: '123456789@lid', phoneNumber: '393331234567@s.whatsapp.net' }])
console.log(map.toPn('123456789@lid'))
```

Username lookup reads native signals without reserving a name:
`resolveUsername`, `checkUsername` and `checkUsernameAvailability` only
check; `reserveUsername` is a separate explicit operation.

### 4. Sticker pack (up to 60) and audio sticker

```js
import { readFile } from 'node:fs/promises'

await conn.sendStickerPack(chat, {
  name: 'My pack',
  publisher: 'Me',
  stickers: [
    { data: await readFile('one.webp'), emojis: ['🔥'] },
    { data: await readFile('two.webp'), emojis: ['😂'] }
  ]
})

await conn.sendAudioSticker(chat, {
  sticker: await readFile('cover.webp'),
  audio: await readFile('sound.ogg'),
  seconds: 6
})
```

### 5. Health Score and telemetry (opt-in, zero overhead when off)

```js
import { createSocket } from '@itstheadvanced/baileys'

const conn = createSocket(
  { auth: state },
  {
    health: true,
    telemetry: snapshot => console.log(snapshot.status, snapshot.score)
  }
)

console.log(conn.healthScore())
// { score: 100, status: 'healthy', connection: 'open',
//   ack: { count, p50Ms, p95Ms }, keepalive: { count, p95Ms },
//   offlineQueue, recent: { retries, errors, rateLimited, disconnects } }
```

Snapshots are read-only and contain only counters, ACK/keepalive latencies,
offline queue size and recent 429/disconnect counts. No JIDs, no message
content, no credentials. Without the `health` option nothing is bound and
no timer runs.

## Protocol Doctor

Diagnose an environment without opening a session or touching auth state:

```bash
npx baileys-doctor
npx baileys-doctor --json
npx baileys-doctor --auth-dir ./session --latest-wa-version 2.3000.1060042243
```

It reports Node and Bun versions, optional `ffmpeg`, canvas and `sharp`
availability, bundled WhatsApp Web version drift, and, for an auth folder,
only file count, total size and whether `creds.json` parses. It never
prints credential values and never modifies anything. The same check is
available in code as `runDoctor()` and `formatDoctor()`.

## Replay Engine and Fixture Kit

Record the *shape* of protocol events with identities pseudonymized and
content, keys, usernames and numbers removed, then replay them in CI with
no account and no network:

```js
import { createReplayRecorder, runFixtureKit, runReplay } from '@itstheadvanced/baileys'

const recorder = createReplayRecorder({ maxEvents: 500 })
recorder.bind(conn.ev) // opt-in debug recording, sanitized by construction
const fixture = recorder.export() // safe to attach to a bug report

await runReplay(fixture, (type, payload) => console.log(type, payload))
await runFixtureKit() // built-in LID, username, contacts.update,
                      // number-change, 515, 429 and stanza-error fixtures
```

## More built in

- **Interactive messages**: buttons, lists, carousel, polls, bottom-sheet
  menus, with a plain-text fallback command in the footer by design.
- **AI Rich and A2UI**: text, tables, code blocks, LaTeX, images, grids,
  maps, reels and suggestion pills. Rendering depends on the receiving
  WhatsApp client, so verified fallbacks stay part of the payload.
- **Responses**: `decodeResponse` normalizes button, list, native-flow,
  A2UI, poll, event and location-request replies into one shape.
- **Group metadata cache**: `createGroupMetadataCache` adds TTL and
  single-flight de-duplication on top of `groupMetadata`.
- **Scheduler and events**: local scheduled messages, event invites with
  reminders and HTTPS join links, poll result snapshots.
- **Calls**: optional VoIP subpath, loaded on demand with `loadVoip()`.
- **API Gate**: every release is compared against a published baseline;
  additive changes pass, breaking changes fail the gate.
- **Bun**: the packed tarball is installed and smoke-tested under Bun.

## Optional peer dependencies

Nothing below is installed for you. The core library works with zero
peer dependencies; each peer only unlocks the feature named.

| Peer | Unlocks | Notes |
| --- | --- | --- |
| `sharp` | Fast image thumbnails and media processing | Recommended for production media work |
| `jimp` | Pure-JS image fallback | Used when `sharp` is absent |
| `audio-decode` | Audio waveform generation | Pulls WASM audio decoders; only needed for waveforms |
| `better-sqlite3` | SQLite auth state (`useSqliteAuthState`) | Node 22.5+ can also use the built-in SQLite |
| `baileys-voip` | Voice calls via the `./voip` subpath | Third-party package; it declares its own peer on upstream `baileys`, so installing it also installs upstream alongside this fork. Call APIs are loaded on demand with `loadVoip()` and are not part of the core socket |

Unlike upstream, there is no `link-preview-js` peer: link previews are
parsed internally, so the `cheerio`/`domutils` chain never enters your
tree.

## Release policy

`latest` is the stable channel: releases are batched, changelogged and
gated (core test suite, extensions tests and an API Gate that fails on
breaking changes) instead of shipping daily patches. Experimental work
is published under pre-release/canary dist-tags first and only promoted
to `latest` after it survives real usage. Security fixes are the
exception and ship as soon as they are verified. Pin an exact version
if you need bit-for-bit reproducibility; `^8.1.1` is safe for additive
updates.

## Honest limits

- Interactive and rich rendering depends on the receiving client; some
  surfaces are ignored on certain platforms. Text fallbacks are not
  optional decoration, they are part of the design.
- `checkNum` / `contactIntegrity` are probabilistic native signals, not a
  ban oracle. No third-party server can tell you an account's real status.
- Username availability can change between check and reservation.
- This is an unofficial library, not affiliated with WhatsApp or Meta.
  Automating a WhatsApp account can violate its terms and get the number
  restricted; use a number you can afford to lose.

## Subpaths

`./extensions`, `./helpers`, `./advanced`, `./toolkit`, `./plus`, `./next`,
`./frontier`, `./protocol`, `./calls`, `./queue`, `./extras`, `./jid`,
`./fun`, `./transport`, `./responses`, `./signature`, `./doctor`,
`./health`, `./replay`, `./voip` and `./WAProto`.

CommonJS projects load the package with dynamic import; there is no
CommonJS entry point in the package exports.

## Changelog (synthetic)

- **8.1.1** — Internal OpenGraph link-preview parser; `link-preview-js`,
  `cheerio` and `domutils` removed from peer/dev dependencies. No breaking
  changes, link previews keep working with no extra dependency.
- **8.1.0** — Socket Health Score and telemetry hook, Protocol Doctor CLI,
  anonymized Replay Engine and Fixture Kit, E164/pairing DX helpers,
  `IdentityRegistry`, group metadata TTL cache. Additive only.
- **8.0.17** — December advisory audit: retry audience, history log and
  ffmpeg whitelist hardening.
- **8.0.16** — 429/reconnect, newsletter, LID, auth and rate-limiter fixes.
- **8.0.15** — Sticker Pack 60, audio stickers, scheduled/event messages,
  receipt tracker and media de-duplication.
- **8.0.9** — Extension entry point renamed to `./extensions`, factory
  renamed to `createSocket`.

## License and provenance

MIT. Based on WhiskeySockets Baileys, with upstream credits and license
files preserved in the repository.


## 9.0.0 production kit

Opt-in `IdentityEngine`, `sendSafeMention`, outbound queue, reconnect manager, message deduper and abortable subprocess helpers are available from `@itstheadvanced/baileys/kit`. Existing 8.x APIs remain available.

## Security & Transparency

No hidden telemetry, no automatic newsletter follow, no eval or obfuscated code. Run `node scripts/security-audit.mjs` and `npx @itstheadvanced/baileys doctor --json`.

## New in 9.1.0
Drop-in switch: `npm i @itstheadvanced/baileys@9.1.0`. Kit: `import { IdentityEngine, sendSafeMention } from "@itstheadvanced/baileys/kit"`.

## Known Limits / Troubleshooting
- EncodingNode type comes from upstream core.
- Never use @lid as visible identity; resolve to phone JID.
- Reconnect 515 means restart required.
