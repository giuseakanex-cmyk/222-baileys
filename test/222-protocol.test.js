import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  approveGroupJoinRequests,
  changeChannelOwner,
  createChatLockTracker,
  detectGroupStatusMessage,
  groupProtocolState,
  listGroupJoinRequests,
  protocolCapabilities,
  reactGroupStatus,
  sendRequestLocation
} from '../packages/baileys/src/222/protocol.js'
import { CallSuite222 } from '../packages/baileys/src/222/calls.js'

test('protocollo gruppo richieste stato e group status', async () => {
  const sent = []
  const conn = {
    ev: new EventEmitter(),
    groupRequestParticipantsList: async () => [{ jid: '111@s.whatsapp.net' }, { jid: '222@lid' }],
    groupRequestParticipantsUpdate: async (jid, participants) => participants.map((participant, index) => ({ jid: participant, status: index ? '403' : '200' })),
    groupMetadata: async () => ({ id: '123@g.us', subject: 'Test', suspended: true, joinApprovalMode: true, allowAdminReports: true, participants: [], size: 2 }),
    groupAllowAdminReports: async () => {},
    groupFetchAdminReports: async () => [],
    groupReportMessageToAdmins: async () => {},
    sendMessage: async (...args) => sent.push(args)
  }
  const requests = await listGroupJoinRequests(conn, '123@g.us')
  const result = await approveGroupJoinRequests(conn, '123@g.us', requests, { delayMs: 0 })
  assert.equal(result.ok, 1)
  assert.equal(result.failed, 1)
  assert.equal((await groupProtocolState(conn, '123@g.us')).suspended, true)
  assert.equal(detectGroupStatusMessage({ message: { groupStatusMessageV2: { message: { conversation: 'x' } } } }), true)
  await reactGroupStatus(conn, '123@g.us', { id: 'GS1', remoteJid: '123@g.us' }, '💚')
  assert.equal(sent[0][2].groupStatus, true)
  await sendRequestLocation(conn, '111@s.whatsapp.net')
  assert.equal(sent[1][1].requestLocation, true)
  assert.equal(protocolCapabilities(conn).groupAdminReports, true)
  const tracker = createChatLockTracker(conn)
  conn.ev.emit('chats.lock', { id: '111@s.whatsapp.net', locked: true })
  assert.equal(tracker.isLocked('111@s.whatsapp.net'), true)
  tracker.stop()
})

test('trasferimento canale richiede conferma esplicita', async () => {
  const conn = { newsletterChangeOwner: async () => 'ok' }
  await assert.rejects(() => changeChannelOwner(conn, '999@newsletter', '111@s.whatsapp.net'))
  assert.equal(await changeChannelOwner(conn, '999@newsletter', '111@s.whatsapp.net', { confirm: true }), 'ok')
})

test('controlli chiamata mano reazione roster schermo', async () => {
  const calls = []
  const events = []
  const suite = new CallSuite222({ setCallStanzaHandler() {} }, { onCallEvent: event => events.push(event.type) })
  suite.voip = { CallStatus: { Ended: 'ended' } }
  const call = new EventEmitter()
  Object.assign(call, {
    status: 'active',
    kind: 'group',
    participants: [{ jid: '111@s.whatsapp.net', state: 'connected' }],
    groupState: { snapshot: { participants: [{ jid: '111@s.whatsapp.net', state: 'connected' }] } },
    raiseHand: async raised => calls.push(['hand', raised]),
    react: emoji => calls.push(['react', emoji]),
    startScreenShare: async () => calls.push(['screen']),
    hangup: async () => {}
  })
  suite.track(call, { mode: 'vc' })
  call.emit('handRaised', '111@s.whatsapp.net', true)
  assert.deepEqual(events, ['handRaised'])
  assert.equal(suite.roster().participants.length, 1)
  await suite.raiseHand(true)
  suite.react('👋')
  await suite.startScreenShare()
  assert.deepEqual(calls, [['hand', true], ['react', '👋'], ['screen']])
})
