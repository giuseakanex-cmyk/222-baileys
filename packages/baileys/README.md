# @itstheadvanced/baileys

WhatsApp Web protocol library for Node.js 20 or newer. ESM package with TypeScript declarations, interactive message helpers, AI Rich and A2UI payload builders, identity utilities and response decoding.

Version: 8.0.11

## Installation

```bash
npm install @itstheadvanced/baileys
```

## Import

ESM:

```js
import { createSocket, useMultiFileAuthState } from '@itstheadvanced/baileys'
```

CommonJS projects load the package with dynamic import:

```js
const { createSocket, useMultiFileAuthState } = await import('@itstheadvanced/baileys')
```

There is no CommonJS entry point in the package exports.

## Quick start

```js
import { createSocket, DisconnectReason, useMultiFileAuthState } from '@itstheadvanced/baileys'

const { state, saveCreds } = await useMultiFileAuthState('session')
const conn = createSocket(
  { auth: state, printQRInTerminal: true },
  { banner: false, rateLimit: { maxPerMinute: 20, minDelayMs: 250, burst: 5 } }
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

`createSocket` returns a socket with extension helpers attached. Helper send methods pass through the configured rate-limit queue.

## Interactive messages

```js
await conn.sendButtons(chat, {
  text: 'Choose an option',
  footer: 'Fallback: type .menu',
  buttons: [
    { id: '.menu', title: 'Menu' },
    { text: 'Website', url: 'https://example.com' },
    { text: 'Copy code', copy: '1234' }
  ]
})

await conn.sendList(chat, {
  text: 'Pick one',
  buttonText: 'Open',
  sections: [{ title: 'Main', rows: [{ id: '.ping', title: 'Ping' }] }]
})

await conn.sendBottomSheetMenu(chat, {
  title: 'Menu',
  buttonText: 'Open menu',
  rows: [
    { id: '.ping', title: 'Ping' },
    { id: '.menu', title: 'Menu' },
    { id: '.help', title: 'Help' },
    { title: 'Website', url: 'https://example.com' }
  ]
})
```

Native send options include `ghost`, `hidetag`, `perMember` and `typingMs` on supported `sendMessage` calls.

## AI Rich and A2UI

```js
import { AIRichBuilder } from '@itstheadvanced/baileys'

await conn.sendRichMessage(chat, new AIRichBuilder()
  .text('Results')
  .table([['Name', 'Score'], ['Ada', 42]], { headers: null })
  .suggest('.details Ada'))

await conn.sendRichMenuTabs(chat, {
  title: 'Menu',
  subtitle: 'Choose a command',
  tabs: [
    { title: 'Info', options: ['.menu', '.ping'] },
    { title: 'Fun', options: ['.quiz', '.streak'] }
  ]
})
```

Rich helpers cover tables, code blocks, LaTeX, images, grids, maps, reels and suggestion pills. Task, progress and tip sections use verified text, table and suggestion primitives and expose that fallback state in `RICH_SECTION_POLICY`. Rendering depends on the receiving WhatsApp client, so text fallbacks remain part of the payload design.

## Responses

`decodeResponse` normalizes button, list, native-flow, A2UI, poll, event and location-request responses into one shape with sender identity fields and selection data when present.

```js
const decoded = conn.decodeResponse(message)
if (decoded) console.log(decoded.type, decoded.action, decoded.selection)
```

Poll helpers include `getPollResultSnapshot`, `formatPollResultSnapshot` and `sendPollResultSnapshot`. Snapshot names prefer display name, then native username, then a neutral label. LID and phone-number forms of the same voter are merged when a mapping is available.

## Events and location requests

```js
import { cancelLocationRequest } from '@itstheadvanced/baileys'

await conn.sendEventInvite(chat, {
  title: 'Planning session',
  startTime: new Date(Date.now() + 60 * 60 * 1000),
  endTime: new Date(Date.now() + 2 * 60 * 60 * 1000),
  location: 'Main office',
  reminderMinutes: 15,
  isScheduleCall: true
})

await cancelLocationRequest(conn, chat, requestMessage)
```

`sendEventInvite` supports reminder, location, scheduled call type or an explicit HTTPS join link, and falls back to formatted text if the native payload cannot be sent. `cancelLocationRequest` sends the native cancellation update for an existing location request.

## Transport state

`HistoryChunkTracker` records history chunk identity, completion, duplicates, missing order values and bounded retry state without changing auth state.

```js
const tracker = conn.createHistoryChunkTracker({ maxChunks: 1000, maxRetries: 3 })
tracker.bind(conn.ev)
console.log(tracker.snapshot())
```

Targeted relay helpers expose participant targeting only. Secret or protected relay flags are rejected explicitly because no verified wire form is exposed by this package.

## Identity and checks

- `LidPnMap` stores LID and phone-number forms together and can be exported and restored.
- `resolveUsername`, `checkUsername` and `checkUsernameAvailability` read native username signals without reserving a name.
- `reserveUsername` is a separate explicit operation.
- `checkNum`, `numcheck` and `contactIntegrity` report native protocol signals only. Results are probabilistic.
- `reactSticker` sends a sticker reaction where the client supports it.

## Subpaths

Extension modules are also exported from subpaths including `./helpers`, `./advanced`, `./toolkit`, `./plus`, `./next`, `./frontier`, `./protocol`, `./calls`, `./queue`, `./extras`, `./jid`, `./fun`, `./voip` and `./WAProto`.

## Safety

The library does not send messages, follow channels or join chats on its own. Network actions run only when application code calls them. Keep auth state, pairing material and environment files outside source control and never share them.

## Compatibility note

Version 8.0.9 renames the extension entry point to `./extensions` and the socket factory to `createSocket`. Update imports that used the previous extension path or factory name.

## License and provenance

MIT. Based on WhiskeySockets Baileys, with upstream credits and license files preserved in the repository. Unofficial library, not affiliated with WhatsApp or Meta.
