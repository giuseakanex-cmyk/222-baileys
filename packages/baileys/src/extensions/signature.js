import { spawnSync } from 'node:child_process'
import { readdir, readFile, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { isLid, isPn, normalizeJid } from './jid.js'

const nowMs = value => typeof value === 'function' ? value() : Date.now()
const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const percentile = (values, ratio) => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(ratio * sorted.length))]
}

/**
 * Normalizes a phone number to E.164 digits without ever guessing a country
 * when the input is ambiguous.
 * @param {string|number} input
 * @param {{ defaultCountryCode?: string }} [options]
 * @returns {{ valid: boolean, e164: string|null, digits: string|null, jid: string|null, reason: string|null }}
 */
export function normalizeE164(input, { defaultCountryCode = null } = {}) {
  const raw = String(input ?? '').trim()
  const invalid = reason => ({ valid: false, e164: null, digits: null, jid: null, reason })
  if (!raw) return invalid('empty')
  let digits = raw.replace(/[^\d+]/g, '')
  if (digits.startsWith('00')) digits = `+${digits.slice(2)}`
  if (!digits.startsWith('+')) {
    if (!defaultCountryCode) return invalid('missing-country-code')
    const country = String(defaultCountryCode).replace(/\D/g, '')
    if (!country) return invalid('missing-country-code')
    digits = `+${country}${digits.replace(/^0+/, '')}`
  }
  const body = digits.slice(1)
  if (!/^[1-9]\d{6,14}$/.test(body)) return invalid('length')
  return { valid: true, e164: `+${body}`, digits: body, jid: `${body}@s.whatsapp.net`, reason: null }
}

export const toE164 = (input, options) => normalizeE164(input, options).e164

/** Formats an 8 character pairing code as XXXX-XXXX. */
export function formatPairingCode(code) {
  const value = String(code ?? '').replace(/[\s-]/g, '').toUpperCase()
  return value.length === 8 ? `${value.slice(0, 4)}-${value.slice(4)}` : value
}

/** Parses a pairing code typed with or without the dash. */
export function parsePairingCode(code) {
  const value = String(code ?? '').replace(/[\s-]/g, '').toUpperCase()
  const valid = /^[123456789ABCDEFGHJKLMNPQRSTVWXYZ]{8}$/.test(value)
  return { valid, code: valid ? value : null, formatted: valid ? formatPairingCode(value) : null, reason: valid ? null : 'format' }
}

const cleanUsername = value => String(value ?? '').trim().replace(/^@/, '').toLowerCase() || null

/**
 * Username / LID / phone-number registry that refuses conflicting mappings
 * instead of silently overwriting them. A number change is an explicit,
 * reported conflict unless the caller opts into replacing it.
 */
