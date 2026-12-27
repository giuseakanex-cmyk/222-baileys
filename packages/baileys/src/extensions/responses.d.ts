export interface DecodedResponse {
  kind: 'button' | 'list' | 'native-flow' | 'a2ui' | 'poll' | 'event' | 'location-request'
  id: string | null
  text: string
  value: unknown
  selected: string[]
  action: string | null
  sender: { jid: string | null, altJid: string | null, participant: string | null, remoteJid: string | null, pushName: string | null, username: string | null, fromMe: boolean }
  context: { stanzaId: string | null, participant: string | null, remoteJid: string | null, quotedMessage: unknown }
  messageKey: unknown
  timestampMs: number | null
  [key: string]: unknown
}
export declare function decodeResponse(message: unknown, options?: { pollOptions?: string[], options?: string[] }): DecodedResponse | null
export declare const parseResponse: typeof decodeResponse
export interface CleanVoterName {
  jid: string | null
  altJid: string | null
  name: string
  username: string | null
  displayName: string
}
export declare function cleanVoterName(voter: unknown, options?: { contacts?: unknown, resolveName?: Function | null, lidPnMap?: unknown }): CleanVoterName
export interface PollResultSnapshot {
  name: string
  totalVoters: number
  totalVotes: number
  results: Array<{ option: string, optionName: string, votes: number, count: number, voters: CleanVoterName[], percent: number }>
  winners: string[]
  pollVotes: Array<{ optionName: string, optionVoteCount: number }>
}
export declare function getPollResultSnapshot(input?: Record<string, unknown>, options?: Record<string, unknown>): PollResultSnapshot
export declare const pollResultSnapshot: typeof getPollResultSnapshot
export declare function formatPollResultSnapshot(snapshot: PollResultSnapshot, options?: { includeVoters?: boolean }): string
export declare function sendPollResultSnapshot(conn: unknown, jid: string, input?: Record<string, unknown>, options?: Record<string, unknown>): Promise<{ snapshot: PollResultSnapshot, message: unknown, votersMessage: unknown }>
export declare function formatEventInviteText(options: Record<string, unknown>): string
export declare function sendEventInvite(conn: unknown, jid: string, options: Record<string, unknown>): Promise<unknown>
export declare function cancelLocationRequest(conn: unknown, jid: string, request: unknown, options?: { quoted?: unknown, fallbackText?: boolean | string }): Promise<unknown>
export declare const RICH_SECTION_POLICY: Readonly<{ task: string, progress: string, tip: string, nativePrimitiveVerified: boolean, reason: string }>
export interface RichSection {
  kind: 'task' | 'progress' | 'tip'
  nativePrimitiveVerified: boolean
  fallbackText: string
  builder: unknown
  percent?: number
}
export declare function richTaskSection(options?: { title?: string, tasks?: unknown[] }): RichSection
export declare function richProgressSection(options?: { title?: string, value?: number | null, total?: number | null, percent?: number | null, steps?: unknown[] }): RichSection
export declare function richTipSection(options?: { title?: string, text?: string, suggestion?: string | null }): RichSection
export declare function sendRichTask(conn: unknown, jid: string, options?: Record<string, unknown>): Promise<unknown>
export declare function sendRichProgress(conn: unknown, jid: string, options?: Record<string, unknown>): Promise<unknown>
export declare function sendRichTip(conn: unknown, jid: string, options?: Record<string, unknown>): Promise<unknown>
