<div align="center">

# @itstheadvanced/baileys

### A complete, fast and safe Baileys fork

**Full WhiskeySockets Baileys source with integrated extensions and VoIP in the monorepo**: real buttons, lists, carousels, audio stickers, newsletters, LID/PN identity, link previews, AI Rich messages and A2UI cards.

![Node](https://img.shields.io/badge/Node.js-20%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)
![Version](https://img.shields.io/badge/Version-8.0.7-25D366?style=for-the-badge&logo=whatsapp&logoColor=white)
![VoIP](https://img.shields.io/badge/VoIP-voice_and_video_calls-128C7E?style=for-the-badge)
![License](https://img.shields.io/badge/License-MIT-blue?style=for-the-badge)

</div>

## Highlights

| Feature | Status |
|---|---|
| Complete WhiskeySockets Baileys source | Full fork in this repository |
| Voice and video calls | `baileys-voip` included in the monorepo |
| Quick reply, URL, call and copy buttons | `sendButtons` |
| Single-select lists, with or without image | `sendList` |
| Interactive carousels | `sendCarousel` |
| Native audio stickers | `sendAudioSticker` |
| Photo and video albums | `sendAlbum` |
| Polls, quizzes, events, locations, contacts, reactions | Included |
| Newsletters | Invite resolution, explicit follow, mute, reactions |
| Channel forwarding context | `newsletterContext` |
| adReply and rounded link previews | Included |
| LID/PN identity with exportable persistent map | `LidPnMap` |
| Native mentions | Included |
| Send queue with rate limiting | `RateLimiter` |
| Reconnect with exponential backoff | `withReconnect` |
| Button, list and native-flow reply parsing | `parseInteractiveReply` |
| AI Rich tables, code blocks and cards | `sendTable`, `sendCodeBlock`, `AIRichBuilder` |
| AI Rich suggestion pills | `suggestSection`, table `suggestions` |
| Native A2UI cards, tabs and radio menus | `sendA2uiCard`, `sendRichMenuTabs` |
| Native bottom-sheet menus (quick replies + bottom_sheet params) | `sendBottomSheetMenu` |
| Unified button, list, native-flow, A2UI, poll and event response decoding | `decodeResponse` |
| Poll result snapshots with clean voter names | `getPollResultSnapshot`, `sendPollResultSnapshot` |
| Event invites with reminder, location and call link, plus text fallback | `sendEventInvite` |
| Location request cancellation | `cancelLocationRequest` |
| History chunk dedup, gap and bounded retry state | `HistoryChunkTracker` |
| Rich task, progress and tip sections on verified text/table/suggestion primitives | `sendRichTask`, `sendRichProgress`, `sendRichTip` |
| Button and carousel builders | `ButtonBuilder`, `CarouselBuilder` |
| Sticker packs, payments, products, orders | Commerce helpers |
| Status mentions and group status | Included |
| Group, channel and privacy protocol helpers | Included |
| Call controls | Hand raise, wave, reactions, roster, mute, screen share, invites, waiting room |
| View once, spoiler and ephemeral wrappers | Included |
| Validated custom pairing codes | `pairWithCode` |
| AES-256-GCM encrypted auth state | `useEncryptedAuthState` |
| Username checks, poll and RSVP trackers | Included |
| Aggregated receipt and ACK tracking | `ReceiptTracker`, `conn.waitForAck` |
| Media upload deduplication by hash | `mediaCache` |

No hidden autofollow, no telemetry and no secrets in the code: channel actions only run when your code calls them explicitly.

## Installation

```bash
npm install @itstheadvanced/baileys
```

To work on the monorepo source:

```bash
corepack enable
pnpm install
pnpm build
```

Requirements: Node.js 20 or newer. Voice and video calls also need `ffmpeg` and the native dependencies of `baileys-voip`.

## Quick start

```js
import { create222Socket, useMultiFileAuthState, DisconnectReason } from '@itstheadvanced/baileys'

const { state, saveCreds } = await useMultiFileAuthState('session')
const conn = create222Socket(
  { auth: state, printQRInTerminal: true },
  { rateLimit: { maxPerMinute: 20, minDelayMs: 250, burst: 5 } }
)
conn.ev.on('creds.update', saveCreds)
conn.ev.on('connection.update', ({ connection, lastDisconnect }) => {
  if (connection === 'open') console.log('Connected')
  if (connection === 'close') {
    const code = lastDisconnect?.error?.output?.statusCode
    console.log('Closed', code, code === DisconnectReason.loggedOut ? 'logged out' : 'reconnect')
  }
})
```

`create222Socket` attaches the extension helpers to the socket, routes `send*` helpers through the rate-limit queue, tracks receipts and prints a coloured console banner on connect. Disable the banner with `create222Socket(options, { banner: false })`.

## Interactive messages

```js
await conn.sendButtons(chat, {
  text: 'Choose an option',
  footer: 'Fallback: type .menu',
  buttons: [
    { id: '.menu', text: 'Menu' },
    { text: 'Website', url: 'https://example.com' },
    { text: 'Copy code', copy: '1234' }
  ]
})

await conn.sendList(chat, {
  text: 'Pick one',
  buttonText: 'Open',
  sections: [{ title: 'Main', rows: [{ id: '.ping', title: 'Ping' }] }]
})
```

Native options are also available directly on `sendMessage`: `ghost`, `hidetag`, `perMember` and `typingMs`.

## AI Rich messages

AI Rich messages render as forwarded AI responses. Tables, code, images, grids, maps, LaTeX, reels and suggestion pills can be combined in one bubble. Clients that do not render a block receive the text fallback.

```js
import { AIRichBuilder } from '@itstheadvanced/baileys'

await conn.sendRichMessage(chat, new AIRichBuilder()
  .text('Results')
  .table([['Name', 'Score'], ['Ada', 42]], { headers: null })
  .suggest('.details Ada'))

await conn.sendTable(chat, [['Entry', 'What it is'], ['Messenger', 'Messaging service']], {
  suggestions: ['.details Messenger']
})

await conn.sendCodeBlock(chat, 'console.log(42)', { language: 'js' })
```

## A2UI cards and tabbed radio menus

A2UI is the declarative card format used inside AI Rich responses. `sendRichMenuTabs` builds a native card with tabs, a mutually exclusive radio `ChoicePicker` per tab and a submit button. A plain-text fallback is always included for clients or accounts where WhatsApp does not draw the card.

```js
await conn.sendRichMenuTabs(chat, {
  title: 'Menu',
  subtitle: 'Choose a command',
  tabs: [
    { title: 'Info', options: ['.edit', '.link', '.menu', '.ping'] },
    { title: 'Admin', options: ['.kick', '.promote'] },
    { title: 'Fun', options: ['.quiz', '.streak'] }
  ]
})
```

For custom cards, pass A2UI components directly. Nested components are flattened and given stable ids automatically, duplicate ids are rejected, and `fallbackText` is required.

```js
await conn.sendA2uiCard(chat, {
  fallbackText: 'Menu: .ping, .menu',
  components: [
    { component: 'Text', text: 'Menu', variant: 'h2' },
    { component: 'Tabs', tabs: [{ title: 'Info', child: { component: 'Text', text: 'Hello' } }] }
  ]
})
```

Received rich responses can be read back with `getRichResponse(message)`, including A2UI sections and suggestion pills.

## Identity, usernames and checks

- `LidPnMap` keeps LID and phone-number forms of the same person together and can be exported and restored.
- `checkNum` / `numcheck` / `contactIntegrity` report native WhatsApp signals only; verdicts are probabilistic.
- `checkUsername` checks username availability without reserving it; `reserveUsername` is a separate, explicit step.
- `reactSticker` sends a sticker reaction.

## Auth, store and scheduling

```js
import { createMemoryStore, createScheduler, scheduleMessage, useDatabaseAuthState } from '@itstheadvanced/baileys'
```

The attached store collects chats, contacts, groups and messages from socket events. Auto-reply and anti-delete only run after an explicit `.bind()`: no hidden automation and no channel autofollow.

## Calls

The call suite exposes native `baileys-voip` controls: `raiseHand`, `wave`, `react`, `roster`, `setMuted`, screen-share start and stop, invites, ringing, waiting-room approval, `admit` / `deny`, video on and off, and `onCallEvent` callbacks. Screen share marks the existing video as a screen share; it does not capture the server screen.

## Repository layout

This repository contains the full Baileys monorepo: the main `@itstheadvanced/baileys` package in `packages/baileys`, the Rust/WASM core in `packages/core`, protobuf bindings in `packages/proto`, Signal in `packages/libsignal` and calls in `packages/voip`. Extensions are re-exported from the main package entry point and are also available from subpaths such as `@itstheadvanced/baileys/helpers`, `@itstheadvanced/baileys/advanced`, `@itstheadvanced/baileys/toolkit`, `@itstheadvanced/baileys/plus`, `@itstheadvanced/baileys/calls` and `@itstheadvanced/baileys/protocol`.

## Safety

- **No automatic spam**: the library never sends messages on its own. Send, broadcast and private-relay helpers only act when your code calls them.
- **No autofollow or auto-join**: newsletter and group actions are explicit API calls only.
- **Sessions stay yours**: never commit or share auth state, pairing material or environment files.
- **Report vulnerabilities privately** through GitHub Security Advisories for this repository, without attaching sessions or credentials. See `SECURITY.md`.

## License and credits

MIT. Based on WhiskeySockets Baileys; upstream credits and licenses are preserved in the repository. This is an unofficial library and is not affiliated with WhatsApp or Meta.
