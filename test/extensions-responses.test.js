import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { LidPnMap } from '../packages/baileys/src/extensions/jid.js'
import {
  RICH_SECTION_POLICY,
  cancelLocationRequest,
  decodeResponse,
  getPollResultSnapshot,
  richProgressSection,
  richTaskSection,
  richTipSection,
  sendEventInvite,
  sendPollResultSnapshot,
  sendRichTask
} from '../packages/baileys/src/extensions/responses.js'

const baseKey = { remoteJid: '123@g.us', participant: '456@lid', participantAlt: '393331234567@s.whatsapp.net', participantUsername: 'erbli.plaza', id: 'MSG1', fromMe: false }

test('decodeResponse button list native-flow a2ui', () => {
  const button = decodeResponse({ key: baseKey, pushName: 'Erbli', message: { buttonsResponseMessage: { selectedButtonId: 'si', selectedDisplayText: 'Sì' } } })
  assert.equal(button.kind, 'button')
  assert.equal(button.id, 'si')
  assert.equal(button.sender.username, 'erbli.plaza')
  const list = decodeResponse({ key: baseKey, message: { listResponseMessage: { title: 'Menu', singleSelectReply: { selectedRowId: 'profilo' } } } })
  assert.equal(list.kind, 'list')
  assert.equal(list.id, 'profilo')
  const flow = decodeResponse({ key: baseKey, message: { interactiveResponseMessage: { nativeFlowResponseMessage: { name: 'quick_reply', paramsJson: '{"id":"ping","display_text":"Ping"}' } } } })
  assert.equal(flow.kind, 'native-flow')
  assert.equal(flow.id, 'ping')
  const a2ui = decodeResponse({ key: baseKey, message: { interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: JSON.stringify({ action: { event: { name: 'rich_menu_submit', context: { selected: ['.ping'] } } } }) } } } })
  assert.equal(a2ui.kind, 'a2ui')
  assert.equal(a2ui.action, 'rich_menu_submit')
  assert.deepEqual(a2ui.selected, ['.ping'])
  assert.equal(decodeResponse({ key: baseKey, message: { conversation: 'ciao' } }), null)
})

test('decodeResponse poll event location cancel', () => {
  const hash = createHash('sha256').update('Pizza').digest()
  const poll = decodeResponse({ key: baseKey, message: { pollUpdateMessage: { pollCreationMessageKey: { id: 'POLL1', remoteJid: '123@g.us' }, vote: { selectedOptions: [hash] }, senderTimestampMs: 123 } } }, { pollOptions: ['Pizza', 'Sushi'] })
  assert.equal(poll.kind, 'poll')
  assert.deepEqual(poll.selected, ['Pizza'])
  const event = decodeResponse({ key: baseKey, message: { eventResponseMessage: { response: 1, extraGuestCount: 2, timestampMs: 456 } } })
  assert.equal(event.kind, 'event')
  assert.equal(event.value, 'going')
  assert.equal(event.extraGuestCount, 2)
  const cancel = decodeResponse({ key: baseKey, message: { requestLocationUpdateMessage: { key: { id: 'LOC1', remoteJid: '123@g.us' }, updateType: 1 } } })
  assert.equal(cancel.kind, 'location-request')
  assert.equal(cancel.value, 'cancel')
})

test('snapshot poll nomi puliti LID PN username zero grezzi', async () => {
  const map = new LidPnMap()
  map.learnFromParticipants([{ id: '456@lid', phoneNumber: '393331234567@s.whatsapp.net' }])
  const snapshot = getPollResultSnapshot({
    name: 'Cena?',
    options: ['Pizza', 'Sushi'],
    votes: [
      { jid: '456@lid', username: 'erbli.plaza', selected: ['Pizza'] },
      { jid: '393331234567@s.whatsapp.net', pushName: 'Erbli Plaza', selected: ['Sushi'] },
      { jid: '789@lid', selected: ['Pizza'] },
      { jid: '111@s.whatsapp.net', pushName: 'Nuovo membro', selected: ['Pizza'] }
    ]
  }, { lidPnMap: map })
  assert.equal(snapshot.totalVoters, 3)
  assert.equal(snapshot.results[0].votes, 2)
  assert.equal(snapshot.results[1].votes, 1)
  assert.deepEqual(snapshot.winners, ['Pizza'])
  const names = snapshot.results.flatMap(result => result.voters.map(voter => voter.displayName))
  assert.equal(names.some(name => name.includes('@lid') || name.includes('@s.whatsapp.net') || /^\d+$/.test(name)), false)
  assert.equal(names.includes('Utente'), true)
  const sent = []
  const conn = { user: { id: '1@s.whatsapp.net' }, relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }), sendMessage: async (jid, content) => sent.push({ jid, content }) }
  const result = await sendPollResultSnapshot(conn, '123@g.us', { name: 'Cena?', options: ['Pizza'], votes: [{ jid: '456@lid', username: 'erbli.plaza', selected: ['Pizza'] }] })
  assert.equal(result.snapshot.results[0].voters[0].displayName, '@erbli.plaza')
  assert.equal(sent[0].message.pollResultSnapshotMessageV3.pollVotes[0].optionVoteCount, 1)
})

