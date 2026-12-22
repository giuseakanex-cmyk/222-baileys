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
