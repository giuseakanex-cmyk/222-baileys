export interface E164Result {
  valid: boolean
  e164: string | null
  digits: string | null
  jid: string | null
  reason: string | null
}
export declare function normalizeE164(input: string | number, options?: { defaultCountryCode?: string }): E164Result
export declare function toE164(input: string | number, options?: { defaultCountryCode?: string }): string | null
export declare function formatPairingCode(code: string): string
export declare function parsePairingCode(code: string): { valid: boolean, code: string | null, formatted: string | null, reason: string | null }

export interface IdentityRecord {
  lid: string | null
  pn: string | null
  username: string | null
}
export interface IdentityLearnResult {
  ok: boolean
  conflict: string[] | null
  record?: IdentityRecord
  reason: string | null
}
export declare class IdentityRegistry {
  constructor(options?: { maxEntries?: number })
  learn(input?: Record<string, unknown>, options?: { replace?: boolean }): IdentityLearnResult
  learnMany(items?: Record<string, unknown>[], options?: { replace?: boolean }): IdentityLearnResult[]
  resolve(input: string): IdentityRecord | null
  sameUser(a: string, b: string): boolean
  readonly size: number
  clear(): void
}

export interface GroupMetadataCache<T = unknown> {
  get(jid: string, options?: { force?: boolean }): Promise<T>
  fetch(jid: string, options?: { force?: boolean }): Promise<T>
  invalidate(jid: string): boolean
  clear(): void
  stats(): { hits: number, misses: number, shared: number, errors: number, size: number, inflight: number, ttlMs: number, maxEntries: number }
}
export declare function createGroupMetadataCache<T = unknown>(
  conn: { groupMetadata: (jid: string) => Promise<T> },
  options?: { ttlMs?: number, maxEntries?: number, now?: () => number }
): GroupMetadataCache<T>

export interface HealthSnapshot {
  score: number
  status: 'healthy' | 'degraded' | 'critical'
  connection: string
  uptimeMs: number
  windowMs: number
  ack: { count: number, p50Ms: number | null, p95Ms: number | null, lastAt: number | null }
  keepalive: { count: number, p95Ms: number | null, lastAt: number | null }
  offlineQueue: number | null
  recent: { retries: number, errors: number, rateLimited: number, disconnects: number }
  totals: { acks: number, retries: number, errors: number, rateLimited: number, disconnects: number, keepalives: number }
  checkedAt: string
}
export interface HealthMonitor {
  snapshot(): HealthSnapshot
  healthScore(): HealthSnapshot
  recordAck(latencyMs?: number | null): void
  recordKeepalive(latencyMs?: number | null): void
  recordRetry(code?: number | string | null): void
  recordError(code?: number | string | null): void
  recordDisconnect(code?: number | string | null): void
  setOfflineQueue(value: number | null): void
  setConnection(value: string): void
  dispose(): void
}
export declare function createHealthMonitor(
  conn?: Record<string, unknown> | null,
  options?: { windowMs?: number, onTelemetry?: ((snapshot: HealthSnapshot) => void) | null, now?: () => number }
): HealthMonitor

export interface ReplayEvent {
  type: string
  at?: number
  payload: unknown
}
export interface ReplayFixture {
  format: 'baileys-replay'
  version: 1
  exportedAt?: string
  events: ReplayEvent[]
}
export declare class ReplayRecorder {
  constructor(options?: { maxEvents?: number, enabled?: boolean, now?: () => number })
  sanitize(value: unknown, depth?: number): unknown
  record(type: string, payload?: unknown): ReplayEvent | null
  bind(ev: { on: (type: string, handler: (payload: unknown) => void) => unknown, off?: unknown }, types?: string[]): this
  export(): ReplayFixture
  clear(): void
  dispose(): void
}
export declare function createReplayRecorder(options?: { maxEvents?: number, enabled?: boolean, now?: () => number }): ReplayRecorder
export declare function sanitizeForReplay(value: unknown, options?: { maxEvents?: number }): unknown
export declare function builtinFixtures(): ReplayFixture
export declare function runReplay(
  fixture: ReplayFixture | ReplayEvent[],
  handler?: ((type: string, payload: unknown, event: ReplayEvent) => unknown) | null
): Promise<{ ok: boolean, total: number, handled: number, byType: Record<string, number>, statusCodes: Record<string, number> }>
export declare function runFixtureKit(
  handler?: ((type: string, payload: unknown, event: ReplayEvent) => unknown) | null
): Promise<{ ok: boolean, total: number, handled: number, byType: Record<string, number>, statusCodes: Record<string, number> }>

export interface DoctorReport {
  ok: boolean
  runtime: { node: string, bun: string | null, platform: string, arch: string }
  optional: { ffmpeg: boolean, canvas: boolean, sharp: boolean }
  waWeb: { bundled: string | null, latest: string | null, drift: string }
  auth: { provided: boolean, exists: boolean, files: number, bytes: number, credsPresent: boolean, credsParseable: boolean | null }
  checks: { id: string, status: string, detail: string | null }[]
  checkedAt: string
}
export declare function runDoctor(options?: {
  authDir?: string | null
  cwd?: string
  waVersion?: number[] | string
  latestWaVersion?: number[] | string | null
}): Promise<DoctorReport>
export declare function formatDoctor(report: DoctorReport): string
