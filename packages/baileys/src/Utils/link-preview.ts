import { Boom } from '@hapi/boom'
import { promises as dns } from 'dns'
import http from 'http'
import https, { type Agent } from 'https'
import { BlockList, isIP, type LookupFunction } from 'net'
import { Readable, Transform } from 'stream'
import zlib from 'zlib'
import type { WAMediaUploadFunction, WAUrlInfo } from '../Types'
import { toHeaderRecord } from './headers'
import { getCustomGlobalDispatcher, httpFetch, REDIRECT_STATUSES } from './http-request'
import type { ILogger } from './logger'
import { prepareWAMessageMedia } from './messages'
import { extractImageThumb } from './messages-media'

const THUMBNAIL_WIDTH_PX = 192
const MAX_PREVIEW_REDIRECTS = 5
/** only the <head> matters for a preview; stop reading pages after this many bytes */
const MAX_PREVIEW_HTML_BYTES = 2 * 1024 * 1024

/** Addresses a link preview must never reach: loopback, private, link-local and other non-public ranges */
const NON_PUBLIC_ADDRESSES = new BlockList()
for (const [network, prefix] of [
	['0.0.0.0', 8],
	['10.0.0.0', 8],
	['100.64.0.0', 10],
	['127.0.0.0', 8],
	['169.254.0.0', 16],
	['172.16.0.0', 12],
	['192.0.0.0', 24],
	['192.0.2.0', 24],
	['192.168.0.0', 16],
	['198.18.0.0', 15],
	['198.51.100.0', 24],
	['203.0.113.0', 24],
	['224.0.0.0', 4],
	['240.0.0.0', 4]
] as const) {
	NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, 'ipv4')
}

for (const [network, prefix] of [
	// unspecified, loopback and IPv4-compatible (::a.b.c.d)
	['::', 96],
	// IPv4-translated (SIIT)
	['::ffff:0:0:0', 96],
	// NAT64, well-known and local-use prefixes
	['64:ff9b::', 96],
	['64:ff9b:1::', 48],
	['100::', 64],
	['2001:db8::', 32],
	['3fff::', 20],
	['2002::', 16],
	['fc00::', 7],
	['fe80::', 10],
	// deprecated site-local
	['fec0::', 10],
	['ff00::', 8]
] as const) {
	NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, 'ipv6')
}

const isPublicAddress = (address: string) => {
	const family = isIP(address)
	if (!family) return false
	// BlockList matches IPv4-mapped IPv6 addresses (::ffff:a.b.c.d) against the IPv4 rules
	return !NON_PUBLIC_ADDRESSES.check(address, family === 6 ? 'ipv6' : 'ipv4')
}

const nonPublicAddressError = () =>
	new Boom('Link preview URL does not resolve to a public address', { statusCode: 403 })

const resolvePublicAddresses = async (hostname: string) => {
	const addresses = await dns.lookup(hostname, { all: true, verbatim: true })
	if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
		throw nonPublicAddressError()
	}

	return addresses
}

/**
 * Throws unless `url` is http(s) and every address its host resolves to is public.
 * Link previews fetch URLs taken from message text and from the fetched page,
 * so without this a preview can reach services on the local network.
 * @returns the first resolved address
 */
export const assertPublicHttpUrl = async (url: string) => {
	let parsed: URL
	try {
		parsed = new URL(url)
	} catch {
		throw new Boom('Invalid link preview URL', { statusCode: 400 })
	}

	if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
		throw new Boom('Link preview URL must use http or https', { statusCode: 400 })
	}

	const addresses = await resolvePublicAddresses(parsed.hostname.replace(/^\[|\]$/g, ''))
	return addresses[0]!.address
}

/**
 * DNS lookup for preview connections. Checking the address here, when the socket
 * connects, means a host cannot pass the check and then resolve somewhere else.
 */
const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
	resolvePublicAddresses(hostname).then(
		addresses => {
			if (options.all) {
				callback(null, addresses)
			} else {
				callback(null, addresses[0]!.address, addresses[0]!.family)
			}
		},
		error => callback(error, '', 0)
	)
}

type PreviewFetchOptions = URLGenerationOptions['fetchOpts']

/** Errors the stream once more than `maxBytes` have passed through */
const limitBytes = (body: Readable, maxBytes: number | undefined): Readable => {
	if (!maxBytes) {
		return body
	}

	let seen = 0
	const limited = new Transform({
		transform(chunk: Buffer, _encoding, callback) {
			seen += chunk.length
			if (seen > maxBytes) {
				callback(new Boom('Link preview image exceeds maxContentLength', { statusCode: 413 }))
			} else {
				callback(null, chunk)
			}
		}
	})
	body.on('error', err => limited.destroy(err))
	limited.on('close', () => body.destroy())
	return body.pipe(limited)
}

