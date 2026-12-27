import { Boom } from '@hapi/boom'
import { proto } from 'protococktail'
import type {
	ButtonsHeader,
	InteractiveHeader,
	InteractiveMessageOptions,
	InteractiveResponse,
	ListOptions,
	ListSection,
	NativeFlowButton,
	NativeFlowResponseOptions,
	ReplyButton,
	ReplyButtonsOptions,
	TemplateButton,
	TemplateOptions,
	WAMediaUpload,
	WAMessage,
	WAMessageContent
} from '../Types'
import { type BinaryNode, jidDecode } from '../WABinary'
import type { ILogger } from './logger'

/**
 * Native flow name for a button name, as WA Web maps it
 * (WAWebBizTemplateAndInteractiveMessagesUtils.getNativeFlowNameByButtonName).
 */
const BUTTON_NAME_TO_NATIVE_FLOW: { readonly [name: string]: string } = {
	offer_payment_account: 'offer_payment_account',
	review_and_pay: 'order_details',
	payment_info: 'payment_info',
	br_payment_state: 'br_payment_state',
	review_order: 'order_status',
	order_status: 'order_status',
	payment_status: 'payment_status',
	payment_method: 'payment_method',
	open_webview: 'message_with_link',
	message_with_link_status: 'message_with_link_status',
	cta_url: 'cta_url',
	cta_call: 'cta_call',
	quick_reply: 'quick_reply',
	catalog_message: 'catalog_message',
	cta_catalog: 'cta_catalog',
	cta_copy: 'cta_copy',
	galaxy_message: 'galaxy_message',
	payment_reminder: 'payment_reminder',
	booking_confirmation: 'booking_confirmation',
	booking_status: 'booking_confirmation',
	call_permission_request: 'call_permission_request',
	payment_request: 'payment_request',
	api_signup: 'api_signup',
	inapp_signup: 'inapp_signup',
	cta_app: 'cta_app',
	form_message: 'form_message'
}

/** The `<biz>` flow name that accepts any button set on the receiving side */
const MIXED_NATIVE_FLOW = 'mixed'
const LIST_NATIVE_FLOW = 'single_select'
const LIST_BIZ_FLOW = 'menu_options'
const OWN_BIZ_FLOWS: { readonly [name: string]: string } = {
	[LIST_NATIVE_FLOW]: LIST_BIZ_FLOW,
	send_location: 'location_request_message',
	address_message: 'address_message',
	call_permission_request: 'call_permission_request',
	request_contact_info: 'request_contact_info',
	catalog_message: 'catalog_message',
	cta_catalog: 'cta_catalog',
	mpm: 'mpm'
}
const MAX_NATIVE_FLOW_BUTTONS = 20

/** The flow of a copy button */
const COPY_NATIVE_FLOW = 'cta_copy'

const MAX_QUICK_REPLY_BUTTONS = 10
const MAX_CTA_BUTTONS = 3

/** Uploads one media item and returns the message content holding it */
export type InteractiveMediaPreparer = (
	media:
		| { image: WAMediaUpload }
		| { video: WAMediaUpload }
		| { document: WAMediaUpload; mimetype: string; fileName?: string }
) => Promise<WAMessageContent>

const buttonIcon = (button: { icon?: string }) => {
	if (button.icon === undefined) return {}
	const icon = String(button.icon).trim()
	if (!icon || icon.length > 64) {
		throw new Boom('Native flow button icon must be a non-empty string up to 64 characters', { statusCode: 400 })
	}

	return { icon }
}

export const validateInteractiveHeader = (header: InteractiveHeader) => {
	const media = [header.image, header.video, header.document, header.location].filter(m => m !== undefined)
	if (media.length > 1) {
		throw new Boom('An interactive header can carry only one of image, video, document or location', {
			statusCode: 400
		})
	}

	if (header.document && !header.mimetype) {
		throw new Boom('A document header needs a mimetype', { statusCode: 400 })
	}

	if (header.location) {
		const { degreesLatitude, degreesLongitude } = header.location as {
			degreesLatitude?: number
			degreesLongitude?: number
		}
		if (
			degreesLatitude !== undefined &&
			(!Number.isFinite(degreesLatitude) || degreesLatitude < -90 || degreesLatitude > 90)
		) {
			throw new Boom('Interactive header location latitude is out of range', { statusCode: 400 })
		}

		if (
			degreesLongitude !== undefined &&
			(!Number.isFinite(degreesLongitude) || degreesLongitude < -180 || degreesLongitude > 180)
		) {
			throw new Boom('Interactive header location longitude is out of range', { statusCode: 400 })
		}
	}
}

export const validateBottomSheetOptions = (
	sheet: NonNullable<InteractiveMessageOptions['nativeFlow']>['bottomSheet'],
	buttonCount: number
) => {
	if (!sheet) return
	if (!sheet.buttonText?.trim() || !sheet.title?.trim()) {
		throw new Boom('bottomSheet needs buttonText and title', { statusCode: 400 })
	}

	if (sheet.outside !== undefined && sheet.inlineButtons !== undefined) {
		throw new Boom('Set outside or inlineButtons in bottomSheet, not both', { statusCode: 400 })
	}

	for (const [name, value] of [
		['outside', sheet.outside],
		['inlineButtons', sheet.inlineButtons]
	] as const) {
		if (value !== undefined && (!Number.isInteger(value) || value < 0 || value > buttonCount)) {
			throw new Boom(`bottomSheet ${name} must be an integer between 0 and the button count`, { statusCode: 400 })
		}
	}

	const dividers = sheet.dividers ?? []
	if (
		dividers.some(value => !Number.isInteger(value) || value < 0 || value >= Math.max(buttonCount, 1)) ||
		new Set(dividers).size !== dividers.length
	) {
		throw new Boom('bottomSheet dividers must be unique button indices in range', { statusCode: 400 })
	}
}

