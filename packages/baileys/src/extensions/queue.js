export class RateLimiter {
  constructor({ maxPerMinute = 20, minDelayMs = 250, burst = 5 } = {}) {
    if (!Number.isFinite(maxPerMinute) || maxPerMinute <= 0) throw new Error('RateLimiter maxPerMinute must be positive')
    if (!Number.isFinite(minDelayMs) || minDelayMs < 0) throw new Error('RateLimiter minDelayMs must be non-negative')
    if (!Number.isFinite(burst) || burst < 1) throw new Error('RateLimiter burst must be at least 1')
    this.maxPerMinute = maxPerMinute
    this.minDelayMs = minDelayMs
    this.burst = burst
    this.tokens = burst
    this.lastRefill = Date.now()
    this.lastSend = 0
    this.queue = Promise.resolve()
  }
  refill() {
    const now = Date.now()
    const rate = this.maxPerMinute / 60000
    this.tokens = Math.min(this.burst, this.tokens + (now - this.lastRefill) * rate)
    this.lastRefill = now
  }
  async acquire() {
    this.refill()
    if (this.tokens < 1) {
      const wait = Math.ceil((1 - this.tokens) / (this.maxPerMinute / 60000))
      await sleep(wait)
      this.refill()
    }
    this.tokens -= 1
    const gap = Date.now() - this.lastSend
    if (gap < this.minDelayMs) await sleep(this.minDelayMs - gap)
    this.lastSend = Date.now()
  }
  run(fn) {
    const task = this.queue.then(async () => {
      await this.acquire()
      return fn()
    })
    this.queue = task.catch(() => {})
    return task
  }
}
export const sleep = ms => new Promise(r => setTimeout(r, ms))
export function backoffDelay(attempt, { baseMs = 5000, maxMs = 300000, factor = 2, jitter = true } = {}) {
  const raw = Math.min(maxMs, baseMs * Math.pow(factor, Math.max(0, attempt)))
  return jitter ? Math.round(raw * (0.8 + Math.random() * 0.4)) : raw
}
export async function withReconnect(connect, { maxAttempts = Infinity, baseMs = 5000, maxMs = 300000, shouldRetry = () => true, onRetry = null } = {}) {
  let attempt = 0
  for (;;) {
    try {
      return await connect(attempt)
    } catch (e) {
      attempt++
      if (attempt > maxAttempts || !shouldRetry(e, attempt)) throw e
      const delay = backoffDelay(attempt - 1, { baseMs, maxMs })
      if (onRetry) onRetry(e, attempt, delay)
      await sleep(delay)
    }
  }
}
export function disconnectAction(statusCode) {
  if (statusCode === 401) return 'logout'
  if (statusCode === 402 || statusCode === 403 || statusCode === 406) return 'banned-wait'
  if (statusCode === 411) return 'logout'
  if (statusCode === 500) return 'reconnect-backoff'
  if (statusCode === 408 || statusCode === 428) return 'reconnect'
  if (statusCode === 440) return 'replaced'
  if (statusCode === 503) return 'reconnect-backoff'
  if (statusCode === 515) return 'restart'
  return 'reconnect'
}
