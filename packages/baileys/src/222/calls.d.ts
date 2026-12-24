export declare class CallSuite222 {
  constructor(conn: any, options?: any)
  readonly busy: boolean
  active: any
  activeInfo: any
  ready(): Promise<any>
  startDirect(jid: string, options?: any): Promise<any>
  startGroupRing(groupJid: string, options?: any): Promise<any>
  ongoingGroupCall(groupJid: string): any
  pendingGroupOffer(groupJid: string): any
  parkedVoiceChat(groupJid?: string): any
  parkVoiceChat(groupJid: string): Promise<any>
  discoverVoiceChat(groupJid: string, waitMs?: number): Promise<any>
  ensurePresence(): Promise<boolean>
  joinExistingGroupCall(groupJid: string, options?: any): Promise<any>
  startVoiceChat(groupJid: string, options?: any): Promise<{ call: any | null; native: boolean; link: any; linkOnly?: boolean; nativeMode?: string; nativeAttempt?: string; nativeVerified?: boolean; rosterSeen?: boolean; nativeError?: any; joinError?: any }>
  createLink(media?: 'audio' | 'video'): Promise<{ token: string; media: string; url: string }>
  previewLink(link: string, media?: 'audio' | 'video'): Promise<any>
  joinLink(link: string, options?: any): Promise<any>
  autoAnswer(minutes?: number, media?: any): Promise<number>
  cancelAutoAnswer(): void
  stop(): Promise<boolean>
  playAudio(file: string, options?: { loop?: boolean; closeOnMediaEnd?: boolean }): any
  playVideo(file: string, options?: any): any
  playMedia(media: any, options?: { video?: boolean; loop?: boolean; audioLoop?: boolean; videoLoop?: boolean; closeOnMediaEnd?: boolean }): any
  waitActive(call: any, timeoutMs?: number): Promise<any>
  requireActive(method?: string): any
  roster(): any
  raiseHand(raised?: boolean): Promise<{ raised: boolean }>
  wave(): Promise<{ waved: boolean }>
  react(emoji?: string): { emoji: string }
  setMuted(muted?: boolean): Promise<{ muted: boolean }>
  startScreenShare(screenShareId?: number): Promise<{ screenShare: boolean }>
  stopScreenShare(): Promise<{ screenShare: boolean }>
  invite(jid: string): Promise<{ invited: string }>
  ring(jid: string): Promise<{ ringing: string }>
  setApprovalRequired(required?: boolean): Promise<{ approvalRequired: boolean }>
  admit(jid: string): Promise<{ admitted: string }>
  deny(jid: string): Promise<{ denied: string }>
  acceptVideo(options?: any): Promise<{ video: boolean }>
  startVideo(options?: any): Promise<{ video: boolean }>
  stopVideo(): Promise<{ video: boolean }>
}
export declare function getCallSuite(conn: any, options?: any): CallSuite222
export declare function startCall222(conn: any, options?: any): Promise<any>
