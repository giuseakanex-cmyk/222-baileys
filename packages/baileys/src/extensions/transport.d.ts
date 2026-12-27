export interface HistoryChunkLike {
  syncType?: number | null
  chunkOrder?: number | null
  progress?: number | null
  isLatest?: boolean
  peerDataRequestSessionId?: string | null
  messages?: Array<{ key?: { id?: string, remoteJid?: string } }>
  [key: string]: unknown
}
export interface HistorySyncSnapshot {
  key: string
  syncType: number | null
  orders: number[]
  missingOrders: number[]
  duplicates: number
  failures: number
  progress: number | null
  isLatest: boolean
  lastChunkOrder: number | null
  complete: boolean
  updatedAt: number | null
}
export declare function historyChunkKey(chunk?: HistoryChunkLike): string | null
export declare class HistoryChunkTracker {
  constructor(options?: { maxChunks?: number, maxRetries?: number })
  observe(chunk?: HistoryChunkLike): { key: string | null, duplicate: boolean, tracked: boolean, attempts?: number, state: HistorySyncSnapshot }
  recordSuccess(chunkOrKey: HistoryChunkLike | string): boolean
  recordFailure(chunkOrKey: HistoryChunkLike | string, error?: unknown): { key: string | null, failures: number, retry: boolean }
  shouldRetry(chunkOrKey: HistoryChunkLike | string): boolean
  missingOrders(chunk?: HistoryChunkLike): number[]
  snapshot(): { syncs: HistorySyncSnapshot[], trackedChunks: number, doneChunks: number }
  snapshot(chunk: HistoryChunkLike): HistorySyncSnapshot
  bind(ev: { on: Function, off?: Function }, handler: (chunk: HistoryChunkLike, observed: unknown) => unknown, options?: { skipDuplicates?: boolean }): () => void
  reset(): this
}
export declare function createHistoryChunkTracker(options?: { maxChunks?: number, maxRetries?: number }): HistoryChunkTracker
export declare const TARGETED_RELAY_POLICY: Readonly<{ participant: boolean, isSecret: boolean, protected: boolean, me: boolean, reason: string }>
export declare function targetedRelayCapabilities(conn?: unknown): { participant: boolean, isSecret: boolean, protected: boolean, me: boolean, reason: string, relayMessage: boolean }
export interface TargetedRelayOptionsInput {
  participant?: string | { jid?: string, id?: string, count?: number } | null
  count?: number
  messageId?: string | null
  isSecret?: boolean
  protected?: boolean
  me?: boolean
  additionalNodes?: unknown[] | null
  additionalAttributes?: Record<string, string> | null
}
export declare function buildTargetedRelayOptions(jid: string, options?: TargetedRelayOptionsInput): Record<string, unknown>
export declare function relayTargeted(conn: unknown, jid: string, message: Record<string, unknown>, options?: TargetedRelayOptionsInput): Promise<unknown>
export interface WrapperInspection {
  wrappers: string[]
  botForwarded: boolean
  viewOnce: boolean
  ephemeral: boolean
  innerTypes: string[]
}
export declare function inspectMessageWrapper(value?: unknown): WrapperInspection
export declare const WRAPPER_POLICY: Readonly<{ viewOnceAutoWrap: boolean, botForwarded: string, reason: string }>
export declare function validateOutgoingWrapper(content: unknown, options?: { allowViewOnce?: boolean, allowBotForwarded?: boolean }): WrapperInspection
export declare function botForwardedWrapper(content: Record<string, unknown>, options?: { force?: boolean }): Record<string, unknown>
