<div align="center">

# 𝟐𝟐𝟐 𝐁𝐀𝐈𝐋𝐄𝐘𝐒

### ─── 🔹 La Baileys completa, veloce e sicura 🔹 ───

**Wrapper su Baileys ufficiale 7.2.4 + baileys-voip** con bottoni veri, liste, carousel, sticker audio, newsletter, LID/PN, anteprime link e protezioni anti-ban integrate.

![Node](https://img.shields.io/badge/Node.js-20%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)
![Baileys](https://img.shields.io/badge/Baileys-7.2.4-25D366?style=for-the-badge&logo=whatsapp&logoColor=white)
![VoIP](https://img.shields.io/badge/VoIP-videochiamate-128C7E?style=for-the-badge)
![License](https://img.shields.io/badge/Licenza-GPL--3.0-blue?style=for-the-badge)

</div>

## Perché 222 Baileys

| Funzione | Stato |
|---|---|
| Baileys ufficiale WhiskeySockets 7.2.4 | ✅ re-export completo |
| Videochiamate e chiamate VoIP | ✅ `baileys-voip` incluso |
| Bottoni veri quick reply, URL, chiamata, copia | ✅ `sendButtons` |
| Liste single select con o senza immagine | ✅ `sendList` |
| Carousel interattivo | ✅ `sendCarousel` |
| Sticker audio nativo che suona su iOS | ✅ `sendAudioSticker` |
| Album foto e video | ✅ `sendAlbum` |
| Sondaggi, eventi RSVP, posizioni, contatti, reazioni | ✅ |
| Newsletter: risoluzione invito, follow esplicito, mute, reazioni | ✅ |
| Inoltro canale nei messaggi | ✅ `newsletterContext` |
| adReply e anteprima link arrotondata | ✅ |
| Identità LID/PN con mappa persistente esportabile | ✅ `LidPnMap` |
| Menzioni native corrette | ✅ |
| Coda anti-ban con rate limit | ✅ `RateLimiter` |
| Riconnessione con backoff esponenziale | ✅ `withReconnect` |
| Parsing risposte bottoni, liste e native flow | ✅ `parseInteractiveReply` |

Nessun autofollow nascosto, nessuna telemetria, nessun segreto nel codice: ogni azione sul canale avviene solo quando la chiami tu.

## Installazione

```bash
npm install 222-baileys
```

Requisiti: Node.js 20 o superiore. Per le videochiamate servono anche `ffmpeg` e le dipendenze native di `baileys-voip`.

## Avvio rapido

```js
import { create222Socket, useMultiFileAuthState, DisconnectReason } from '222-baileys'

const { state, saveCreds } = await useMultiFileAuthState('sessione')
const conn = create222Socket(
  { auth: state, printQRInTerminal: true },
  { rateLimit: { maxPerMinute: 20, minDelayMs: 250, burst: 5 } }
)
conn.ev.on('creds.update', saveCreds)
conn.ev.on('connection.update', ({ connection, lastDisconnect }) => {
  if (connection === 'open') console.log('Collegato')
  if (connection === 'close') {
    const code = lastDisconnect?.error?.output?.statusCode
    if (code !== DisconnectReason.loggedOut) console.log('Riconnetto con backoff')
  }
})
```

Tutto Baileys ufficiale resta disponibile: `makeWASocket`, `proto`, `generateWAMessageFromContent`, `prepareWAMessageMedia`, `downloadMediaMessage` e ogni altra export originale.

## Bottoni veri

```js
await conn.sendButtons(chat, {
  text: 'Scegli una funzione',
  footer: '𝟐𝟐𝟐 𝐁𝚯𝐓',
  image: { url: 'https://example.com/card.jpg' },
  buttons: [
    { id: '.menu', text: 'Menu' },
    { id: '.ping', text: 'Ping' },
    { text: 'Sito', url: 'https://example.com' },
    { text: 'Chiama', phone: '+390000000000' },
    { text: 'Copia codice', copy: '222' }
  ]
})
```

## Liste

```js
await conn.sendList(chat, {
  text: 'Scegli una sezione',
  buttonText: 'Apri',
  sections: [
    { title: 'Musica', rows: [{ id: '.cur', title: 'Cur', description: 'Ora in ascolto' }] },
    { title: 'Gruppo', rows: [{ id: '.top10', title: 'Top 10', description: 'Classifica messaggi' }] }
  ]
})
```

Con `image` la lista diventa interattiva con header media; senza immagine usa la lista nativa classica.

## Carousel

```js
await conn.sendCarousel(chat, {
  text: 'Le nostre funzioni',
  cards: [
    { image: { url: 'https://example.com/1.jpg' }, text: 'Musica', buttons: [{ id: '.play', text: 'Play' }] },
    { image: { url: 'https://example.com/2.jpg' }, text: 'Giochi', buttons: [{ id: '.quiz', text: 'Quiz' }] }
  ]
})
```

## Sticker audio

```js
await conn.sendAudioSticker(chat, { sticker: bufferWebpAnimato, audio: bufferOpus, seconds: 6 })
```

Encoding consigliato audio: Opus mono 48 kHz, 32 kbps, secondi interi, `ptt: true`: è la combinazione che suona correttamente su iPhone.

## Album, sondaggi, eventi

```js
await conn.sendAlbum(chat, { items: [{ image: buf1 }, { video: buf2 }], caption: 'Album' })
await conn.sendPoll(chat, { name: 'Pizza o sushi?', options: ['Pizza', 'Sushi'] })
await conn.sendEvent(chat, { name: 'Live', startTime: Date.now() + 3600000, location: { name: 'Bovalino' } })
```

## Newsletter e inoltro canale

```js
const canale = await conn.resolveNewsletter('https://whatsapp.com/channel/CODICE_INVITO')
await conn.sendText(chat, 'Messaggio con inoltro canale', { newsletter: canale })
await conn.followNewsletter(canale.jid)
await conn.reactNewsletter(canale.jid, serverMessageId, '🔥')
```

Il follow è sempre esplicito: la libreria non segue nessun canale da sola.

## Anteprima link e adReply

```js
await conn.sendLinkPreview(chat, {
  text: 'Guarda il sito',
  url: 'https://example.com',
  title: 'Example',
  description: 'Descrizione',
  thumbnail: bufferJpeg
})
```

## LID e numeri veri

```js
import { LidPnMap, mentionsFromText } from '222-baileys'

const map = new LidPnMap()
map.learnFromParticipants(participants)
map.toPn('123456789@lid')
map.sameUser('123456789@lid', '393331234567@s.whatsapp.net')
mentionsFromText('ciao @393331234567', map)
```

Mai convertire le cifre di un LID in un numero finto: la mappa collega LID e numero vero solo da dati reali dei partecipanti.

## Anti-ban integrato

```js
import { RateLimiter, backoffDelay, disconnectAction, withReconnect } from '222-baileys'

const limiter = new RateLimiter({ maxPerMinute: 20, minDelayMs: 250, burst: 5 })
await limiter.run(() => conn.sendMessage(chat, { text: 'ciao' }))
backoffDelay(3)
disconnectAction(403)
```

Con `create222Socket` tutti gli helper `send*` passano automaticamente dalla coda con rate limit.

## Videochiamate

```js
import { loadVoip } from '222-baileys'

const voip = await loadVoip()
```

Il modulo VoIP viene caricato solo quando serve, così chi non usa le chiamate non paga il costo delle dipendenze native.

## Struttura

```text
222-baileys/
├── src/
│   ├── index.js      re-export Baileys + create222Socket
│   ├── helpers.js    bottoni, liste, carousel, sticker audio, newsletter
│   ├── jid.js        LID/PN, menzioni, normalizzazione JID
│   └── queue.js      rate limit anti-ban, backoff, riconnessione
└── test/             test automatici node:test
```

## Test

```bash
npm test
```

## Crediti

Creata da **Giuse** per **𝟐𝟐𝟐 𝐁𝚯𝐓**, sulla base di [Baileys](https://github.com/WhiskeySockets/Baileys) ufficiale.

<div align="center">

**𝟐𝟐𝟐 𝐁𝐀𝐈𝐋𝐄𝐘𝐒 · veloce, completa, senza trucchi nascosti**

</div>

## Extra inclusi

Status e group status, presenza, privacy completa, archivio/mute/pin/star, modifica/eliminazione/inoltro messaggi, blocco utenti, profilo, etichette, risposte rapide, catalogo business e prodotti, gruppi, community, newsletter complete, rifiuto chiamate, link chiamata e pairing code.

```js
import { create222Socket, sendStatus, setPrivacy, archiveChat, getCatalog } from '222-baileys'
await setPrivacy(sock, { lastSeen: 'contacts', readReceipts: 'all' })
await archiveChat(sock, '393331234567@s.whatsapp.net')
```