export class IdentityRegistry {
  constructor({ maxEntries = 10000 } = {}) {
    this.maxEntries = Math.max(1, maxEntries)
    this.byLid = new Map()
    this.byPn = new Map()
    this.byUsername = new Map()
  }
  #evict() {
    while (this.byLid.size + this.byPn.size > this.maxEntries * 2) {
      const first = this.byLid.keys().next().value ?? this.byPn.keys().next().value
      if (!first) break
      const record = this.byLid.get(first) || this.byPn.get(first)
      if (record?.lid) this.byLid.delete(record.lid)
      if (record?.pn) this.byPn.delete(record.pn)
      if (record?.username) this.byUsername.delete(record.username)
    }
  }
  learn(input = {}, { replace = false } = {}) {
    const lidRaw = input.lid || (isLid(input.id) ? input.id : null) || (isLid(input.jid) ? input.jid : null)
    const pnRaw = input.pn || input.phoneNumber || (isPn(input.id) ? input.id : null) || (isPn(input.jid) ? input.jid : null)
    const lid = lidRaw ? normalizeJid(lidRaw) : null
    const pn = pnRaw ? normalizeJid(pnRaw) : null
    const username = cleanUsername(input.username)
    if (!lid && !pn && !username) return { ok: false, conflict: null, reason: 'empty' }
    const existing = (lid && this.byLid.get(lid)) || (pn && this.byPn.get(pn)) || (username && this.byUsername.get(username)) || null
    if (existing && !replace) {
      const conflicts = []
      if (lid && existing.lid && existing.lid !== lid) conflicts.push('lid')
      if (pn && existing.pn && existing.pn !== pn) conflicts.push('pn')
      if (username && existing.username && existing.username !== username) conflicts.push('username')
      if (conflicts.length) return { ok: false, conflict: conflicts, record: { ...existing }, reason: 'collision' }
    }
    const record = {
      lid: lid || existing?.lid || null,
      pn: pn || existing?.pn || null,
      username: username || existing?.username || null
    }
    if (existing && replace) {
      if (existing.lid && existing.lid !== record.lid) this.byLid.delete(existing.lid)
      if (existing.pn && existing.pn !== record.pn) this.byPn.delete(existing.pn)
      if (existing.username && existing.username !== record.username) this.byUsername.delete(existing.username)
    }
    if (record.lid) this.byLid.set(record.lid, record)
    if (record.pn) this.byPn.set(record.pn, record)
    if (record.username) this.byUsername.set(record.username, record)
    this.#evict()
    return { ok: true, conflict: null, record: { ...record }, reason: null }
  }
  learnMany(items = [], options) {
    return items.map(item => this.learn(item, options))
  }
  resolve(input) {
    const value = String(input ?? '').trim()
    if (!value) return null
    const byName = this.byUsername.get(cleanUsername(value))
    if (byName) return { ...byName }
    const jid = normalizeJid(value)
    const record = this.byLid.get(jid) || this.byPn.get(jid)
    return record ? { ...record } : null
  }
  sameUser(a, b) {
    const left = this.resolve(a)
    const right = this.resolve(b)
    if (left && right) return Boolean((left.lid && left.lid === right.lid) || (left.pn && left.pn === right.pn) || (left.username && left.username === right.username))
    return normalizeJid(a) === normalizeJid(b)
  }
  get size() {
    return new Set([...this.byLid.values(), ...this.byPn.values(), ...this.byUsername.values()]).size
  }
  clear() {
    this.byLid.clear()
    this.byPn.clear()
    this.byUsername.clear()
  }
}

/**
 * TTL cache for groupMetadata with single-flight de-duplication: concurrent
 * callers for the same group share one in-flight request.
 */
export function createGroupMetadataCache(conn, { ttlMs = 60000, maxEntries = 256, now = null } = {}) {
  if (typeof conn?.groupMetadata !== 'function') throw new Error('createGroupMetadataCache: conn.groupMetadata is required')
  const cache = new Map()
  const inflight = new Map()
  const stats = { hits: 0, misses: 0, shared: 0, errors: 0 }
  const clock = () => nowMs(now)
  async function get(jid, { force = false } = {}) {
    const key = normalizeJid(jid)
    const hit = cache.get(key)
    if (!force && hit && clock() - hit.at < ttlMs) {
      stats.hits++
      cache.delete(key)
      cache.set(key, hit)
      return hit.value
    }
    if (inflight.has(key)) {
      stats.shared++
      return inflight.get(key)
    }
    stats.misses++
    const request = (async () => {
      try {
        const value = await conn.groupMetadata(key)
        cache.set(key, { at: clock(), value })
        while (cache.size > maxEntries) cache.delete(cache.keys().next().value)
        return value
      } catch (error) {
        stats.errors++
        throw error
      } finally {
        inflight.delete(key)
      }
    })()
    inflight.set(key, request)
    return request
  }
  return {
    get,
    fetch: get,
    invalidate: jid => cache.delete(normalizeJid(jid)),
    clear: () => cache.clear(),
    stats: () => ({ ...stats, size: cache.size, inflight: inflight.size, ttlMs, maxEntries })
  }
}

