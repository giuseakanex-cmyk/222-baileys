import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'

const PN_SUFFIX = '@s.whatsapp.net'
const LID_SUFFIX = '@lid'

export class SafeMentionError extends Error {
	constructor(message, target) {
		super(message)
		this.name = 'SafeMentionError'
		this.target = target
	}
}

export function normalizePnJid(value) {
	if (!value) return null
	const raw = String(value).trim()
	if (raw.endsWith(LID_SUFFIX)) return null
	const user = raw.split('@')[0].split(':')[0].replace(/\D/g, '')
	return user ? `${user}${PN_SUFFIX}` : null
}

export class IdentityEngine {
	constructor({ max = 5000, ttlMs = 86400000, resolver = null } = {}) {
		this.max = max
		this.ttlMs = ttlMs
		this.resolver = resolver
		this.byPn = new Map()
		this.byLid = new Map()
		this.byUsername = new Map()
		this.inflight = new Map()
	}
	#prune() {
		const now = Date.now()
		for (const [key, value] of this.byPn) if (value.expiresAt <= now) this.byPn.delete(key)
		while (this.byPn.size > this.max) this.byPn.delete(this.byPn.keys().next().value)
	}
	learn({ pn, lid, username, confidence = 'cached' } = {}) {
		const pnJid = normalizePnJid(pn)
		if (!pnJid) return null
		const record = { pnJid, lidJid: lid?.endsWith(LID_SUFFIX) ? lid : null, username: username || null, confidence, expiresAt: Date.now() + this.ttlMs }
		this.byPn.set(pnJid, record)
		if (record.lidJid) this.byLid.set(record.lidJid, pnJid)
		if (record.username) this.byUsername.set(String(record.username).toLowerCase(), pnJid)
		this.#prune()
		return record
	}
	async resolveIdentity(input, groupJid) {
		const raw = String(input || '').trim()
		const pn = normalizePnJid(raw)
		if (pn && this.byPn.has(pn)) return { ...this.byPn.get(pn), confidence: 'cached' }
		if (raw.endsWith(LID_SUFFIX) && this.byLid.has(raw)) return { ...this.byPn.get(this.byLid.get(raw)), confidence: 'cached' }
		const username = raw.replace(/^@/, '').toLowerCase()
		if (this.byUsername.has(username)) return { ...this.byPn.get(this.byUsername.get(username)), confidence: 'cached' }
		if (pn && !this.resolver) return { pnJid: pn, lidJid: null, username: null, confidence: 'verified' }
		if (!this.resolver) return { pnJid: null, lidJid: raw.endsWith(LID_SUFFIX) ? raw : null, username: null, confidence: 'unresolved' }
		const key = `${groupJid || ''}|${raw}`
		if (!this.inflight.has(key)) this.inflight.set(key, Promise.resolve(this.resolver(raw, groupJid)).finally(() => this.inflight.delete(key)))
		const found = await this.inflight.get(key)
		return found ? this.learn({ ...found, confidence: 'verified' }) : { pnJid: null, lidJid: raw.endsWith(LID_SUFFIX) ? raw : null, username: null, confidence: 'unresolved' }
	}
}

export async function buildSafeMentions(text, targets = [], { mode = 'strip-at', identity = new IdentityEngine() } = {}) {
	let output = String(text || '')
	const mentions = []
	for (const target of targets) {
		const input = typeof target === 'string' ? target : target.jid || target.pn || target.lid || target.username
		const name = typeof target === 'object' ? target.name : null
		const resolved = await identity.resolveIdentity(input)
		const placeholder = typeof target === 'object' && target.placeholder ? target.placeholder : null
		if (!resolved.pnJid) {
			if (mode === 'strict') throw new SafeMentionError('Target cannot be resolved to a phone-number JID', input)
			if (placeholder) output = output.split(placeholder).join(name || 'utente')
			continue
		}
		const digits = resolved.pnJid.split('@')[0]
		if (placeholder) output = output.split(placeholder).join(`@${digits}`)
		else if (!output.includes(`@${digits}`)) output += `${output ? ' ' : ''}@${digits}`
		if (!mentions.includes(resolved.pnJid)) mentions.push(resolved.pnJid)
	}
	return { text: output, mentions }
}