/** Builds the proto of one native flow button */
export const buildNativeFlowButton = (
	button: NativeFlowButton
): proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton => {
	if (!('type' in button)) {
		const icon = buttonIcon(button)
		if (!Object.keys(icon).length) {
			return {
				name: button.name,
				buttonParamsJson: button.buttonParamsJson ?? JSON.stringify(button.params ?? {})
			}
		}

		let params: Record<string, unknown> = { ...(button.params ?? {}) }
		if (button.buttonParamsJson) {
			try {
				const parsed = JSON.parse(button.buttonParamsJson) as unknown
				if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
				params = parsed as Record<string, unknown>
			} catch {
				throw new Boom('Native flow buttonParamsJson must be a JSON object to add an icon', { statusCode: 400 })
			}
		}

		return { name: button.name, buttonParamsJson: JSON.stringify({ ...params, ...icon }) }
	}

	switch (button.type) {
		case 'quick_reply':
			return {
				name: 'quick_reply',
				buttonParamsJson: JSON.stringify({ display_text: button.text, id: button.id, ...buttonIcon(button) })
			}
		case 'cta_url':
			return {
				name: 'cta_url',
				buttonParamsJson: JSON.stringify({
					display_text: button.text,
					url: button.url,
					...(button.merchantUrl ? { merchant_url: button.merchantUrl } : {}),
					...buttonIcon(button)
				})
			}
		case 'cta_call':
			return {
				name: 'cta_call',
				buttonParamsJson: JSON.stringify({
					display_text: button.text,
					phone_number: button.phoneNumber,
					...buttonIcon(button)
				})
			}
		case 'cta_copy':
			return {
				name: 'cta_copy',
				buttonParamsJson: JSON.stringify({ display_text: button.text, copy_code: button.code, ...buttonIcon(button) })
			}
		case 'single_select':
			if (!button.sections.some(section => section.rows.length)) {
				throw new Boom('single_select needs at least one row', { statusCode: 400 })
			}

			return {
				name: 'single_select',
				buttonParamsJson: JSON.stringify({
					title: button.title,
					...buttonIcon(button),
					sections: button.sections.map(section => ({
						title: section.title,
						...(section.highlightLabel ? { highlight_label: section.highlightLabel } : {}),
						rows: section.rows.map(row => ({
							header: row.header ?? '',
							title: row.title,
							description: row.description ?? '',
							id: row.id
						}))
					}))
				})
			}
		case 'send_location':
			return {
				name: 'send_location',
				buttonParamsJson: JSON.stringify({
					...(button.text ? { display_text: button.text } : {}),
					...buttonIcon(button)
				})
			}
		case 'flow': {
			if (!button.flowId || !button.text) {
				throw new Boom('A flow button needs text and flowId', { statusCode: 400 })
			}

			return {
				name: 'galaxy_message',
				buttonParamsJson: JSON.stringify({
					flow_message_version: String(button.version ?? 3),
					flow_token: button.flowToken ?? '',
					flow_id: String(button.flowId),
					flow_cta: button.text,
					flow_action: button.flowAction ?? 'navigate',
					flow_action_payload: button.flowData ?? {},
					...(button.mode ? { mode: button.mode } : {}),
					...buttonIcon(button)
				})
			}
		}

		default:
			throw new Boom(
				`Unknown native flow button type "${(button as { type: string }).type}"; use list for a menu, or pass { name, params } for another flow`,
				{ statusCode: 400 }
			)
	}
}

/**
 * Flows WA Web renders next to other buttons
 * (WAWebBizTemplateAndInteractiveMessagesUtils.supportedNativeFlowButtonNamesForInteractiveMsg)
 */
const GROUPABLE_NATIVE_FLOWS: ReadonlySet<string> = new Set([
	'quick_reply',
	'cta_call',
	'cta_url',
	'cta_catalog',
	'catalog_message',
	'cta_copy',
	'galaxy_message',
	'order_status',
	'payment_reminder',
	'booking_confirmation',
	'payment_request',
	'api_signup',
	'inapp_signup',
	'cta_app',
	'form_message'
])

/**
 * Whether buttons break the grouping WhatsApp requires: quick replies only (up to 10) or
 * call-to-action buttons only (up to 3), and every button after the first a flow WA Web groups.
 * WA Web derives no flow name for such a message and does not render it
 * (WAWebBizTemplateAndInteractiveMessagesUtils.buttonsViolateButtonImprovementsConstraints).
 */
const nativeFlowButtonsBreakGrouping = (
	buttons: proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton[]
): boolean => {
	const first = buttons[0]
	if (!first) {
		return false
	}

	const firstIsQuickReply = first.name === 'quick_reply'
	if (buttons.length > (firstIsQuickReply ? MAX_QUICK_REPLY_BUTTONS : MAX_CTA_BUTTONS)) {
		return true
	}

	return buttons.slice(1).some(button => {
		const flow = knownNativeFlow(button.name)
		return (
			(flow !== undefined && !GROUPABLE_NATIVE_FLOWS.has(flow)) || (button.name === 'quick_reply') !== firstIsQuickReply
		)
	})
}

const checkNativeFlowButtonGrouping = (
	buttons: proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton[],
	logger?: ILogger
) => {
	if (nativeFlowButtonsBreakGrouping(buttons)) {
		logger?.warn(
			{ count: buttons.length, names: buttons.map(b => b.name) },
			'native flow buttons break WhatsApp grouping rules; recipients may not see this message'
		)
	}
}

