import { proto } from 'protococktail'
import { BufferJSON } from '@itstheadvanced/baileys/internal/Utils/generics.js'
import { generateWAMessageFromContent } from '@itstheadvanced/baileys/internal/Utils/messages.js'
import { initAuthCreds } from '@itstheadvanced/baileys/internal/Utils/auth-utils.js'
import { normalizeUsername, validateUsername } from '@itstheadvanced/baileys/internal/Utils/username.js'
import { normalizeJid } from './jid.js'
import { messageText } from './helpers.js'

const need = (conn, name) => {
  if (typeof conn?.[name] !== 'function') throw new Error(`@itstheadvanced/baileys: socket senza ${name}`)
  return conn[name].bind(conn)
}
const firstMethod = (conn, names) => {
  for (const name of names) if (typeof conn?.[name] === 'function') return conn[name].bind(conn)
  throw new Error(`@itstheadvanced/baileys: socket senza ${names.join('/')}`)
}
async function relay(conn, jid, content, { quoted = null, additionalNodes = null } = {}) {
  const msg = generateWAMessageFromContent(jid, content, { quoted, userJid: conn.user?.id })
  await need(conn, 'relayMessage')(jid, msg.message, { messageId: msg.key.id, ...(additionalNodes ? { additionalNodes } : {}) })
  return msg
}
export const extractText = messageText
export class TTLCache {
  constructor({ ttlMs = 60000, max = 1000 } = {}) {
    this.ttlMs = ttlMs
    this.max = max
    this.map = new Map()
  }
  set(key, value, ttlMs = this.ttlMs) {
    this.map.delete(key)
    this.map.set(key, { value, expires: Date.now() + ttlMs })
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value)
    return value
  }
  get(key) {
    const item = this.map.get(key)
    if (!item) return undefined
    if (item.expires <= Date.now()) {
      this.map.delete(key)
      return undefined
    }
    return item.value
  }
  has(key) {
    return this.get(key) !== undefined
  }
  delete(key) {
    return this.map.delete(key)
  }
  clear() {
    this.map.clear()
  }
  prune() {
    const now = Date.now()
    for (const [key, item] of this.map) if (item.expires <= now) this.map.delete(key)
    return this.map.size
  }
  get size() {
    return this.prune()
  }
}
export const createTTLCache = options => new TTLCache(options)
export class Mutex {
  constructor() {
    this.tail = Promise.resolve()
    this.locked = false
  }
  run(fn) {
    const task = this.tail.then(async () => {
      this.locked = true
      try {
        return await fn()
      } finally {
        this.locked = false
      }
    })
    this.tail = task.catch(() => {})
    return task
  }
  async acquire() {
    let release
    const held = new Promise(resolve => {
      release = resolve
    })
    const previous = this.tail
    this.tail = previous.then(() => held)
    await previous
    this.locked = true
    return () => {
      this.locked = false
      release()
    }
  }
}
export const createMutex = () => new Mutex()
export class TaskQueue {
  constructor({ concurrency = 1 } = {}) {
    this.concurrency = Math.max(1, concurrency)
    this.active = 0
    this.pending = []
    this.completed = 0
    this.failed = 0
  }
  add(fn, { priority = 0 } = {}) {
    return new Promise((resolve, reject) => {
      this.pending.push({ fn, priority, resolve, reject, queuedAt: Date.now() })
      this.pending.sort((a, b) => b.priority - a.priority || a.queuedAt - b.queuedAt)
      this.pump()
    })
  }
  pump() {
    while (this.active < this.concurrency && this.pending.length) {
      const job = this.pending.shift()
      this.active++
      Promise.resolve().then(job.fn).then(value => {
        this.completed++
        job.resolve(value)
      }, error => {
        this.failed++
        job.reject(error)
      }).finally(() => {
        this.active--
        this.pump()
      })
    }
  }
  async onIdle() {
    while (this.active || this.pending.length) await new Promise(resolve => setTimeout(resolve, 5))
  }
  stats() {
    return { active: this.active, pending: this.pending.length, completed: this.completed, failed: this.failed, concurrency: this.concurrency }
  }
}
export const createTaskQueue = options => new TaskQueue(options)

