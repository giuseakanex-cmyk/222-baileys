<div align="center">

# @itstheadvanced/baileys

### ─── 🔹 La Baileys completa, veloce e sicura 🔹 ───

**Fork completo del sorgente Baileys ufficiale 7.3.0, con moduli 222 integrati nel package principale e baileys-voip nel monorepo** con bottoni veri, liste, carousel, sticker audio, newsletter, LID/PN, anteprime link e protezioni anti-ban integrate.

![Node](https://img.shields.io/badge/Node.js-20%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)
![Baileys](https://img.shields.io/badge/Baileys-7.3.22-25D366?style=for-the-badge&logo=whatsapp&logoColor=white)
![VoIP](https://img.shields.io/badge/VoIP-videochiamate-128C7E?style=for-the-badge)
![License](https://img.shields.io/badge/Licenza-MIT-blue?style=for-the-badge)

</div>

## Perché @itstheadvanced/baileys

| Funzione | Stato |
|---|---|
| Sorgente completo WhiskeySockets Baileys 7.3.0 | ✅ fork nel repository, moduli 222 in `packages/baileys/src/222/` |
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
| Tabelle, code block e messaggi AIRich | ✅ `sendTable`, `sendCodeBlock`, `AIRichBuilder` con immagine, griglia, GIF, mappa e reels |
| Builder bottoni e carousel | ✅ `ButtonBuilder`, `CarouselBuilder` |
| Sticker pack, pagamento, prodotto, ordine, quiz | ✅ helper commerce e quiz |
| Status mention e group status | ✅ `sendStatusMention`, `sendGroupStatus`, reazione/risposta/eliminazione/lettura |
| Protocollo gruppo/canale/privacy | ✅ `@itstheadvanced/baileys/protocol`: richieste, report admin, cronologia, canale, timer e richieste native |
| Controlli chiamata | ✅ mano, wave, reazione, roster, mute, schermo, invito, sala d'attesa |
| View once, spoiler ed ephemeral | ✅ wrapper dedicati |
| Pairing personalizzato validato | ✅ `pairWithCode` |
| Auth state cifrata AES-256-GCM | ✅ `useEncryptedAuthState` |
| Username, tracker sondaggi ed eventi RSVP | ✅ helper e tracker locali |
| ACK e receipt aggregati | ✅ `ReceiptTracker`, `conn.waitForAck`, statistiche server/consegnato/letto/riprodotto |
| Dedupe upload media per hash | ✅ buffer e URL con `mediaCache`: cache sequenziale e join degli upload identici in corso |

Nessun autofollow nascosto, nessuna telemetria, nessun segreto nel codice: ogni azione sul canale avviene solo quando la chiami tu.

## Installazione

```bash
npm install @itstheadvanced/baileys
```

Per lavorare sul sorgente del monorepo:

```bash
corepack enable
pnpm install
pnpm build
```

Requisiti: Node.js 20 o superiore. Per le videochiamate servono anche `ffmpeg` e le dipendenze native di `baileys-voip`.

## Avvio rapido

```js
import { create222Socket, useMultiFileAuthState, DisconnectReason } from '@itstheadvanced/baileys'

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

## Opzioni native di invio

Con `create222Socket`, `sendMessage` accetta anche `ghost`, `hidetag`, `perMember` e `typingMs` nel contenuto o nelle opzioni:

```js
await conn.sendMessage(gruppo, { text: 'solo voi', ghost: [jid1, jid2] })
await conn.sendMessage(gruppo, { text: 'ciao a tutti', hidetag: true })
await conn.sendMessage(gruppo, { text: 'ciao', perMember: jid => `ciao @${jid.split('@')[0]}` })
await conn.sendMessage(chat, { text: 'arrivo', typingMs: 1200 })
```

`ghost` usa il relay privato selettivo, `hidetag` menziona i partecipanti senza tag visibili nel testo, `perMember` manda una variante privata per membro. Le chiamate sono anche in `@itstheadvanced/baileys/voip` (`loadVoip`, suite chiamate); il motore `baileys-voip` resta peer dependency opzionale da installare per le chiamate.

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
import { LidPnMap, mentionsFromText } from '@itstheadvanced/baileys'

const map = new LidPnMap()
map.learnFromParticipants(participants)
map.toPn('123456789@lid')
map.sameUser('123456789@lid', '393331234567@s.whatsapp.net')
mentionsFromText('ciao @393331234567', map)
```

Mai convertire le cifre di un LID in un numero finto: la mappa collega LID e numero vero solo da dati reali dei partecipanti.

## Anti-ban integrato

```js
import { RateLimiter, backoffDelay, disconnectAction, withReconnect } from '@itstheadvanced/baileys'

const limiter = new RateLimiter({ maxPerMinute: 20, minDelayMs: 250, burst: 5 })
await limiter.run(() => conn.sendMessage(chat, { text: 'ciao' }))
backoffDelay(3)
disconnectAction(403)
```

Con `create222Socket` tutti gli helper `send*` passano automaticamente dalla coda con rate limit. Alla connessione riuscita stampa in console una riga colorata `222 baileys online!` (solo console, nessun messaggio WhatsApp e nessuna promozione); disattivabile con `create222Socket(options, { banner: false })`, oppure richiamabile con `print222Banner()`.

## Videochiamate

```bash
npm install baileys-voip
```

```js
import { loadVoip } from '@itstheadvanced/baileys'

const voip = await loadVoip()
```

Il modulo VoIP viene caricato solo quando serve, così chi non usa le chiamate non paga il costo delle dipendenze native.

## Struttura

```text
@itstheadvanced/baileys/
├── src/
│   ├── index.js      re-export Baileys + create222Socket
│   ├── helpers.js    bottoni, liste, carousel, sticker audio, newsletter
│   ├── advanced.js   AIRich, commerce, quiz, status, auth cifrata, tracker
│   ├── extras.js     privacy, business, community, chat actions
│   ├── toolkit.js    automazioni, store, scheduler, auth database
│   ├── plus.js       directory canali, HTML/A2UI, relay privato, multi-sessione
│   ├── jid.js        LID/PN, menzioni, normalizzazione JID
│   └── queue.js      rate limit anti-ban, backoff, riconnessione
└── test/             test automatici node:test
```

## Test

```bash
pnpm test:222
```

## Crediti

Creata da **Giuse** per **𝟐𝟐𝟐 𝐁𝚯𝐓**, sulla base di [Baileys](https://github.com/WhiskeySockets/Baileys) ufficiale.

<div align="center">

**𝟐𝟐𝟐 𝐁𝐀𝐈𝐋𝐄𝐘𝐒 · veloce, completa, senza trucchi nascosti**

</div>

## Confronto funzioni

| Area | Baileys ufficiale 7.3.0 | Fork comuni | @itstheadvanced/baileys |
|---|---|---|---|
| Protocollo, sessioni, LID/PN, newsletter | Completo | Variabile | Ufficiale completo più mappa LID/PN |
| Bottoni, liste, carousel, native flow | Presenti | Spesso helper extra | Helper e builder originali |
| Tabelle, codice, AIRich | Payload proto | Alcuni fork | Builder e invio con fallback testo |
| Sticker pack, commerce, quiz | Payload proto | Alcuni fork | Helper validati |
| Status mention, group status, spoiler | Supporto socket/proto | Variabile | Wrapper semplici |
| Pairing e username | Presenti | Variabile | Validazione e helper |
| Auth cifrata, tracker poll/RSVP | Da costruire | Rari | Inclusi |
| Autofollow canale nascosto | No | Presente in alcuni fork rischiosi | Mai |

Le funzioni extra sono implementazioni originali sopra API e payload pubblici di Baileys ufficiale. Rendering WhatsApp reale può variare per account, dispositivo e rollout server: per messaggi sperimentali è disponibile `fallbackText` dove previsto.

## Messaggi avanzati

```js
import { AIRichBuilder, ButtonBuilder, CarouselBuilder, createEventRsvpTracker, createPollTracker } from '@itstheadvanced/baileys'

await conn.sendTable(chat, [['Giuse', 222], ['ChatBridge', 226]], {
  title: 'Classifica',
  headers: ['Nome', 'Punti']
})
await conn.sendCodeBlock(chat, 'console.log(222)', { language: 'js' })
await conn.sendRichMessage(chat, new AIRichBuilder()
  .text('Risultato')
  .table([['Funzione', 'Stato'], ['AIRich', 'Attivo']])
  .code('await conn.sendTable(chat, rows)', 'js'))

await new ButtonBuilder().text('Scegli').quick('.menu', 'Menu').url('Sito', 'https://example.com').send(conn, chat)
await new CarouselBuilder().text('Funzioni').card({ text: 'Musica', buttons: [{ id: '.play', text: 'Play' }] }).send(conn, chat)
await conn.sendStickerPack(chat, { name: '222 Pack', publisher: 'Giuse', stickers: [{ fileName: '1.webp', emojis: ['🔥'] }] })
await conn.sendPayment(chat, { amount: 12.5, currency: 'EUR', note: 'Grazie' })
await conn.sendProduct(chat, { product: { id: 'p1', title: 'Prodotto' } })
await conn.sendOrder(chat, { orderId: 'o1', title: 'Ordine', total: 20, currency: 'EUR' })
await conn.sendQuiz(chat, { question: '2+2?', options: ['3', '4'], correctIndex: 1 })
await conn.sendStatusMention('Nuovo stato', { mentions: [utente] })
await conn.sendGroupStatus(gruppo, 'Stato del gruppo')
await conn.sendSpoiler(chat, 'Testo nascosto')
await conn.sendEphemeral(chat, 'Messaggio temporaneo', { expiration: 3600 })

const poll = createPollTracker({ name: 'Pizza?', options: ['Sì', 'No'] })
poll.record(utente, ['Sì'])
const rsvp = createEventRsvpTracker({ name: 'Live', capacity: 50 })
rsvp.respond(utente, 'partecipo', { guests: 1 })
```

## Pairing, username e sessione cifrata

```js
import { create222Socket, pairWithCode, resolveUsername, useEncryptedAuthState } from '@itstheadvanced/baileys'

const { state, saveCreds } = await useEncryptedAuthState('sessione/auth.enc.json', process.env.AUTH_PASSWORD)
const conn = create222Socket({ auth: state })
conn.ev.on('creds.update', saveCreds)
await pairWithCode(conn, numero, '2222-2222')
const account = await resolveUsername(conn, '@username', { key: '1234' })
```

La password auth va tenuta fuori dal repository, per esempio in variabile ambiente o secret manager. Senza password corretta la sessione cifrata non è recuperabile.

## Extra inclusi

Status e group status, presenza, privacy completa, archivio/mute/pin/star, modifica/eliminazione/inoltro messaggi, blocco utenti, profilo, etichette, risposte rapide, catalogo business e prodotti, gruppi, community, newsletter complete, rifiuto chiamate, link chiamata e pairing code.

```js
import { create222Socket, sendStatus, setPrivacy, archiveChat, getCatalog } from '@itstheadvanced/baileys'
await setPrivacy(sock, { lastSeen: 'contacts', readReceipts: 'all' })
await archiveChat(sock, '393331234567@s.whatsapp.net')
```

## Toolkit finale

Automazioni e utilità originali incluse in `@itstheadvanced/baileys/toolkit` e riesportate dal pacchetto principale: auto-reply con cooldown, scheduler messaggi/chiamate, anti-delete, store in memoria con cronologia chat e ricerca, username completo, temi chat e wallpaper, broadcast controllato, keep message, musica con metadati, video note, live photo, invito gruppo, WhatsApp Flow, catalogo, invoice, split payment, adapter auth generico per qualsiasi database, cache TTL, mutex, task queue con priorità, health check e check numero/ban nativo.

```js
import { create222Socket, createMemoryStore, createScheduler, scheduleMessage, useDatabaseAuthState } from '@itstheadvanced/baileys'

const adapter = {
  get: async key => database.get(key),
  set: async (key, value) => database.set(key, value),
  delete: async key => database.delete(key)
}
const { state, saveCreds } = await useDatabaseAuthState(adapter, { session: 'mia-sessione' })
const conn = create222Socket({ auth: state })
conn.ev.on('creds.update', saveCreds)
conn.autoReply.add('ciao', 'Ciao, sono @itstheadvanced/baileys').bind()
conn.antiDelete.bind()
conn.scheduleMessage(chat, 'Promemoria programmato', Date.now() + 3600000)
await conn.sendMusic(chat, { audio, title: 'Brano', artist: 'Artista' })
await conn.sendVideoNote(chat, { video })
await conn.sendFlow(chat, { text: 'Completa il modulo', flowId, buttonText: 'Apri' })
await conn.sendSplitPayment(gruppo, { total: 30, participants: [utente1, utente2], note: 'Cena' })
console.log(await conn.healthCheck({ probe: true }))
console.log(await conn.checkNum('393331234567'))
console.log(conn.store.history(chat, { limit: 20 }))
```

`conn.checkNum(numero)` (alias `checknum`, `numcheck`, `CheckNum`, `checkBan`, `checkBanStatus`, `checkWA`, `contactIntegrity`, `contactIntegrityQuery`, `checkContactIntegrity`) controlla un numero usando solo segnali WhatsApp nativi del socket: registro `onWhatsApp`, dispositivi/chiavi USync, stato e foto profilo. Nessun numero viene mandato a server di terze parti. WhatsApp non espone uno stato ban ufficiale per gli altri account, quindi il risultato è probabilistico: `ACTIVE`, `LIKELY_ACTIVE`, `LIKELY_BANNED`, `OFF_WHATSAPP` o `UNKNOWN`, con segnali e livello di confidenza nel risultato. Per compatibilità con i plugin in stile `conn.numcheck(numero)` il risultato include anche `banned` (specchio probabilistico di `likelyBanned`, non un ban ufficiale) e `violation_type`/`violationType`/`violation`/`reason`, sempre `null` finché WhatsApp non espone un motivo: la mappa dei codici noti è esportata come `banViolationMap`/`violationMap` e nessun motivo viene inventato. Le chiamate sono serializzate per socket con cooldown anti-ban (default 2s) e cache breve (default 2 minuti, max 200 voci FIFO): il risultato include `cached`, `partial`, `rateLimited` e `integrity` con punteggio e conteggio dei segnali riusciti, così un dato parziale si dichiara tale invece di sembrare completo.

`conn.checkUsername(nome)` (alias `usernameAvailability`, export `checkUsernameAvailability(conn, nome)`) verifica se uno username WhatsApp è libero usando la query nativa del socket, con cache breve e cooldown tra le verifiche. Esito onesto: `AVAILABLE`, `TAKEN`, `INVALID`, `RATE_LIMITED` o `UNKNOWN`, con suggerimenti WhatsApp e confidenza; il checker non prenota e non imposta mai nulla. La prenotazione è separata ed esplicita: `conn.reserveUsername(nome, { confirm: true })` imposta o prenota lo username del proprio account e senza `confirm: true` rifiuta.

`conn.reactSticker(jid, { key, sticker })` (export `reactSticker(conn, jid, { key, sticker })`) reagisce a un messaggio con uno sticker vero usando l'associazione nativa `STICKER_ANNOTATION` del protocollo installato; `conn.removeReactSticker(jid, chiaveReazione)` rimuove la reazione cancellando il suo messaggio. Il rendering dipende dal client ricevente: se non supporta le reazioni sticker, lo sticker può apparire come messaggio normale o non essere mostrato come reazione.

Lo store allegato da `create222Socket` raccoglie chat, contatti, gruppi e messaggi dagli eventi Baileys. Auto-reply e anti-delete vanno attivati esplicitamente con `.bind()`: nessuna automazione nascosta e nessun autofollow canale.

## Plus: canali, HTML/A2UI, relay privato e multi-sessione

Il modulo `@itstheadvanced/baileys/plus`, riesportato anche dal pacchetto principale, aggiunge directory canali con ricerca, consigliati, simili, insights, follower e mittenti reazioni; pin, post programmati, voto sondaggi e status canale; `sendHtml` con builder `HtmlApp`; widget `A2UIBuilder`; relay privato in gruppo con include/exclude; wrapper `lottie`, `ai`, `secureMeta`, `mentionAll` e `raw`; etichette membri gruppo; manager multi-sessione; sondaggi foto e bottone invia posizione.

```js
import { A2UIBuilder, HtmlApp, MultiSessionManager, create222Socket } from '@itstheadvanced/baileys'

const conn = create222Socket({ auth: state })
const trovati = await conn.channels.search('musica', { limit: 20 })
const consigliati = await conn.channels.recommended({ categories: ['music'] })
const simili = await conn.channels.similar(canale)
const insights = await conn.channels.insights(canale)
const follower = await conn.channels.followers(canale)
const reazioni = await conn.channels.reactionSenders(canale, serverMessageId)
await conn.channels.pin(canale, messaggio)
await conn.channels.schedulePost(canale, 'Post programmato', Date.now() + 3600000)
await conn.channels.votePoll(canale, pollKey, ['Sì'])
await conn.channels.status(canale, 'Stato del canale')

await conn.sendHtml(chat, new HtmlApp({ title: 'Menu' })
  .paragraph('Scegli cosa fare')
  .button('Apri', 'open')
  .button('Sito', 'https://example.com'))
await conn.sendA2UI(chat, new A2UIBuilder({ title: 'Ordine' })
  .text('Scegli la pizza')
  .select('pizza', 'Pizza', ['Margherita', 'Diavola']))
await conn.sendPrivateRelay(gruppo, 'Solo per voi', { exclude: [utenteEscluso] })
await conn.sendPhotoPoll(chat, {
  question: 'Quale foto?',
  options: [
    { label: 'A', image: fotoA },
    { label: 'B', image: fotoB }
  ]
})
await conn.sendLocationButton(chat, { text: 'Dove sei?' })
await conn.setMemberLabel(gruppo, utente, 'Admin')

const sessions = new MultiSessionManager()
await sessions.add('bot-uno', { auth: stateUno })
await sessions.add('bot-due', { auth: stateDue })
console.log(sessions.list())
await sessions.broadcast(chat, 'Annuncio da tutte le sessioni')
```

Directory, consigliati, simili e mittenti reazioni usano i metodi directory del socket quando disponibili, oppure una query MEX esplicita passata con `queryId` e `dataPath`: nessun ID inventato e nessun autofollow nascosto. Insights e follower ricadono su metadata, iscritti e conteggio admin Baileys ufficiale. HTML viene sanitizzato e convertito in messaggio interattivo, AIRich o documento `.html`, perché WhatsApp non esegue pagine HTML native in chat. Le etichette membri vengono sincronizzate se il socket espone il metodo dedicato; altrimenti restano nello store locale `conn.memberLabels` con `synced: false`.


## Protocollo e controlli chiamata

Il modulo `@itstheadvanced/baileys/protocol` espone primitive già presenti nel socket Baileys senza inventare ID MEX: richieste di ingresso gruppo con approvazione/rifiuto a blocchi e conteggi reali, approvazione richieste, chi può aggiungere membri, report agli admin e segnalazione messaggio, modalità condivisione cronologia, stato sospensione/approvazione/report da metadata e wrapper validato per `sendGroupHistory`. Per i canali aggiunge nome, descrizione, foto, rimozione foto, conteggio admin, retrocessione, trasferimento proprietario con conferma esplicita e aggiornamenti live. Per privacy e messaggi nativi aggiunge timer predefinito nuove chat, richiesta posizione, richiesta numero, condivisione numero solo se chiamata esplicitamente, limit sharing e timer chat. Include anche reazione, risposta, eliminazione e lettura group status, parser `detectGroupStatusMessage`, tracker eventi chat lock/favoriti e `protocolCapabilities(conn)` per sapere cosa espone davvero il socket collegato.

`CallSuite222` espone i controlli nativi di `baileys-voip`: `raiseHand`, `wave`, `react`, `roster`, `setMuted`, `startScreenShare`/`stopScreenShare`, `invite`, `ring`, approvazione sala d'attesa, `admit`/`deny`, video on/off e callback `onCallEvent` per roster, ingresso/uscita, mano, reazioni, schermo e waiting room. La wave è mano alzata e abbassata dopo una pausa breve; la condivisione schermo marca il video esistente come screen share, non cattura lo schermo del server.

I rendering WhatsApp reali dipendono da account, rollout, client e permessi: helper e payload sono verificati localmente, ma una funzione va dichiarata provata solo dopo la prova nel gruppo, canale o chiamata reale.

## Fun nativo: nota tonda, pack, voto foto, quiz, sondaggio pro, commenti, chiamate programmate

Il modulo `@itstheadvanced/baileys/fun` raccoglie le superfici native più divertenti in gruppo: `sendRoundVideoNote` (nota video tonda `ptv`), `sendNativeStickerPack` (pacchetto sticker unico salvabile, forma nativa `stickerPack`), `sendNativePhotoPoll` (sondaggio con foto dentro le opzioni), `sendNativeQuiz`, `sendProPoll`, `sendNativeComment`, `sendScheduledCallCard`, `sendKeepInChat`, `sendConfettiReaction` (quiz con risposta giusta che WhatsApp rivela dopo il voto), `setOwnMemberLabel` (titolo del bot nel gruppo, solo il proprio) e `sendConfettiReaction`. `funCapabilities(conn)` dice cosa espone davvero il socket collegato. Rendering reale da provare in gruppo: pack, voto foto e quiz dipendono da rollout e client.

`sendGroupStatuses(conn, gruppo, testo, { repeat: true })` ripete lo stesso stato gruppo con 30 invii paralleli e nessuna pausa tra i blocchi finché WhatsApp rifiuta un invio; il risultato riporta conteggio pubblicato, errore e `stoppedBy`. Per non lasciare un ciclo potenzialmente infinito c'è uno stop di sicurezza alto e documentato di **100 stati** (`GROUP_STATUS_SAFETY_LIMIT`), che non è presentato come limite ufficiale WhatsApp.

`sendAfterReadMessage(conn, chat, testo, { afterRead: '5m' })` resta disponibile solo come helper di libreria, con timer `5m`, `1h` e `12h` dalla prima ricevuta di lettura e scadenza nativa di 24 ore se nessuno legge. Limite importante: non è il timer nativo after-read di WhatsApp e alla scadenza usa una cancellazione per tutti, quindi WhatsApp può lasciare visibile il placeholder di messaggio eliminato. In gruppo il timer parte dalla prima lettura di chiunque e, se il processo si riavvia prima della scadenza, il timer in memoria si perde; resta solo la scadenza di 24 ore.

### Alias compatibili (una sola implementazione)

| Alias | Implementazione canonica |
|---|---|
| `sendNativeQuiz` | `sendQuiz` |
| `sendNativeStickerPack` | `sendStickerPack` |
| `sendNativePhotoPoll` | `sendPhotoPoll` |
| `sendRoundVideoNote` | `sendVideoNote` |
| `sendProPoll`, `sendAdvancedPoll` | `sendPoll` (anonimo, suggerisci, scadenza inclusi) |
| `extractText` | `messageText` |
| `parseMarkdownTable` | `parseMarkdownTables` |
| `forwardMessage`, `starMessage` | `forwardMessages`, `starMessages` |
| `sendKeepInChat`, `keepMessageForAll` | `sendKeepMessage` (nativo keepInChat) |
| `sendConfettiReaction` | `sendReaction` |
| `sendCloseFriendsStatus` | `sendStatus` |
| `sendButtons` | `sendInteractive` |
| `sendGroupStatus` (da `extras`) | `sendGroupStatus` (in `advanced`) |
| `channelDirectorySearch`, `sendWidget`, `privateRelay`, `sendButtonLocation`, `createChannelTools` | `searchChannels`, `sendA2UI`, `sendPrivateRelay`, `sendLocationButton`, `channelTools` |
| `makeInMemoryStore`, `keepMessageForAll`, `getConnectionHealth` | `createMemoryStore`, `sendKeepMessage`, `healthCheck` |
| `wrapLottie`, `wrapAi`, `wrapSecureMeta`, `wrapMentionAll`, `wrapRaw` | `lottie`, `ai`, `secureMeta`, `mentionAll`, `raw` |

Gli alias restano esportati per compatibilità, ma la logica vive solo nella funzione canonica: niente copie da mantenere in due posti.

## Next Orbit: pin, articolo, LaTeX e parser

Il modulo `@itstheadvanced/baileys/next` aggiunge helper originali sopra primitive Baileys già presenti: `pinMessage`/`unpinMessage` con durate WhatsApp valide, azioni chat `markChatRead`/`markChatUnread`, `clearChat`, `deleteChat`, `deleteMessageForMe`, `unmuteChat`, `unarchiveChat`, `unpinChat` e `starMessages`; card link `sendArticleCard` con soli URL http/https e attribuzione pubblicitaria spenta di default; `sendLatex`; parser multi-tabella `parseMarkdownTables` con pipe escapati e allineamenti più `sendMarkdownTables`; target canale con `extractChannelCode`, `parseChannelTarget` e `channelLink`; parser `getNewsletterInvite`, `getContactInfoResponse` e `getRichResponse`; inoltro sequenziale limitato `forwardMessages` e nota vocale `sendVoiceNote`.

```js
await conn.pinMessage(chat, messaggio.key, { duration: 86400 })
await conn.sendArticleCard(chat, { text: 'Leggi', title: 'Titolo', url: 'https://example.com/articolo' })
await conn.sendLatex(chat, 'E = mc^2', { text: 'Formula' })
await conn.sendMarkdownTables(chat, '| Nome | Punti |\n| --- | ---: |\n| Giuse | 222 |')
```

## Struttura fork

Questo repository contiene il sorgente completo del monorepo Baileys: package principale `@itstheadvanced/baileys` in `packages/baileys`, core Rust/WASM in `packages/core`, protobuf in `packages/proto`, Signal in `packages/libsignal` e chiamate in `packages/voip`. Le estensioni 222 vivono in `packages/baileys/src/222/` e sono riesportate da `packages/baileys/src/index.ts`, quindi sono disponibili direttamente da `@itstheadvanced/baileys` e dai subpath `@itstheadvanced/baileys/helpers`, `@itstheadvanced/baileys/advanced`, `@itstheadvanced/baileys/toolkit`, `@itstheadvanced/baileys/plus`, `@itstheadvanced/baileys/calls` e `@itstheadvanced/baileys/protocol`.

## Fork, crediti e trasparenza

`@itstheadvanced/baileys` è un **fork indipendente** di [WhiskeySockets/Baileys](https://github.com/WhiskeySockets/Baileys), pubblicato sotto lo scope npm del suo manutentore. Non è il package ufficiale `baileys`, non è affiliato a WhatsApp o Meta e non si presenta come tale. Il sorgente upstream, i suoi autori e contributori restano accreditati: licenza MIT originale in `LICENSE` e `packages/baileys/LICENSE`, README upstream conservato in `UPSTREAM-README.md`.

## Sicurezza e uso responsabile

- **Nessun autofollow nascosto**: nessun canale viene seguito all'installazione, all'import o alla connessione. `followNewsletter`/`unfollowNewsletter` agiscono solo se li chiami tu, sul JID che passi tu. Nel codice non c'è nessun canale, gruppo o numero hardcoded da promuovere.
- **Nessuno spam automatico**: la libreria non invia messaggi da sola. Helper di invio, broadcast e relay privato agiscono solo su chiamata esplicita del tuo codice; `create222Socket` applica rate limit e coda anti-ban di default.
- **Nessuna telemetria aggiunta**: nessun analytics, tracker o phone-home del fork. L'unico traffico è quello del protocollo WhatsApp Web che configuri tu.
- **Nessun segreto nel package**: niente sessioni, credenziali, token o `.env` nel tarball npm o nel repository. Le tue credenziali auth restano dove le salvi tu: trattale come chiavi private e non condividerle mai.
- **Script di installazione minimi**: l'unico `preinstall` verifica che Node.js sia 20 o superiore e si ferma con un messaggio se non lo è. Nessun download nascosto, nessuna modifica di file fuori dal package.
- Usa la libreria nel rispetto dei Termini di WhatsApp e delle leggi applicabili: automazioni di massa non consensuali, spam e scraping possono far limitare o bannare il numero e non sono supportati da questo progetto.
- Vulnerabilità: segnalale in privato tramite [GitHub Security Advisories](https://github.com/giuseakanex-cmyk/222-baileys/security/advisories/new) di questo repository, senza allegare sessioni o credenziali. Dettagli in `SECURITY.md`.
- Le release da tag vengono pubblicate da GitHub Actions con **provenance npm** (attestazione Sigstore del commit e del workflow), così puoi verificare da dove arriva ogni tarball.

## Crediti e licenza

@itstheadvanced/baileys è un fork di [WhiskeySockets/Baileys](https://github.com/WhiskeySockets/Baileys). Il sorgente upstream, i suoi autori e contributori restano accreditati; il README originale è conservato in `UPSTREAM-README.md`. Licenza MIT, come upstream: vedi `LICENSE` e `packages/baileys/LICENSE`. Nessun autofollow nascosto e nessun segreto o sessione nel repository.