/**
 * Opt-in socket health monitor. Nothing is bound and no timer runs until
 * this is constructed (or createSocket receives a health option). Snapshots
 * contain only counters, latencies and status codes: never JIDs, message
 * content or credentials.
 */
export function createHealthMonitor(conn = null, { windowMs = 300000, onTelemetry = null, now = null } = {}) {
  const clock = () => nowMs(now)
  const startedAt = clock()
  const ackLatencies = []
  const keepaliveLatencies = []
  const recent = []
  const counters = { acks: 0, retries: 0, errors: 0, rateLimited: 0, disconnects: 0, keepalives: 0 }
  let connection = 'unknown'
  let offlineQueue = null
  let lastAckAt = null
  let lastKeepaliveAt = null
  const prune = () => {
    const cutoff = clock() - windowMs
    while (recent.length && recent[0].at < cutoff) recent.shift()
  }
  const push = (kind, code = null) => {
    recent.push({ at: clock(), kind, code })
    if (recent.length > 512) recent.splice(0, recent.length - 512)
    prune()
  }
  const emit = () => {
    if (typeof onTelemetry !== 'function') return
    try {
      onTelemetry(snapshot())
    } catch { /* optional hook */ }
  }
  function recordAck(latencyMs = null) {
    counters.acks++
    lastAckAt = clock()
    if (Number.isFinite(latencyMs)) {
      ackLatencies.push(latencyMs)
      if (ackLatencies.length > 256) ackLatencies.shift()
    }
    push('ack')
  }
  function recordKeepalive(latencyMs = null) {
    counters.keepalives++
    lastKeepaliveAt = clock()
    if (Number.isFinite(latencyMs)) {
      keepaliveLatencies.push(latencyMs)
      if (keepaliveLatencies.length > 256) keepaliveLatencies.shift()
    }
    push('keepalive')
  }
  function recordRetry(code = null) {
    counters.retries++
    push('retry', code)
  }
  function recordError(code = null) {
    counters.errors++
    if (Number(code) === 429) counters.rateLimited++
    push('error', code)
    emit()
  }
  function recordDisconnect(code = null) {
    counters.disconnects++
    if (Number(code) === 429) counters.rateLimited++
    connection = 'close'
    push('disconnect', code)
    emit()
  }
  function snapshot() {
    prune()
    const inWindow = kind => recent.filter(item => item.kind === kind).length
    const queue = offlineQueue ?? (typeof conn?.getOfflineQueueLength === 'function' ? conn.getOfflineQueueLength() : null)
    const ackP95 = percentile(ackLatencies, 0.95)
    const keepaliveP95 = percentile(keepaliveLatencies, 0.95)
    let score = 100
    score -= Math.min(30, inWindow('disconnect') * 15)
    score -= Math.min(25, recent.filter(item => item.code === 429 || item.code === '429').length * 10)
    score -= Math.min(20, inWindow('error') * 4)
    score -= Math.min(15, inWindow('retry') * 2)
    if (Number.isFinite(queue)) score -= queue > 100 ? 20 : queue > 20 ? 10 : queue > 0 ? 3 : 0
    if (ackP95 !== null) score -= ackP95 > 10000 ? 20 : ackP95 > 3000 ? 10 : ackP95 > 1000 ? 4 : 0
    if (keepaliveP95 !== null) score -= keepaliveP95 > 10000 ? 15 : keepaliveP95 > 3000 ? 7 : 0
    if (connection === 'close') score -= 25
    score = clamp(Math.round(score), 0, 100)
    return Object.freeze({
      score,
      status: score >= 80 ? 'healthy' : score >= 50 ? 'degraded' : 'critical',
      connection,
      uptimeMs: clock() - startedAt,
      windowMs,
      ack: { count: counters.acks, p50Ms: percentile(ackLatencies, 0.5), p95Ms: ackP95, lastAt: lastAckAt },
      keepalive: { count: counters.keepalives, p95Ms: keepaliveP95, lastAt: lastKeepaliveAt },
      offlineQueue: Number.isFinite(queue) ? queue : null,
      recent: {
        retries: inWindow('retry'),
        errors: inWindow('error'),
        rateLimited: recent.filter(item => Number(item.code) === 429).length,
        disconnects: inWindow('disconnect')
      },
      totals: { ...counters },
      checkedAt: new Date(clock()).toISOString()
    })
  }
  const handlers = []
  const bind = (event, handler) => {
    if (typeof conn?.ev?.on !== 'function') return
    conn.ev.on(event, handler)
    handlers.push([event, handler])
  }
  bind('connection.update', update => {
    if (update?.connection) connection = update.connection
    if (update?.connection === 'close') recordDisconnect(update?.lastDisconnect?.error?.output?.statusCode ?? update?.lastDisconnect?.error?.statusCode ?? null)
    if (update?.connection === 'open') emit()
  })
  bind('message-receipt.update', () => recordAck())
  bind('messages.update', updates => {
    for (const update of Array.isArray(updates) ? updates : [updates]) {
      if (update?.update?.status >= 3) recordAck()
    }
  })
  return {
    snapshot,
    healthScore: snapshot,
    recordAck,
    recordKeepalive,
    recordRetry,
    recordError,
    recordDisconnect,
    setOfflineQueue: value => { offlineQueue = Number.isFinite(value) ? Math.max(0, value) : null },
    setConnection: value => { connection = String(value || 'unknown') },
    dispose: () => {
      for (const [event, handler] of handlers) conn?.ev?.off?.(event, handler)
      handlers.length = 0
    }
  }
}