const buildInteractiveHeader = async (
	header: InteractiveHeader,
	prepareMedia: InteractiveMediaPreparer
): Promise<proto.Message.InteractiveMessage.IHeader> => {
	const media = [header.image, header.video, header.document, header.location].filter(m => m !== undefined)
	if (media.length > 1) {
		throw new Boom('An interactive header can carry only one of image, video, document or location', {
			statusCode: 400
		})
	}

	const result: proto.Message.InteractiveMessage.IHeader = {
		title: header.title,
		subtitle: header.subtitle,
		hasMediaAttachment: media.length === 1
	}

	if (header.image) {
		result.imageMessage = (await prepareMedia({ image: header.image })).imageMessage
	} else if (header.video) {
		result.videoMessage = (await prepareMedia({ video: header.video })).videoMessage
	} else if (header.document) {
		if (!header.mimetype) {
			throw new Boom('A document header needs a mimetype', { statusCode: 400 })
		}

		result.documentMessage = (
			await prepareMedia({ document: header.document, mimetype: header.mimetype, fileName: header.fileName })
		).documentMessage
	} else if (header.location) {
		result.locationMessage = header.location
	} else if (header.jpegThumbnail) {
		result.jpegThumbnail = header.jpegThumbnail
	}

	return result
}

const isListButton = (button: proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton) =>
	button.name === LIST_NATIVE_FLOW
const isReplyButton = (button: proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton) =>
	button.name === 'quick_reply'
const buttonsOutside = (sheet: { outside?: number; inlineButtons?: number }) =>
	sheet.outside ?? Math.max(sheet.inlineButtons ?? 1, 1) - 1
const buildBottomSheetParams = (
	paramsJson: string | undefined,
	sheet: NonNullable<InteractiveMessageOptions['nativeFlow']>['bottomSheet']
): string | undefined => {
	if (!sheet) {
		return paramsJson
	}

	validateBottomSheetOptions(sheet, Number.MAX_SAFE_INTEGER)

	let params: Record<string, unknown> = {}
	if (paramsJson) {
		try {
			const parsed = JSON.parse(paramsJson) as unknown
			if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
				throw new Boom('nativeFlow.messageParamsJson must be a JSON object with a bottomSheet', { statusCode: 400 })
			}

			params = parsed as Record<string, unknown>
		} catch {
			throw new Boom('nativeFlow.messageParamsJson is not valid JSON', { statusCode: 400 })
		}
	}

	params.bottom_sheet = {
		in_thread_buttons_limit: buttonsOutside(sheet) + 1,
		divider_indices: sheet.dividers ?? [],
		list_title: sheet.title,
		button_title: sheet.buttonText
	}
	return JSON.stringify(params)
}

const gatherReplies = (
	options: InteractiveMessageOptions,
	buttons: proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton[]
) => {
	const sheet = options.nativeFlow?.bottomSheet
	if (!buttons.some(isListButton) || buttons.every(isListButton)) {
		return { buttons, sheet }
	}

	const other = buttons.find(button => !isListButton(button) && !isReplyButton(button))

	if (other) {
		return { buttons, sheet }
	}

	const rows = buttons.filter(isReplyButton).map(button => {
		let parsed: { id?: string; display_text?: string } = {}
		try {
			parsed = JSON.parse(button.buttonParamsJson || '{}') as { id?: string; display_text?: string }
		} catch {
			throw new Boom('The buttonParamsJson of a quick_reply is not valid JSON', { statusCode: 400 })
		}

		if (!parsed.id || !parsed.display_text) {
			throw new Boom('A quick_reply next to a single_select needs display_text and id', { statusCode: 400 })
		}

		return { header: '', title: parsed.display_text, description: '', id: parsed.id }
	})
	const title = options.nativeFlow?.repliesTitle || (rows.length === 1 ? rows[0]!.title : 'Menu')
	const replies = {
		name: LIST_NATIVE_FLOW,
		buttonParamsJson: JSON.stringify({ title, sections: [{ title: '', rows }] })
	}
	const firstReply = buttons.findIndex(isReplyButton)
	const kept = buttons
		.map((button, index) => ({ button: index === firstReply ? replies : button, index }))
		.filter(({ button }) => isListButton(button))
	const moved = (index: number) => kept.filter(entry => entry.index < index).length
	return {
		buttons: kept.map(({ button }) => button),
		sheet: sheet && {
			...sheet,
			outside: moved(buttonsOutside(sheet)),
			inlineButtons: undefined,
			dividers: [...new Set((sheet.dividers ?? []).map(moved))]
		}
	}
}

const mergeLimitedTimeOfferParams = (
	lto: NonNullable<InteractiveMessageOptions['nativeFlow']>['limitedTimeOffer'],
	existingParamsJson: string | undefined
): string | undefined => {
	if (!lto) {
		return existingParamsJson
	}

	const expirationMs = lto.expirationTime instanceof Date ? lto.expirationTime.getTime() : lto.expirationTime
	const offerPayload = {
		text: lto.text,
		url: lto.url ?? '',
		...(lto.copyCode !== undefined ? { copy_code: lto.copyCode } : {}),
		...(expirationMs !== undefined ? { expiration_time: expirationMs } : {})
	}
	let baseParams: Record<string, unknown> = {}
	if (existingParamsJson) {
		try {
			const parsed = JSON.parse(existingParamsJson) as unknown
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
				baseParams = parsed as Record<string, unknown>
			}
		} catch {
			// ignore non-object caller JSON when attaching limited_time_offer
		}
	}

	return JSON.stringify({ ...baseParams, limited_time_offer: offerPayload })
}

