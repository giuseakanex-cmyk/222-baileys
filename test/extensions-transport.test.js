import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  HistoryChunkTracker,
  WRAPPER_POLICY,
  botForwardedWrapper,
  buildTargetedRelayOptions,
  historyChunkKey,
  inspectMessageWrapper,
  relayTargeted,
  validateOutgoingWrapper
} from '../packages/baileys/src/extensions/transport.js'

test('history chunk dedup stato gap e retry limitato', async () => {
  const tracker = new HistoryChunkTracker({ maxRetries: 2 })
  const first = { syncType: 2, chunkOrder: 1, progress: 40, messages: [{ key: { id: 'A', remoteJid: '1@s.whatsapp.net' } }] }
  const third = { syncType: 2, chunkOrder: 3, progress: 100, isLatest: true, messages: [] }
  assert.equal(historyChunkKey(first), 'history:2:default:1')
  assert.equal(tracker.observe(first).duplicate, false)
  tracker.recordSuccess(first)
  assert.equal(tracker.observe(first).duplicate, true)
  tracker.observe(third)
  assert.deepEqual(tracker.snapshot(first).missingOrders, [2])
  assert.equal(tracker.snapshot(first).complete, true)
  const failed = { syncType: 2, chunkOrder: 2 }
  tracker.observe(failed)
  assert.equal(tracker.recordFailure(failed, new Error('rete')).retry, true)
  assert.equal(tracker.shouldRetry(failed), true)
  tracker.recordFailure(failed)
  tracker.recordFailure(failed)
  assert.equal(tracker.shouldRetry(failed), false)
  const ev = new EventEmitter()
  const seen = []
  const stop = tracker.bind(ev, chunk => seen.push(chunk.chunkOrder))
  ev.emit('messaging-history.set', { syncType: 3, chunkOrder: 1 })
  ev.emit('messaging-history.set', { syncType: 3, chunkOrder: 1 })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(seen, [1])
  stop()
})

test('relay mirato solo participant PN LID, secret protected scartati', async () => {
  assert.deepEqual(buildTargetedRelayOptions('123@g.us', { participant: '456@lid', messageId: 'M1' }), { messageId: 'M1', participant: { jid: '456@lid', count: 1 } })
  assert.throws(() => buildTargetedRelayOptions('123@g.us', { participant: '456@lid', isSecret: true }), /privacy/)
  assert.throws(() => buildTargetedRelayOptions('123@g.us', { participant: '456@lid', protected: true }), /privacy/)
  assert.throws(() => buildTargetedRelayOptions('111@s.whatsapp.net', { participant: '222@s.whatsapp.net' }), /coincidere/)
  const calls = []
  await relayTargeted({ relayMessage: async (...args) => calls.push(args) }, '123@g.us', { conversation: 'x' }, { participant: '393331234567:2@s.whatsapp.net', count: 2 })
  assert.deepEqual(calls[0][2].participant, { jid: '393331234567@s.whatsapp.net', count: 2 })
})

test('wrapper botForwarded solo rich, viewOnce mai di default', () => {
  assert.equal(WRAPPER_POLICY.viewOnceAutoWrap, false)
  const rich = botForwardedWrapper({ richResponseMessage: { submessages: [] } })
  assert.equal(inspectMessageWrapper(rich).botForwarded, true)
  assert.throws(() => botForwardedWrapper({ conversation: 'x' }), /richResponseMessage/)
  assert.throws(() => validateOutgoingWrapper({ viewOnceMessage: { message: { conversation: 'x' } } }), /viewOnce/)
  assert.equal(validateOutgoingWrapper({ interactiveMessage: {} }).viewOnce, false)
})