test('sendEventInvite reminder location call link e fallback', async () => {
  const sent = []
  const conn = {
    user: { id: '1@s.whatsapp.net' },
    sendMessage: async (jid, content, opts) => {
      sent.push({ jid, content, opts })
      return { key: { id: 'EV1', remoteJid: jid } }
    },
    relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts })
  }
  const start = new Date(Date.now() + 86400000)
  const native = await sendEventInvite(conn, '123@g.us', { name: 'Partita', description: 'Calcetto', startTime: start, location: { name: 'Campo', address: 'Via Roma', latitude: 38.1, longitude: 16.2 }, call: 'video', reminderMinutes: 30, extraGuestsAllowed: true })
  assert.equal(sent[0].content.event.reminderOffsetSec, 1800)
  assert.equal(sent[0].content.event.location.degreesLatitude, 38.1)
  assert.match(native.fallbackText, /Partita/)
  await sendEventInvite(conn, '123@g.us', { name: 'Call', startTime: start, joinLink: 'https://call.whatsapp.com/video/test', reminderOffsetSec: 600 })
  const eventMessage = sent[1].message.eventMessage
  assert.equal(eventMessage.joinLink, 'https://call.whatsapp.com/video/test')
  assert.equal(eventMessage.hasReminder, true)
  assert.equal(eventMessage.reminderOffsetSec, 600)
  assert.equal(sent[1].message.messageContextInfo.messageSecret.length, 32)
  const failing = { user: { id: '1@s.whatsapp.net' }, sendMessage: async (jid, content) => {
    if (content.event) throw new Error('client non supporta')
    return { key: { id: 'TXT1', remoteJid: jid }, content }
  } }
  const fallback = await sendEventInvite(failing, '123@g.us', { name: 'Fallback', startTime: start })
  assert.match(fallback.content.text, /Fallback/)
  assert.match(fallback.nativeError, /client/)
})

test('cancelLocationRequest proto CANCEL e sezioni rich fallback verificate', async () => {
  const sent = []
  const conn = { user: { id: '1@s.whatsapp.net' }, relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }), sendMessage: async (jid, content) => sent.push({ jid, content }) }
  await cancelLocationRequest(conn, '393331234567@s.whatsapp.net', { key: { id: 'LOC1', remoteJid: '393331234567@s.whatsapp.net', fromMe: true } })
  assert.equal(sent[0].message.requestLocationUpdateMessage.updateType, 1)
  assert.equal(sent[0].message.requestLocationUpdateMessage.key.id, 'LOC1')
  assert.equal(RICH_SECTION_POLICY.nativePrimitiveVerified, false)
  assert.match(richTaskSection({ tasks: [{ label: 'Backup', done: true }, { label: 'Prova', status: 'doing' }] }).fallbackText, /Backup/)
  assert.equal(richProgressSection({ value: 3, total: 4 }).percent, 75)
  assert.match(richTipSection({ text: 'Usa il menu', suggestion: '.menusheet' }).fallbackText, /Consiglio/)
  await sendRichTask(conn, '123@g.us', { title: 'Stato', tasks: [{ label: 'Deploy', done: true }] })
  assert.equal(sent[1].message.botForwardedMessage.message.richResponseMessage.submessages[0].tableMetadata.title, 'Stato')
})
