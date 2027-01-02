import { proto } from 'protococktail'
import { generateWAMessageFromContent, prepareWAMessageMedia } from '@itstheadvanced/baileys/internal/Utils/messages.js'
import { normalizeJid, toNewsletterJid } from './jid.js'

export const clip = (s = '', max = 24) => {
  const a = [...String(s).replace(/\s+/g, ' ').trim()]
  return a.length > max ? `${a.slice(0, max - 1).join('').trim()}…` : a.join('')
}
const bizNode = (inner) => [{ tag: 'biz', attrs: {}, content: [inner] }]
const interactiveNode = (buttons = []) => bizNode({ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: buttons.length && buttons.every(b => b.name === 'single_select') ? 'menu_options' : 'mixed' } }] })
const listNode = () => bizNode({ tag: 'list', attrs: { type: 'product_list', v: '2' } })
async function relay(conn, jid, content, { quoted = null, additionalNodes = null } = {}) {
  const msg = generateWAMessageFromContent(jid, content, { quoted, userJid: conn.user?.id })
  await conn.relayMessage(jid, msg.message, { messageId: msg.key.id, ...(additionalNodes ? { additionalNodes } : {}) })
  return msg
}
function contextInfo({ mentions = [], newsletter = null, adReply = null } = {}) {
  const ci = {}
  if (mentions.length) ci.mentionedJid = mentions.map(normalizeJid)
  if (newsletter) {
    ci.forwardedNewsletterMessageInfo = {
      newsletterJid: toNewsletterJid(newsletter.jid || newsletter.id || newsletter),
      newsletterName: newsletter.name || '',
      serverMessageId: newsletter.serverMessageId ?? -1
    }
    ci.forwardingScore = 1
    ci.isForwarded = true
  }
  if (adReply) ci.externalAdReply = adReply
  return Object.keys(ci).length ? ci : undefined
}
export function newsletterContext(newsletterJid, newsletterName = '', serverMessageId = -1) {
  return contextInfo({ newsletter: { jid: newsletterJid, name: newsletterName, serverMessageId } })
}
export function adReplyContext({ title, body = '', url, thumbnail = null, mediaType = 1, sourceId = null } = {}) {
  return {
    title,
    body,
    mediaType,
    thumbnailUrl: thumbnail && typeof thumbnail === 'string' ? thumbnail : undefined,
    jpegThumbnail: thumbnail && Buffer.isBuffer(thumbnail) ? thumbnail : undefined,
    sourceUrl: url,
    sourceId: sourceId || undefined,
    renderLargerThumbnail: false,
    showAdAttribution: false
  }
}
export function linkPreviewContext({ url, title, description = '', thumbnail = null } = {}) {
  return {
    matchedText: url,
    canonicalUrl: url,
    title,
    description,
    previewType: 0,
    jpegThumbnail: thumbnail && Buffer.isBuffer(thumbnail) ? thumbnail : undefined,
    thumbnailUrl: thumbnail && typeof thumbnail === 'string' ? thumbnail : undefined
  }
}
export async function sendText(conn, jid, text, { quoted = null, mentions = [], newsletter = null, adReply = null } = {}) {
  const ci = contextInfo({ mentions, newsletter, adReply })
  if (!ci) return conn.sendMessage(jid, { text, mentions }, { quoted })
  return relay(conn, jid, { extendedTextMessage: { text, contextInfo: ci } }, { quoted })
}
export async function sendLinkPreview(conn, jid, { text = '', url, title, description = '', thumbnail = null, quoted = null, mentions = [], newsletter = null } = {}) {
  const full = text.includes(url) ? text : `${text}${text ? '\n' : ''}${url}`
  const ci = contextInfo({ mentions, newsletter }) || {}
  return relay(conn, jid, {
    extendedTextMessage: { ...linkPreviewContext({ url, title, description, thumbnail }), text: full, contextInfo: ci }
  }, { quoted })
}
function nativeButtons(buttons = []) {
  return buttons.slice(0, 10).map(b => {
    if (b.name && (b.buttonParamsJson || b.params)) return { name: b.name, buttonParamsJson: typeof b.buttonParamsJson === 'string' ? b.buttonParamsJson : JSON.stringify(b.buttonParamsJson || b.params) }
    if (b.type === 'url' || b.url) return { name: 'cta_url', buttonParamsJson: JSON.stringify({ display_text: clip(b.text || b.title, 24), url: b.url, merchant_url: b.url, ...(b.webview || b.useWebview ? { canonical_url: b.url, landing_page_url: b.url, webview_interaction: true, use_webview: true, use_webview_presentation: 'full' } : {}) }) }
    if (b.type === 'call' || b.phone) return { name: 'cta_call', buttonParamsJson: JSON.stringify({ display_text: clip(b.text || b.title, 24), phone_number: b.phone }) }
    if (b.type === 'copy' || b.copy) return { name: 'cta_copy', buttonParamsJson: JSON.stringify({ display_text: clip(b.text || b.title, 24), copy_code: b.copy }) }
    if (b.type === 'location' || b.location) return { name: 'send_location', buttonParamsJson: JSON.stringify({ display_text: clip(b.text || b.title || 'Invia posizione', 24) }) }
    if (b.id === undefined || b.id === null || String(b.id) === '') throw new Error('sendInteractive: quick reply id is required')
    return { name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: clip(b.text || b.title, 24), id: String(b.id) }) }
  })
}
async function mediaHeader(conn, { image = null, video = null, document = null } = {}) {
  const IM = proto.Message.InteractiveMessage
  if (!image && !video && !document) return IM.Header.create({ hasMediaAttachment: false })
  const media = await prepareWAMessageMedia(image ? { image } : video ? { video } : { document }, { upload: conn.waUploadToServer })
  return IM.Header.create({
    hasMediaAttachment: true,
    imageMessage: media.imageMessage || undefined,
    videoMessage: media.videoMessage || undefined,
    documentMessage: media.documentMessage || undefined
  })
}
export async function sendInteractive(conn, jid, { text = '', footer = '', title = '', buttons = [], image = null, video = null, document = null, quoted = null, mentions = [], newsletter = null } = {}) {
  const IM = proto.Message.InteractiveMessage
  const header = await mediaHeader(conn, { image, video, document })
  if (title) header.title = title
  const ci = contextInfo({ mentions, newsletter })
  const builtButtons = nativeButtons(buttons)
  const interactiveMessage = IM.create({
    header,
    body: IM.Body.create({ text }),
    footer: footer ? IM.Footer.create({ text: footer }) : undefined,
    nativeFlowMessage: IM.NativeFlowMessage.create({ messageVersion: 1, buttons: builtButtons }),
    contextInfo: ci
  })
  return relay(conn, jid, { viewOnceMessage: { message: { messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 }, interactiveMessage } } }, { quoted, additionalNodes: interactiveNode(builtButtons) })
}
export const sendButtons = (conn, jid, opts = {}) => sendInteractive(conn, jid, opts)
function safeSections(sections, rows) {
  const source = sections?.length ? sections : [{ title: '', rows: rows || [] }]
  let left = 10
  return source.map(s => {
    const r = (s.rows || []).slice(0, left).map(x => ({ id: String(x.id), title: clip(x.title, 24), description: clip(x.description || '', 72) }))
    left -= r.length
    return { title: clip(s.title || '', 24), rows: r }
  }).filter(s => s.rows.length)
}
export async function sendList(conn, jid, { text = '', footer = '', title = '', buttonText = 'Scegli', sections = null, rows = null, image = null, quoted = null, mentions = [], newsletter = null } = {}) {
  const safe = safeSections(sections, rows)
  if (!safe.length) throw new Error('sendList: nessuna riga')
  if (image) {
    const IM = proto.Message.InteractiveMessage
    const header = await mediaHeader(conn, { image })
    const interactiveMessage = IM.create({
      header,
      body: IM.Body.create({ text }),
      footer: footer ? IM.Footer.create({ text: footer }) : undefined,
      nativeFlowMessage: IM.NativeFlowMessage.create({
        messageVersion: 1,
        buttons: [{ name: 'single_select', buttonParamsJson: JSON.stringify({ title: clip(buttonText, 24), sections: safe }) }]
      }),
      contextInfo: contextInfo({ mentions, newsletter })
    })
    return relay(conn, jid, { viewOnceMessage: { message: { messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 }, interactiveMessage } } }, { quoted, additionalNodes: interactiveNode([{ name: 'single_select' }]) })
  }
  const listMessage = proto.Message.ListMessage.create({
    title: title || undefined,
    description: text,
    buttonText: clip(buttonText, 20),
    listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
    sections: safe.map(s => ({ title: s.title, rows: s.rows.map(r => ({ title: r.title, description: r.description, rowId: r.id })) })),
    footerText: footer || undefined,
    contextInfo: contextInfo({ mentions, newsletter })
  })
  return relay(conn, jid, { listMessage }, { quoted, additionalNodes: listNode() })
}
export async function sendCarousel(conn, jid, { text = '', footer = '', cards = [], quoted = null, mentions = [], newsletter = null } = {}) {
  if (!cards.length) throw new Error('sendCarousel: nessuna card')
  const mapButton = b => {
    if (b.type === 'url' || b.url) return { type: 'cta_url', text: clip(b.text || b.title, 24), url: b.url }
    if (b.type === 'call' || b.phone) return { type: 'cta_call', text: clip(b.text || b.title, 24), phoneNumber: b.phone }
    if (b.type === 'copy' || b.copy) return { type: 'cta_copy', text: clip(b.text || b.title, 24), code: b.copy }
    return { type: 'quick_reply', id: String(b.id), text: clip(b.text || b.title, 24) }
  }
  const built = cards.slice(0, 10).map(card => {
    if (!card.image && !card.video) throw new Error('sendCarousel: ogni card richiede immagine o video')
    return {
      header: { title: card.title || undefined, subtitle: card.subtitle || undefined, image: card.image || undefined, video: card.video || undefined },
      body: card.text || card.body || '',
      footer: card.footer || undefined,
      buttons: (card.buttons || []).slice(0, 3).map(mapButton)
    }
  })
  return conn.sendMessage(jid, {
    interactive: { body: text, footer: footer || undefined, carousel: { cards: built, messageVersion: 1 } },
    mentions,
    contextInfo: contextInfo({ mentions, newsletter })
  }, { quoted })
}
export async function sendAudioSticker(conn, jid, { sticker, audio, seconds = 6, quoted = null, mentions = [], newsletter = null } = {}) {
  const secs = Math.max(1, Math.min(10, Math.round(seconds) || 6))
  const upload = { upload: conn.waUploadToServer }
  const [stickerMedia, audioMedia] = await Promise.all([
    prepareWAMessageMedia({ sticker }, upload),
    prepareWAMessageMedia({ audio, mimetype: 'audio/ogg; codecs=opus', ptt: false, seconds: secs }, upload)
  ])
  const waveform = audioMedia.audioMessage?.waveform?.length
    ? audioMedia.audioMessage.waveform
    : Buffer.from(Array.from({ length: 64 }, (_, i) => 24 + ((Buffer.isBuffer(audio) ? audio[Math.floor(audio.length * i / 64)] || 0 : i * 7) % 72)))
  const stickerMessage = {
    ...stickerMedia.stickerMessage,
    isAnimated: true,
    width: 512,
    height: 512,
    contextInfo: {
      ...(contextInfo({ mentions, newsletter }) || {}),
      mediaDomainInfo: { mediaKeyDomain: 1, e2EeMediaKey: stickerMedia.stickerMessage.mediaKey },
      experienceIds: [13001]
    },
    audioMessage: {
      ...audioMedia.audioMessage,
      mimetype: 'audio/ogg; codecs=opus',
      seconds: secs,
      ptt: false,
      waveform,
      contextInfo: { mediaDomainInfo: { mediaKeyDomain: 1, e2EeMediaKey: audioMedia.audioMessage.mediaKey } }
    }
  }
  const content = { audioStickerMessage: proto.Message.FutureProofMessage.create({ message: { stickerMessage } }) }
  return relay(conn, jid, content, { quoted })
}
export async function sendAlbum(conn, jid, { items = [], caption = '', quoted = null, mentions = [] } = {}) {
  if (!items.length) throw new Error('sendAlbum: nessun elemento')
  const images = items.filter(i => i.image).length
  const videos = items.filter(i => i.video).length
  const album = await relay(conn, jid, {
    albumMessage: proto.Message.AlbumMessage.create({ expectedImageCount: images, expectedVideoCount: videos, contextInfo: contextInfo({ mentions }) })
  }, { quoted })
  const sent = [album]
  for (const [index, item] of items.entries()) {
    const content = item.image ? { image: item.image } : { video: item.video }
    sent.push(await conn.sendMessage(jid, {
      ...content,
      caption: index === 0 ? (item.caption || caption) : item.caption,
      contextInfo: { messageAssociation: { associationType: 1, parentMessageKey: album.key } }
    }, { quoted }))
  }
  return sent
}
export async function sendPoll(conn, jid, { name, options = [], selectableCount = 1, hideParticipantName = false, allowAddOption = false, endTime = null, toAnnouncementGroup = false, quoted = null, mentions = [] } = {}) {
  const values = [...new Set(options.map(o => String(o?.text ?? o).trim()).filter(Boolean))].slice(0, 12)
  if (!String(name || '').trim() || values.length < 2) throw new Error('sendPoll: nome e almeno 2 opzioni')
  const poll = { name: String(name).trim(), values, selectableCount }
  if (hideParticipantName) poll.hideParticipantName = true
  if (allowAddOption) poll.allowAddOption = true
  if (endTime) poll.endTime = Math.floor(new Date(endTime).getTime() / 1000)
  if (toAnnouncementGroup) poll.toAnnouncementGroup = true
  return conn.sendMessage(jid, { poll, mentions }, { quoted })
}
export async function sendEvent(conn, jid, { name, description = '', startTime, endTime = null, location = null, joinLink = null, quoted = null } = {}) {
  const start = Math.floor(new Date(startTime).getTime() / 1000)
  const eventMessage = proto.Message.EventMessage.create({
    name,
    description,
    startTime: start,
    endTime: endTime ? Math.floor(new Date(endTime).getTime() / 1000) : undefined,
    location: location ? proto.Message.LocationMessage.create({ name: location.name || location, address: location.address || undefined, degreesLatitude: location.latitude || undefined, degreesLongitude: location.longitude || undefined }) : undefined,
    joinLink: joinLink || undefined,
    isCanceled: false
  })
  return relay(conn, jid, { eventMessage }, { quoted })
}
export async function sendLocation(conn, jid, { latitude, longitude, name = '', address = '', quoted = null } = {}) {
  return conn.sendMessage(jid, { location: { degreesLatitude: latitude, degreesLongitude: longitude, name, address } }, { quoted })
}
export async function sendContact(conn, jid, { name, number, quoted = null } = {}) {
  const clean = String(number).replace(/\D/g, '')
  const vcard = `BEGIN:VCARD\nVERSION:3.0\nFN:${name}\nTEL;type=CELL;type=VOICE;waid=${clean}:+${clean}\nEND:VCARD`
  return conn.sendMessage(jid, { contacts: { displayName: name, contacts: [{ vcard }] } }, { quoted })
}
export async function sendReaction(conn, jid, key, emoji) {
  return conn.sendMessage(jid, { react: { text: emoji, key } })
}
export function parseInteractiveReply(message) {
  const m = unwrapMessage(message)
  const tpl = m?.templateButtonReplyMessage
  if (tpl?.selectedId) return { id: tpl.selectedId, text: tpl.selectedDisplayText || '' }
  const list = m?.listResponseMessage
  if (list?.singleSelectReply?.selectedRowId) return { id: list.singleSelectReply.selectedRowId, text: list.title || '' }
  const flow = m?.interactiveResponseMessage?.nativeFlowResponseMessage
  if (flow?.paramsJson) {
    try {
      const p = JSON.parse(flow.paramsJson)
      const id = p.id || p.selectedId || p.selectedRowId || p.selected_row_id || p.rowId || p.selected_id
      if (id) return { id: String(id), text: p.display_text || p.title || '' }
    } catch { /* optional hook */ }
  }
  const btn = m?.buttonsResponseMessage
  if (btn?.selectedButtonId) return { id: btn.selectedButtonId, text: btn.selectedDisplayText || '' }
  return null
}
export function unwrapMessage(message) {
  let m = message?.message || message
  for (let i = 0; i < 8 && m; i++) {
    const inner = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message || m.documentWithCaptionMessage?.message || m.deviceSentMessage?.message || m.editedMessage?.message
    if (!inner) break
    m = inner
  }
  return m
}
export function messageText(message) {
  const m = unwrapMessage(message)
  return m?.conversation || m?.extendedTextMessage?.text || m?.imageMessage?.caption || m?.videoMessage?.caption || m?.documentMessage?.caption || parseInteractiveReply(message)?.id || ''
}
export async function resolveNewsletter(conn, inviteCodeOrUrl) {
  const code = String(inviteCodeOrUrl).split('/').filter(Boolean).pop()
  const meta = await conn.newsletterMetadata('invite', code)
  const id = meta?.id || meta?.jid || meta?.newsletterJid
  if (!id) throw new Error('resolveNewsletter: canale non trovato')
  return {
    jid: toNewsletterJid(id),
    name: meta?.name || meta?.thread_metadata?.name?.text || meta?.newsletterName || '',
    meta
  }
}
export async function followNewsletter(conn, jid) {
  return conn.newsletterFollow(toNewsletterJid(jid))
}
export async function unfollowNewsletter(conn, jid) {
  return conn.newsletterUnfollow(toNewsletterJid(jid))
}
export async function muteNewsletter(conn, jid, mute = true) {
  return mute ? conn.newsletterMute(toNewsletterJid(jid)) : conn.newsletterUnmute(toNewsletterJid(jid))
}
export async function newsletterInfo(conn, jid) {
  return conn.newsletterMetadata('jid', toNewsletterJid(jid))
}
export async function reactNewsletter(conn, jid, serverMessageId, emoji) {
  return conn.newsletterReactMessage(toNewsletterJid(jid), serverMessageId, emoji)
}
