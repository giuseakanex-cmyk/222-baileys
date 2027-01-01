export declare class SafeMentionError extends Error { target: unknown }
export declare function normalizePnJid(value: unknown): string | null
export declare class IdentityEngine { constructor(options?: any); learn(record: any): any; resolveIdentity(input: string, groupJid?: string): Promise<any> }
export declare function buildSafeMentions(text: string, targets?: any[], options?: any): Promise<{ text: string; mentions: string[] }>
export declare function sendSafeMention(sock: any, jid: string, text: string, targets: any[], options?: any): Promise<any>
export declare function createMessageDeduper(options?: any): any
export declare function createReconnectManager(options?: any): any
export declare function createOutboundQueue(options?: any): any
export declare function runAbortable(command: string, args?: string[], options?: any): Promise<any>
export declare function redactSecrets(value: any): any
export declare function isRetryRecipient(original: any, requesterJid: string): boolean