type PreviewResponse = {
	url: string
	status: number
	headers: Record<string, string>
	body: Readable
}

/**
 * Headers sent to an origin other than the one the preview was requested for.
 * Any other header (Authorization, Cookie, an API key) may be a credential
 * for the requested origin, so it is not sent elsewhere.
 */
const CROSS_ORIGIN_HEADERS = new Set([
	'accept',
	'accept-language',
	'accept-encoding',
	'user-agent',
	'cache-control',
	'pragma'
])

const headersForOrigin = (headers: Record<string, string>, credentialOrigin: string, url: URL) => {
	if (url.origin === credentialOrigin) {
		return headers
	}

	return Object.fromEntries(Object.entries(headers).filter(([name]) => CROSS_ORIGIN_HEADERS.has(name)))
}

const createDecoder = (coding: string) => {
	switch (coding) {
		case 'gzip':
		case 'x-gzip':
			return zlib.createGunzip()
		case 'deflate':
			return zlib.createInflate()
		case 'br':
			return zlib.createBrotliDecompress()
		default:
			throw new Boom(`Unsupported content encoding for link preview: ${coding}`, { statusCode: 415 })
	}
}

/**
 * node http does not decode response bodies, unlike fetch. Codings are listed in
 * the order they were applied, so they are undone from last to first.
 */
const decodeBody = (res: http.IncomingMessage): Readable => {
	const codings = (res.headers['content-encoding'] ?? '')
		.split(',')
		.map(coding => coding.trim().toLowerCase())
		.filter(coding => coding && coding !== 'identity')
		.reverse()

	let body: Readable = res
	for (const coding of codings) {
		const decoder = createDecoder(coding)
		const source = body
		source.on('error', err => decoder.destroy(err))
		decoder.on('close', () => source.destroy())
		body = source.pipe(decoder)
	}

	return body
}

/** One request with node http(s), with the address checked at connect time */
const requestDirect = (url: URL, headers: Record<string, string>, signal: AbortSignal | undefined) =>
	new Promise<PreviewResponse>((resolve, reject) => {
		const client = url.protocol === 'https:' ? https : http
		let responded = false
		const req = client.request(url, { method: 'GET', headers, lookup: publicOnlyLookup, agent: false, signal }, res => {
			responded = true
			const responseHeaders: Record<string, string> = {}
			for (const [key, value] of Object.entries(res.headers)) {
				if (typeof value !== 'undefined') {
					responseHeaders[key] = Array.isArray(value) ? value.join(', ') : value
				}
			}

			const status = res.statusCode ?? 0
			let body: Readable = res
			try {
				// only a 2xx body is read; redirect and error bodies are discarded undecoded
				if (status >= 200 && status < 300) {
					body = decodeBody(res)
				}
			} catch (error) {
				res.destroy()
				reject(error)
				return
			}

			resolve({ url: url.toString(), status, headers: responseHeaders, body })
		})
		req.on('error', reject)
		// some responses (an upgrade, for one) close the request without a response or an error
		req.on('close', () => {
			if (!responded) {
				reject(new Boom('Link preview request closed without a response', { statusCode: 502 }))
			}
		})
		req.end()
	})

/**
 * One request through fetch. Used when the app routes requests through its own
 * agent, dispatcher or a proxyUrl: the proxy connects, so only the pre-check applies.
 */
const requestViaFetch = async (
	url: URL,
	headers: Record<string, string>,
	signal: AbortSignal | undefined,
	{ agent, dispatcher, proxyUrl }: PreviewFetchOptions
): Promise<PreviewResponse> => {
	const response = await httpFetch(proxyUrl ? proxyUrl + url.toString() : url.toString(), {
		agent,
		dispatcher,
		method: 'GET',
		headers,
		redirect: 'manual',
		signal
	})
	return {
		url: url.toString(),
		status: response.status,
		headers: toHeaderRecord(response.headers),
		body: response.body ? Readable.fromWeb(response.body as any) : Readable.from([])
	}
}

/** Ends the wait for `promise` when `signal` aborts; a late result is ignored */
const untilAborted = <T>(promise: Promise<T>, signal: AbortSignal | undefined) => {
	if (!signal) {
		return promise
	}

	signal.throwIfAborted()
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => reject(signal.reason)
		signal.addEventListener('abort', onAbort, { once: true })
		promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
	})
}

/** URL.parse, which Node 20.0 lacks */
const parseUrl = (url: string, base?: string) => {
	try {
		return new URL(url, base)
	} catch {
		return undefined
	}
}