/** Builds an `interactiveMessage` the way WA Web expects to render it */
export const buildInteractiveMessage = async (
	options: InteractiveMessageOptions,
	prepareMedia: InteractiveMediaPreparer,
	logger?: ILogger
): Promise<proto.Message.IInteractiveMessage> => {
	if (!!options.nativeFlow === !!options.carousel) {
		throw new Boom('Set exactly one of interactive.nativeFlow or interactive.carousel', { statusCode: 400 })
	}

	if (options.header) validateInteractiveHeader(options.header)
	if (options.nativeFlow) {
		validateBottomSheetOptions(options.nativeFlow.bottomSheet, options.nativeFlow.buttons.length)
		options.nativeFlow.buttons.forEach(buildNativeFlowButton)
	}

	if (options.carousel) {
		for (const card of options.carousel.cards) {
			validateInteractiveHeader(card.header)
			card.buttons.forEach(buildNativeFlowButton)
		}
	}

	const message: proto.Message.IInteractiveMessage = {}
	if (options.header) {
		message.header = await buildInteractiveHeader(options.header, prepareMedia)
	}

	if (options.body !== undefined) {
		message.body = { text: options.body }
	}

	if (options.footer !== undefined) {
		message.footer = { text: options.footer }
	}

	if (options.nativeFlow) {
		const given = options.nativeFlow.buttons.map(buildNativeFlowButton)
		const { buttons, sheet } = gatherReplies(options, given)
		if (buttons.length > MAX_NATIVE_FLOW_BUTTONS) {
			throw new Boom(`iPhone hides a message with ${buttons.length} buttons; send at most ${MAX_NATIVE_FLOW_BUTTONS}`, {
				statusCode: 400
			})
		}

		if (buttons.some(isListButton) && buttons.some(button => !isListButton(button) && !isReplyButton(button))) {
			logger?.warn(
				{ names: buttons.map(button => button.name) },
				'single_select next to a non-reply CTA may not render on all clients; keep list buttons separate or use quick replies'
			)
		} else if (!buttons.some(isListButton) && !sheet) {
			checkNativeFlowButtonGrouping(buttons, logger)
		}

		message.nativeFlowMessage = {
			buttons,
			messageParamsJson: buildBottomSheetParams(
				mergeLimitedTimeOfferParams(options.nativeFlow.limitedTimeOffer, options.nativeFlow.messageParamsJson),
				sheet
			),
			// WA Web shows a placeholder unless messageVersion is set and <= 1
			messageVersion: options.nativeFlow.messageVersion ?? 1
		}
	} else if (options.carousel) {
		const { cards } = options.carousel
		if (!cards.length) {
			throw new Boom('A carousel needs at least one card', { statusCode: 400 })
		}

		message.carouselMessage = {
			cards: await Promise.all(
				cards.map(async card => {
					const header = await buildInteractiveHeader(card.header, prepareMedia)
					if (!header.imageMessage && !header.videoMessage) {
						throw new Boom('Each carousel card needs an image or video header', { statusCode: 400 })
					}

					const buttons = card.buttons.map(buildNativeFlowButton)
					checkNativeFlowButtonGrouping(buttons, logger)
					return {
						header,
						body: card.body !== undefined ? { text: card.body } : undefined,
						footer: card.footer !== undefined ? { text: card.footer } : undefined,
						nativeFlowMessage: { buttons, messageVersion: 1 }
					}
				})
			),
			carouselCardType: options.carousel.cardType,
			messageVersion: options.carousel.messageVersion ?? 1
		}
	}

	return message
}

type HeaderMedia = Pick<
	proto.Message.IButtonsMessage,
	'imageMessage' | 'videoMessage' | 'documentMessage' | 'locationMessage'
>

const buildHeaderMedia = async (
	header: ButtonsHeader,
	prepareMedia: InteractiveMediaPreparer
): Promise<{ type: keyof typeof proto.Message.ButtonsMessage.HeaderType; media: HeaderMedia } | undefined> => {
	const count = [header.image, header.video, header.document, header.location].filter(m => m !== undefined).length
	if (count > 1) {
		throw new Boom('A header can carry only one of image, video, document or location', { statusCode: 400 })
	}

	if (header.image) {
		return { type: 'IMAGE', media: { imageMessage: (await prepareMedia({ image: header.image })).imageMessage } }
	}

	if (header.video) {
		return { type: 'VIDEO', media: { videoMessage: (await prepareMedia({ video: header.video })).videoMessage } }
	}

	if (header.document) {
		if (!header.mimetype) {
			throw new Boom('A document header needs a mimetype', { statusCode: 400 })
		}

		const { documentMessage } = await prepareMedia({
			document: header.document,
			mimetype: header.mimetype,
			fileName: header.fileName
		})
		return { type: 'DOCUMENT', media: { documentMessage } }
	}

	if (header.location) {
		return { type: 'LOCATION', media: { locationMessage: header.location } }
	}

	return undefined
}

/** Interactive messages whose caller opted out of automatic per-device `cta_copy` patching */
const noHybridInteractivePatch = new WeakSet<proto.Message.IInteractiveMessage>()

/** Whether an interactive native flow message carries a `cta_copy` button (carousels are excluded) */
const hasCopyButton = (message: proto.Message.IInteractiveMessage | null | undefined): boolean =>
	!!message?.nativeFlowMessage?.buttons?.some(button => button.name === COPY_NATIVE_FLOW)

const hasHeaderMedia = (header: proto.Message.InteractiveMessage.IHeader | null | undefined): boolean =>
	!!(header?.imageMessage || header?.videoMessage || header?.documentMessage || header?.locationMessage)

const parseCopyButtonParams = (
	paramsJson: string | null | undefined
): { displayText?: string; copyCode: string } | undefined => {
	try {
		const parsed = JSON.parse(paramsJson ?? '') as { display_text?: unknown; copy_code?: unknown } | null
		if (typeof parsed?.copy_code !== 'string' || !parsed.copy_code) {
			return undefined
		}

		return {
			displayText: typeof parsed.display_text === 'string' ? parsed.display_text : undefined,
			copyCode: parsed.copy_code
		}
	} catch {
		return undefined
	}
}

