import { Boom } from '@hapi/boom'
import type { NewsletterCreateResponse, SocketConfig, WAMediaUpload } from '../Types'
import type { NewsletterMetadata, NewsletterUpdate } from '../Types'
import { QueryIds, XWAPaths } from '../Types'
import { generateMessageIDV2 } from '../Utils/generics'
import { generateProfilePicture } from '../Utils/messages-media'
import { getBinaryNodeChild } from '../WABinary'
import { makeGroupsSocket } from './groups'
import { executeWMexQuery as genericExecuteWMexQuery } from './mex'

const asRecord = (value: unknown): Record<string, any> | undefined =>
	value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : undefined
const textOf = (value: unknown): string | undefined => {
	if (typeof value === 'string') return value
	const record = asRecord(value)
	return typeof record?.text === 'string' ? record.text : undefined
}

const numberOf = (value: unknown): number | undefined => {
	const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
	return Number.isFinite(parsed) ? parsed : undefined
}

export const extractNewsletterInviteCode = (input: string): string | undefined => {
	const value = String(input || '').trim()
	if (!value) return undefined
	const match = value.match(/(?:whatsapp\.com\/channel\/|channel\/)([A-Za-z0-9_-]+)/i)
	if (match) return match[1]
	return /^[A-Za-z0-9_-]+$/.test(value) ? value : undefined
}

export const flattenNewsletterMetadata = (raw: unknown): NewsletterMetadata | null => {
	const root = asRecord(raw)
	if (!root) return null
	const nested = asRecord(root.result) || asRecord(root.xwa2_newsletter) || root
	if (typeof nested.id !== 'string' || !nested.id) return null
	const thread = asRecord(nested.thread_metadata)
	const viewer = asRecord(nested.viewer_metadata)
	const picture = asRecord(thread?.picture) || asRecord(nested.picture)
	const preview = asRecord(thread?.preview)
	return {
		...(nested as NewsletterMetadata),
		id: nested.id,
		name: textOf(thread?.name) ?? textOf(nested.name) ?? '',
		description: textOf(thread?.description) ?? textOf(nested.description),
		invite: thread?.invite ?? nested.invite,
		creation_time: numberOf(thread?.creation_time ?? nested.creation_time),
		subscribers: numberOf(thread?.subscribers_count ?? nested.subscribers ?? nested.subscribers_count),
		verification: thread?.verification ?? nested.verification,
		picture: picture
			? { id: picture.id, directPath: picture.direct_path ?? picture.directPath, url: picture.url }
			: preview
				? { id: preview.id, directPath: preview.direct_path }
				: nested.picture,
		mute_state: viewer?.mute ?? nested.mute_state,
		raw
	}
}

export const validateNewsletterFetchMessages = (count: number, since?: number, after?: number, before?: number) => {
	if (!Number.isInteger(count) || count < 1 || count > 1000) {
		throw new Boom('newsletterFetchMessages count must be an integer between 1 and 1000', { statusCode: 400 })
	}

	for (const [name, value] of [
		['since', since],
		['after', after],
		['before', before]
	] as const) {
		if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
			throw new Boom(`newsletterFetchMessages ${name} must be a non-negative number`, { statusCode: 400 })
		}
	}

	if (after !== undefined && before !== undefined && after >= before) {
		throw new Boom('newsletterFetchMessages after must be before the before bound', { statusCode: 400 })
	}

	if (since !== undefined && before !== undefined && since > before) {
		throw new Boom('newsletterFetchMessages since must not exceed the before bound', { statusCode: 400 })
	}
}

export type NewsletterFetchedPost = {
	id?: string
	serverId?: string
	timestamp?: number
	views?: number
	reactions?: number
	attrs: Record<string, string>
}

export const parseNewsletterFetchedPosts = (result: { content?: unknown }): NewsletterFetchedPost[] => {
	const children = Array.isArray(result?.content) ? result.content : []
	const posts: NewsletterFetchedPost[] = []
	const visit = (node: any) => {
		if (!node || typeof node !== 'object') return
		if (node.tag === 'message' || node.tag === 'post') {
			const attrs = (node.attrs || {}) as Record<string, string>
			posts.push({
				id: attrs.id,
				serverId: attrs.server_id || attrs.serverId,
				timestamp: numberOf(attrs.t ?? attrs.timestamp),
				views: numberOf(attrs.views),
				reactions: numberOf(attrs.reactions),
				attrs
			})
		}

		if (Array.isArray(node.content)) node.content.forEach(visit)
	}

	children.forEach(visit)
	return posts
}