/**
 * Resolves a redirect. With a prefix proxy, a Location that points back through
 * the proxy at a full URL is unwrapped to that URL. Any other Location is taken
 * as passed through from the target, so it resolves against the target.
 */
const resolveRedirect = (location: string, current: URL, proxyUrl: string | undefined) => {
	if (proxyUrl) {
		const viaProxy = parseUrl(location, proxyUrl + current.toString())?.toString()
		const target = viaProxy?.startsWith(proxyUrl) ? parseUrl(viaProxy.slice(proxyUrl.length)) : undefined
		if (target?.protocol === 'http:' || target?.protocol === 'https:') {
			return target
		}
	}

	return new URL(location, current)
}

/**
 * Fetches a URL for a link preview. Every hop, redirects included, must be
 * http(s) and resolve to public addresses only. Headers other than
 * CROSS_ORIGIN_HEADERS are only sent to `credentialOrigin`, which defaults to
 * the origin of `url`.
 */
const fetchPreviewResource = async (
	url: string,
	fetchOpts: PreviewFetchOptions,
	credentialOrigin?: string
): Promise<PreviewResponse> => {
	const headers = toHeaderRecord(fetchOpts.headers)
	const signal = typeof fetchOpts.timeout === 'number' ? AbortSignal.timeout(fetchOpts.timeout) : undefined
	let current = new URL(url)
	credentialOrigin ??= current.origin
	for (let redirects = 0; ; redirects++) {
		// also covers IP literals, which skip the connect-time lookup
		await untilAborted(assertPublicHttpUrl(current.toString()), signal)
		const hopHeaders = headersForOrigin(headers, credentialOrigin, current)
		const response =
			fetchOpts.agent || fetchOpts.dispatcher || fetchOpts.proxyUrl || getCustomGlobalDispatcher()
				? await requestViaFetch(current, hopHeaders, signal, fetchOpts)
				: await requestDirect(current, hopHeaders, signal)
		const location = response.headers['location']
		if (REDIRECT_STATUSES.has(response.status) && location) {
			response.body.destroy()
			if (redirects >= MAX_PREVIEW_REDIRECTS) {
				throw new Boom('Too many redirects for link preview', { statusCode: 400 })
			}

			current = resolveRedirect(location, current, fetchOpts.proxyUrl)
			continue
		}

		if (response.status < 200 || response.status >= 300) {
			response.body.destroy()
			// Boom only takes error statuses; anything else (a 304, say) is reported as a bad gateway
			throw new Boom('Failed to fetch link preview resource', {
				statusCode: response.status >= 400 ? response.status : 502,
				data: { status: response.status }
			})
		}

		return response
	}
}

const readPreviewHtml = async ({ body, headers }: PreviewResponse) => {
	const chunks: Buffer[] = []
	let length = 0
	for await (const chunk of body) {
		chunks.push(chunk)
		length += chunk.length
		if (length >= MAX_PREVIEW_HTML_BYTES) {
			// leaving the loop destroys the stream
			break
		}
	}

	const charset = /charset=\s*(?:"([^"]*)"|([^;\s]+))/i
		.exec(headers['content-type'] ?? '')
		?.slice(1)
		.find(Boolean)
		?.trim()
	let decoder: TextDecoder
	try {
		decoder = new TextDecoder(charset || 'utf-8')
	} catch {
		decoder = new TextDecoder('utf-8')
	}

	return decoder.decode(Buffer.concat(chunks).subarray(0, MAX_PREVIEW_HTML_BYTES))
}

/** Fetches an image and generates a thumbnail for it */
const getCompressedJpegThumbnail = async (
	url: string,
	{ thumbnailWidth, fetchOpts }: URLGenerationOptions,
	credentialOrigin: string
) => {
	const { body: unlimited } = await fetchPreviewResource(url, fetchOpts, credentialOrigin)
	const body = limitBytes(unlimited, fetchOpts.maxContentLength)
	const result = await extractImageThumb(body, thumbnailWidth)
	return result
}

export type URLGenerationOptions = {
	thumbnailWidth: number
	fetchOpts: {
		/** Timeout in ms */
		timeout: number
		proxyUrl?: string
		/** undici dispatcher (for example a ProxyAgent). The address is checked before each request, not when the dispatcher connects. */
		dispatcher?: RequestInit['dispatcher']
		/** Node http(s) Agent (for example an HttpsProxyAgent), checked the same way as `dispatcher` */
		agent?: Agent
		/** refuse thumbnail images larger than this many bytes */
		maxContentLength?: number
		headers?: HeadersInit
	}
	uploadImage?: WAMediaUploadFunction
	logger?: ILogger
}

