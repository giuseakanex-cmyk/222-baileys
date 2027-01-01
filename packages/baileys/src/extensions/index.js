import makeWASocket from '@itstheadvanced/baileys/internal/Socket/index.js'
const baileys = { default: makeWASocket, makeWASocket }
import { RateLimiter, backoffDelay, disconnectAction, sleep, withReconnect } from './queue.js'
import * as helpers from './helpers.js'
import * as jidTools from './jid.js'
import * as extras from './extras.js'
import * as advanced from './advanced.js'
import * as toolkit from './toolkit.js'
import * as plus from './plus.js'
import * as frontier from './frontier.js'
import * as next from './next.js'
import * as calls from './calls.js'
import * as protocol from './protocol.js'
import * as fun from './fun.js'
import * as transport from './transport.js'
import * as responses from './responses.js'
import * as signature from './signature.js'

export * from './helpers.js'
export * from './jid.js'
export * from './queue.js'
export * from './extras.js'
export * from './advanced.js'
export * from './toolkit.js'
export * from './plus.js'
export * from './frontier.js'
export * from './next.js'
export * from './calls.js'
export * from './protocol.js'
export * from './fun.js'
export * from './transport.js'
export * from './responses.js'
export * from './signature.js'
export * from './kit.js'
export const baileysVersion = '9.0.0'
export const extensionsVersion = '1.1.0'
export function printBanner(stream = process.stdout) {
  const text = 'advanced, in every function.\nthe real advanced baileys is online!'
  const colors = [31, 33, 32, 36, 34, 35]
  const colored = stream?.isTTY && !process.env.NO_COLOR
    ? [...text].map((ch, i) => ch === ' ' || ch === '\n' ? ch : `\x1b[1;${colors[i % colors.length]}m${ch}\x1b[0m`).join('')
    : text
  stream?.write?.(colored + '\n')
  return text
}