export async function sendSafeMention(sock, jid, text, targets, opts = {}) {
	const built = await buildSafeMentions(text, targets, opts)
	return sock.sendMessage(jid, { text: built.text, mentions: built.mentions }, opts.sendOptions)
}

export function createMessageDeduper({ max = 5000, ttlMs = 600000 } = {}) {
	const seen = new Map()
	return {
		check(message) {
			const key = `${message?.key?.remoteJid || ''}|${message?.key?.id || ''}|${message?.key?.fromMe ? 1 : 0}`
			if (!message?.key?.id) return false
			const now = Date.now()
			for (const [k, expires] of seen) if (expires <= now) seen.delete(k)
			if (seen.has(key)) return true
			seen.set(key, now + ttlMs)
			while (seen.size > max) seen.delete(seen.keys().next().value)
			return false
		},
		clear() { seen.clear() },
		get size() { return seen.size }
	}
}

export function createReconnectManager({ baseMs = 1000, maxMs = 30000, terminalCodes = [401, 403, 411, 440], jitterMs = 250 } = {}) {
	let attempt = 0
	return {
		next(statusCode) {
			if (terminalCodes.includes(statusCode)) return null
			if (statusCode === 515) { attempt = 0; return 0 }
			attempt++
			return Math.min(maxMs, baseMs * 2 ** Math.min(attempt - 1, 5)) + Math.floor(Math.random() * jitterMs)
		},
		reset() { attempt = 0 },
		get attempt() { return attempt }
	}
}

export function createOutboundQueue({ concurrency = 2, minDelayMs = 250, jitterMs = 100 } = {}) {
	const queues = new Map()
	let active = 0
	let destroyed = false
	const waiters = []
	const pump = () => {
		while (!destroyed && active < concurrency && waiters.length) {
			const job = waiters.shift()
			active++
			Promise.resolve().then(job.fn).then(job.resolve, job.reject).finally(() => { active--; pump() })
		}
	}
	return {
		add(chatJid, fn, { priority = false } = {}) {
			if (destroyed) return Promise.reject(new Error('Queue destroyed'))
			const previous = queues.get(chatJid) || Promise.resolve()
			const run = () => new Promise((resolve, reject) => {
				const job = { fn: async () => { await new Promise(r => setTimeout(r, minDelayMs + Math.random() * jitterMs)); return fn() }, resolve, reject }
				priority ? waiters.unshift(job) : waiters.push(job)
				pump()
			})
			const result = previous.then(run, run)
			queues.set(chatJid, result.catch(() => {}))
			return result
		},
		destroy() { destroyed = true; waiters.splice(0).forEach(job => job.reject(new Error('Queue destroyed'))); queues.clear() }
	}
}

export async function runAbortable(command, args = [], { signal, timeoutMs = 30000, tempFiles = [], cwd } = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, { cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
		let stdout = '', stderr = '', settled = false
		const cleanup = async () => { for (const file of tempFiles) await rm(file, { force: true }).catch(() => {}) }
		const kill = () => { child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 1500).unref?.() }
		const timer = setTimeout(kill, timeoutMs)
		const onAbort = () => kill()
		signal?.addEventListener?.('abort', onAbort, { once: true })
		child.stdout.on('data', chunk => { stdout += chunk })
		child.stderr.on('data', chunk => { stderr += chunk })
		child.on('error', async error => { if (!settled) { settled = true; clearTimeout(timer); await cleanup(); reject(error) } })
		child.on('close', async code => {
			if (settled) return
			settled = true
			clearTimeout(timer)
			signal?.removeEventListener?.('abort', onAbort)
			if (signal?.aborted || code !== 0) { await cleanup(); reject(Object.assign(new Error(stderr || `${command} exited ${code}`), { code })) }
			else resolve({ stdout, stderr, code })
		})
	})
}

export function redactSecrets(value) {
	if (Array.isArray(value)) return value.map(redactSecrets)
	if (value && typeof value === 'object') {
		return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, /key|token|secret|password|credential|session|noise|prekey/i.test(key) ? '[redacted]' : redactSecrets(item)]))
	}
	return value
}

export function isRetryRecipient(original, requesterJid) {
	const requester = normalizePnJid(requesterJid)
	if (!requester) return false
	const recipients = new Set([original?.key?.remoteJid, original?.key?.participant, ...(original?.recipients || [])].map(normalizePnJid).filter(Boolean))
	return recipients.has(requester)
}