type PreviewInfo = {
	title?: string
	description?: string
	images: string[]
	url: string
}

const MAX_PREVIEW_META_TAGS = 500
const MAX_PREVIEW_TAG_CHARS = 16 * 1024
const MAX_PREVIEW_IMAGES = 10

const NAMED_ENTITIES: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: ' ',
	copy: '©',
	reg: '®',
	trade: '™',
	hellip: '…',
	mdash: '—',
	ndash: '–',
	lsquo: '‘',
	rsquo: '’',
	ldquo: '“',
	rdquo: '”'
}

const decodeHtmlEntities = (value: string) =>
	value.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z][a-zA-Z0-9]{1,10});/g, (match, entity: string) => {
		if (entity.startsWith('#')) {
			const code =
				entity[1] === 'x' || entity[1] === 'X' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10)
			if (!Number.isFinite(code) || code < 0x20 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
				return ' '
			}

			return String.fromCodePoint(code)
		}

		return NAMED_ENTITIES[entity.toLowerCase()] ?? match
	})

const cleanPreviewText = (value: string | undefined, maxChars: number) => {
	if (!value) {
		return undefined
	}

	const cleaned = decodeHtmlEntities(value).replace(/\s+/g, ' ').trim().slice(0, maxChars).trim()
	return cleaned || undefined
}

