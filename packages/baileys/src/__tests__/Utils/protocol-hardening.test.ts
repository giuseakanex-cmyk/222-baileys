import { proto } from 'protococktail'
import { extractCommunityMetadata } from '../../Socket/communities'
import {
	extractGroupMetadata,
	fetchTruncatedGroupParticipants,
	normalizeGroupJid,
	parseGroupAcceptInviteResult
} from '../../Socket/groups'
import {
	extractNewsletterInviteCode,
	flattenNewsletterMetadata,
	parseNewsletterFetchedPosts,
	validateNewsletterFetchMessages
} from '../../Socket/newsletter'
import { buildInteractiveMessage, buildNativeFlowButton } from '../../Utils/interactive-messages'
import { getAddonMetaAttrs } from '../../Utils/message-addon-send'
import {
	generateForwardMessageContent,
	generateWAMessageContent,
	getContentType,
	normalizeMessageContent,
	wrapLimitSharingMessage,
	wrapLottieStickerMessage,
	wrapSpoilerMessage
} from '../../Utils/messages'

const upload = async () => ({ mediaUrl: 'https://example.invalid/a.enc', directPath: '/a.enc' })

describe('protocol hardening', () => {
	it('flattens newsletter metadata and preserves raw', () => {
		const raw = {
			id: '120363000000000000@newsletter',
			thread_metadata: {
				name: { text: 'Channel' },
				description: { text: 'Desc' },
				invite: 'AbCd',
				creation_time: '1700000000',
				subscribers_count: '42',
				verification: 'VERIFIED',
				picture: { id: 'p1', direct_path: '/p.jpg' }
			},
			viewer_metadata: { mute: 'OFF', role: 'SUBSCRIBER' }
		}
		const meta = flattenNewsletterMetadata(raw)
		expect(meta).toMatchObject({
			id: raw.id,
			name: 'Channel',
			description: 'Desc',
			invite: 'AbCd',
			creation_time: 1700000000,
			subscribers: 42,
			verification: 'VERIFIED',
			mute_state: 'OFF'
		})
		expect(meta?.picture?.directPath).toBe('/p.jpg')
		expect(meta?.raw).toBe(raw)
		expect(extractNewsletterInviteCode('https://whatsapp.com/channel/AbCd123')).toBe('AbCd123')
		expect(extractNewsletterInviteCode('AbCd123')).toBe('AbCd123')
	})

	it('validates newsletter fetch bounds and parses simple posts', () => {
		expect(() => validateNewsletterFetchMessages(0)).toThrow('count')
		expect(() => validateNewsletterFetchMessages(10, -1)).toThrow('since')
		expect(() => validateNewsletterFetchMessages(10, undefined, 200, 100)).toThrow('after')
		expect(() => validateNewsletterFetchMessages(10, 100, 150, 200)).not.toThrow()
		const posts = parseNewsletterFetchedPosts({
			content: [
				{
					tag: 'message_updates',
					attrs: {},
					content: [{ tag: 'message', attrs: { id: 'm1', server_id: 's1', t: '1700000000', views: '9' } }]
				}
			]
		} as any)
		expect(posts).toEqual([
			expect.objectContaining({ id: 'm1', serverId: 's1', timestamp: 1700000000, views: 9 })
		])
	})

	it('parses group metadata without NaN and flags truncated participants', () => {
		const meta = extractGroupMetadata({
			tag: 'iq',
			attrs: {},
			content: [
				{
					tag: 'group',
					attrs: { id: '123', subject: 'G', s_t: 'nope', creation: 'bad', size: '3' },
					content: [{ tag: 'participant', attrs: { jid: '15550000001@s.whatsapp.net' } }]
				}
			]
		} as any)
		expect(meta.id).toBe('123@g.us')
		expect(meta.subjectTime).toBeUndefined()
		expect(meta.creation).toBeUndefined()
		expect(meta.size).toBe(3)
		expect(meta.participantsTruncated).toBe(true)
	})

	it('batches truncated participants through a caller fetcher', async () => {
		const all = await fetchTruncatedGroupParticipants(
			{ participants: [{ id: 'a' } as any], size: 3, participantsTruncated: true },
			async (offset, limit) => Array.from({ length: Math.min(limit, 3 - offset) }, (_, i) => ({ id: `p${offset + i}` })),
			1
		)
		expect(all).toHaveLength(3)
	})

	it('parses membership approval invite results for group and community', () => {
		const result = {
			tag: 'iq',
			attrs: {},
			content: [
				{ tag: 'group', attrs: { jid: '123@g.us' } },
				{ tag: 'membership_approval_request', attrs: { state: 'pending' } }
			]
		} as any
		expect(parseGroupAcceptInviteResult(result, 'group')).toMatchObject({
			jid: '123@g.us',
			membershipApprovalRequest: true
		})
		expect(normalizeGroupJid('123@g.us')).toBe('123@g.us')
		expect(normalizeGroupJid('123')).toBe('123@g.us')
	})

	it('parses community participants, addressing and default subgroup', () => {
		const meta = extractCommunityMetadata({
			tag: 'iq',
			attrs: {},
			content: [
				{
					tag: 'community',
					attrs: { id: '999', subject: 'C', addressing_mode: 'lid', size: '2', creation: '1700000000' },
					content: [
						{ tag: 'default_sub_group', attrs: {} },
						{
							tag: 'participant',
							attrs: {
								jid: '111@lid',
								phone_number: '15550000001@s.whatsapp.net',
								lid: '111@lid',
								username: 'userone',
								type: 'admin'
							}
						}
					]
				}
			]
		} as any)
		expect(meta.id).toBe('999@g.us')
		expect(meta.isCommunity).toBe(true)
		expect(meta.isCommunityAnnounce).toBe(true)
		expect(meta.addressingMode).toBe('lid')
		expect(meta.participantsTruncated).toBe(true)
		expect(meta.participants[0]).toMatchObject({
			phoneNumber: '15550000001@s.whatsapp.net',
			lid: '111@lid',
			username: 'userone',
			admin: 'admin'
		})
	})

	it('builds typed icon and flow buttons', () => {
		const quick = buildNativeFlowButton({ type: 'quick_reply', id: 'a', text: 'A', icon: 'star' })
		expect(JSON.parse(quick.buttonParamsJson!)).toMatchObject({ icon: 'star' })
		const flow = buildNativeFlowButton({
			type: 'flow',
			text: 'Open',
			flowId: 'f1',
			flowToken: 'tok',
			flowAction: 'navigate',
			flowData: { screen: 'HOME' },
			mode: 'draft',
			version: 3
		})
		expect(flow.name).toBe('galaxy_message')
		expect(JSON.parse(flow.buttonParamsJson!)).toMatchObject({
			flow_message_version: '3',
			flow_token: 'tok',
			flow_id: 'f1',
			flow_cta: 'Open',
			flow_action_payload: { screen: 'HOME' },
			mode: 'draft'
		})
	})

	it('validates bottomSheet and header before media upload', async () => {
		let uploads = 0
		const prepare = async () => {
			uploads++
			return { imageMessage: {} }
		}
		await expect(
			buildInteractiveMessage(
				{
					header: { image: Buffer.from('x'), document: Buffer.from('y'), mimetype: 'application/pdf' },
					nativeFlow: { buttons: [{ type: 'quick_reply', id: 'a', text: 'A' }] }
				} as any,
				prepare as any
			)
		).rejects.toThrow('only one')
		expect(uploads).toBe(0)
		await expect(
			buildInteractiveMessage(
				{
					nativeFlow: {
						buttons: [{ type: 'quick_reply', id: 'a', text: 'A' }],
						bottomSheet: { buttonText: 'More', title: 'Menu', outside: 5 }
					}
				},
				prepare as any
			)
		).rejects.toThrow('outside')
		await expect(
			buildInteractiveMessage(
				{
					nativeFlow: {
						buttons: [{ type: 'quick_reply', id: 'a', text: 'A' }],
						bottomSheet: { buttonText: 'More', title: 'Menu', dividers: [0, 0] }
					}
				},
				prepare as any
			)
		).rejects.toThrow('dividers')
	})

	it('warns on single_select next to a non-reply CTA', async () => {
		const warnings: string[] = []
		const logger = { warn: (_obj: unknown, msg: string) => warnings.push(msg) } as any
		await buildInteractiveMessage(
			{
				nativeFlow: {
					buttons: [
						{ type: 'single_select', title: 'Menu', sections: [{ rows: [{ id: 'a', title: 'A' }] }] },
						{ type: 'cta_url', text: 'Site', url: 'https://example.com' }
					]
				}
			},
			async () => ({}),
			logger
		)
		expect(warnings.join(' ')).toContain('single_select')
	})

	it('ignores null and fast-ratchet keys in getContentType and unwraps new wrappers', () => {
		expect(
			getContentType({
				fastRatchetKeySenderKeyDistributionMessage: {},
				imageMessage: null,
				extendedTextMessage: { text: 'hi' }
			} as any)
		).toBe('extendedTextMessage')
		expect(normalizeMessageContent(wrapSpoilerMessage({ extendedTextMessage: { text: 's' } }))?.extendedTextMessage?.text).toBe('s')
		expect(normalizeMessageContent(wrapLottieStickerMessage({ stickerMessage: {} }))?.stickerMessage).toBeTruthy()
		expect(normalizeMessageContent(wrapLimitSharingMessage({ conversation: 'x' }))?.conversation).toBe('x')
	})

	it('forwards inner content without envelopes', () => {
		const forwarded = generateForwardMessageContent(
			{
				key: { fromMe: false, id: 'm1', remoteJid: '15550000001@s.whatsapp.net' },
				message: {
					messageContextInfo: { messageSecret: Buffer.alloc(32) },
					viewOnceMessage: { message: { imageMessage: { caption: 'pic', contextInfo: { forwardingScore: 2 } } } }
				}
			} as any,
			true
		)
		expect(forwarded.imageMessage?.caption).toBe('pic')
		expect(forwarded.imageMessage?.contextInfo).toMatchObject({ isForwarded: true, forwardingScore: 3 })
		expect(forwarded.messageContextInfo).toBeFalsy()
		expect((forwarded as any).viewOnceMessage).toBeFalsy()
	})

	it('applies mentions, groupMentions, disappearingMode and context inside wrappers, stripping forwarded on edit', async () => {
		const msg = await generateWAMessageContent(
			{
				text: 'hello',
				viewOnce: true,
				mentions: ['15550000001@s.whatsapp.net'],
				groupMentions: [{ groupJid: '123@g.us', groupSubject: 'Group' }],
				disappearingMode: { initiatedByMe: true },
				contextInfo: { isForwarded: true, forwardingScore: 4 },
				edit: { remoteJid: '123@g.us', fromMe: true, id: 'orig' }
			} as any,
			{ upload, jid: '123@g.us' } as any
		)
		const edited = msg.protocolMessage?.editedMessage
		const inner = edited?.viewOnceMessage?.message?.extendedTextMessage
		expect(inner?.contextInfo?.mentionedJid).toEqual(['15550000001@s.whatsapp.net'])
		expect(inner?.contextInfo?.groupMentions?.[0]?.groupJid).toBe('123@g.us')
		expect(inner?.contextInfo?.disappearingMode?.initiatedByMe).toBe(true)
		expect(inner?.contextInfo?.isForwarded).toBeFalsy()
		expect(inner?.contextInfo?.forwardingScore).toBeFalsy()
	})

	it('builds quiz poll correctAnswer and validates it', async () => {
		const msg = await generateWAMessageContent(
			{ poll: { name: 'Q?', values: ['a', 'b'], selectableCount: 1, correctAnswer: 'b' } } as any,
			{ upload } as any
		)
		const poll = msg.pollCreationMessageV3 || msg.pollCreationMessage
		expect(poll?.pollType).toBe(proto.Message.PollType.QUIZ)
		expect(poll?.correctAnswer?.optionName).toBe('b')
		await expect(
			generateWAMessageContent(
				{ poll: { name: 'Q?', values: ['a'], selectableCount: 1, correctAnswer: 'z' } } as any,
				{ upload } as any
			)
		).rejects.toThrow('correctAnswer')
	})

	it('keeps group invite when thumbnail fetch fails and carries groupType', async () => {
		const msg = await generateWAMessageContent(
			{
				groupInvite: {
					inviteCode: 'code',
					inviteExpiration: 1700000000,
					text: 'join',
					jid: '123@g.us',
					subject: 'Group',
					groupType: 1
				}
			} as any,
			{
				upload,
				getProfilePicUrl: async () => {
					throw new Error('no pic')
				},
				logger: { warn: () => {}, child: () => ({ warn: () => {} }) }
			} as any
		)
		expect(msg.groupInviteMessage?.groupJid).toBe('123@g.us')
		expect(msg.groupInviteMessage?.groupType).toBe(1)
	})

	it('marks poll-edit and event-invite addon meta', () => {
		expect(getAddonMetaAttrs({ secretEncryptedMessage: { secretEncType: 4 } } as any)).toEqual({
			polltype: 'edit',
			content_type: 'add_on'
		})
		expect(getAddonMetaAttrs({ eventInviteMessage: {} } as any)).toEqual({ event_type: 'invite' })
	})
})