export async function loadVoip() {
  return import('baileys-voip')
}
export function createSocket(options = {}, { rateLimit = {}, lidPnMap = new jidTools.LidPnMap(), banner = true, health = null, telemetry = null, replay = null, groupMetadataCache = null, identity = null } = {}) {
  const conn = makeWASocket(options)
  let bannerShown = false
  if (banner) conn.ev?.on?.('connection.update', update => {
    if (update?.connection === 'open' && !bannerShown) { bannerShown = true; printBanner() }
  })
  const receiptTracker = toolkit.trackMessageReceipts(conn)
  conn.waitForAck = (key, options) => receiptTracker.waitFor(key, options)
  const rawSendMessage = conn.sendMessage.bind(conn)
  conn.sendMessage = (jid, content, opts) => {
    const native = content && typeof content === 'object' && ('ghost' in content || 'hidetag' in content || 'perMember' in content || 'typingMs' in content)
      || opts && ('ghost' in opts || 'hidetag' in opts || 'perMember' in opts || 'typingMs' in opts)
    const sent = native ? plus.sendWithNativeOptions(conn, jid, content, opts || {}, rawSendMessage) : rawSendMessage(jid, content, opts)
    return Promise.resolve(sent).then(result => {
      for (const item of Array.isArray(result) ? result : [result]) receiptTracker.track(item)
      return result
    })
  }
  conn.loadVoip = loadVoip
  const limiter = new RateLimiter(rateLimit)
  conn.rateLimiter = limiter
  conn.lidPnMap = lidPnMap
  conn.sendQueued = (jid, content, opts) => limiter.run(() => conn.sendMessage(jid, content, opts))
  for (const [name, fn] of Object.entries({ ...helpers, ...extras, ...advanced, ...toolkit, ...plus, ...frontier, ...next, ...protocol, ...fun, ...responses })) {
    if (typeof fn === 'function' && name.startsWith('send')) {
      conn[name] = (...args) => limiter.run(() => fn(conn, ...args))
      conn[name].__extension = name
    }
  }
  conn.pairWithCode = (number, code) => advanced.pairWithCode(conn, number, code)
  conn.createPollTracker = options => advanced.createPollTracker(options)
  conn.createEventRsvpTracker = options => advanced.createEventRsvpTracker(options)
  conn.resolveNewsletter = invite => helpers.resolveNewsletter(conn, invite)
  conn.followNewsletter = jid => helpers.followNewsletter(conn, jid)
  conn.unfollowNewsletter = jid => helpers.unfollowNewsletter(conn, jid)
  conn.muteNewsletter = (jid, mute) => helpers.muteNewsletter(conn, jid, mute)
  conn.newsletterInfo = jid => helpers.newsletterInfo(conn, jid)
  conn.reactNewsletter = (jid, id, emoji) => helpers.reactNewsletter(conn, jid, id, emoji)
  conn.store = new toolkit.MemoryStore()
  conn.store.bind(conn.ev)
  conn.scheduler = new toolkit.Scheduler()
  conn.autoReply = new toolkit.AutoReply(conn)
  conn.antiDelete = new toolkit.AntiDelete(conn)
  conn.healthCheck = options => toolkit.healthCheck(conn, options)
  conn.checkNum = (number, options) => toolkit.checkNum(conn, number, options)
  conn.checknum = conn.checkNum
  conn.checkBan = conn.checkNum
  conn.checkBanStatus = conn.checkNum
  conn.checkWA = conn.checkNum
  conn.numcheck = conn.checkNum
  conn.CheckNum = conn.checkNum
  conn.contactIntegrity = conn.checkNum
  conn.contactIntegrityQuery = conn.checkNum
  conn.checkContactIntegrity = conn.checkNum
  conn.checkUsername = (username, options) => toolkit.checkUsernameAvailability(conn, username, options)
  conn.usernameAvailability = conn.checkUsername
  conn.reserveUsername = (username, options) => toolkit.reserveUsername(conn, username, options)
  conn.reactSticker = (jid, options) => next.reactSticker(conn, jid, options)
  conn.removeReactSticker = (jid, key) => next.removeReactSticker(conn, jid, key)
  conn.pinMessage = (jid, key, options) => next.pinMessage(conn, jid, key, options)
  conn.unpinMessage = (jid, key) => next.unpinMessage(conn, jid, key)
  conn.markChatRead = (jid, lastMessages) => next.markChatRead(conn, jid, lastMessages)
  conn.markChatUnread = (jid, lastMessages) => next.markChatUnread(conn, jid, lastMessages)
  conn.clearChat = (jid, options) => next.clearChat(conn, jid, options)
  conn.deleteChat = (jid, lastMessages) => next.deleteChat(conn, jid, lastMessages)
  conn.deleteMessageForMe = (jid, key, options) => next.deleteMessageForMe(conn, jid, key, options)
  conn.starMessages = (jid, keys, star) => next.starMessages(conn, jid, keys, star)
  conn.forwardMessages = (jid, messages, options) => next.forwardMessages(conn, jid, messages, options)
  conn.waitForConnection = options => frontier.waitForConnection(conn, options)
  conn.pingConnection = options => frontier.pingConnection(conn, options)
  conn.scheduleMessage = (jid, content, when, options) => toolkit.scheduleMessage(conn, conn.scheduler, jid, content, when, options)
  conn.scheduleCall = (when, options) => toolkit.scheduleCall(conn, conn.scheduler, when, options)
  conn.callSuite = options => calls.getCallSuite(conn, options)
  conn.protocolSuite = Object.fromEntries(Object.entries(protocol).filter(([name]) => name !== 'detectGroupStatusMessage').map(([name, fn]) => [name, (...args) => fn(conn, ...args)]))
  conn.groupProtocolState = jid => protocol.groupProtocolState(conn, jid)
  conn.listGroupJoinRequests = jid => protocol.listGroupJoinRequests(conn, jid)
  conn.fetchGroupAdminReports = jid => protocol.fetchGroupAdminReports(conn, jid)
  conn.protocolCapabilities = () => protocol.protocolCapabilities(conn)
  conn.funSuite = Object.fromEntries(Object.entries(fun).map(([name, fn]) => [name, (...args) => fn(conn, ...args)]))
  conn.funCapabilities = () => fun.funCapabilities(conn)
  conn.createHistoryChunkTracker = options => transport.createHistoryChunkTracker(options)
  conn.targetedRelayCapabilities = () => transport.targetedRelayCapabilities(conn)
  conn.decodeResponse = (message, options) => responses.decodeResponse(message, options)
  conn.getPollResultSnapshot = (input, options) => responses.getPollResultSnapshot(input, { lidPnMap, ...options })
  conn.channels = plus.channelTools(conn)
  conn.memberLabels = new plus.MemberLabelStore()
  conn.setMemberLabel = (groupJid, userJid, label) => plus.setMemberLabel(conn, groupJid, userJid, label)
  conn.removeMemberLabel = (groupJid, userJid) => plus.removeMemberLabel(conn, groupJid, userJid)
  conn.getMemberLabel = (groupJid, userJid) => plus.getMemberLabel(conn, groupJid, userJid)
  conn.listMemberLabels = groupJid => plus.listMemberLabels(conn, groupJid)
  conn.ev?.on?.('group-participants.update', update => {
    lidPnMap.learnFromParticipants(update?.participants || [])
  })
  if (health || telemetry) {
    conn.healthMonitor = signature.createHealthMonitor(conn, { ...(health === true ? {} : health || {}), onTelemetry: telemetry || health?.onTelemetry || null })
    conn.healthScore = () => conn.healthMonitor.snapshot()
  }
  if (replay) {
    conn.replayRecorder = signature.createReplayRecorder(replay === true ? {} : replay)
    conn.replayRecorder.bind(conn.ev, replay?.events)
  }
  if (groupMetadataCache) {
    conn.groupMetadataCache = signature.createGroupMetadataCache(conn, groupMetadataCache === true ? {} : groupMetadataCache)
    conn.groupMetadataCached = (jid, opts) => conn.groupMetadataCache.get(jid, opts)
  }
  if (identity) conn.identityRegistry = new signature.IdentityRegistry(identity === true ? {} : identity)
  conn.ev?.on?.('groups.update', updates => {
    for (const u of updates || []) lidPnMap.learnFromParticipants(u?.participants || [])
  })
  return conn
}
export default baileys.default ?? baileys
export { baileys, helpers, extras, advanced, toolkit, plus, frontier, next, calls, protocol, fun, transport, responses, signature, jidTools, RateLimiter, backoffDelay, disconnectAction, sleep, withReconnect }
