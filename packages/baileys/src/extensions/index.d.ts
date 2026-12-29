export * from './helpers.js'
export * from './jid.js'
export * from './queue.js'
export * from './extras.js'
export * from './advanced.js'
export * from './toolkit.js'
export * from './plus.js'
export * from './frontier.js'
export * from './next.js'
export * from './calls.js'
export * from './protocol.js'
export * from './fun.js'
export * from './transport.js'
export * from './responses.js'
export * from './signature.js'
export declare const RateLimiter: any
export declare const advanced: any
export declare const backoffDelay: any
export declare const baileys: any
export declare const baileysVersion: '8.1.1'
export declare function createSocket(options?: Record<string, unknown>, config?: { rateLimit?: Record<string, unknown>, lidPnMap?: unknown, banner?: boolean, health?: boolean | Record<string, unknown>, telemetry?: ((snapshot: unknown) => void) | null, replay?: boolean | Record<string, unknown>, groupMetadataCache?: boolean | Record<string, unknown>, identity?: boolean | Record<string, unknown> }): any
export declare const disconnectAction: any
export declare const extras: any
export declare const helpers: any
export declare const jidTools: any
export declare function loadVoip(): Promise<any>
export declare function printBanner(stream?: { isTTY?: boolean, write?: (text: string) => unknown }): string
export declare const frontier: any
export declare const calls: any
export declare const protocol: any
export declare const fun: any
export declare const next: any
export declare const transport: any
export declare const responses: any
export declare const plus: any
export declare const sleep: any
export declare const toolkit: any
export declare const signature: any
export declare const extensionsVersion: '1.1.0'
export declare const withReconnect: any

declare const _default: any
export default _default