const SECRET_KEYS = /^(message|text|caption|body|conversation|pushName|name|subject|description|username|key|mediaKey|directPath|url|token|secret|password|creds|noiseKey|signedIdentityKey|registrationId|advSecretKey|pairingCode|code)$/i
const JID_PATTERN = /[\w.-]+@(?:s\.whatsapp\.net|lid|hosted\.lid|hosted|g\.us|newsletter|broadcast)/g

export class ReplayRecorder {
  constructor({ maxEvents = 500, enabled = true, now = null } = {}) {
    this.maxEvents = Math.max(1, maxEvents)
    this.enabled = enabled !== false
    this.now = now
    this.events = []
    this.pseudonyms = new Map()
    this.handlers = []
    this.ev = null
  }
  #pseudonym(jid) {
    if (!this.pseudonyms.has(jid)) {
      const server = jid.split('@')[1]
      this.pseudonyms.set(jid, `user${this.pseudonyms.size + 1}@${server}`)
    }
    return this.pseudonyms.get(jid)
  }
  sanitize(value, depth = 0) {
    if (depth > 6) return '[depth]'
    if (value === null || value === undefined || typeof value === 'boolean') return value ?? null
    if (typeof value === 'number') return Number.isFinite(value) ? value : null
    if (typeof value === 'bigint') return '[bigint]'
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) return { type: 'bytes', length: value.length }
    if (typeof value === 'string') {
      const withJids = value.replace(JID_PATTERN, jid => this.#pseudonym(jid))
      if (/^\+?\d{7,}$/.test(withJids.replace(/[\s-]/g, ''))) return '[number]'
      return withJids.length > 64 ? '[text]' : withJids
    }
    if (Array.isArray(value)) return value.slice(0, 32).map(item => this.sanitize(item, depth + 1))
    if (value instanceof Error) return { error: value.name, statusCode: value.output?.statusCode ?? value.statusCode ?? null }
    if (typeof value === 'object') {
      const out = {}
      for (const [key, item] of Object.entries(value).slice(0, 64)) {
        if (SECRET_KEYS.test(key) && key !== 'code') {
          out[key] = '[redacted]'
        } else if (key === 'code' && typeof item === 'string' && item.length > 4) {
          out[key] = '[redacted]'
        } else {
          out[key] = this.sanitize(item, depth + 1)
        }
      }
      return out
    }
    return '[unsupported]'
  }
  record(type, payload = {}) {
    if (!this.enabled) return null
    const event = { type: String(type), at: nowMs(this.now), payload: this.sanitize(payload) }
    this.events.push(event)
    if (this.events.length > this.maxEvents) this.events.splice(0, this.events.length - this.maxEvents)
    return event
  }
  bind(ev, types = ['connection.update', 'contacts.update', 'messages.upsert', 'messages.update', 'group-participants.update']) {
    if (typeof ev?.on !== 'function') throw new Error('ReplayRecorder.bind: an event emitter is required')
    this.ev = ev
    for (const type of types) {
      const handler = payload => this.record(type, payload)
      ev.on(type, handler)
      this.handlers.push([type, handler])
    }
    return this
  }
  export() {
    return { format: 'baileys-replay', version: 1, exportedAt: new Date(nowMs(this.now)).toISOString(), events: this.events }
  }
  clear() {
    this.events = []
    this.pseudonyms.clear()
  }
  dispose() {
    for (const [type, handler] of this.handlers) this.ev?.off?.(type, handler)
    this.handlers = []
  }
}

