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