const parseNewsletterCreateResponse = (response: NewsletterCreateResponse | null): NewsletterMetadata => {
	if (!response?.id) {
		throw new Boom('Failed to create newsletter, the response has no id', { statusCode: 400, data: response })
	}

	// A channel created without a picture comes back with `picture: null`
	// (WAWebMexCreateNewsletterJobMutation selects it as a nullable XWA2Picture).
	const { id, thread_metadata: thread, viewer_metadata: viewer } = response
	return {
		id: id,
		owner: undefined,
		name: thread?.name?.text ?? '',
		creation_time: thread?.creation_time ? parseInt(thread.creation_time, 10) : undefined,
		description: thread?.description?.text,
		invite: thread?.invite,
		subscribers: thread?.subscribers_count ? parseInt(thread.subscribers_count, 10) : undefined,
		verification: thread?.verification,
		picture: thread?.picture
			? {
					id: thread.picture.id,
					directPath: thread.picture.direct_path
				}
			: undefined,
		mute_state: viewer?.mute,
		raw: response
	}
}

const parseNewsletterMetadata = (result: unknown): NewsletterMetadata | null => flattenNewsletterMetadata(result)

export const makeNewsletterSocket = (config: SocketConfig) => {
	const sock = makeGroupsSocket(config)
	const { query, generateMessageTag } = sock

	const executeWMexQuery = <T>(variables: Record<string, unknown>, queryId: string, dataPath: string): Promise<T> => {
		return genericExecuteWMexQuery<T>(variables, queryId, dataPath, query, generateMessageTag)
	}

	const newsletterUpdate = async (jid: string, updates: NewsletterUpdate) => {
		const variables = {
			newsletter_id: jid,
			updates: {
				...updates,
				settings: null
			}
		}
		return executeWMexQuery(variables, QueryIds.UPDATE_METADATA, 'xwa2_newsletter_update')
	}

	return {
		...sock,
		newsletterCreate: async (name: string, description?: string): Promise<NewsletterMetadata> => {
			const variables = {
				input: {
					name,
					description: description ?? null
				}
			}
			const rawResponse = await executeWMexQuery<NewsletterCreateResponse | null>(
				variables,
				QueryIds.CREATE,
				XWAPaths.xwa2_newsletter_create
			)
			return parseNewsletterCreateResponse(rawResponse)
		},

		newsletterUpdate,

		newsletterSubscribers: async (jid: string) => {
			return executeWMexQuery<{ subscribers: number }>(
				{ newsletter_id: jid },
				QueryIds.SUBSCRIBERS,
				XWAPaths.xwa2_newsletter_subscribers
			)
		},

		newsletterMetadata: async (type: 'invite' | 'jid', key: string) => {
			const variables = {
				fetch_creation_time: true,
				fetch_full_image: true,
				fetch_viewer_metadata: true,
				input: {
					key,
					type: type.toUpperCase()
				}
			}
			const result = await executeWMexQuery<unknown>(variables, QueryIds.METADATA, XWAPaths.xwa2_newsletter_metadata)
			return parseNewsletterMetadata(result)
		},

		newsletterFollow: (jid: string) => {
			return executeWMexQuery({ newsletter_id: jid }, QueryIds.FOLLOW, XWAPaths.xwa2_newsletter_join_v2)
		},

		newsletterUnfollow: (jid: string) => {
			return executeWMexQuery({ newsletter_id: jid }, QueryIds.UNFOLLOW, XWAPaths.xwa2_newsletter_leave_v2)
		},

		newsletterMute: (jid: string) => {
			return executeWMexQuery({ newsletter_id: jid }, QueryIds.MUTE, XWAPaths.xwa2_newsletter_mute_v2)
		},

		newsletterUnmute: (jid: string) => {
			return executeWMexQuery({ newsletter_id: jid }, QueryIds.UNMUTE, XWAPaths.xwa2_newsletter_unmute_v2)
		},

		newsletterUpdateName: async (jid: string, name: string) => {
			return await newsletterUpdate(jid, { name })
		},

		newsletterUpdateDescription: async (jid: string, description: string) => {
			return await newsletterUpdate(jid, { description })
		},

		newsletterUpdatePicture: async (jid: string, content: WAMediaUpload) => {
			const { img } = await generateProfilePicture(content)
			return await newsletterUpdate(jid, { picture: img.toString('base64') })
		},

		newsletterRemovePicture: async (jid: string) => {
			return await newsletterUpdate(jid, { picture: '' })
		},

		newsletterReactMessage: async (jid: string, serverId: string, reaction?: string) => {
			// WASmaxMessagePublishNewsletterRPC expects a message stanza ID (WAWebMsgKey.newId), not an IQ tag,
			// and reports rejections on the <ack error="..."> attribute rather than an <error> child node.
			const result = await query({
				tag: 'message',
				attrs: {
					to: jid,
					...(reaction ? {} : { edit: '7' }),
					type: 'reaction',
					server_id: serverId,
					id: generateMessageIDV2(sock.authState?.creds?.me?.id)
				},
				content: [
					{
						tag: 'reaction',
						attrs: reaction ? { code: reaction } : {}
					}
				]
			})
			if (result?.attrs?.error) {
				throw new Boom('Server rejected the newsletter reaction', {
					statusCode: Number(result.attrs.error) || 502,
					data: result
				})
			}
		},

		newsletterFetchMessages: async (jid: string, count: number, since?: number, after?: number, before?: number) => {
			validateNewsletterFetchMessages(count, since, after, before)
			const messageUpdateAttrs: { count: string; since?: string; after?: string; before?: string } = {
				count: count.toString()
			}
			if (typeof since === 'number') {
				messageUpdateAttrs.since = since.toString()
			}

			if (typeof after === 'number') {
				messageUpdateAttrs.after = after.toString()
			}

			if (typeof before === 'number') {
				messageUpdateAttrs.before = before.toString()
			}

			const result = await query({
				tag: 'iq',
				attrs: {
					id: generateMessageTag(),
					type: 'get',
					xmlns: 'newsletter',
					to: jid
				},
				content: [
					{
						tag: 'message_updates',
						attrs: messageUpdateAttrs
					}
				]
			})
			return result
		},

		subscribeNewsletterUpdates: async (jid: string): Promise<{ duration: string } | null> => {
			const result = await query({
				tag: 'iq',
				attrs: {
					id: generateMessageTag(),
					type: 'set',
					xmlns: 'newsletter',
					to: jid
				},
				content: [{ tag: 'live_updates', attrs: {}, content: [] }]
			})
			const liveUpdatesNode = getBinaryNodeChild(result, 'live_updates')
			const duration = liveUpdatesNode?.attrs?.duration
			return duration ? { duration: duration } : null
		},

		newsletterAdminCount: async (jid: string): Promise<number> => {
			const response = await executeWMexQuery<{ admin_count: number }>(
				{ newsletter_id: jid },
				QueryIds.ADMIN_COUNT,
				XWAPaths.xwa2_newsletter_admin_count
			)
			return response.admin_count
		},

		newsletterChangeOwner: async (jid: string, newOwnerJid: string) => {
			await executeWMexQuery(
				{ newsletter_id: jid, user_id: newOwnerJid },
				QueryIds.CHANGE_OWNER,
				XWAPaths.xwa2_newsletter_change_owner
			)
		},

		newsletterDemote: async (jid: string, userJid: string) => {
			await executeWMexQuery({ newsletter_id: jid, user_id: userJid }, QueryIds.DEMOTE, XWAPaths.xwa2_newsletter_demote)
		},

		newsletterDelete: async (jid: string) => {
			await executeWMexQuery({ newsletter_id: jid }, QueryIds.DELETE, XWAPaths.xwa2_newsletter_delete_v2)
		}
	}
}

export type NewsletterSocket = ReturnType<typeof makeNewsletterSocket>
