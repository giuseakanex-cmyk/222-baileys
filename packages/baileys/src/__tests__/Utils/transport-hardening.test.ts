import { Boom } from '@hapi/boom'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { proto } from 'protococktail'
import { deflateSync } from 'zlib'
import { WebSocketClient } from '../../Socket/Client'
import { buildXmppPingReply, isQueryRateLimited, validatePairingRequest } from '../../Socket/socket'
import type { CacheStore, SocketConfig, WAMediaUploadFunction } from '../../Types'
import { DisconnectReason } from '../../Types'
import { HISTORY_INFLATE_LIMIT_BYTES, HistoryInflateLimitError, inflateHistoryPayload } from '../../Utils/history'
import { applyMediaCacheHit, prepareWAMessageMedia } from '../../Utils/messages'
import { buildFfmpegThumbnailArgs, FFMPEG_THUMBNAIL_TIMEOUT_MS } from '../../Utils/messages-media'
import { defaultReconnectPolicy } from '../../Utils/reconnect'

describe('transport hardening', () => {
	it('limits history inflate with a dedicated error', async () => {
		expect(HISTORY_INFLATE_LIMIT_BYTES).toBe(256 * 1024 * 1024)
		await expect(inflateHistoryPayload(deflateSync(Buffer.alloc(2048)), 1024)).rejects.toBeInstanceOf(
			HistoryInflateLimitError
		)
		await expect(inflateHistoryPayload(deflateSync(Buffer.from('ok')), 1024)).resolves.toEqual(Buffer.from('ok'))
	})

	it('marks tempBanned and banned as fatal reconnect reasons', () => {
		expect(DisconnectReason.tempBanned).toBe(402)
		expect(DisconnectReason.banned).toBe(406)
		for (const statusCode of [402, 406]) {
			expect(defaultReconnectPolicy({ statusCode, initiatedBy: 'server', attempt: 1, isLoggedIn: true } as any)).toBe(
				false
			)
		}
	})

	it('validates pairing input before any creds mutation path', () => {
		expect(validatePairingRequest('+39 333 0000000', 'ABCD1234')).toEqual({
			phoneNumber: '393330000000',
			pairingCode: 'ABCD1234'
		})
		expect(() => validatePairingRequest('', undefined)).toThrow('digits')
		expect(() => validatePairingRequest('39333', 'abcd1234')).toThrow('uppercase')
		expect(() => validatePairingRequest('39333', 'ABC-1234')).toThrow('uppercase')
		expect(() => validatePairingRequest('39333', 'ABC123')).toThrow('uppercase')
	})

	it('builds an xmpp ping reply only for the ping shape', () => {
		expect(
			buildXmppPingReply({
				tag: 'iq',
				attrs: { id: 'p1', type: 'get', from: 's.whatsapp.net' },
				content: [{ tag: 'ping', attrs: { xmlns: 'urn:xmpp:ping' } }]
			} as any)
		).toEqual({ tag: 'iq', attrs: { to: 's.whatsapp.net', type: 'result', id: 'p1' } })
		expect(
			buildXmppPingReply({
				tag: 'iq',
				attrs: { id: 'p1', type: 'get' },
				content: [{ tag: 'ping', attrs: { xmlns: 'w:p' } }]
			} as any)
		).toBeUndefined()
	})

	it('detects rate limited query errors', () => {
		expect(isQueryRateLimited(new Boom('slow down', { statusCode: 429 }))).toBe(true)
		expect(isQueryRateLimited(Object.assign(new Boom('rate-overlimit'), { data: 429 }))).toBe(true)
		expect(isQueryRateLimited(new Boom('nope', { statusCode: 400 }))).toBe(false)
		expect(isQueryRateLimited(new Boom('Timed out waiting for response to query abc429', { statusCode: 408 }))).toBe(
			false
		)
	})

	it('builds hardened ffmpeg thumbnail args', () => {
		const args = buildFfmpegThumbnailArgs('/tmp/in.mp4', '/tmp/out.jpg', '00:00:00', { width: 32, height: 32 })
		expect(FFMPEG_THUMBNAIL_TIMEOUT_MS).toBeGreaterThan(0)
		expect(args[0]).toBe('-nostdin')
		expect(args).toContain('-protocol_whitelist')
		expect(args.join(' ')).not.toContain('http')
		expect(args).toContain('/tmp/in.mp4')
	})

	it('reports send errors without an open socket and closes with grace', async () => {
		const client = new WebSocketClient(new URL('ws://127.0.0.1:1/ws/chat'), {
			connectTimeoutMs: 1000
		} as SocketConfig)
		const error = await new Promise<Error | undefined>(resolve => {
			expect(client.send(Buffer.from('x'), err => resolve(err))).toBe(false)
		})
		expect(error?.message).toContain('not open')
		await expect(client.close(10)).resolves.toBeUndefined()
	})

	it('does not inherit caption, context or view-once wrappers from media cache', () => {
		const cached = proto.Message.fromObject({
			imageMessage: {
				url: 'https://example.invalid/a.enc',
				directPath: '/a.enc',
				caption: 'cached caption',
				contextInfo: { stanzaId: 'old' }
			}
		})
		const hit = applyMediaCacheHit(cached, 'image', { mimetype: 'image/jpeg' })
		expect(hit.imageMessage?.directPath).toBe('/a.enc')
		expect(hit.imageMessage?.caption).toBeFalsy()
		expect(hit.imageMessage?.contextInfo).toBeFalsy()
		expect((hit as any).viewOnceMessage).toBeFalsy()
		const withCaption = applyMediaCacheHit(cached, 'image', { caption: 'fresh', mimetype: 'image/jpeg' })
		expect(withCaption.imageMessage?.caption).toBe('fresh')
	})

	it('keys local media cache by size and mtime', async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'media-cache-'))
		const file = path.join(dir, 'img.bin')
		fs.writeFileSync(file, Buffer.from('first-content'))
		const store = new Map<string, Buffer>()
		const mediaCache: CacheStore = {
			get: <T>(key: string) => store.get(key) as T | undefined,
			set: <T>(key: string, value: T) => {
				store.set(key, value as Buffer)
			},
			del: (key: string) => store.delete(key),
			flushAll: () => store.clear()
		}
		let uploads = 0
		const upload: WAMediaUploadFunction = async () => {
			uploads++
			return { mediaUrl: 'https://example.invalid/a.enc', directPath: `/a${uploads}.enc` }
		}

		const first = await prepareWAMessageMedia(
			{ image: { url: file }, caption: 'one', jpegThumbnail: '' },
			{ upload, mediaCache }
		)
		const second = await prepareWAMessageMedia({ image: { url: file }, jpegThumbnail: '' }, { upload, mediaCache })
		expect(uploads).toBe(1)
		expect(second.imageMessage?.caption).toBeFalsy()
		expect(second.imageMessage?.directPath).toBe(first.imageMessage?.directPath)
		fs.writeFileSync(file, Buffer.from('second-content-longer'))
		const later = new Date(Date.now() + 5000)
		fs.utimesSync(file, later, later)
		const third = await prepareWAMessageMedia({ image: { url: file }, jpegThumbnail: '' }, { upload, mediaCache })
		expect(uploads).toBe(2)
		expect(third.imageMessage?.directPath).not.toBe(first.imageMessage?.directPath)
		fs.rmSync(dir, { recursive: true, force: true })
	})
})
