export * from 'baileys'
import * as baileys from 'baileys'
import { RateLimiter, backoffDelay, disconnectAction, sleep, withReconnect } from './queue.js'
import * as helpers from './helpers.js'
import * as jidTools from './jid.js'
import * as extras from './extras.js'
import * as advanced from './advanced.js'

export * from './helpers.js'
export * from './jid.js'
export * from './queue.js'
export * from './extras.js'
export * from './advanced.js'
export const baileysVersion = '7.2.4'
export async function loadVoip() {
  return import('baileys-voip')
}
export function create222Socket(options = {}, { rateLimit = {}, lidPnMap = new jidTools.LidPnMap() } = {}) {
  const makeWASocket = baileys.default || baileys.makeWASocket
  const conn = makeWASocket(options)
  const limiter = new RateLimiter(rateLimit)
  conn.rateLimiter = limiter
  conn.lidPnMap = lidPnMap
  conn.sendQueued = (jid, content, opts) => limiter.run(() => conn.sendMessage(jid, content, opts))
  for (const [name, fn] of Object.entries({ ...helpers, ...advanced })) {
    if (typeof fn === 'function' && name.startsWith('send')) {
      conn[name] = (...args) => limiter.run(() => fn(conn, ...args))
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
  conn.ev?.on?.('group-participants.update', update => {
    lidPnMap.learnFromParticipants(update?.participants || [])
  })
  conn.ev?.on?.('groups.update', updates => {
    for (const u of updates || []) lidPnMap.learnFromParticipants(u?.participants || [])
  })
  return conn
}
export default baileys.default ?? baileys
export { baileys, helpers, extras, advanced, jidTools, RateLimiter, backoffDelay, disconnectAction, sleep, withReconnect }
