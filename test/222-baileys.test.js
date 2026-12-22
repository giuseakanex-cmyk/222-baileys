import test from 'node:test'
import assert from 'node:assert/strict'
import { LidPnMap, isLid, mentionsFromText, normalizeJid } from '../src/jid.js'
import { RateLimiter, backoffDelay, disconnectAction } from '../src/queue.js'
import { adReplyContext, clip, linkPreviewContext, newsletterContext, parseInteractiveReply, unwrapMessage } from '../src/helpers.js'

test('jid e mappa LID/PN', () => {
  assert.equal(normalizeJid('393331234567:4@s.whatsapp.net'), '393331234567@s.whatsapp.net')
  assert.equal(isLid('123456789@lid'), true)
  const map = new LidPnMap()
  map.learnFromParticipants([{ id: '123456789@lid', phoneNumber: '393331234567@s.whatsapp.net' }])
  assert.equal(map.toPn('123456789@lid'), '393331234567@s.whatsapp.net')
  assert.equal(map.sameUser('123456789@lid', '393331234567@s.whatsapp.net'), true)
  assert.deepEqual(mentionsFromText('ciao @393331234567', map), ['123456789@lid'])
})
test('queue anti-ban e backoff', async () => {
  const limiter = new RateLimiter({ maxPerMinute: 600, minDelayMs: 1, burst: 2 })
  const order = []
  await Promise.all([limiter.run(async () => order.push(1)), limiter.run(async () => order.push(2))])
  assert.deepEqual(order, [1, 2])
  assert.equal(backoffDelay(0, { baseMs: 5000, jitter: false }), 5000)
  assert.equal(backoffDelay(10, { baseMs: 5000, maxMs: 300000, jitter: false }), 300000)
  assert.equal(disconnectAction(401), 'logout')
  assert.equal(disconnectAction(403), 'banned-wait')
})
test('contesti newsletter adReply link preview', () => {
  assert.equal(newsletterContext('123@newsletter', 'Canale').forwardedNewsletterMessageInfo.newsletterName, 'Canale')
  assert.equal(adReplyContext({ title: 'T', url: 'https://example.com' }).sourceUrl, 'https://example.com')
  assert.equal(linkPreviewContext({ url: 'https://example.com', title: 'T' }).previewType, 0)
  assert.equal(clip('testo molto lungo da tagliare', 10).length <= 10, true)
})
test('parse risposte interattive', () => {
  assert.equal(parseInteractiveReply({ message: { templateButtonReplyMessage: { selectedId: 'a' } } }).id, 'a')
  assert.equal(parseInteractiveReply({ message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'b' } } } }).id, 'b')
  assert.equal(parseInteractiveReply({ message: { interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: '{"id":"c"}' } } } }).id, 'c')
  assert.equal(unwrapMessage({ message: { ephemeralMessage: { message: { conversation: 'ciao' } } } }).conversation, 'ciao')
})
import { sendButtons, sendList, sendCarousel, sendPoll } from '../src/helpers.js'
import { archiveChat, setPrivacy } from '../src/extras.js'
test('payload interattivi mock socket', async () => {
  const sent = []
  const conn = { user: { id: '1@s.whatsapp.net' }, relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }), sendMessage: async (jid, content) => sent.push({ jid, content }) }
  await sendButtons(conn, '2@s.whatsapp.net', { text: 'ciao', buttons: [{ id: 'a', text: 'A' }, { text: 'Sito', url: 'https://example.com' }] })
  assert.equal(sent[0].message.viewOnceMessage.message.interactiveMessage.nativeFlowMessage.buttons.length, 2)
  await sendList(conn, '2@s.whatsapp.net', { text: 'scegli', rows: [{ id: '1', title: 'Uno' }] })
  assert.equal(sent[1].message.listMessage.sections[0].rows[0].rowId, '1')
  await sendCarousel(conn, '2@s.whatsapp.net', { text: 'cards', cards: [{ text: 'c1', buttons: [{ id: 'x', text: 'X' }] }] })
  assert.equal(sent[2].message.viewOnceMessage.message.interactiveMessage.carouselMessage.cards.length, 1)
  await sendPoll(conn, '2@s.whatsapp.net', { name: 'Pizza?', options: ['Sì', 'No'], mentions: ['3@s.whatsapp.net'] })
  assert.deepEqual(sent[3].content.mentions, ['3@s.whatsapp.net'])
})
test('extras privacy chat actions', async () => {
  const calls = []
  const conn = { updateLastSeenPrivacy: async v => calls.push(['lastSeen', v]), chatModify: async (m, jid) => calls.push([m, jid]) }
  await setPrivacy(conn, { lastSeen: 'contacts' })
  await archiveChat(conn, '393331234567')
  assert.deepEqual(calls[0], ['lastSeen', 'contacts'])
  assert.equal(calls[1][1], '393331234567@s.whatsapp.net')
})
import { AIRichBuilder, ButtonBuilder, CarouselBuilder, createEventRsvpTracker, createPollTracker, formatCodeBlock, formatTable, generatePairingCode, pairWithCode, resolveUsername, sendCodeBlock, sendEphemeral, sendGroupStatus, sendOrder, sendPayment, sendProduct, sendQuiz, sendRichMessage, sendSpoiler, sendStatusMention, sendStickerPack, sendTable, sendViewOnce, useEncryptedAuthState, validatePairingCode } from '../src/advanced.js'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
test('advanced rich builders payload mock', async () => {
  const sent = []
  const conn = { user: { id: '1@s.whatsapp.net' }, relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }), sendMessage: async (jid, content, opts) => sent.push({ jid, content, opts }) }
  assert.match(formatTable([['A', 1]], { headers: ['Nome', 'Punti'] }), /Nome/)
  assert.match(formatCodeBlock('const x = 1', 'js'), /```js/)
  await sendTable(conn, '2@s.whatsapp.net', [['Giuse', 222]], { headers: ['Nome', 'Punti'] })
  assert.equal(sent[0].message.richResponseMessage.submessages[0].tableMetadata.rows[1].items[0], 'Giuse')
  await sendCodeBlock(conn, '2@s.whatsapp.net', 'console.log(222)', { language: 'js' })
  assert.equal(sent[1].message.richResponseMessage.submessages[0].codeMetadata.codeLanguage, 'js')
  await sendRichMessage(conn, '2@s.whatsapp.net', new AIRichBuilder().text('ciao').latex('x^2'))
  assert.equal(sent[2].message.richResponseMessage.submessages.length, 2)
  const buttons = new ButtonBuilder().text('Scegli').quick('a', 'A').url('Sito', 'https://example.com').build()
  assert.equal(buttons.buttons.length, 2)
  const carousel = new CarouselBuilder().text('Cards').card({ text: 'Uno', buttons: [{ id: '1', text: 'Apri' }] }).build()
  assert.equal(carousel.cards[0].text, 'Uno')
})
test('advanced commerce quiz sticker payload mock', async () => {
  const sent = []
  const conn = { user: { id: '1@s.whatsapp.net' }, relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }) }
  await sendStickerPack(conn, '2@s.whatsapp.net', { name: 'Pack', publisher: 'Giuse', stickers: [{ fileName: 'a.webp', emojis: ['🔥'] }] })
  assert.equal(sent[0].message.stickerPackMessage.stickers[0].fileName, 'a.webp')
  await sendPayment(conn, '2@s.whatsapp.net', { amount: 12.5, currency: 'eur', note: 'Grazie' })
  assert.equal(sent[1].message.requestPaymentMessage.amount1000, 12500)
  await sendProduct(conn, '2@s.whatsapp.net', { product: { id: 'p1', title: 'Prodotto', currency: 'eur' } })
  assert.equal(sent[2].message.productMessage.product.title, 'Prodotto')
  await sendOrder(conn, '2@s.whatsapp.net', { orderId: 'o1', title: 'Ordine', total: 20 })
  assert.equal(sent[3].message.orderMessage.totalAmount1000, 20000)
  await sendQuiz(conn, '2@s.whatsapp.net', { question: '2+2?', options: ['3', '4'], correctIndex: 1 })
  assert.equal(sent[4].message.pollCreationMessageV6.correctAnswer.optionName, '4')
})
test('advanced status wrappers payload mock', async () => {
  const sent = []
  const conn = { user: { id: '1@s.whatsapp.net' }, relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }), sendMessage: async (jid, content, opts) => sent.push({ jid, content, opts }) }
  await sendStatusMention(conn, 'ciao', { mentions: ['393331234567'] })
  assert.deepEqual(sent[0].opts.statusMentions, ['393331234567@s.whatsapp.net'])
  await sendGroupStatus(conn, '123@g.us', 'stato gruppo', { mentions: ['393331234567'] })
  assert.equal(sent[1].opts.groupStatus, true)
  await sendViewOnce(conn, '2@s.whatsapp.net', { image: Buffer.from('x') })
  assert.equal(sent[2].content.viewOnce, true)
  await sendSpoiler(conn, '2@s.whatsapp.net', 'segreto')
  assert.equal(sent[3].message.spoilerMessage.message.extendedTextMessage.text, 'segreto')
  await sendEphemeral(conn, '2@s.whatsapp.net', 'temporaneo', { expiration: 3600 })
  assert.equal(sent[4].opts.ephemeralExpiration, 3600)
})
test('advanced pairing username trackers auth', async () => {
  assert.equal(validatePairingCode('2222-2222').valid, true)
  assert.equal(validatePairingCode('2222-2220').valid, false)
  assert.equal(validatePairingCode(generatePairingCode()).valid, true)
  const calls = []
  const conn = {
    requestPairingCode: async (number, code) => calls.push([number, code]),
    resolveUsername: async (username, options) => ({ username, options })
  }
  await pairWithCode(conn, '+39 333 1234567', '2222-2222')
  assert.deepEqual(calls[0], ['393331234567', '22222222'])
  assert.equal((await resolveUsername(conn, '@giuse_222', { key: '1234' })).username, 'giuse_222')
  const poll = createPollTracker({ name: 'Pizza?', options: ['Sì', 'No'] })
  poll.record('393331234567', ['Sì'])
  assert.equal(poll.snapshot().winners[0], 'Sì')
  const rsvp = createEventRsvpTracker({ name: 'Live', capacity: 3 })
  rsvp.respond('393331234567', 'partecipo', { guests: 1 })
  assert.equal(rsvp.snapshot().attending, 2)
  const dir = await mkdtemp(join(tmpdir(), '222-baileys-'))
  const file = join(dir, 'auth.enc.json')
  try {
    const first = await useEncryptedAuthState(file, 'password-test')
    await first.state.keys.set({ session: { abc: Buffer.from('segreto') } })
    await first.saveCreds()
    assert.equal((await readFile(file, 'utf8')).includes('segreto'), false)
    const second = await useEncryptedAuthState(file, 'password-test')
    assert.equal(Buffer.from((await second.state.keys.get('session', ['abc'])).abc).toString(), 'segreto')
    await assert.rejects(() => useEncryptedAuthState(file, 'sbagliata'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
