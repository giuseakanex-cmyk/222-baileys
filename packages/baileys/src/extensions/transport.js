import { isGroup, isLid, isNewsletter, isPn, normalizeJid } from './jid.js'

const need = (conn, name) => {
  if (typeof conn?.[name] !== 'function') throw new Error(`@itstheadvanced/baileys: socket senza ${name}`)
  return conn[name].bind(conn)
}
const finiteOrNull = value => {
  const number = Number(value)
  return value === null || value === undefined || value === '' || !Number.isFinite(number) ? null : number
}
const messageKeyId = message => message?.key?.id ? `${message.key.remoteJid || ''}:${message.key.id}` : ''
export function historyChunkKey(chunk = {}) {
  const syncType = finiteOrNull(chunk.syncType)
  const chunkOrder = finiteOrNull(chunk.chunkOrder)
  const session = String(chunk.peerDataRequestSessionId || '').trim()
  if (chunkOrder !== null) return `history:${syncType ?? 'unknown'}:${session || 'default'}:${chunkOrder}`
  const messages = Array.isArray(chunk.messages) ? chunk.messages : []
  const first = messageKeyId(messages[0])
  const last = messageKeyId(messages[messages.length - 1])
  if (!first && !last) return null
  return `history:${syncType ?? 'unknown'}:${session || 'default'}:fp:${messages.length}:${first}:${last}`
}
const syncKeyOf = chunk => `history:${finiteOrNull(chunk?.syncType) ?? 'unknown'}:${String(chunk?.peerDataRequestSessionId || '').trim() || 'default'}`
export class HistoryChunkTracker {
  constructor({ maxChunks = 512, maxRetries = 2 } = {}) {
    this.maxChunks = Math.max(16, Math.min(10000, Math.floor(Number(maxChunks) || 512)))
    this.maxRetries = Math.max(0, Math.min(10, Math.floor(Number(maxRetries) || 0)))
    this.chunks = new Map()
    this.syncs = new Map()
  }
  syncState(chunk) {
    const key = syncKeyOf(chunk)
    if (!this.syncs.has(key)) {
      this.syncs.set(key, { key, syncType: finiteOrNull(chunk?.syncType), session: String(chunk?.peerDataRequestSessionId || '').trim(), orders: new Set(), duplicates: 0, failures: 0, progress: null, isLatest: false, lastChunkOrder: null, updatedAt: null })
    }
    return this.syncs.get(key)
  }
  observe(chunk = {}) {
    const key = historyChunkKey(chunk)
    const state = this.syncState(chunk)
    const chunkOrder = finiteOrNull(chunk.chunkOrder)
    const progress = finiteOrNull(chunk.progress)
    if (progress !== null) state.progress = state.progress === null ? progress : Math.max(state.progress, progress)
    if (chunk.isLatest) state.isLatest = true
    if (chunkOrder !== null) {
      state.lastChunkOrder = chunkOrder
      state.orders.add(chunkOrder)
    }
    state.updatedAt = Date.now()
    if (!key) return { key: null, duplicate: false, tracked: false, state: this.snapshot(chunk) }
    const existing = this.chunks.get(key)
    if (existing?.status === 'done') {
      state.duplicates++
      return { key, duplicate: true, tracked: true, attempts: existing.attempts, state: this.snapshot(chunk) }
    }
    if (!existing) {
      this.chunks.set(key, { key, status: 'seen', attempts: 0, failures: 0, firstSeenAt: Date.now(), lastSeenAt: Date.now() })
      while (this.chunks.size > this.maxChunks) this.chunks.delete(this.chunks.keys().next().value)
    } else {
      existing.lastSeenAt = Date.now()
      if (existing.status === 'seen') state.duplicates++
    }
    return { key, duplicate: Boolean(existing && existing.status === 'seen'), tracked: true, attempts: this.chunks.get(key)?.attempts || 0, state: this.snapshot(chunk) }
  }
  recordSuccess(chunkOrKey) {
    const key = typeof chunkOrKey === 'string' ? chunkOrKey : historyChunkKey(chunkOrKey || {})
    if (!key) return false
    const entry = this.chunks.get(key) || { key, attempts: 0, failures: 0, firstSeenAt: Date.now() }
    entry.status = 'done'
    entry.lastSeenAt = Date.now()
    this.chunks.set(key, entry)
    return true
  }
  recordFailure(chunkOrKey, error = null) {
    const key = typeof chunkOrKey === 'string' ? chunkOrKey : historyChunkKey(chunkOrKey || {})
    if (!key) return { key: null, failures: 0, retry: false }
    const entry = this.chunks.get(key) || { key, status: 'seen', attempts: 0, failures: 0, firstSeenAt: Date.now() }
    entry.status = 'failed'
    entry.attempts++
    entry.failures++
    entry.lastError = error?.message ? String(error.message).slice(0, 200) : error ? String(error).slice(0, 200) : null
    entry.lastSeenAt = Date.now()
    this.chunks.set(key, entry)
    if (typeof chunkOrKey === 'object' && chunkOrKey) this.syncState(chunkOrKey).failures++
    return { key, failures: entry.failures, retry: entry.failures <= this.maxRetries }
  }
  shouldRetry(chunkOrKey) {
    const key = typeof chunkOrKey === 'string' ? chunkOrKey : historyChunkKey(chunkOrKey || {})
    if (!key) return false
    const entry = this.chunks.get(key)
    return Boolean(entry && entry.status === 'failed' && entry.failures <= this.maxRetries)
  }
  missingOrders(chunk = {}) {
    const orders = [...this.syncState(chunk).orders].sort((a, b) => a - b)
    if (orders.length < 2) return []
    const seen = new Set(orders)
    const missing = []
    let order = orders[0]
    while (order <= orders[orders.length - 1] && missing.length < 1000) {
      if (!seen.has(order)) missing.push(order)
      order++
    }
    return missing
  }
  snapshot(chunk = null) {
    const states = chunk ? [this.syncState(chunk)] : [...this.syncs.values()]
    const view = states.map(state => ({
      key: state.key,
      syncType: state.syncType,
      orders: [...state.orders].sort((a, b) => a - b),
      missingOrders: this.missingOrders({ syncType: state.syncType, peerDataRequestSessionId: state.session }),
      duplicates: state.duplicates,
      failures: state.failures,
      progress: state.progress,
      isLatest: state.isLatest,
      lastChunkOrder: state.lastChunkOrder,
      complete: state.progress !== null && state.progress >= 100,
      updatedAt: state.updatedAt
    }))
    return chunk ? view[0] : { syncs: view, trackedChunks: this.chunks.size, doneChunks: [...this.chunks.values()].filter(entry => entry.status === 'done').length }
  }
  bind(ev, handler, { skipDuplicates = true } = {}) {
    if (typeof ev?.on !== 'function') throw new Error('HistoryChunkTracker.bind: eventi mancanti')
    if (typeof handler !== 'function') throw new Error('HistoryChunkTracker.bind: handler mancante')
    const onChunk = async chunk => {
      const observed = this.observe(chunk)
      if (skipDuplicates && observed.duplicate) return
      try {
        await handler(chunk, observed)
        this.recordSuccess(observed.key || chunk)
      } catch (error) {
        this.recordFailure(chunk, error)
        throw error
      }
    }
    ev.on('messaging-history.set', onChunk)
    return () => ev.off?.('messaging-history.set', onChunk)
  }
  reset() {
    this.chunks.clear()
    this.syncs.clear()
    return this
  }
}
export const createHistoryChunkTracker = options => new HistoryChunkTracker(options)
export const TARGETED_RELAY_POLICY = Object.freeze({
  participant: true,
  isSecret: false,
  protected: false,
  me: false,
  reason: 'participant is the only targeted relay flag exposed by the socket relay options, secret or protected group relay would hide delivery from other members and is not a verified WhatsApp Web shape here'
})
export function targetedRelayCapabilities(conn = null) {
  return { ...TARGETED_RELAY_POLICY, relayMessage: !conn || typeof conn.relayMessage === 'function' }
}
export function buildTargetedRelayOptions(jid, { participant = null, count = 1, messageId = null, isSecret = false, protected: isProtected = false, me = false, additionalNodes = null, additionalAttributes = null } = {}) {
  if (isSecret || isProtected || me) throw new Error('buildTargetedRelayOptions: isSecret/protected/me non supportati, relay mirato segreto non verificato e a rischio privacy nei gruppi')
  const target = normalizeJid(jid)
  if (!target) throw new Error('buildTargetedRelayOptions: jid mancante')
  const options = {}
  if (messageId) options.messageId = String(messageId)
  if (participant) {
    const user = normalizeJid(participant?.jid || participant?.id || participant)
    if (!user || (!isPn(user) && !isLid(user))) throw new Error('buildTargetedRelayOptions: participant deve essere un JID utente PN o LID')
    if (isNewsletter(target)) throw new Error('buildTargetedRelayOptions: participant non valido per i canali')
    if (!isGroup(target) && user !== target) throw new Error('buildTargetedRelayOptions: fuori dai gruppi participant deve coincidere con il destinatario')
    options.participant = { jid: user, count: Math.max(1, Math.min(10, Math.floor(Number(participant?.count ?? count) || 1))) }
  }
  if (additionalNodes) options.additionalNodes = additionalNodes
  if (additionalAttributes) options.additionalAttributes = additionalAttributes
  return options
}
export async function relayTargeted(conn, jid, message, options = {}) {
  if (!message || typeof message !== 'object') throw new Error('relayTargeted: messaggio mancante')
  return need(conn, 'relayMessage')(normalizeJid(jid), message, buildTargetedRelayOptions(jid, options))
}
const wrapperNames = ['botForwardedMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'ephemeralMessage', 'documentWithCaptionMessage', 'deviceSentMessage', 'editedMessage', 'groupStatusMessageV2', 'groupStatusMessage']
export function inspectMessageWrapper(value = {}) {
  let content = value?.message || value
  const wrappers = []
  let depth = 0
  while (depth < 8 && content && typeof content === 'object') {
    const name = wrapperNames.find(wrapper => content[wrapper]?.message)
    if (!name) break
    wrappers.push(name)
    content = content[name].message
    depth++
  }
  return {
    wrappers,
    botForwarded: wrappers.includes('botForwardedMessage'),
    viewOnce: wrappers.some(wrapper => wrapper.startsWith('viewOnceMessage')),
    ephemeral: wrappers.includes('ephemeralMessage'),
    innerTypes: content && typeof content === 'object' ? Object.keys(content) : []
  }
}
export const WRAPPER_POLICY = Object.freeze({
  viewOnceAutoWrap: false,
  botForwarded: 'rich-response-only',
  reason: 'botForwardedMessage is kept for AI Rich payloads that already render with it, viewOnce wrapping is never added by default to menus, rich menus or commerce CTAs'
})
export function validateOutgoingWrapper(content, { allowViewOnce = false, allowBotForwarded = true } = {}) {
  const inspection = inspectMessageWrapper(content)
  if (inspection.viewOnce && !allowViewOnce) throw new Error('validateOutgoingWrapper: wrapper viewOnce presente ma non consentito per questo invio')
  if (inspection.botForwarded && !allowBotForwarded) throw new Error('validateOutgoingWrapper: wrapper botForwarded presente ma non consentito per questo invio')
  return inspection
}
export function botForwardedWrapper(content, { force = false } = {}) {
  if (!content || typeof content !== 'object') throw new Error('botForwardedWrapper: contenuto mancante')
  if (content.botForwardedMessage?.message) return content
  if (!force && !content.richResponseMessage) throw new Error('botForwardedWrapper: usato solo per richResponseMessage, passa force solo con payload verificato')
  validateOutgoingWrapper(content)
  return { botForwardedMessage: { message: content } }
}