/**
 * Converts a text-only `interactiveMessage` carrying a `cta_copy` button into a `limited_time_offer`
 * copy card on `messageParamsJson` (removing `cta_copy` from `buttons`).
 *
 * On Android (`2.26.48.75`), `LimitedTimeOfferView` renders a native inset copy card on text-only
 * `interactiveMessage` without triggering the `cta_copy` 1:1 non-enterprise drop check, and tapping
 * the card copies `copy_code` directly to the clipboard. Returns `undefined` when header media or
 * custom `messageParamsJson` is already present, or when `copy_code` cannot be read.
 */
const toCopyOfferMessage = (
	message: proto.Message.IInteractiveMessage
): proto.Message.IInteractiveMessage | undefined => {
	const { header, nativeFlowMessage } = message
	const buttons = nativeFlowMessage?.buttons ?? []
	if (hasHeaderMedia(header) || nativeFlowMessage?.messageParamsJson) {
		return undefined
	}

	const copyIndex = buttons.findIndex(b => b.name === COPY_NATIVE_FLOW)
	if (copyIndex === -1) {
		return undefined
	}

	const parsed = parseCopyButtonParams(buttons[copyIndex]?.buttonParamsJson)
	if (!parsed) {
		return undefined
	}

	const title = header?.title || parsed.displayText || 'Copy code'
	const remainingButtons = buttons.filter((_, idx) => idx !== copyIndex)
	return {
		...message,
		...(header ? { header: { ...header, title: undefined } } : {}),
		nativeFlowMessage: {
			...nativeFlowMessage,
			buttons: remainingButtons,
			messageParamsJson: JSON.stringify({
				limited_time_offer: {
					text: title,
					url: '',
					copy_code: parsed.copyCode
				}
			})
		}
	}
}