const parseTagAttributes = (tag: string) => {
	const attributes: Record<string, string> = {}
	const pattern = /([a-zA-Z][a-zA-Z0-9:_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`>]+))/g
	let match: RegExpExecArray | null
	while ((match = pattern.exec(tag)) !== null) {
		const name = match[1]!.toLowerCase()
		if (!(name in attributes)) {
			attributes[name] = match[2] ?? match[3] ?? match[4] ?? ''
		}
	}

	return attributes
}

const findTagEnd = (html: string, start: number) => {
	let quote: string | undefined
	const limit = Math.min(html.length, start + MAX_PREVIEW_TAG_CHARS)
	for (let i = start; i < limit; i++) {
		const char = html[i]
		if (quote) {
			if (char === quote) {
				quote = undefined
			}
		} else if (char === '"' || char === "'") {
			quote = char
		} else if (char === '>') {
			return i
		}
	}

	return -1
}

const resolvePreviewUrl = (value: string | undefined, base: string) => {
	const cleaned = value ? decodeHtmlEntities(value).trim() : ''
	if (!cleaned || cleaned.length > 4096) {
		return undefined
	}

	const resolved = parseUrl(cleaned, base)
	return resolved && (resolved.protocol === 'http:' || resolved.protocol === 'https:') ? resolved.toString() : undefined
}

/**
 * Reads OpenGraph/Twitter metadata and the document title from fetched HTML.
 * Only the head is scanned, with capped tag count and tag size, so malformed
 * or hostile markup cannot make parsing unbounded.
 */
const parsePreviewHtml = (html: string, pageUrl: string): PreviewInfo => {
	const lower = html.toLowerCase()
	const headEnd = lower.indexOf('</head>')
	const head = headEnd >= 0 ? html.slice(0, headEnd) : html
	const headLower = headEnd >= 0 ? lower.slice(0, headEnd) : lower

	let ogTitle: string | undefined
	let twitterTitle: string | undefined
	let ogDescription: string | undefined
	let twitterDescription: string | undefined
	let metaDescription: string | undefined
	let canonical: string | undefined
	const images: string[] = []
	const addImage = (value: string | undefined) => {
		const resolved = resolvePreviewUrl(value, pageUrl)
		if (resolved && images.length < MAX_PREVIEW_IMAGES && !images.includes(resolved)) {
			images.push(resolved)
		}
	}

	let tags = 0
	let cursor = 0
	while (tags < MAX_PREVIEW_META_TAGS) {
		const metaAt = headLower.indexOf('<meta', cursor)
		const linkAt = headLower.indexOf('<link', cursor)
		const at = metaAt < 0 ? linkAt : linkAt < 0 ? metaAt : Math.min(metaAt, linkAt)
		if (at < 0) {
			break
		}

		const afterName = head[at + 5]
		if (afterName && !/[\s/>]/.test(afterName)) {
			cursor = at + 5
			continue
		}

		const end = findTagEnd(head, at)
		if (end < 0) {
			break
		}

		tags++
		cursor = end + 1
		const attributes = parseTagAttributes(head.slice(at, end + 1))
		if (at === metaAt) {
			const key = (attributes['property'] || attributes['name'] || '').toLowerCase()
			const content = attributes['content']
			switch (key) {
				case 'og:title':
					ogTitle ??= content
					break
				case 'twitter:title':
					twitterTitle ??= content
					break
				case 'og:description':
					ogDescription ??= content
					break
				case 'twitter:description':
					twitterDescription ??= content
					break
				case 'description':
					metaDescription ??= content
					break
				case 'og:image':
				case 'og:image:url':
				case 'og:image:secure_url':
				case 'twitter:image':
				case 'twitter:image:src':
					addImage(content)
					break
				case 'og:url':
					canonical ??= resolvePreviewUrl(content, pageUrl)
					break
			}
		} else {
			const rel = (attributes['rel'] || '').toLowerCase()
			if (rel.split(/\s+/).includes('canonical')) {
				canonical ??= resolvePreviewUrl(attributes['href'], pageUrl)
			} else if (rel === 'image_src') {
				addImage(attributes['href'])
			}
		}
	}

	let documentTitle: string | undefined
	const titleAt = headLower.indexOf('<title')
	if (titleAt >= 0) {
		const titleTagEnd = findTagEnd(head, titleAt)
		const titleClose = titleTagEnd >= 0 ? headLower.indexOf('</title>', titleTagEnd) : -1
		if (titleTagEnd >= 0 && titleClose > titleTagEnd && titleClose - titleTagEnd <= MAX_PREVIEW_TAG_CHARS) {
			documentTitle = head.slice(titleTagEnd + 1, titleClose).replace(/<[^>]*>/g, ' ')
		}
	}

	return {
		title: cleanPreviewText(ogTitle ?? twitterTitle ?? documentTitle, 512),
		description: cleanPreviewText(ogDescription ?? twitterDescription ?? metaDescription, 1024),
		images,
		url: canonical ?? pageUrl
	}
}

/**
 * Given a piece of text, checks for any URL present, generates link preview for the same and returns it
 * Return undefined if the fetch failed or no URL was found
 * @param text first matched URL in text
 * @returns the URL info required to generate link preview
 */
export const getUrlInfo = async (
	text: string,
	opts: URLGenerationOptions = {
		thumbnailWidth: THUMBNAIL_WIDTH_PX,
		fetchOpts: { timeout: 3000 }
	}
): Promise<WAUrlInfo | undefined> => {
	try {
		let previewLink = text
		if (!text.startsWith('https://') && !text.startsWith('http://')) {
			previewLink = 'https://' + previewLink
		}

		if (!URL.canParse(previewLink)) {
			return undefined
		}

		// fetched and parsed here, so that every hop goes through the address check
		const response = await fetchPreviewResource(previewLink, opts.fetchOpts)
		const info = parsePreviewHtml(await readPreviewHtml(response), response.url)
		if (info.title) {
			const [image] = info.images

			const urlInfo: WAUrlInfo = {
				'canonical-url': info.url,
				'matched-text': text,
				title: info.title,
				description: info.description,
				originalThumbnailUrl: image
			}

			// the image URL comes from the fetched page, so it goes through the same address check,
			// and gets the caller's headers only if it is on the origin the preview was requested for
			// (not the origin a redirect ended on). A failed image keeps the text preview.
			const pageOrigin = new URL(previewLink).origin
			try {
				if (image && opts.uploadImage) {
					const { body } = await fetchPreviewResource(image, opts.fetchOpts, pageOrigin)
					const { imageMessage } = await prepareWAMessageMedia(
						{ image: { stream: limitBytes(body, opts.fetchOpts.maxContentLength) } },
						{
							upload: opts.uploadImage,
							mediaTypeOverride: 'thumbnail-link',
							logger: opts.logger,
							options: opts.fetchOpts
						}
					)
					urlInfo.jpegThumbnail = imageMessage?.jpegThumbnail?.length
						? Buffer.from(imageMessage.jpegThumbnail)
						: undefined
					// WA Web (WAWebMediaLinkPreviewUtils / WAWebMediaDownloadMmsThumbnail) requires width and height to render HQ previews
					urlInfo.highQualityThumbnail = imageMessage?.width && imageMessage.height ? imageMessage : undefined
				} else if (image) {
					urlInfo.jpegThumbnail = (await getCompressedJpegThumbnail(image, opts, pageOrigin)).buffer
				}
			} catch (error: any) {
				opts.logger?.debug(
					{ err: error instanceof Error ? error.stack : error, url: previewLink },
					'error in generating thumbnail'
				)
			}

			return urlInfo
		}
	} catch (error: any) {
		if (!(error instanceof Error) || !error.message.includes('receive a valid')) {
			throw error
		}
	}
}
