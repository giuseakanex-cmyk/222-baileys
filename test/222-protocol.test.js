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

test('join offer propria riusa call-id creator e traduce stanze', async () => {
  const sent = []
  let handler = null
  const conn = {
    ws: new EventEmitter(),
    user: { id: '999@s.whatsapp.net' },
    sendNode: async node => { sent.push(node) },
    setCallStanzaHandler: fn => { handler = fn }
  }
  const suite = new CallSuite222(conn, { voiceChatParkMs: 60000 })
  suite.voip = { CallStatus: { Ended: 'ended', Active: 'active' } }
  const call = new EventEmitter()
  Object.assign(call, { id: 'GEN1', status: 'active', hangup: async () => {}, subscribe: () => {} })
  suite.manager = {
    placeGroupCall: async targets => {
      assert.deepEqual(targets, ['111@s.whatsapp.net'])
      await conn.sendNode({ tag: 'call', attrs: {}, content: [{ tag: 'offer', attrs: { 'call-id': 'GEN1', 'call-creator': '999@s.whatsapp.net', 'group-jid': '123@g.us' }, content: [{ tag: 'audio', attrs: {} }, { tag: 'group_info', attrs: {} }] }] })
      return call
    }
  }
  suite.ongoingGroupCalls.set('123@g.us', { groupJid: '123@g.us', callId: 'VC9', creator: '111@s.whatsapp.net', connected: ['111@s.whatsapp.net'], connectedCount: 1, silence: 'vc_wave_all', lightweight: true, lastSeen: Date.now() })
  suite.noteRawCallNode({ attrs: { from: '111@s.whatsapp.net' }, content: [{ tag: 'terminate', attrs: { 'call-id': 'VC9', 'call-creator': '111@s.whatsapp.net', 'group-jid': '123@g.us' }, content: [] }] })
  assert.equal(suite.ongoingGroupCall('123@g.us')?.callId, 'VC9')
  const joined = await suite.joinExistingGroupCall('123@g.us', {})
  assert.equal(joined.nativeMode, 'voice_chat_own_offer_join')
  const offer = sent[0].content[0]
  assert.equal(offer.attrs['call-id'], 'VC9')
  assert.equal(offer.attrs['call-creator'], '111@s.whatsapp.net')
  assert.equal(offer.attrs.lightweight, '1')
  assert.equal(offer.content.find(item => item.tag === 'silence')?.attrs.reason, 'vc_wave')
  await conn.sendNode({ tag: 'call', attrs: {}, content: [{ tag: 'transport', attrs: { 'call-id': 'GEN1', 'call-creator': '999@s.whatsapp.net' }, content: [] }] })
  assert.equal(sent[1].content[0].attrs['call-id'], 'VC9')
  let seen = null
  conn.setCallStanzaHandler(node => { seen = node; return { ack: 'handled' } })
  await handler({ tag: 'call', attrs: {}, content: [{ tag: 'group_update', attrs: { 'call-id': 'VC9', 'call-creator': '111@s.whatsapp.net' }, content: [] }] })
  assert.equal(seen.content[0].attrs['call-id'], 'GEN1')
  assert.equal(seen.content[0].attrs['call-creator'], '999@s.whatsapp.net')
  await suite.stop()
})

test('scoperta chat vocale senza offerta presenza query e identità persistente', async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const file = join(mkdtempSync(join(tmpdir(), 'vc-id-')), 'identity.json')
  const presence = []
  const conn = {
    ws: new EventEmitter(),
    setCallStanzaHandler() {},
    sendPresenceUpdate: async state => { presence.push(state) },
    query: async node => {
      assert.equal(node.attrs.xmlns, 'w:g2')
      return { tag: 'iq', attrs: {}, content: [{ tag: 'group', attrs: {}, content: [{ tag: 'call', attrs: { 'call-id': 'VC7', 'call-creator': '111@s.whatsapp.net', 'group-jid': '123@g.us', lightweight: '1' }, content: [{ tag: 'user', attrs: { jid: '111@s.whatsapp.net', state: 'connected' } }] }] }] }
    }
  }
  const suite = new CallSuite222(conn, { voiceChatParkMs: 60000, voiceChatIdentityFile: file })
  const found = await suite.discoverVoiceChat('123@g.us', 10)
  assert.equal(found.callId, 'VC7')
  assert.ok(presence.includes('available'))
  clearInterval(suite.presenceTimer)
  const restarted = new CallSuite222({ ws: new EventEmitter(), setCallStanzaHandler() {} }, { voiceChatIdentityFile: file })
  assert.equal(restarted.ongoingGroupCall('123@g.us')?.callId, 'VC7')
})