export const createReplayRecorder = options => new ReplayRecorder(options)
export const sanitizeForReplay = (value, options) => new ReplayRecorder(options).sanitize(value)

export function builtinFixtures() {
  return {
    format: 'baileys-replay',
    version: 1,
    events: [
      { type: 'contacts.update', payload: [{ id: 'user1@lid', lid: 'user1@lid', phoneNumber: 'user2@s.whatsapp.net', username: '[redacted]' }] },
      { type: 'identity.number-change', payload: { lid: 'user1@lid', previousPn: 'user2@s.whatsapp.net', pn: 'user3@s.whatsapp.net' } },
      { type: 'connection.update', payload: { connection: 'close', lastDisconnect: { error: { output: { statusCode: 515 } } } } },
      { type: 'connection.update', payload: { connection: 'close', lastDisconnect: { error: { output: { statusCode: 429 } } } } },
      { type: 'stanza.error', payload: { tag: 'iq', attrs: { type: 'error', from: 'user1@lid' }, error: { code: 463 } } }
    ]
  }
}

export async function runReplay(fixture, handler = null) {
  const events = Array.isArray(fixture) ? fixture : fixture?.events
  if (!Array.isArray(events)) throw new Error('runReplay: fixture.events must be an array')
  const byType = {}
  const statusCodes = {}
  let handled = 0
  for (const event of events) {
    const type = String(event?.type || 'unknown')
    byType[type] = (byType[type] || 0) + 1
    const code = event?.payload?.lastDisconnect?.error?.output?.statusCode ?? event?.payload?.error?.code ?? event?.payload?.statusCode
    if (code !== undefined && code !== null) statusCodes[String(code)] = (statusCodes[String(code)] || 0) + 1
    if (handler) {
      await handler(type, event.payload, event)
      handled++
    }
  }
  return { ok: true, total: events.length, handled, byType, statusCodes }
}

export const runFixtureKit = handler => runReplay(builtinFixtures(), handler)

const BUNDLED_WA_VERSION = [2, 3000, 1060042243]
const versionText = value => Array.isArray(value) ? value.join('.') : value ? String(value) : null
const probeCommand = (command, args = ['--version']) => {
  try {
    const result = spawnSync(command, args, { encoding: 'utf8', timeout: 3000 })
    if (result.error || result.status !== 0) return { available: false, version: null }
    return { available: true, version: String(result.stdout || result.stderr || '').trim().split('\n')[0].slice(0, 80) || null }
  } catch {
    return { available: false, version: null }
  }
}
const resolveOptional = (name, cwd) => {
  try {
    createRequire(join(cwd, 'package.json')).resolve(name)
    return true
  } catch {
    return false
  }
}

