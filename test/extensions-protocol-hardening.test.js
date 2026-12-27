import test from 'node:test'
import assert from 'node:assert/strict'
import { AIRichBuilder, buildRichMessage, extractInlineEntities, sendRichMessage } from '../packages/baileys/src/extensions/advanced.js'
import { sendFlow } from '../packages/baileys/src/extensions/toolkit.js'

test('rich unified sections cover image grid dynamic map latex content items', () => {
  const builder = new AIRichBuilder()
    .text('see [site](https://example.com) and **bold**')
    .image('https://example.com/a.jpg', { text: 'A' })
    .gridImage(['https://example.com/1.jpg', 'https://example.com/2.jpg'])
    .dynamic('https://example.com/a.gif')
    .map({ latitude: 38.1, longitude: 16.2 })
    .latex('x^2')
    .reels([{ title: 'Clip', videoUrl: 'https://example.com/v.mp4' }])
  const content = buildRichMessage(builder)
  const rich = content.botForwardedMessage.message.richResponseMessage
  assert.equal(rich.submessages.length, 7)
  const unified = JSON.parse(Buffer.from(rich.unifiedResponse.data).toString('utf8'))
  assert.equal(unified.sections.length, 7)
  assert.ok(unified.sections.every(section => section.view_model?.primitive?.__typename))
  assert.ok(unified.sections[0].view_model.primitive.inline_entities.some(entity => entity.type === 'link'))
  assert.deepEqual(extractInlineEntities('`code` https://example.com').map(entity => entity.type), ['code', 'link'])
})

test('rich fallback text is opt-in', async () => {
  const sent = []
  const conn = {
    user: { id: '1@s.whatsapp.net' },
    relayMessage: async () => { throw new Error('relay down') },
    sendMessage: async (jid, content) => sent.push({ jid, content })
  }
  await assert.rejects(() => sendRichMessage(conn, '2@s.whatsapp.net', 'hello'), /relay down/)
  assert.equal(sent.length, 0)
  await sendRichMessage(conn, '2@s.whatsapp.net', 'hello', { fallbackText: 'on-error' })
  assert.equal(sent[0].content.text, 'hello')
})

test('sendFlow carries mode and version', async () => {
  const sent = []
  const conn = { user: { id: '1@s.whatsapp.net' }, relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }) }
  await sendFlow(conn, '2@s.whatsapp.net', { text: 'Open', flowId: 'f1', flowToken: 'tok', mode: 'draft', version: 3, flowData: { screen: 'HOME' } })
  const button = sent[0].message.viewOnceMessage.message.interactiveMessage.nativeFlowMessage.buttons[0]
  const params = JSON.parse(button.buttonParamsJson)
  assert.equal(params.flow_message_version, '3')
  assert.equal(params.flow_token, 'tok')
  assert.equal(params.mode, 'draft')
  assert.deepEqual(params.flow_action_payload, { screen: 'HOME' })
})
