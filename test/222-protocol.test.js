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

test('chat vocale parcheggiata prima scadenza offerta e claim musica', async () => {
  const suite = new CallSuite222({ setCallStanzaHandler() {}, ws: new EventEmitter() }, { voiceChatParkMs: 60000, voiceChatAcceptDelayMs: 10 })
  suite.voip = { CallStatus: { Ended: 'ended' } }
  const call = new EventEmitter()
  Object.assign(call, { status: 'active', hangup: async () => {}, subscribe: () => {} })
  let accepted = 0
  const order = []
  suite.manager = { engine: {
    preacceptGroupInvite: async id => order.push(['preaccept', id]),
    acceptGroupInvite: async id => order.push(['accept-invite', id])
  } }
  const offer = {
    id: 'VC1',
    isGroup: true,
    groupJid: '123@g.us',
    caller: '111@s.whatsapp.net',
    participants: [{ jid: '111@s.whatsapp.net', state: 'connected' }],
    accept: async () => { accepted++; order.push(['accept-media', 'VC1']); return call }
  }
  suite.noteRawCallNode({
    attrs: { from: '111@s.whatsapp.net' },
    content: [{
      tag: 'offer',
      attrs: { 'group-jid': '123@g.us', 'call-id': 'VC1', 'call-creator': '111@s.whatsapp.net', lightweight: '1' },
      content: [{ tag: 'silence', attrs: { reason: 'vc_wave_all' } }]
    }]
  })
  await suite.handleIncoming(offer)
  await new Promise(resolve => setTimeout(resolve, 450))
  assert.equal(accepted, 1)
  assert.deepEqual(order, [['preaccept', 'VC1'], ['accept-invite', 'VC1'], ['accept-media', 'VC1']])
  assert.equal(suite.parkedVoiceChat('123@g.us')?.call, call)
  const joined = await suite.joinExistingGroupCall('123@g.us', {})
  assert.equal(joined.call, call)
  assert.equal(joined.nativeMode, 'voice_chat_park_claim')
  assert.equal(suite.parkedVoiceChat('123@g.us'), null)
  await suite.stop()
  suite.ongoingGroupCalls.set('123@g.us', { groupJid: '123@g.us', callId: 'VC2', lastSeen: Date.now() })
  suite.pendingOffers.set('VC2', { offer, at: Date.now() })
  suite.noteRawCallNode({
    attrs: { from: '111@s.whatsapp.net' },
    content: [{ tag: 'terminate', attrs: { 'call-id': 'VC2', 'call-creator': '111@s.whatsapp.net', reason: 'ended' }, content: [{ tag: 'call_summary', attrs: {} }] }]
  })
  assert.equal(suite.ongoingGroupCall('123@g.us'), null)
  assert.equal(suite.pendingOffers.has('VC2'), false)
})

test('parcheggio chat vocale riprova se accept fallisce senza perdere offerta', async () => {
  const suite = new CallSuite222({ setCallStanzaHandler() {}, ws: new EventEmitter() }, { voiceChatParkMs: 60000, voiceChatAcceptDelayMs: 10 })
  suite.voip = { CallStatus: { Ended: 'ended' } }
  const call = new EventEmitter()
  Object.assign(call, { status: 'active', hangup: async () => {}, subscribe: () => {} })
  let accepted = 0
  const offer = {
    id: 'VC3',
    isGroup: true,
    groupJid: '123@g.us',
    caller: '111@s.whatsapp.net',
    participants: [{ jid: '111@s.whatsapp.net', state: 'connected' }],
    accept: async () => { accepted++; if (accepted === 1) throw new Error('transitorio'); return call }
  }
  suite.noteRawCallNode({
    attrs: { from: '111@s.whatsapp.net' },
    content: [{
      tag: 'offer',
      attrs: { 'group-jid': '123@g.us', 'call-id': 'VC3', 'call-creator': '111@s.whatsapp.net', lightweight: '1' },
      content: [{ tag: 'silence', attrs: { reason: 'vc_wave_all' } }]
    }]
  })
  await suite.handleIncoming(offer)
  await new Promise(resolve => setTimeout(resolve, 1400))
  assert.equal(accepted, 2)
  assert.equal(suite.parkedVoiceChat('123@g.us')?.call, call)
  await suite.stop()
})