/**
 * Adapts a `cta_copy` interactive message for one recipient device in a 1:1 send or retry.
 *
 * Consumer Android (`CoreMessageStore/addmsg`, AB prop 38770) drops incoming 1:1 text-only `cta_copy`
 * `interactiveMessage` payloads from non-enterprise senders, and iPhone hides unwrapped `cta_copy`
 * `interactiveMessage` payloads altogether. WhatsApp Web, on the other hand, drops `<biz>` info when
 * unwrapping `documentWithCaptionMessage` and does not render `limited_time_offer` cards in chat bubbles.
 *
 * Sending each device the form it renders resolves both sides under the same `<biz><native_flow v="9" name="mixed"/>`
 * stanza (accepted for both normal and Business accounts):
 * - Primary phones (`device === 0`): text-only `cta_copy` becomes a `limited_time_offer` copy card (zero media,
 *   renders and copies natively on consumer Android, Business Android and iPhone); `cta_copy` with header media
 *   wraps in `documentWithCaptionMessage`.
 * - Linked devices (`device > 0`, e.g. WhatsApp Web): keep the unwrapped `interactiveMessage` with `cta_copy`.
 * - Carousels, non-copy interactive messages, already-wrapped messages, and messages created with
 *   `copyButtonFormat: 'interactive'` or `'offer'` are returned untouched.
 */
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const containsWholeCode = (text: string, code: string) =>
	new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(code)}(?![A-Za-z0-9_-])`).test(text)

const containsWholeUrl = (text: string, url: string) =>
	new RegExp(`(?<![A-Za-z0-9_/:.?#&=%~+-])${escapeRegExp(url)}(?![A-Za-z0-9_/:.?#&=%~+-])`).test(text)

const stripLimitedTimeOfferParams = (paramsJson: string): string | undefined => {
	try {
		const parsed = JSON.parse(paramsJson) as Record<string, unknown> | null
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			return undefined
		}

		const rest: Record<string, unknown> = {}
		for (const [key, value] of Object.entries(parsed)) {
			if (key !== 'limited_time_offer') {
				rest[key] = value
			}
		}

		return Object.keys(rest).length > 0 ? JSON.stringify(rest) : undefined
	} catch {
		return undefined
	}
}

const buildWithoutOfferCard = (
	message: proto.Message.IInteractiveMessage,
	buttons: proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton[],
	paramsJson: string,
	bodyText?: string
): proto.Message.IInteractiveMessage => {
	const remainingParams = stripLimitedTimeOfferParams(paramsJson)
	const nativeFlowMessage: proto.Message.InteractiveMessage.INativeFlowMessage = {
		...message.nativeFlowMessage,
		buttons
	}
	if (remainingParams !== undefined) {
		nativeFlowMessage.messageParamsJson = remainingParams
	} else {
		delete nativeFlowMessage.messageParamsJson
	}

	return {
		...message,
		...(bodyText !== undefined ? { body: { ...message.body, text: bodyText } } : {}),
		nativeFlowMessage
	}
}

/**
 * Adapts a `limited_time_offer` interactive message for linked devices (`device > 0`, e.g. WhatsApp Web),
 * which do not render `limited_time_offer` cards in chat bubbles. When the linked-device copy carries a
 * `cta_copy` button (either added here or already present), `limited_time_offer` is removed from
 * `messageParamsJson` (preserving any other keys) so linked devices receive a clean `interactiveMessage`
 * without mixing an offer card and `cta_copy`. Link-only offers and offers paired with `quick_reply`
 * keep the offer card and fall back to `cta_url` or body text so no details are lost.
 */
const toLinkedDeviceOfferMessage = (
	message: proto.Message.IInteractiveMessage
): proto.Message.IInteractiveMessage | undefined => {
	const paramsJson = message.nativeFlowMessage?.messageParamsJson
	if (!paramsJson) {
		return undefined
	}

	let offer: { text?: unknown; url?: unknown; copy_code?: unknown } | undefined
	try {
		const parsed = JSON.parse(paramsJson) as { limited_time_offer?: unknown } | null
		if (parsed?.limited_time_offer && typeof parsed.limited_time_offer === 'object') {
			offer = parsed.limited_time_offer
		}
	} catch {
		return undefined
	}

	if (!offer) {
		return undefined
	}

	const buttons = message.nativeFlowMessage?.buttons ?? []
	const hasQuickReply = buttons.some(b => b.name === 'quick_reply')
	const hasAnyCopyButton = buttons.some(b => b.name === COPY_NATIVE_FLOW)
	const canAddCtaButton = buttons.length < MAX_CTA_BUTTONS && !hasQuickReply
	const displayText = typeof offer.text === 'string' && offer.text ? offer.text : 'Copy code'
	const copyCode = typeof offer.copy_code === 'string' && offer.copy_code ? offer.copy_code : undefined
	const offerUrl = typeof offer.url === 'string' && offer.url ? offer.url : undefined

	if (copyCode) {
		const hasSameCopyCode = buttons.some(b => {
			if (b.name !== COPY_NATIVE_FLOW || !b.buttonParamsJson) {
				return false
			}

			try {
				const parsed = JSON.parse(b.buttonParamsJson) as { copy_code?: unknown } | null
				return parsed?.copy_code === copyCode
			} catch {
				return false
			}
		})
		if (hasSameCopyCode) {
			return buildWithoutOfferCard(message, buttons, paramsJson)
		}

		const buttonLabel = displayText.includes(copyCode) ? displayText : `${displayText}: ${copyCode}`
		if (canAddCtaButton) {
			return buildWithoutOfferCard(
				message,
				[
					...buttons,
					{
						name: COPY_NATIVE_FLOW,
						buttonParamsJson: JSON.stringify({ display_text: buttonLabel, copy_code: copyCode })
					}
				],
				paramsJson
			)
		}

		const existingBody = message.body?.text ?? ''
		const nextBody = containsWholeCode(existingBody, copyCode)
			? undefined
			: existingBody
				? `${existingBody}\n\n${buttonLabel}`
				: buttonLabel

		if (hasAnyCopyButton) {
			return buildWithoutOfferCard(message, buttons, paramsJson, nextBody)
		}

		if (nextBody === undefined) {
			return undefined
		}

		return {
			...message,
			body: {
				...message.body,
				text: nextBody
			}
		}
	}

	if (offerUrl) {
		const hasSameUrl = buttons.some(b => {
			if (b.name !== 'cta_url' || !b.buttonParamsJson) {
				return false
			}

			try {
				const parsed = JSON.parse(b.buttonParamsJson) as { url?: unknown } | null
				return parsed?.url === offerUrl
			} catch {
				return false
			}
		})
		if (hasSameUrl) {
			return undefined
		}

		if (canAddCtaButton) {
			return {
				...message,
				nativeFlowMessage: {
					...message.nativeFlowMessage,
					buttons: [
						...buttons,
						{
							name: 'cta_url',
							buttonParamsJson: JSON.stringify({ display_text: displayText, url: offerUrl, merchant_url: offerUrl })
						}
					]
				}
			}
		}

		const existingBody = message.body?.text ?? ''
		if (containsWholeUrl(existingBody, offerUrl)) {
			return undefined
		}

		const line = `${displayText}: ${offerUrl}`
		return {
			...message,
			body: {
				...message.body,
				text: existingBody ? `${existingBody}\n\n${line}` : line
			}
		}
	}

	return undefined
}

export const patchInteractiveMessageForDevice = (message: proto.IMessage, recipientJid: string): proto.IMessage => {
	if (message.deviceSentMessage?.message) {
		const patchedInner = patchInteractiveMessageForDevice(message.deviceSentMessage.message, recipientJid)
		if (patchedInner === message.deviceSentMessage.message) {
			return message
		}

		return {
			...message,
			deviceSentMessage: {
				...message.deviceSentMessage,
				message: patchedInner
			}
		}
	}

	const interactive = message.interactiveMessage
	if (!interactive || noHybridInteractivePatch.has(interactive)) {
		return message
	}

	if ((jidDecode(recipientJid)?.device ?? 0) > 0) {
		const forLinked = toLinkedDeviceOfferMessage(interactive)
		return forLinked ? { ...message, interactiveMessage: forLinked } : message
	}

	if (!hasCopyButton(interactive)) {
		return message
	}

	const asOffer = toCopyOfferMessage(interactive)
	if (asOffer) {
		return {
			...message,
			interactiveMessage: asOffer
		}
	}

	const { messageContextInfo, ...inner } = message
	return {
		documentWithCaptionMessage: { message: inner },
		...(messageContextInfo ? { messageContextInfo } : {})
	}
}

/**
 * Builds the message content for `interactive`.
 *
 * With the default `copyButtonFormat: 'auto'`, this returns `{ interactiveMessage }` and 1:1 sends apply
 * {@link patchInteractiveMessageForDevice} per device. Explicit `'offer'`, `'wrapped'` and `'interactive'`
 * modes send one uniform payload to every device instead.
 */
export const buildInteractiveContent = async (
	options: InteractiveMessageOptions,
	prepareMedia: InteractiveMediaPreparer,
	logger?: ILogger
): Promise<WAMessageContent> => {
	const interactiveMessage = await buildInteractiveMessage(options, prepareMedia, logger)
	const format = options.nativeFlow?.copyButtonFormat ?? 'auto'

	if (options.nativeFlow && hasCopyButton(interactiveMessage)) {
		if (format === 'interactive') {
			noHybridInteractivePatch.add(interactiveMessage)
			return { interactiveMessage }
		}

		if (format === 'offer') {
			const asOffer = toCopyOfferMessage(interactiveMessage)
			if (asOffer) {
				noHybridInteractivePatch.add(asOffer)
				return { interactiveMessage: asOffer }
			}

			logger?.warn(
				'copyButtonFormat "offer" applies only to a text-only cta_copy message without custom messageParamsJson'
			)
			noHybridInteractivePatch.add(interactiveMessage)
			return { interactiveMessage }
		}

		if (format === 'wrapped') {
			if (!hasHeaderMedia(interactiveMessage.header)) {
				logger?.warn(
					'a wrapped text-only cta_copy message is hidden on consumer Android in 1:1 chats from non-enterprise accounts; add header media or use copyButtonFormat "auto" / "offer"'
				)
			}

			return { documentWithCaptionMessage: { message: { interactiveMessage } } }
		}
	}

	return { interactiveMessage }
}

/** Native flow button for a reply button: a quick reply, or the native flow the proto button names */
const replyButtonToNativeFlow = (button: ReplyButton): NativeFlowButton => {
	if ('text' in button && 'id' in button) {
		return { type: 'quick_reply', id: button.id, text: button.text }
	}

	if (button.nativeFlowInfo?.name) {
		return { name: button.nativeFlowInfo.name, buttonParamsJson: button.nativeFlowInfo.paramsJson ?? '{}' }
	}

	return { type: 'quick_reply', id: button.buttonId ?? '', text: button.buttonText?.displayText ?? '' }
}

/** Reply buttons as an interactive message with native flow quick replies, the one form every client renders */
export const replyButtonsToInteractive = (options: ReplyButtonsOptions): InteractiveMessageOptions => {
	if (!options.buttons.length) {
		throw new Boom('buttons must not be empty', { statusCode: 400 })
	}

	return {
		header: options.header,
		body: options.body,
		footer: options.footer,
		nativeFlow: { buttons: options.buttons.map(replyButtonToNativeFlow) }
	}
}

const BUTTONS_MESSAGE_RETIRED =
	'buttonsMessage is no longer sent; use replyButtons or interactive (native flow) instead'

/**
 * @deprecated Baileys no longer builds a raw `buttonsMessage` for reply buttons. Always throws.
 * Send `replyButtons`, which goes out as native flow quick replies ({@link replyButtonsToInteractive}).
 */
export const buildButtonsMessage: (
	options: ReplyButtonsOptions,
	prepareMedia: InteractiveMediaPreparer
) => Promise<proto.Message.IButtonsMessage> = async () => {
	throw new Boom(BUTTONS_MESSAGE_RETIRED, { statusCode: 400 })
}

/**
 * @deprecated Baileys no longer builds a raw `buttonsMessage`. Always throws. Send `replyButtons` instead.
 */
export const buildReplyButtons: (buttons: ReplyButton[]) => proto.Message.ButtonsMessage.IButton[] = () => {
	throw new Boom(BUTTONS_MESSAGE_RETIRED, { statusCode: 400 })
}

/** Builds a `templateMessage` with a hydrated four-row template */
export const buildTemplateMessage = async (
	options: TemplateOptions,
	prepareMedia: InteractiveMediaPreparer
): Promise<proto.Message.ITemplateMessage> => {
	const template: proto.Message.TemplateMessage.IHydratedFourRowTemplate = {
		hydratedContentText: options.body,
		hydratedFooterText: options.footer,
		hydratedButtons: buildTemplateButtons(options.buttons),
		templateId: options.templateId
	}
	const header = options.header && (await buildHeaderMedia(options.header, prepareMedia))
	if (header) {
		Object.assign(template, header.media)
	} else if (options.header?.title) {
		template.hydratedTitleText = options.header.title
	}

	// WA Web reads hydratedTemplate first and falls back to hydratedFourRowTemplate
	return { hydratedTemplate: template, hydratedFourRowTemplate: template, templateId: options.templateId }
}

/** Builds a single-select `listMessage` */
export const buildListMessage = (options: ListOptions): proto.Message.IListMessage => ({
	title: options.title,
	description: options.body,
	buttonText: options.buttonText,
	footerText: options.footer,
	listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
	sections: buildListSections(options.sections)
})

/** Builds `hydratedButtons` from template buttons */
export const buildTemplateButtons = (buttons: TemplateButton[]): proto.IHydratedTemplateButton[] => {
	if (!buttons.length) {
		throw new Boom('templateButtons must not be empty', { statusCode: 400 })
	}

	return buttons.map((button, index) => {
		if (!('type' in button)) {
			return { index, ...button }
		}

		switch (button.type) {
			case 'quick_reply':
				return { index, quickReplyButton: { displayText: button.text, id: button.id } }
			case 'url':
				return { index, urlButton: { displayText: button.text, url: button.url } }
			case 'call':
				return { index, callButton: { displayText: button.text, phoneNumber: button.phoneNumber } }
		}
	})
}

/** Builds `listMessage.sections` from list sections */
export const buildListSections = (sections: ListSection[]): proto.Message.ListMessage.ISection[] => {
	if (!sections.some(section => section.rows.length)) {
		throw new Boom('A list needs at least one row', { statusCode: 400 })
	}

	return sections.map(section => ({
		title: section.title,
		rows: section.rows.map(row =>
			'id' in row
				? { rowId: row.id, title: row.title, description: row.description }
				: { rowId: row.rowId, title: row.title, description: row.description }
		)
	}))
}

/** Builds an `interactiveResponseMessage` answering a native flow */
export const buildNativeFlowResponse = (
	options: NativeFlowResponseOptions
): proto.Message.IInteractiveResponseMessage => ({
	body: { text: options.body ?? '' },
	nativeFlowResponseMessage: {
		name: options.name,
		paramsJson: options.paramsJson ?? JSON.stringify(options.params ?? {}),
		version: options.version ?? 1
	}
})

/** Own keys only, so a button named like an Object.prototype member (`constructor`) is unknown */
const knownNativeFlow = (name: string | null | undefined) =>
	name && Object.prototype.hasOwnProperty.call(BUTTON_NAME_TO_NATIVE_FLOW, name)
		? BUTTON_NAME_TO_NATIVE_FLOW[name]!
		: undefined

/**
 * Native flow name for the `<biz>` node: always `mixed` for an interactive message. WA Web accepts
 * `mixed` for any button set (WAWebE2EProtoUtils.isValidNativeFlowName) and still validates each flow
 * from the buttons themselves.
 */
const bizFlowOf = (button: proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton) =>
	button.name && Object.prototype.hasOwnProperty.call(OWN_BIZ_FLOWS, button.name)
		? OWN_BIZ_FLOWS[button.name]!
		: MIXED_NATIVE_FLOW

export const getNativeFlowName = (content: WAMessageContent | null | undefined): string | undefined => {
	const interactive = content?.interactiveMessage
	if (interactive && !interactive.shopStorefrontMessage) {
		const buttons = interactive.nativeFlowMessage?.buttons ?? []
		const flows = new Set(buttons.map(bizFlowOf))
		return flows.size === 1 ? [...flows][0] : MIXED_NATIVE_FLOW
	}

	return content?.buttonsMessage?.buttons?.some(button => button.nativeFlowInfo?.name === LIST_NATIVE_FLOW)
		? LIST_BIZ_FLOW
		: undefined
}

const unwrap = (content: WAMessageContent | null | undefined) => {
	for (let i = 0; i < 5 && content; i++) {
		const inner =
			content.ephemeralMessage ||
			content.viewOnceMessage ||
			content.viewOnceMessageV2 ||
			content.viewOnceMessageV2Extension ||
			content.documentWithCaptionMessage ||
			content.deviceSentMessage
		if (!inner?.message) {
			break
		}

		content = inner.message
	}

	return content
}

/**
 * The `<biz>` node WhatsApp requires next to an outgoing list or interactive message,
 * decided in one place for every send path. Each type gets the node WA Web reads on receive
 * (WAWebHandleMsgParser, WAWebHandleMsgValidate):
 *
 * - interactive message: `<biz><interactive type="native_flow" v="1"><native_flow v="9" name="mixed"/></interactive></biz>`,
 *   named by {@link getNativeFlowName}. WA Web omits `v` on `<native_flow>`, but receivers show no buttons
 *   without `v="9"`.
 * - list: `<biz><list type="product_list" v="2"/></biz>`, for every list type. Receivers drop a list without the
 *   node, and the server does not deliver one sent with `type="single_select"` (it can answer with error 405).
 *
 * Returns `undefined` for every other message, templates included: they render only with an `<hsm>`
 * node the server adds for Business API senders.
 */
export const getBizNodeForMessage = (message: WAMessageContent | null | undefined): BinaryNode | undefined => {
	const content = unwrap(message)
	if (!content) {
		return undefined
	}

	if (content.listMessage) {
		return { tag: 'biz', attrs: {}, content: [{ tag: 'list', attrs: { type: 'product_list', v: '2' } }] }
	}

	const nativeFlowName = getNativeFlowName(content)
	if (nativeFlowName) {
		return {
			tag: 'biz',
			attrs: {},
			content: [
				{
					tag: 'interactive',
					attrs: { type: 'native_flow', v: '1' },
					content: [{ tag: 'native_flow', attrs: { v: '9', name: nativeFlowName } }]
				}
			]
		}
	}

	return undefined
}

const isWebMessageInfo = (value: proto.IWebMessageInfo | WAMessageContent): value is proto.IWebMessageInfo =>
	'key' in value || 'message' in value

/**
 * Reads the choice a user made on buttons, a list, a template, a carousel or a native flow.
 * Accepts a full message from `messages.upsert` or its `message` content.
 * Returns `undefined` when the message is not such a reply.
 */
export const getInteractiveResponse = (
	message: WAMessage | proto.IWebMessageInfo | WAMessageContent | null | undefined
): InteractiveResponse | undefined => {
	if (!message) {
		return undefined
	}

	const content = unwrap(isWebMessageInfo(message) ? message.message : message)
	if (!content) {
		return undefined
	}

	const quoted = (contextInfo: proto.IContextInfo | null | undefined) => ({
		quotedId: contextInfo?.stanzaId ?? undefined,
		quotedParticipant: contextInfo?.participant ?? undefined
	})

	if (content.buttonsResponseMessage) {
		const res = content.buttonsResponseMessage
		return {
			type: 'buttons',
			id: res.selectedButtonId ?? '',
			text: res.selectedDisplayText ?? '',
			...quoted(res.contextInfo)
		}
	}

	if (content.templateButtonReplyMessage) {
		const res = content.templateButtonReplyMessage
		return {
			type: 'template',
			id: res.selectedId ?? '',
			text: res.selectedDisplayText ?? '',
			index: res.selectedIndex ?? 0,
			carouselCardIndex: res.selectedCarouselCardIndex ?? undefined,
			...quoted(res.contextInfo)
		}
	}

	if (content.listResponseMessage) {
		const res = content.listResponseMessage
		return {
			type: 'list',
			id: res.singleSelectReply?.selectedRowId ?? '',
			title: res.title ?? '',
			description: res.description ?? undefined,
			...quoted(res.contextInfo)
		}
	}

	if (content.interactiveResponseMessage) {
		const res = content.interactiveResponseMessage
		const flow = res.nativeFlowResponseMessage
		let params: unknown
		try {
			params = flow?.paramsJson ? JSON.parse(flow.paramsJson) : undefined
		} catch {
			params = undefined
		}

		const id =
			params && typeof params === 'object' && typeof (params as { id?: unknown }).id === 'string'
				? (params as { id: string }).id
				: undefined
		return {
			type: 'native_flow',
			name: flow?.name ?? '',
			version: flow?.version ?? undefined,
			paramsJson: flow?.paramsJson ?? undefined,
			params,
			id,
			text: res.body?.text ?? '',
			...quoted(res.contextInfo)
		}
	}

	return undefined
}