const receiptRanks = { pending: 0, server: 1, delivered: 2, read: 3, played: 4 }
const receiptNames = ['pending', 'server', 'delivered', 'read', 'played']
const receiptStatus = value => {
  if (typeof value === 'number') return receiptNames[Math.max(0, Math.min(4, value - 1))] || 'pending'
  const name = String(value || '').toLowerCase().replace(/[\s-]/g, '_')
  if (name === 'server_ack' || name === 'ack' || name === 'sent') return 'server'
  if (name === 'delivery_ack' || name === 'delivery') return 'delivered'
  return receiptRanks[name] === undefined ? null : name
}
const receiptKey = value => {
  const key = value?.key || value
  if (!key?.id) return null
  return { id: String(key.id), remoteJid: key.remoteJid || '', participant: key.participant || '', fromMe: Boolean(key.fromMe) }
}
const receiptId = key => `${key.remoteJid}|${key.id}`
export class ReceiptTracker {
  constructor({ max = 1000, ttlMs = 86400000 } = {}) {
    this.max = Math.max(1, max)
    this.ttlMs = Math.max(1000, ttlMs)
    this.entries = new Map()
    this.waiters = new Map()
    this.bound = new WeakSet()
    this.totalTracked = 0
    this.totalReceipts = 0
    this.totalTimeouts = 0
  }
  bind(ev) {
    if (!ev?.on || this.bound.has(ev)) return this
    this.bound.add(ev)
    ev.on('message-receipt.update', updates => {
      for (const update of updates || []) {
        const receipt = update?.receipt || {}
        const status = receipt.playedTimestamp ? 'played' : receipt.readTimestamp ? 'read' : receipt.receiptTimestamp ? 'delivered' : null
        if (status) this.update(update.key, status, receipt)
      }
    })
    ev.on('messages.update', updates => {
      for (const update of updates || []) {
        const status = receiptStatus(update?.update?.status)
        if (status && status !== 'pending') this.update(update.key, status)
      }
    })
    return this
  }
  track(value, { label = '' } = {}) {
    const key = receiptKey(value)
    if (!key) return null
    this.prune()
    const id = receiptId(key)
    let entry = this.entries.get(id)
    if (!entry) {
      entry = { key, label: String(label || '').slice(0, 80), status: 'pending', trackedAt: Date.now(), updatedAt: Date.now(), receipts: 0, users: new Set() }
      this.entries.set(id, entry)
      this.totalTracked++
      while (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value)
    } else if (label && !entry.label) entry.label = String(label).slice(0, 80)
    return this.snapshot(entry)
  }
  update(value, statusValue, receipt = {}) {
    const key = receiptKey(value)
    const status = receiptStatus(statusValue)
    if (!key || !status) return null
    const id = receiptId(key)
    if (!this.entries.has(id)) this.track(key)
    const entry = this.entries.get(id)
    if (!entry) return null
    this.totalReceipts++
    entry.receipts++
    entry.updatedAt = Date.now()
    if (receipt?.userJid) entry.users.add(String(receipt.userJid))
    if (receiptRanks[status] > receiptRanks[entry.status]) entry.status = status
    const snapshot = this.snapshot(entry)
    const waiters = this.waiters.get(id) || []
    this.waiters.set(id, waiters.filter(waiter => {
      if (receiptRanks[entry.status] < waiter.rank) return true
      clearTimeout(waiter.timer)
      waiter.resolve({ ...snapshot, timedOut: false })
      return false
    }))
    if (!this.waiters.get(id)?.length) this.waiters.delete(id)
    return snapshot
  }
  get(value) {
    const key = receiptKey(value)
    const entry = key && this.entries.get(receiptId(key))
    return entry ? this.snapshot(entry) : null
  }
  waitFor(value, { status = 'delivered', timeoutMs = 30000 } = {}) {
    const key = receiptKey(value)
    const wanted = receiptStatus(status)
    if (!key) return Promise.reject(new Error('chiave messaggio mancante'))
    if (!wanted) return Promise.reject(new Error(`stato receipt non valido: ${status}`))
    const current = this.track(key)
    if (receiptRanks[current.status] >= receiptRanks[wanted]) return Promise.resolve({ ...current, timedOut: false })
    const id = receiptId(key)
    return new Promise(resolve => {
      const waiter = { rank: receiptRanks[wanted], resolve, timer: null }
      waiter.timer = setTimeout(() => {
        this.totalTimeouts++
        const list = (this.waiters.get(id) || []).filter(item => item !== waiter)
        if (list.length) this.waiters.set(id, list)
        else this.waiters.delete(id)
        resolve({ ...(this.get(key) || current), timedOut: true })
      }, Math.max(0, timeoutMs))
      waiter.timer.unref?.()
      this.waiters.set(id, [...(this.waiters.get(id) || []), waiter])
    })
  }
  snapshot(entry) {
    return { key: { ...entry.key }, label: entry.label, status: entry.status, trackedAt: entry.trackedAt, updatedAt: entry.updatedAt, receipts: entry.receipts, users: entry.users.size }
  }
  prune() {
    const cutoff = Date.now() - this.ttlMs
    for (const [id, entry] of this.entries) if (entry.updatedAt < cutoff) this.entries.delete(id)
    return this.entries.size
  }
  stats() {
    this.prune()
    const counts = { pending: 0, server: 0, delivered: 0, read: 0, played: 0 }
    for (const entry of this.entries.values()) counts[entry.status]++
    return { tracked: this.entries.size, totalTracked: this.totalTracked, receipts: this.totalReceipts, timeouts: this.totalTimeouts, waiting: [...this.waiters.values()].reduce((total, list) => total + list.length, 0), ...counts }
  }
  clear() {
    this.entries.clear()
    for (const list of this.waiters.values()) for (const waiter of list) clearTimeout(waiter.timer)
    this.waiters.clear()
  }
}
export const createReceiptTracker = options => new ReceiptTracker(options)
export function trackMessageReceipts(conn, options = {}) {
  if (conn?.receiptTracker instanceof ReceiptTracker) return conn.receiptTracker.bind(conn.ev)
  const tracker = new ReceiptTracker(options).bind(conn?.ev)
  if (conn) conn.receiptTracker = tracker
  return tracker
}
export function waitForAck(conn, key, options = {}) {
  return trackMessageReceipts(conn).waitFor(key, options)
}
export class MemoryStore {
  constructor({ maxMessagesPerChat = 500 } = {}) {
    this.maxMessagesPerChat = maxMessagesPerChat
    this.chats = new Map()
    this.contacts = new Map()
    this.messages = new Map()
    this.groups = new Map()
  }
  bind(ev) {
    ev?.on?.('chats.upsert', chats => chats?.forEach(chat => this.chats.set(chat.id, { ...this.chats.get(chat.id), ...chat })))
    ev?.on?.('chats.update', chats => chats?.forEach(chat => this.chats.set(chat.id, { ...this.chats.get(chat.id), ...chat })))
    ev?.on?.('contacts.upsert', contacts => contacts?.forEach(contact => this.contacts.set(contact.id, { ...this.contacts.get(contact.id), ...contact })))
    ev?.on?.('contacts.update', contacts => contacts?.forEach(contact => this.contacts.set(contact.id, { ...this.contacts.get(contact.id), ...contact })))
    ev?.on?.('groups.upsert', groups => groups?.forEach(group => this.groups.set(group.id, group)))
    ev?.on?.('groups.update', groups => groups?.forEach(group => this.groups.set(group.id, { ...this.groups.get(group.id), ...group })))
    ev?.on?.('messages.upsert', ({ messages } = {}) => messages?.forEach(message => this.addMessage(message)))
    ev?.on?.('messages.update', updates => updates?.forEach(({ key, update }) => {
      const list = this.messages.get(key.remoteJid) || []
      const found = list.find(message => message.key?.id === key.id)
      if (found) Object.assign(found, update)
    }))
    return this
  }
  addMessage(message) {
    const jid = message?.key?.remoteJid
    if (!jid) return message
    const list = this.messages.get(jid) || []
    const index = list.findIndex(item => item.key?.id === message.key.id)
    if (index >= 0) list[index] = message
    else list.push(message)
    list.sort((a, b) => Number(a.messageTimestamp || 0) - Number(b.messageTimestamp || 0))
    this.messages.set(jid, list.slice(-this.maxMessagesPerChat))
    if (!this.chats.has(jid)) this.chats.set(jid, { id: jid })
    return message
  }
  history(jid, { limit = 50, before = null } = {}) {
    let list = [...(this.messages.get(jid) || [])]
    if (before) list = list.filter(message => Number(message.messageTimestamp || 0) < Number(before))
    return list.slice(-Math.max(0, limit))
  }
  lastMessage(jid) {
    return this.history(jid, { limit: 1 })[0] || null
  }
  oldestMessage(jid) {
    return this.messages.get(jid)?.[0] || null
  }
  search(text, { jid = null, limit = 50 } = {}) {
    const needle = String(text).toLowerCase()
    const lists = jid ? [this.messages.get(jid) || []] : [...this.messages.values()]
    return lists.flat().filter(message => extractText(message).toLowerCase().includes(needle)).slice(-limit)
  }
  chat(jid) {
    return this.chats.get(jid) || null
  }
  contact(jid) {
    return this.contacts.get(normalizeJid(jid)) || this.contacts.get(jid) || null
  }
  toJSON() {
    return {
      chats: [...this.chats.values()],
      contacts: [...this.contacts.values()],
      groups: [...this.groups.values()],
      messages: Object.fromEntries(this.messages)
    }
  }
  fromJSON(data = {}) {
    this.chats = new Map((data.chats || []).map(chat => [chat.id, chat]))
    this.contacts = new Map((data.contacts || []).map(contact => [contact.id, contact]))
    this.groups = new Map((data.groups || []).map(group => [group.id, group]))
    this.messages = new Map(Object.entries(data.messages || {}))
    return this
  }
  prune(maxAgeMs) {
    const cutoff = Date.now() / 1000 - maxAgeMs / 1000
    let removed = 0
    for (const [jid, list] of this.messages) {
      const kept = list.filter(message => Number(message.messageTimestamp || 0) >= cutoff)
      removed += list.length - kept.length
      this.messages.set(jid, kept)
    }
    return removed
  }
}
export const createMemoryStore = options => new MemoryStore(options)
export const makeInMemoryStore = createMemoryStore
export class AutoReply {
  constructor(conn, { cooldownMs = 5000, ignoreFromMe = true, groups = true, privateChats = true } = {}) {
    this.conn = conn
    this.cooldownMs = cooldownMs
    this.ignoreFromMe = ignoreFromMe
    this.groups = groups
    this.privateChats = privateChats
    this.rules = []
    this.lastReply = new Map()
  }
  add(pattern, reply, { id = null, exact = false } = {}) {
    const rule = { id: id || `rule-${this.rules.length + 1}`, pattern, reply, exact }
    this.rules.push(rule)
    return rule.id
  }
  remove(id) {
    const before = this.rules.length
    this.rules = this.rules.filter(rule => rule.id !== id)
    return this.rules.length !== before
  }
  matches(rule, text) {
    if (rule.pattern instanceof RegExp) return rule.pattern.test(text)
    if (typeof rule.pattern === 'function') return rule.pattern(text)
    return rule.exact ? text.toLowerCase() === String(rule.pattern).toLowerCase() : text.toLowerCase().includes(String(rule.pattern).toLowerCase())
  }
  async handle(message) {
    const jid = message?.key?.remoteJid
    if (!jid || jid === 'status@broadcast') return null
    if (this.ignoreFromMe && message.key.fromMe) return null
    if (jid.endsWith('@g.us') ? !this.groups : !this.privateChats) return null
    const text = extractText(message).trim()
    if (!text) return null
    for (const rule of this.rules) {
      if (!this.matches(rule, text)) continue
      const key = `${jid}:${rule.id}`
      if (Date.now() - (this.lastReply.get(key) || 0) < this.cooldownMs) return null
      const content = typeof rule.reply === 'function' ? await rule.reply({ message, text, jid, rule }) : rule.reply
      if (!content) return null
      this.lastReply.set(key, Date.now())
      const payload = typeof content === 'string' ? { text: content } : content
      return need(this.conn, 'sendMessage')(jid, payload, { quoted: message })
    }
    return null
  }
  bind(ev = this.conn.ev) {
    ev?.on?.('messages.upsert', async ({ messages, type } = {}) => {
      if (type && type !== 'notify') return
      for (const message of messages || []) await this.handle(message).catch(() => {})
    })
    return this
  }
}
export const createAutoReply = (conn, options) => new AutoReply(conn, options)
export class Scheduler {
  constructor() {
    this.jobs = new Map()
    this.sequence = 0
  }
  schedule(fn, when, { id = null } = {}) {
    const at = when instanceof Date ? when.getTime() : typeof when === 'number' && when > 1e12 ? when : Date.now() + Number(when)
    const jobId = id || `job-${++this.sequence}`
    this.cancel(jobId)
    const delay = Math.max(0, at - Date.now())
    const timer = setTimeout(async () => {
      this.jobs.delete(jobId)
      await fn()
    }, Math.min(delay, 2147483647))
    timer.unref?.()
    this.jobs.set(jobId, { id: jobId, at, timer })
    return jobId
  }
  cancel(id) {
    const job = this.jobs.get(id)
    if (!job) return false
    clearTimeout(job.timer)
    this.jobs.delete(id)
    return true
  }
  list() {
    return [...this.jobs.values()].map(({ id, at }) => ({ id, at, inMs: Math.max(0, at - Date.now()) })).sort((a, b) => a.at - b.at)
  }
  clear() {
    for (const id of [...this.jobs.keys()]) this.cancel(id)
  }
}
export const createScheduler = () => new Scheduler()
export function scheduleMessage(conn, scheduler, jid, content, when, options = {}) {
  return scheduler.schedule(() => need(conn, 'sendMessage')(jid, typeof content === 'string' ? { text: content } : content, options), when)
}
export function scheduleCall(conn, scheduler, when, { type = 'audio', jid = null, text = '' } = {}) {
  return scheduler.schedule(async () => {
    const link = await firstMethod(conn, ['createCallLink', 'createCall'])(type)
    if (jid) await need(conn, 'sendMessage')(jid, { text: `${text}${text ? '\n' : ''}${typeof link === 'string' ? link : link?.url || link?.link || ''}`.trim() })
    return link
  }, when)
}
export class AntiDelete {
  constructor(conn, { max = 1000, repostTo = null, onDelete = null } = {}) {
    this.conn = conn
    this.cache = new TTLCache({ ttlMs: 7 * 86400000, max })
    this.repostTo = repostTo
    this.onDelete = onDelete
    this.deleted = []
  }
  keyOf(message) {
    return `${message?.key?.remoteJid || ''}:${message?.key?.id || ''}`
  }
  remember(message) {
    if (message?.key?.id && message?.key?.remoteJid) this.cache.set(this.keyOf(message), message)
    return message
  }
  async handle(message) {
    const protocol = message?.message?.protocolMessage
    if (protocol?.type !== 0 && protocol?.type !== 'REVOKE') {
      this.remember(message)
      return null
    }
    const targetKey = protocol.key || {}
    const original = this.cache.get(`${targetKey.remoteJid || message.key.remoteJid}:${targetKey.id}`)
    const record = { key: targetKey, original: original || null, deletedBy: message.key.participant || message.key.remoteJid, at: Date.now() }
    this.deleted.push(record)
    if (this.onDelete) await this.onDelete(record)
    if (this.repostTo && original) {
      const text = extractText(original)
      await need(this.conn, 'sendMessage')(this.repostTo, { text: `Messaggio eliminato${text ? `:\n${text}` : ''}`, forward: original })
    }
    return record
  }
  bind(ev = this.conn.ev) {
    ev?.on?.('messages.upsert', async ({ messages } = {}) => {
      for (const message of messages || []) await this.handle(message).catch(() => {})
    })
    return this
  }
}
export const createAntiDelete = (conn, options) => new AntiDelete(conn, options)
const cleanUsername = username => {
  const normalized = normalizeUsername(String(username || '').replace(/^@/, '').trim())
  const error = validateUsername(normalized)
  if (error) throw new Error(`username non valido (${error})`)
  return normalized
}
const usernameCheckState = new WeakMap()
const usernameStateFor = conn => {
  let state = usernameCheckState.get(conn)
  if (!state) {
    state = { cache: new Map(), lastAt: 0, queue: Promise.resolve() }
    usernameCheckState.set(conn, state)
  }
  return state
}
export async function checkUsernameAvailability(conn, username, { cacheTtlMs = 300000, cooldownMs = 1500, force = false } = {}) {
  const normalized = normalizeUsername(String(username || '').replace(/^@/, '').trim()).toLowerCase()
  const error = validateUsername(normalized)
  if (error) return { username: normalized, status: 'INVALID', available: false, confidence: 'alta', suggestions: [], error, source: 'local-validation', cached: false, checkedAt: Date.now() }
  const state = usernameStateFor(conn)
  const cached = state.cache.get(normalized)
  if (!force && cached && cached.expires > Date.now()) return { ...cached.value, cached: true }
  const run = async () => {
    const wait = Math.max(0, state.lastAt + cooldownMs - Date.now())
    if (wait) await new Promise(resolve => setTimeout(resolve, wait))
    state.lastAt = Date.now()
    let value
    try {
      const native = firstMethod(conn, ['checkUsernameAvailability', 'usernameAvailable'])
      const result = await native(normalized)
      const available = result?.available === true || result === true
      value = { username: normalized, status: available ? 'AVAILABLE' : 'TAKEN', available, confidence: available ? 'alta' : 'media', suggestions: Array.isArray(result?.suggestions) ? result.suggestions : [], error: null, source: 'whatsapp-native', cached: false, checkedAt: Date.now() }
    } catch (err) {
      const code = err?.output?.statusCode || err?.statusCode || err?.code || null
      const rateLimited = code === 429 || /rate|too many|429/i.test(String(err?.message || err))
      value = { username: normalized, status: rateLimited ? 'RATE_LIMITED' : 'UNKNOWN', available: null, confidence: 'bassa', suggestions: [], error: String(err?.message || err), source: 'whatsapp-native', cached: false, checkedAt: Date.now() }
    }
    if (value.status === 'AVAILABLE' || value.status === 'TAKEN') {
      state.cache.delete(normalized)
      state.cache.set(normalized, { value, expires: Date.now() + cacheTtlMs })
      while (state.cache.size > 200) state.cache.delete(state.cache.keys().next().value)
    }
    return value
  }
  const task = state.queue.then(run, run)
  state.queue = task.catch(() => {})
  return task
}
export const checkUsername = checkUsernameAvailability
export async function reserveUsername(conn, username, { confirm = false } = {}) {
  if (confirm !== true) throw new Error('reserveUsername: serve confirm true, imposta o prenota lo username del proprio account')
  const normalized = cleanUsername(username).toLowerCase()
  await firstMethod(conn, ['setUsername', 'updateUsername'])(normalized)
  return { username: normalized, status: 'RESERVED_OR_SET', reserved: true, source: 'whatsapp-native', checkedAt: Date.now() }
}
export const setUsername = (conn, username) => firstMethod(conn, ['setUsername', 'updateUsername'])(cleanUsername(username))
export const deleteUsername = conn => firstMethod(conn, ['deleteUsername', 'removeUsername'])()
export const getMyUsername = conn => firstMethod(conn, ['getUsername', 'getMyUsername', 'fetchMyUsername'])()
export const setUsernamePin = (conn, pin) => firstMethod(conn, ['setUsernameKey', 'setUsernamePin', 'updateUsernamePin'])(String(pin).toUpperCase())
export const findUserByUsername = (conn, username, options = {}) => firstMethod(conn, ['findUserByUsername', 'resolveUsername'])(cleanUsername(username), options)
export const fetchContactUsernames = (conn, jids = []) => firstMethod(conn, ['fetchUsernames', 'fetchContactUsernames'])(...jids.map(normalizeJid))
export async function checkUsernameMulti(conn, usernames = []) {
  if (typeof conn?.checkUsernameMulti === 'function') return conn.checkUsernameMulti(usernames.map(cleanUsername))
  const results = []
  for (const username of usernames) results.push({ username: cleanUsername(username), result: await checkUsername(conn, username) })
  return results
}
export const getUsernameRecommendations = async () => { throw new Error('getUsernameRecommendations: unsupported by WhatsApp protocol') }
export function buildChatTheme({ color = null, wallpaper = null, animated = false, themeId = null } = {}) {
  return {
    chatTheme: {
      ...(themeId ? { themeId } : {}),
      ...(color ? { color: String(color).replace('#', '') } : {}),
      ...(wallpaper ? { wallpaper } : {}),
      animated: Boolean(animated)
    }
  }
}
export async function setChatTheme(conn, jid, theme = {}) {
  const payload = buildChatTheme(theme)
  if (typeof conn?.setChatTheme === 'function') return conn.setChatTheme(jid, payload.chatTheme)
  if (typeof conn?.updateChatTheme === 'function') return conn.updateChatTheme(jid, payload.chatTheme)
  return need(conn, 'chatModify')(payload, jid)
}
export const setChatWallpaper = (conn, jid, wallpaper, options = {}) => setChatTheme(conn, jid, { ...options, wallpaper })
export const resetChatTheme = (conn, jid) => setChatTheme(conn, jid, { themeId: 'default', color: null, wallpaper: null })
export async function sendBroadcast(conn, recipients = [], content, { delayMs = 350, queue = null, options = {} } = {}) {
  const targets = [...new Set(recipients.map(normalizeJid))]
  const results = []
  for (const jid of targets) {
    const send = () => need(conn, 'sendMessage')(jid, typeof content === 'string' ? { text: content } : content, options)
    try {
      results.push({ jid, ok: true, result: queue ? await queue.add(send) : await send() })
    } catch (error) {
      results.push({ jid, ok: false, error: error.message })
    }
    if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs))
  }
  return { total: targets.length, sent: results.filter(item => item.ok).length, failed: results.filter(item => !item.ok).length, results }
}
export async function sendKeepMessage(conn, jid, key, keep = true, { quoted = null } = {}) {
  const target = key?.key || key
  if (!target?.id) throw new Error('sendKeepMessage: chiave messaggio mancante')
  if (typeof conn?.keepMessage === 'function') return conn.keepMessage(jid, target, keep)
  if (typeof conn?.relayMessage === 'function') {
    const msg = generateWAMessageFromContent(jid, { keepInChatMessage: { key: target, keepType: keep ? 1 : 2, timestampMs: Date.now() } }, { quoted, userJid: conn.user?.id })
    await conn.relayMessage(jid, msg.message, { messageId: msg.key.id })
    return msg
  }
  return need(conn, 'sendMessage')(jid, { keep: { key: target, keep } })
}
export const keepMessageForAll = sendKeepMessage
export async function sendMusic(conn, jid, { audio, title = '', artist = '', album = '', seconds = null, quoted = null, mentions = [] } = {}) {
  if (!audio) throw new Error('sendMusic: audio mancante')
  return need(conn, 'sendMessage')(jid, {
    audio,
    mimetype: 'audio/mpeg',
    ptt: false,
    ...(seconds ? { seconds } : {}),
    contextInfo: {
      ...(mentions.length ? { mentionedJid: mentions.map(normalizeJid) } : {}),
      externalAdReply: title || artist ? { title: title || artist, body: [artist, album].filter(Boolean).join(' · '), mediaType: 2, renderLargerThumbnail: false, showAdAttribution: false } : undefined
    }
  }, { quoted })
}
export async function sendVideoNote(conn, jid, { video, seconds = null, quoted = null } = {}) {
  if (!video) throw new Error('sendVideoNote: video mancante')
  return need(conn, 'sendMessage')(jid, { video, ptv: true, mimetype: 'video/mp4', ...(seconds ? { seconds } : {}) }, { quoted })
}
export async function sendLivePhoto(conn, jid, { image, video, caption = '', quoted = null, mentions = [], delayMs = 250 } = {}) {
  if (!image || !video) throw new Error('sendLivePhoto: servono immagine e video')
  const photo = await need(conn, 'sendMessage')(jid, { image, caption, mentions, motionPhoto: true }, { quoted })
  if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs))
  const clip = await need(conn, 'sendMessage')(jid, { video, caption: '', gifPlayback: true, motionPhoto: true }, { quoted: photo })
  return { photo, video: clip }
}
export async function sendGroupInvite(conn, jid, { groupJid, inviteCode, groupName = '', text = '', expiration = Date.now() + 86400000, quoted = null } = {}) {
  const code = String(inviteCode || '').split('chat.whatsapp.com/').pop().split(/[?/]/)[0]
  if (!groupJid || !code) throw new Error('sendGroupInvite: gruppo o codice mancante')
  return need(conn, 'sendMessage')(jid, {
    groupInvite: { inviteCode: code, inviteExpiration: expiration, groupJid, groupName, caption: text }
  }, { quoted })
}
export async function sendFlow(conn, jid, { text = '', footer = '', title = '', flowId, flowToken = '', flowAction = 'navigate', flowData = {}, buttonText = 'Apri', quoted = null, mentions = [], mode = null, version = 3 } = {}) {
  if (!flowId) throw new Error('sendFlow: flowId mancante')
  const IM = proto.Message.InteractiveMessage
  const interactiveMessage = IM.create({
    header: IM.Header.create({ title, hasMediaAttachment: false }),
    body: IM.Body.create({ text }),
    footer: footer ? IM.Footer.create({ text: footer }) : undefined,
    nativeFlowMessage: IM.NativeFlowMessage.create({
      messageVersion: Number(version) || 3,
      buttons: [{
        name: 'galaxy_message',
        buttonParamsJson: JSON.stringify({
          flow_message_version: String(version),
          flow_token: flowToken,
          flow_id: String(flowId),
          flow_cta: buttonText,
          flow_action: flowAction,
          flow_action_payload: flowData,
          ...(mode ? { mode } : {})
        })
      }]
    }),
    contextInfo: mentions.length ? { mentionedJid: mentions.map(normalizeJid) } : undefined
  })
  return relay(conn, jid, { viewOnceMessage: { message: { messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 }, interactiveMessage } } }, {
    quoted,
    additionalNodes: [{ tag: 'biz', attrs: {}, content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }] }]
  })
}
export async function sendCatalog(conn, jid, { text = '', footer = '', title = 'Catalogo', businessJid = null, quoted = null, mentions = [] } = {}) {
  const IM = proto.Message.InteractiveMessage
  const interactiveMessage = IM.create({
    header: IM.Header.create({ title, hasMediaAttachment: false }),
    body: IM.Body.create({ text }),
    footer: footer ? IM.Footer.create({ text: footer }) : undefined,
    nativeFlowMessage: IM.NativeFlowMessage.create({
      messageVersion: 1,
      buttons: [{ name: 'cta_catalog', buttonParamsJson: JSON.stringify({ business_phone_number: businessJid ? String(businessJid).split('@')[0] : '' }) }]
    }),
    contextInfo: mentions.length ? { mentionedJid: mentions.map(normalizeJid) } : undefined
  })
  return relay(conn, jid, { viewOnceMessage: { message: { messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 }, interactiveMessage } } }, { quoted })
}
export async function sendInvoice(conn, jid, { invoiceId, title = '', note = '', total, currency = 'EUR', items = [], quoted = null, mentions = [] } = {}) {
  if (!invoiceId || !Number.isFinite(Number(total))) throw new Error('sendInvoice: id o totale mancante')
  const invoiceMessage = proto.Message.InvoiceMessage.create({
    invoiceId: String(invoiceId),
    title,
    note,
    totalAmount1000: Math.round(Number(total) * 1000),
    currencyCode: String(currency).toUpperCase(),
    items: items.map(item => ({ name: item.name || item.title || '', amount1000: Math.round(Number(item.amount || item.price || 0) * 1000), quantity: item.quantity || 1 })),
    contextInfo: mentions.length ? { mentionedJid: mentions.map(normalizeJid) } : undefined
  })
  return relay(conn, jid, { invoiceMessage }, { quoted })
}
export async function sendSplitPayment(conn, jid, { total, currency = 'EUR', participants = [], note = '', quoted = null } = {}) {
  const people = [...new Set(participants.map(normalizeJid))]
  if (!people.length || !Number.isFinite(Number(total))) throw new Error('sendSplitPayment: totale o partecipanti mancanti')
  const share = Math.round(Number(total) * 1000 / people.length) / 1000
  const results = []
  for (const person of people) {
    const requestPaymentMessage = proto.Message.RequestPaymentMessage.create({
      amount1000: Math.round(share * 1000),
      currencyCodeIso4217: String(currency).toUpperCase(),
      requestFrom: person,
      noteMessage: note ? { extendedTextMessage: { text: note } } : undefined,
      expiryTimestamp: Math.floor(Date.now() / 1000) + 86400
    })
    results.push({ jid: person, amount: share, result: await relay(conn, jid, { requestPaymentMessage }, { quoted }) })
  }
  return { total: Number(total), share, currency: String(currency).toUpperCase(), results }
}
const serialize = value => JSON.parse(JSON.stringify(value, BufferJSON.replacer))
const deserialize = value => value === undefined || value === null ? value : JSON.parse(JSON.stringify(value), BufferJSON.reviver)
export async function useDatabaseAuthState(adapter, { session = 'default' } = {}) {
  if (!adapter || typeof adapter.get !== 'function' || typeof adapter.set !== 'function') throw new Error('useDatabaseAuthState: adapter con get/set richiesto')
  const prefix = `@itstheadvanced/baileys:${session}:`
  const prefixes = [prefix, `222-baileys:${session}:`]
  const readKey = async key => { for (const item of prefixes) { const value = await adapter.get(`${item}${key}`); if (value !== undefined && value !== null) return value } }
  const storedCreds = deserialize(await readKey('creds'))
  const data = { creds: storedCreds || initAuthCreds(), keys: {} }
  const saveCreds = async () => adapter.set(`${prefix}creds`, serialize(data.creds))
  if (!storedCreds) await saveCreds()
  const state = {
    creds: data.creds,
    keys: {
      get: async (type, ids) => {
        const entries = {}
        for (const id of ids) {
          const value = deserialize(await readKey(`${type}:${id}`))
          if (value !== undefined && value !== null) entries[id] = value
        }
        return entries
      },
      set: async values => {
        for (const [type, entries] of Object.entries(values || {})) {
          for (const [id, value] of Object.entries(entries || {})) {
            const key = `${prefix}${type}:${id}`
            if (value === null || value === undefined) {
              if (typeof adapter.delete === 'function') for (const item of prefixes) await adapter.delete(`${item}${type}:${id}`)
              else await adapter.set(key, null)
            } else await adapter.set(key, serialize(value))
          }
        }
      }
    }
  }
  return { state, saveCreds }
}
export function createMemoryAuthAdapter() {
  const map = new Map()
  return {
    map,
    get: async key => map.get(key),
    set: async (key, value) => map.set(key, value),
    delete: async key => map.delete(key)
  }
}
export const useMemoryAuthState = options => useDatabaseAuthState(createMemoryAuthAdapter(), options)
export async function healthCheck(conn, { probe = false, timeoutMs = 5000 } = {}) {
  const started = Date.now()
  const wsState = conn?.ws?.readyState ?? conn?.socket?.readyState ?? null
  const result = {
    ok: Boolean(conn?.user?.id) && (wsState === null || wsState === 1),
    user: conn?.user?.id || null,
    name: conn?.user?.name || null,
    wsState,
    uptimeMs: conn?.uptime ? Date.now() - conn.uptime : null,
    queue: conn?.rateLimiter ? { tokens: Math.floor(conn.rateLimiter.tokens), maxPerMinute: conn.rateLimiter.maxPerMinute } : null,
    checkedAt: new Date().toISOString(),
    latencyMs: null
  }
  if (probe && typeof conn?.onWhatsApp === 'function' && conn.user?.id) {
    try {
      await Promise.race([
        conn.onWhatsApp(String(conn.user.id).split(':')[0]),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs))
      ])
      result.latencyMs = Date.now() - started
    } catch (error) {
      result.ok = false
      result.error = error.message
    }
  }
  return result
}
export const getConnectionHealth = healthCheck
export const banViolationMap = {
  '1': 'Violazione generica dei Termini di Servizio',
  '2': 'Abuso segnalato da altri utenti',
  '3': 'Creazione automatizzata o scraping',
  '4': 'Attività sospetta',
  '5': 'Spam / link non richiesti',
  '6': 'Invio messaggi massivo a non-contatti',
  '7': 'Accesso non autorizzato',
  '10': 'Comportamento abusivo',
  '11': 'Sospetta frode o truffa',
  '12': 'Diffusione non autorizzata di dati personali',
  '14': 'Uso di app non ufficiali / Modded WhatsApp',
  '15': 'Spam automatizzato',
  '17': 'Violazione regole commerciali / Spam aziendale',
  '21': 'Bulk messaging / spam massivo',
  '26': 'Contenuto inappropriato',
  '32': 'Violazione ripetuta',
  '35': 'Violazione grave / Permanente'
}
export const violationMap = banViolationMap
const checkNumTarget = input => {
  const raw = String(input ?? '').trim()
  if (!raw) throw new Error('checkNum: numero mancante')
  if (raw.includes('@')) {
    const jid = normalizeJid(raw)
    const [user, server] = jid.split('@')
    if (!['s.whatsapp.net', 'lid', 'hosted', 'hosted.lid'].includes(server) || !/^\d+$/.test(user)) throw new Error('checkNum: JID utente non valido')
    return { input: raw, number: server.includes('lid') ? null : user, jid, lid: server.includes('lid') ? jid : null }
  }
  const number = raw.replace(/\D/g, '').replace(/^00/, '')
  if (!/^\d{7,15}$/.test(number)) throw new Error('checkNum: numero internazionale non valido')
  return { input: raw, number, jid: `${number}@s.whatsapp.net`, lid: null }
}
const checkNumProbe = async (name, timeoutMs, fn) => {
  if (typeof fn !== 'function') return { name, ok: false, skipped: true, error: 'metodo non disponibile' }
  let timer
  try {
    const value = await Promise.race([
      Promise.resolve().then(fn),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeoutMs) })
    ])
    return { name, ok: true, value }
  } catch (error) {
    return { name, ok: false, error: String(error?.message || error) }
  } finally {
    clearTimeout(timer)
  }
}
async function runCheckNum(conn, input, { timeoutMs = 8000, deep = true } = {}) {
  const target = checkNumTarget(input)
  const limit = Math.min(30000, Math.max(1000, Number(timeoutMs) || 8000))
  const [registry, devices, status, picture] = await Promise.all([
    checkNumProbe('registry', limit, typeof conn?.onWhatsApp === 'function' ? () => conn.onWhatsApp(target.number || target.jid) : null),
    checkNumProbe('devices', limit, typeof conn?.getUSyncDevices === 'function' ? () => conn.getUSyncDevices([target.jid], false, false) : null),
    deep ? checkNumProbe('status', limit, typeof conn?.fetchStatus === 'function' ? () => conn.fetchStatus(target.jid) : null) : Promise.resolve({ name: 'status', ok: false, skipped: true }),
    deep ? checkNumProbe('picture', limit, typeof conn?.profilePictureUrl === 'function' ? () => conn.profilePictureUrl(target.jid, 'preview', limit) : null) : Promise.resolve({ name: 'picture', ok: false, skipped: true })
  ])
  const registryRow = registry.ok && Array.isArray(registry.value) ? registry.value[0] || null : null
  const registered = registry.ok ? Boolean(registryRow?.exists) : null
  const jid = registryRow?.jid || target.jid
  const lid = registryRow?.lid || target.lid || null
  const deviceList = devices.ok && Array.isArray(devices.value) ? devices.value : null
  const deviceCount = deviceList ? deviceList.length : null
  const statusRow = status.ok && Array.isArray(status.value) ? status.value.find(row => normalizeJid(row?.id || '') === normalizeJid(jid)) || status.value[0] : null
  const hasStatus = status.ok ? Boolean(statusRow?.status?.status || statusRow?.status?.emoji) : null
  const hasProfilePicture = picture.ok ? Boolean(picture.value) : null
  const profileVisible = hasStatus === true || hasProfilePicture === true
  let state = 'UNKNOWN'
  let confidence = 'bassa'
  let likelyBanned = null
  if (registered === true && deviceCount > 0) {
    state = 'ACTIVE'
    confidence = 'alta'
    likelyBanned = false
  } else if (registered === true && deviceCount === 0 && !profileVisible) {
    state = 'LIKELY_BANNED'
    confidence = deep ? 'media' : 'bassa'
    likelyBanned = true
  } else if (registered === true && deviceCount === 0) {
    state = 'PROFILE_VISIBLE_NO_DEVICES'
    confidence = 'bassa'
  } else if (registered === false && deviceCount === 0) {
    state = 'OFF_WHATSAPP'
    confidence = 'media'
  } else if (deviceCount > 0) {
    state = 'LIKELY_ACTIVE'
    confidence = 'media'
    likelyBanned = false
  } else if (registered === true) {
    state = 'REGISTERED'
    confidence = 'bassa'
  }
  return {
    ok: state !== 'UNKNOWN',
    number: target.number,
    jid,
    lid,
    registered,
    exists: registered,
    banned: likelyBanned,
    banOfficial: null,
    likelyBanned,
    violation_type: null,
    violationType: null,
    violation: null,
    reason: null,
    status: state,
    confidence,
    deviceCount,
    hasStatus,
    hasProfilePicture,
    signals: {
      registry: { ok: registry.ok, exists: registered, ...(registry.error ? { error: registry.error } : {}) },
      devices: { ok: devices.ok, count: deviceCount, ...(devices.error ? { error: devices.error } : {}) },
      status: { ok: status.ok, visible: hasStatus, ...(status.skipped ? { skipped: true } : {}), ...(status.error ? { error: status.error } : {}) },
      picture: { ok: picture.ok, visible: hasProfilePicture, ...(picture.skipped ? { skipped: true } : {}), ...(picture.error ? { error: picture.error } : {}) }
    },
    source: 'whatsapp-native',
    checkedAt: new Date().toISOString()
  }
}
const checkNumState = new WeakMap()
const checkNumStateFor = conn => {
  let state = checkNumState.get(conn)
  if (!state) {
    state = { cache: new Map(), lastAt: 0, queue: Promise.resolve() }
    checkNumState.set(conn, state)
  }
  return state
}
const rateLimitedError = error => /rate|too many|429|463|timelock/i.test(String(error || ''))
export async function checkNum(conn, input, { timeoutMs = 8000, deep = true, cacheTtlMs = 120000, cooldownMs = 2000, force = false } = {}) {
  const target = checkNumTarget(input)
  const key = `${target.jid}:${deep ? 'deep' : 'light'}`
  const state = checkNumStateFor(conn)
  const cached = state.cache.get(key)
  if (!force && cached && cached.expires > Date.now()) return { ...cached.value, cached: true }
  const run = async () => {
    const wait = Math.max(0, state.lastAt + cooldownMs - Date.now())
    if (wait) await new Promise(resolve => setTimeout(resolve, wait))
    state.lastAt = Date.now()
    const value = await runCheckNum(conn, input, { timeoutMs, deep })
    const probes = Object.values(value.signals || {})
    const signalsOk = probes.filter(probe => probe.ok).length
    const signalsTotal = probes.length
    const rateLimited = probes.some(probe => rateLimitedError(probe.error))
    const partial = signalsOk < signalsTotal
    const enriched = {
      ...value,
      cached: false,
      partial,
      rateLimited,
      integrity: {
        score: signalsTotal ? Math.round(signalsOk / signalsTotal * 100) : 0,
        signalsOk,
        signalsTotal,
        partial,
        rateLimited
      }
    }
    if (!rateLimited && value.status !== 'UNKNOWN') {
      state.cache.delete(key)
      state.cache.set(key, { value: enriched, expires: Date.now() + cacheTtlMs })
      while (state.cache.size > 200) state.cache.delete(state.cache.keys().next().value)
    }
    return enriched
  }
  const task = state.queue.then(run, run)
  state.queue = task.catch(() => {})
  return task
}
export const contactIntegrity = checkNum
export const contactIntegrityQuery = checkNum
export const checkContactIntegrity = checkNum
export const checknum = checkNum
export const checkBan = checkNum
export const checkBanStatus = checkNum
export const checkWA = checkNum
export const numcheck = checkNum
export const CheckNum = checkNum