async function inspectAuthDir(authDir) {
  if (!authDir) return { provided: false, exists: false, files: 0, bytes: 0, credsPresent: false, credsParseable: null }
  try {
    const entries = await readdir(authDir, { withFileTypes: true })
    let files = 0
    let bytes = 0
    let credsPresent = false
    let credsParseable = null
    for (const entry of entries) {
      if (!entry.isFile()) continue
      files++
      const info = await stat(join(authDir, entry.name))
      bytes += info.size
      if (entry.name === 'creds.json') {
        credsPresent = true
        try {
          const parsed = JSON.parse(await readFile(join(authDir, entry.name), 'utf8'))
          credsParseable = Boolean(parsed && typeof parsed === 'object')
        } catch {
          credsParseable = false
        }
      }
    }
    return { provided: true, exists: true, files, bytes, credsPresent, credsParseable }
  } catch {
    return { provided: true, exists: false, files: 0, bytes: 0, credsPresent: false, credsParseable: null }
  }
}

/**
 * Read-only environment doctor. Opens no socket, needs no session and never
 * prints credentials or auth file contents: an auth folder is reported only
 * as file count, total size and whether creds.json parses as JSON.
 */
export async function runDoctor({ authDir = null, cwd = process.cwd(), waVersion = BUNDLED_WA_VERSION, latestWaVersion = null } = {}) {
  const nodeMajor = Number(process.versions.node.split('.')[0])
  const bunRuntime = process.versions.bun || null
  const bun = bunRuntime ? { available: true, version: bunRuntime } : probeCommand('bun')
  const ffmpeg = probeCommand('ffmpeg', ['-version'])
  const canvas = resolveOptional('@napi-rs/canvas', cwd) || resolveOptional('canvas', cwd)
  const sharp = resolveOptional('sharp', cwd)
  const auth = await inspectAuthDir(authDir)
  const drift = latestWaVersion
    ? (versionText(waVersion) === versionText(latestWaVersion) ? 'current' : 'behind-or-different')
    : 'unknown-offline'
  const checks = [
    { id: 'node', status: nodeMajor >= 20 ? 'ok' : 'fail', detail: process.versions.node },
    { id: 'bun', status: bun.available ? 'ok' : 'optional-missing', detail: bun.version },
    { id: 'ffmpeg', status: ffmpeg.available ? 'ok' : 'optional-missing', detail: ffmpeg.version },
    { id: 'canvas', status: canvas ? 'ok' : 'optional-missing', detail: canvas ? 'resolvable' : null },
    { id: 'sharp', status: sharp ? 'ok' : 'optional-missing', detail: sharp ? 'resolvable' : null },
    { id: 'wa-web-version', status: drift === 'current' ? 'ok' : 'unknown', detail: versionText(waVersion) },
    { id: 'auth-dir', status: !auth.provided ? 'not-provided' : auth.exists && auth.credsParseable !== false ? 'ok' : 'warn', detail: auth.provided ? `${auth.files} files, ${auth.bytes} bytes` : null }
  ]
  return {
    ok: checks.every(check => check.status !== 'fail'),
    runtime: { node: process.versions.node, bun: bun.version, platform: process.platform, arch: process.arch },
    optional: { ffmpeg: ffmpeg.available, canvas, sharp },
    waWeb: { bundled: versionText(waVersion), latest: versionText(latestWaVersion), drift },
    auth,
    checks,
    checkedAt: new Date().toISOString()
  }
}

export function formatDoctor(report) {
  const lines = ['Baileys Protocol Doctor (read-only, no session opened)']
  for (const check of report.checks) lines.push(`- ${check.id}: ${check.status}${check.detail ? ` (${check.detail})` : ''}`)
  lines.push(`- wa-web drift: ${report.waWeb.drift} (bundled ${report.waWeb.bundled})`)
  lines.push(`Result: ${report.ok ? 'ok' : 'action needed'}`)
  return lines.join('\n')
}

