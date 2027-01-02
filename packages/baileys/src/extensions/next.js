import { generateWAMessageFromContent } from '@itstheadvanced/baileys/internal/Utils/messages.js'
import { adReplyContext, sendList, sendText, unwrapMessage } from './helpers.js'
import { AIRichBuilder, sendRichMessage } from './advanced.js'
import { normalizeJid, toNewsletterJid } from './jid.js'

const clean = (value, fallback = '') => String(value ?? fallback).trim()
const clip = (value, max = 24) => { const text = clean(value).replace(/\s+/g, ' '); const chars = [...text]; return chars.length > max ? `${chars.slice(0, max - 1).join('').trim()}…` : text }
const params = value => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined && item !== null && item !== ''))
const need = (conn, name) => {
  if (typeof conn?.[name] !== 'function') throw new Error(`@itstheadvanced/baileys: socket senza ${name}`)
  return conn[name].bind(conn)
}
const button = item => {
  if (item?.name) return { name: item.name, buttonParamsJson: typeof item.buttonParamsJson === 'string' ? item.buttonParamsJson : JSON.stringify(item.buttonParamsJson || item.params || {}) }
  if (item?.url && item?.webview) return { name: 'cta_url', buttonParamsJson: JSON.stringify({ display_text: clip(item.text || item.title, 24), url: clean(item.url), merchant_url: clean(item.url), canonical_url: clean(item.url), landing_page_url: clean(item.url), webview_interaction: true, use_webview: true, use_webview_presentation: 'full' }) }
  if (item?.url) return { type: 'cta_url', text: clean(item.text || item.title, 'Apri'), url: clean(item.url) }
  if (item?.phone || item?.phoneNumber) return { type: 'cta_call', text: clean(item.text || item.title, 'Chiama'), phoneNumber: clean(item.phone || item.phoneNumber) }
  if (item?.copy || item?.code) return { type: 'cta_copy', text: clean(item.text || item.title, 'Copia'), code: clean(item.copy || item.code) }
  return { type: 'quick_reply', id: clean(item?.id || item?.text || item?.title), text: clean(item?.text || item?.title, 'Scegli') }
}
const offerParams = (offer, fallbackText) => {
  const expiration = offer?.expirationTime ? new Date(offer.expirationTime).getTime() : undefined
  if (expiration !== undefined && (!Number.isFinite(expiration) || expiration <= Date.now())) throw new Error('sendLimitedOfferCard: expirationTime futura richiesta')
  return params({ text: clean(offer?.text || offer?.title || fallbackText), url: clean(offer?.url), copyCode: clean(offer?.copyCode || offer?.code), expirationTime: expiration })
}
const offerButtons = buttons => {
  const mapped = (buttons.length ? buttons : [{ id: 'offer', text: 'Ok' }]).map(button)
  const cta = mapped.filter(item => item.type?.startsWith('cta_')).length
  const quick = mapped.filter(item => item.type === 'quick_reply').length
  if (cta > 3) throw new Error('sendLimitedOfferCard: massimo 3 bottoni CTA')
  if (quick > 10) throw new Error('sendLimitedOfferCard: massimo 10 risposte rapide')
  return mapped.slice(0, 10)
}
export async function sendPollResult(conn, jid, { name = 'Risultati sondaggio', votes = [], pollType = 0, quoted = null, mentions = [] } = {}) {
  const pollVotes = votes.map(vote => ({ optionName: clean(vote.optionName || vote.name || vote.text), optionVoteCount: Math.max(0, Math.floor(Number(vote.optionVoteCount ?? vote.count ?? vote.votes) || 0)) })).filter(vote => vote.optionName)
  if (!pollVotes.length) throw new Error('sendPollResult: nessun voto')
  const mentionedJid = mentions.map(normalizeJid).filter(Boolean)
  const snapshot = { name: clean(name, 'Risultati sondaggio'), pollVotes, pollType, ...(mentionedJid.length ? { contextInfo: { mentionedJid } } : {}) }
  const msg = generateWAMessageFromContent(jid, { pollResultSnapshotMessageV3: snapshot }, { quoted, userJid: conn.user?.id })
  await need(conn, 'relayMessage')(jid, msg.message, { messageId: msg.key.id })
  return msg
}
export function parsePollResult(message = {}) {
  const content = message.message || message
  const result = content.pollResultSnapshotMessageV3 || content.pollResultSnapshotMessage || null
  if (!result) return null
  const votes = (result.pollVotes || []).map(vote => ({ optionName: vote.optionName || '', count: Number(vote.optionVoteCount || 0) }))
  return { name: result.name || '', votes, total: votes.reduce((sum, vote) => sum + vote.count, 0), pollType: result.pollType || 0 }
}
export async function sendLimitedOfferCard(conn, jid, { text = 'Offerta', footer = '', title = '', offerText = '', url = '', copyCode = '', expirationTime = null, buttons = [], quoted = null, mentions = [] } = {}) {
  const limitedTimeOffer = offerParams({ text: offerText || title || text, url, copyCode, expirationTime }, text)
  return need(conn, 'sendMessage')(jid, {
    interactive: {
      body: clean(text),
      footer: clean(footer) || undefined,
      header: title ? { title: clean(title) } : undefined,
      nativeFlow: { buttons: offerButtons(buttons), limitedTimeOffer, messageVersion: 1 }
    },
    mentions
  }, { quoted })
}
export async function sendBottomSheetMenu(conn, jid, { text = 'Scegli', footer = '', title = '', buttonText = 'Apri menu', sections = [], rows = [], quoted = null, mentions = [], fallback = 'auto' } = {}) {
  const source = sections.length ? sections : [{ title: clean(title), rows }]
  const safe = source.map(section => ({
    title: clean(section.title) || undefined,
    highlightLabel: clean(section.highlightLabel) || undefined,
    rows: (section.rows || []).slice(0, 10).map(row => params({ id: clean(row.id || row.rowId || row.title), title: clean(row.title), description: clean(row.description), header: clean(row.header), url: clean(row.url) || undefined, webview: row.webview ? true : undefined, name: clean(row.name) || undefined, params: row.params || undefined, buttonParamsJson: row.buttonParamsJson || undefined })).filter(row => row.title && (row.id || row.url || row.name))
  })).filter(section => section.rows.length)
  if (!safe.length) throw new Error('sendBottomSheetMenu: nessuna riga')
  const flatRows = safe.flatMap(section => section.rows)
  if (fallback !== 'native' && fallback !== 'list' && flatRows.length <= 3) {
    const details = flatRows.filter(row => row.description).map(row => `• ${row.title}: ${row.description}`)
    return need(conn, 'sendMessage')(jid, {
      interactive: {
        body: [clean(text), ...details].filter(Boolean).join('\n'),
        footer: clean(footer) || undefined,
        header: title ? { title: clean(title) } : undefined,
        nativeFlow: { buttons: flatRows.map(row => button({ id: row.id, text: clip(row.title), url: row.url, webview: row.webview, name: row.name, params: row.params, buttonParamsJson: row.buttonParamsJson })), messageVersion: 1 }
      },
      mentions
    }, { quoted })
  }
  if (fallback === 'list') return sendList(conn, jid, { text, footer, title, buttonText, sections: safe, quoted, mentions })
  if (fallback === 'native') {
    return need(conn, 'sendMessage')(jid, {
      interactive: {
        body: clean(text),
        footer: clean(footer) || undefined,
        header: title ? { title: clean(title) } : undefined,
        nativeFlow: { buttons: [{ type: 'single_select', title: clean(buttonText, 'Apri menu'), sections: safe }], messageVersion: 1 }
      },
      mentions
    }, { quoted })
  }
  const sheetRows = flatRows.slice(0, 10)
  const dividers = []
  let offset = 0
  for (const section of safe) {
    if (offset > 0 && offset < sheetRows.length) dividers.push(offset)
    offset += section.rows.length
  }
  const details = sheetRows.filter(row => row.description).map(row => `• ${row.title}: ${row.description}`)
  return need(conn, 'sendMessage')(jid, {
    interactive: {
      body: [clean(text), ...details].filter(Boolean).join('\n'),
      footer: clean(footer) || undefined,
      header: title ? { title: clean(title) } : undefined,
      nativeFlow: {
        buttons: sheetRows.map(row => button({ id: row.id, text: clip(row.title), url: row.url, webview: row.webview, name: row.name, params: row.params, buttonParamsJson: row.buttonParamsJson })),
        messageParamsJson: JSON.stringify({
          bottom_sheet: {
            in_thread_buttons_limit: 1,
            divider_indices: dividers,
            list_title: clean(title) || clean(text) || clean(buttonText, 'Apri menu'),
            button_title: clean(buttonText, 'Apri menu')
          }
        }),
        messageVersion: 1
      }
    },
    mentions
  }, { quoted })
}

export async function sendNativeListSheet(conn, jid, { text = 'Scegli', footer = '', title = '', buttonText = 'Apri menu', menus = [], dividers = [], quoted = null, mentions = [] } = {}) {
  const buttons = (Array.isArray(menus) ? menus : []).map(menu => ({
    type: 'single_select',
    title: clean(menu?.title || menu?.text, 'Menu'),
    sections: (Array.isArray(menu?.sections) ? menu.sections : [{ title: clean(menu?.title), rows: menu?.rows || [] }]).map(section => ({
      title: clean(section?.title),
      ...(section?.highlightLabel ? { highlightLabel: clean(section.highlightLabel) } : {}),
      rows: (Array.isArray(section?.rows) ? section.rows : []).slice(0, 10).map(row => params({ id: clean(row?.id || row?.rowId || row?.title), title: clean(row?.title), description: clean(row?.description) || undefined, header: clean(row?.header) || undefined })).filter(row => row.id && row.title)
    })).filter(section => section.rows.length)
  })).filter(menu => menu.sections.length)
  if (!buttons.length) throw new Error('sendNativeListSheet: nessun menu')
  return need(conn, 'sendMessage')(jid, {
    interactive: {
      body: clean(text),
      footer: clean(footer) || undefined,
      header: title ? { title: clean(title) } : undefined,
      nativeFlow: {
        buttons,
        bottomSheet: { buttonText: clean(buttonText, 'Apri menu'), title: clean(title) || clean(text) || clean(buttonText, 'Apri menu'), dividers },
        messageVersion: 1
      }
    },
    mentions
  }, { quoted })
}

export async function sendRichMenu(conn, jid, { text = 'Menu', footer = '', title = '', buttons = [], offer = null, sheet = null, quoted = null, mentions = [] } = {}) {
  if (sheet && !buttons.length) return sendBottomSheetMenu(conn, jid, { text, footer, title, quoted, mentions, ...sheet })
  const nativeFlow = params({ buttons: (buttons.length ? buttons : [{ id: 'menu', text: 'Ok' }]).slice(0, 10).map(button), limitedTimeOffer: offer ? offerParams(offer, title || text) : undefined, messageVersion: 1 })
  return need(conn, 'sendMessage')(jid, { interactive: { body: clean(text), footer: clean(footer) || undefined, header: title ? { title: clean(title) } : undefined, nativeFlow }, mentions }, { quoted })
}
export async function sendNativeScheduled(conn, jid, content, { at, quoted = null, confirmationText = '', localFallback = false, graceMs = 2500 } = {}) {
  const when = at instanceof Date ? at : new Date(at)
  if (!Number.isFinite(when.getTime()) || when.getTime() <= Date.now()) throw new Error('sendNativeScheduled: data futura richiesta')
  const send = need(conn, 'sendMessage')
  const confirmation = confirmationText ? await send(jid, { text: clean(confirmationText) }, { quoted }) : null
  let native = null
  let nativeError = null
  try {
    native = await send(jid, content, { quoted, scheduledTimestamp: when })
  } catch (error) {
    nativeError = error
    if (!localFallback) throw error
  }
  if (!localFallback) return native || confirmation
  let delivered = false
  let timer = null
  let listener = null
  const cleanup = () => {
    if (timer) clearTimeout(timer)
    if (listener) conn.ev?.off?.('messages.upsert', listener)
    timer = null
    listener = null
  }
  const nativeId = native?.key?.id
  if (!nativeError && nativeId && typeof conn.ev?.on === 'function') {
    listener = ({ messages = [] } = {}) => {
      if (Date.now() < when.getTime() - 2000) return
      if (!messages.some(message => message?.key?.id === nativeId && message?.key?.remoteJid === jid)) return
      delivered = true
      cleanup()
    }
    conn.ev.on('messages.upsert', listener)
  }
  const delay = Math.max(0, when.getTime() - Date.now() + Math.max(0, Number(graceMs) || 0))
  timer = setTimeout(() => {
    cleanup()
    if (!delivered) send(jid, content, { quoted }).catch(() => {})
  }, delay)
  timer.unref?.()
  return native || confirmation
}
export const unscheduleNative = (conn, jid, key) => need(conn, 'unscheduleMessage')(jid, key)
export async function sendPremiumSticker(conn, jid, sticker, { quoted = null, mentions = [], accessibilityLabel = '' } = {}) {
  return need(conn, 'sendMessage')(jid, params({ sticker, premium: 1, isLottie: true, accessibilityLabel: clean(accessibilityLabel), mentions }), { quoted })
}
export async function sendAssociatedMedia(conn, jid, content, { parent, type = 'HD', quoted = null } = {}) {
  const key = parent?.key || parent
  if (!key?.id) throw new Error('sendAssociatedMedia: messaggio padre mancante')
  return need(conn, 'sendMessage')(jid, { ...content, association: { type, parent: key } }, { quoted })
}
export const sendHdMedia = (conn, jid, content, options = {}) => sendAssociatedMedia(conn, jid, content, { ...options, type: 'HD' })
export async function reactSticker(conn, jid, { key = null, parent = null, sticker = null, quoted = null } = {}) {
  const target = parent || key
  const targetKey = target?.key || target
  if (!targetKey?.id) throw new Error('reactSticker: messaggio da reagire mancante')
  if (!sticker) throw new Error('reactSticker: sticker mancante')
  return sendAssociatedMedia(conn, jid, { sticker }, { parent: targetKey, type: 'STICKER_ANNOTATION', quoted })
}
export async function removeReactSticker(conn, jid, key) {
  const targetKey = key?.key || key
  if (!targetKey?.id) throw new Error('removeReactSticker: chiave reazione mancante')
  return need(conn, 'sendMessage')(jid, { delete: targetKey })
}
export async function editChannelMessage(conn, channelJid, key, content) {
  return need(conn, 'sendMessage')(normalizeJid(channelJid), { ...content, edit: key })
}
export async function deleteChannelMessage(conn, channelJid, key) {
  return need(conn, 'sendMessage')(normalizeJid(channelJid), { delete: key })
}
export const reportSpam = (conn, jid, options = {}) => need(conn, 'reportSpam')(normalizeJid(jid), options)
export class BoundedMessageCache {
  constructor({ maxChats = 200, maxPerChat = 100 } = {}) {
    this.maxChats = Math.max(1, maxChats)
    this.maxPerChat = Math.max(1, maxPerChat)
    this.chats = new Map()
  }
  add(message) {
    const jid = message?.key?.remoteJid
    const id = message?.key?.id
    if (!jid || !id) return false
    if (!this.chats.has(jid)) {
      if (this.chats.size >= this.maxChats) this.chats.delete(this.chats.keys().next().value)
      this.chats.set(jid, new Map())
    }
    const chat = this.chats.get(jid)
    chat.delete(id)
    chat.set(id, message)
    while (chat.size > this.maxPerChat) chat.delete(chat.keys().next().value)
    return true
  }
  get(jid, id) {
    return this.chats.get(normalizeJid(jid))?.get(id) || null
  }
  bind(ev) {
    const onUpsert = ({ messages = [] } = {}) => messages.forEach(message => this.add(message))
    ev?.on?.('messages.upsert', onUpsert)
    return () => ev?.off?.('messages.upsert', onUpsert)
  }
  snapshot() {
    return Object.fromEntries([...this.chats].map(([jid, messages]) => [jid, [...messages.values()]]))
  }
  restore(snapshot = {}) {
    this.chats.clear()
    for (const messages of Object.values(snapshot)) for (const message of messages || []) this.add(message)
    return this
  }
}
export const createBoundedMessageCache = options => new BoundedMessageCache(options)
export const SPAM_FLOWS = Object.freeze(['spam', 'abuse', 'harassment', 'fraud', 'other'])
export const PIN_DURATIONS = Object.freeze([86400, 604800, 2592000])
const messageKeyOf = value => value?.key?.id ? value.key : value
const requireKey = (value, label) => {
  const key = messageKeyOf(value)
  if (!key?.id) throw new Error(`${label}: chiave messaggio mancante`)
  return key
}
const lastMessagesOf = value => Array.isArray(value) ? value : value ? [value] : []
export async function pinMessage(conn, jid, key, { duration = 604800 } = {}) {
  const time = Number(duration)
  if (!PIN_DURATIONS.includes(time)) throw new Error('pinMessage: durata deve essere 86400, 604800 o 2592000')
  return need(conn, 'sendMessage')(normalizeJid(jid), { pin: requireKey(key, 'pinMessage'), type: 1, time })
}
export async function unpinMessage(conn, jid, key) {
  return need(conn, 'sendMessage')(normalizeJid(jid), { pin: requireKey(key, 'unpinMessage'), type: 2 })
}
export const markChatRead = (conn, jid, lastMessages = []) => need(conn, 'chatModify')({ markRead: true, lastMessages: lastMessagesOf(lastMessages) }, normalizeJid(jid))
export const markChatUnread = (conn, jid, lastMessages = []) => need(conn, 'chatModify')({ markRead: false, lastMessages: lastMessagesOf(lastMessages) }, normalizeJid(jid))
export const clearChat = (conn, jid, { lastMessages = [], keepStarred = false } = {}) => need(conn, 'chatModify')({ clear: true, lastMessages: lastMessagesOf(lastMessages), keepStarred: Boolean(keepStarred) }, normalizeJid(jid))
export const deleteChat = (conn, jid, lastMessages = []) => need(conn, 'chatModify')({ delete: true, lastMessages: lastMessagesOf(lastMessages) }, normalizeJid(jid))
export function deleteMessageForMe(conn, jid, key, { timestamp = Math.floor(Date.now() / 1000), deleteMedia = false } = {}) {
  return need(conn, 'chatModify')({ deleteForMe: { key: requireKey(key, 'deleteMessageForMe'), timestamp: Number(timestamp), deleteMedia: Boolean(deleteMedia) } }, normalizeJid(jid))
}
export const unmuteChat = (conn, jid) => need(conn, 'chatModify')({ mute: null }, normalizeJid(jid))
export const unarchiveChat = (conn, jid) => need(conn, 'chatModify')({ archive: false, lastMessages: [] }, normalizeJid(jid))
export const unpinChat = (conn, jid) => need(conn, 'chatModify')({ pin: false }, normalizeJid(jid))
export async function starMessages(conn, jid, keys, star = true) {
  const list = (Array.isArray(keys) ? keys : [keys]).map(key => requireKey(key, 'starMessages'))
  if (!list.length || list.length > 50) throw new Error('starMessages: da 1 a 50 messaggi')
  const chatModify = need(conn, 'chatModify')
  const results = []
  for (const key of list) results.push(await chatModify({ star: { messages: [{ id: key.id, fromMe: Boolean(key.fromMe), participant: key.participant || undefined }], star: Boolean(star) } }, normalizeJid(jid)))
  return results
}
const safeHttpUrl = (value, label) => {
  let url
  try { url = new URL(clean(value)) } catch { throw new Error(`${label}: URL non valido`) }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error(`${label}: solo URL http/https`)
  return url.toString()
}
export async function sendArticleCard(conn, jid, { text = '', title = '', body = '', url, thumbnail = null, thumbnailUrl = null, mediaType = 1, renderLargerThumbnail = true, showAdAttribution = false, quoted = null, mentions = [] } = {}) {
  const sourceUrl = safeHttpUrl(url, 'sendArticleCard')
  const cardTitle = clean(title) || new URL(sourceUrl).hostname
  const adReply = { ...adReplyContext({ title: cardTitle, body: clean(body), url: sourceUrl, thumbnail: thumbnail || thumbnailUrl, mediaType: mediaType === 2 ? 2 : 1 }), renderLargerThumbnail: Boolean(renderLargerThumbnail), showAdAttribution: Boolean(showAdAttribution) }
  if (Buffer.isBuffer(thumbnail)) { adReply.thumbnail = thumbnail; delete adReply.jpegThumbnail }
  return sendText(conn, normalizeJid(jid), clean(text) || cardTitle, { quoted, mentions, adReply })
}
export async function sendLatex(conn, jid, expression, { text = '', quoted = null, mentions = [], fallbackText = false } = {}) {
  const formula = clean(expression)
  if (!formula) throw new Error('sendLatex: espressione mancante')
  const builder = new AIRichBuilder()
  if (clean(text)) builder.text(clean(text))
  builder.latex(formula)
  return sendRichMessage(conn, normalizeJid(jid), builder, { quoted, mentions, fallbackText })
}
const splitTableRow = line => {
  const cells = []
  let current = ''
  const source = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '')
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\\' && source[i + 1] === '|') { current += '|'; i++; continue }
    if (source[i] === '|') { cells.push(current.trim()); current = ''; continue }
    current += source[i]
  }
  cells.push(current.trim())
  return cells
}
const separatorAlignments = line => {
  const cells = splitTableRow(line)
  if (!cells.length || !cells.every(cell => /^:?-{3,}:?$/.test(cell))) return null
  return cells.map(cell => cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : 'left')
}
export function parseMarkdownTables(markdown = '') {
  const lines = String(markdown ?? '').split(/\r?\n/)
  const tables = []
  for (let i = 0; i < lines.length - 1; i++) {
    if (!lines[i].includes('|')) continue
    const alignments = separatorAlignments(lines[i + 1])
    if (!alignments) continue
    const headers = splitTableRow(lines[i])
    if (headers.length !== alignments.length) continue
    const rows = []
    let j = i + 2
    while (j < lines.length && lines[j].includes('|') && lines[j].trim()) {
      const row = splitTableRow(lines[j])
      rows.push(headers.map((_, index) => row[index] ?? ''))
      j++
    }
    tables.push({ headers, alignments, rows })
    i = j - 1
  }
  return tables
}
export async function sendMarkdownTables(conn, jid, markdown, { title = '', quoted = null, mentions = [], fallbackText = false } = {}) {
  const tables = parseMarkdownTables(markdown)
  if (!tables.length) throw new Error('sendMarkdownTables: nessuna tabella markdown valida')
  const builder = new AIRichBuilder()
  tables.forEach((table, index) => builder.table(table.rows, { headers: table.headers, title: tables.length === 1 ? clean(title) : clean(title) ? `${clean(title)} ${index + 1}` : '' }))
  return sendRichMessage(conn, normalizeJid(jid), builder, { quoted, mentions, fallbackText })
}
export function extractChannelCode(value = '') {
  const text = clean(value)
  const match = text.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i)
  if (match) return match[1]
  if (/^[A-Za-z0-9_-]{8,}$/.test(text) && !text.includes('@')) return text
  return null
}
export function parseChannelTarget(value = '') {
  const text = clean(value)
  if (text.endsWith('@newsletter')) return { kind: 'jid', jid: toNewsletterJid(text), code: null, link: null }
  const code = extractChannelCode(text)
  if (code) return { kind: 'invite', jid: null, code, link: `https://whatsapp.com/channel/${code}` }
  return { kind: 'unknown', jid: null, code: null, link: null }
}
export function channelLink(value = '') {
  const target = parseChannelTarget(value)
  return target.link
}
export function getNewsletterInvite(message = {}) {
  const invite = unwrapMessage(message)?.newsletterAdminInviteMessage
  if (!invite) return null
  const expires = Number(invite.inviteExpiration || 0) || null
  return { kind: 'admin', jid: invite.newsletterJid ? toNewsletterJid(invite.newsletterJid) : null, name: invite.newsletterName || '', caption: invite.caption || '', expiresAt: expires ? new Date(expires * (expires < 100000000000 ? 1000 : 1)) : null }
}
const vcardField = (vcard, names) => {
  for (const line of String(vcard || '').split(/\r?\n/)) {
    const [head, ...rest] = line.split(':')
    if (names.includes(head.split(';')[0].toUpperCase())) return { head, value: rest.join(':').trim() }
  }
  return null
}
export function getContactInfoResponse(message = {}) {
  const content = unwrapMessage(message) || {}
  const cards = content.contactsArrayMessage?.contacts || (content.contactMessage ? [content.contactMessage] : [])
  if (!cards.length) return null
  return cards.map(card => {
    const vcard = card.vcard || ''
    const tel = vcardField(vcard, ['TEL'])
    const waid = tel?.head.match(/waid=(\d+)/i)?.[1] || null
    const phone = waid || (tel?.value || '').replace(/\D/g, '') || null
    return { displayName: card.displayName || vcardField(vcard, ['FN'])?.value || '', phone, jid: phone ? `${phone}@s.whatsapp.net` : null, vcard }
  })
}
export function getRichResponse(message = {}) {
  const rich = unwrapMessage(message)?.richResponseMessage
  if (!rich?.submessages?.length) return null
  const blocks = rich.submessages.map(sub => {
    if (sub.tableMetadata?.rows) {
      const rows = sub.tableMetadata.rows.map(row => row.items || [])
      const heading = sub.tableMetadata.rows.findIndex(row => row.isHeading)
      return { type: 'table', title: sub.tableMetadata.title || '', headers: heading >= 0 ? rows[heading] : [], rows: rows.filter((_, index) => index !== heading) }
    }
    if (sub.codeMetadata) return { type: 'code', language: sub.codeMetadata.codeLanguage || '', code: (sub.codeMetadata.codeBlocks || []).map(block => block.codeContent || '').join('') }
    if (sub.latexMetadata) return { type: 'latex', text: sub.latexMetadata.text || sub.messageText || '', expressions: (sub.latexMetadata.expressions || []).map(item => item.latexExpression || '').filter(Boolean) }
    return { type: 'text', text: sub.messageText || '' }
  }).filter(block => block.type !== 'text' || block.text)
  try {
    const raw = rich.unifiedResponse?.data
    const unified = raw ? JSON.parse(Buffer.from(raw).toString('utf8')) : null
    for (const section of unified?.sections || []) {
      const primitive = section?.view_model?.primitive
      if (primitive?.__typename === 'GenAIDeclarativeUIPrimitive') blocks.push({ type: 'a2ui', format: primitive.format || '', fallbackText: primitive.fallback_text || '', messages: JSON.parse(primitive.ui_json || '[]') })
      if (primitive?.__typename === 'GenAIFollowUpSuggestionPillPrimitive') blocks.push({ type: 'suggest', text: primitive.prompt_text || '' })
    }
  } catch { /* optional hook */ }
  return blocks.length ? { blocks } : null
}
export async function forwardMessages(conn, jid, messages, { force = false, delayMs = 350 } = {}) {
  const list = Array.isArray(messages) ? messages : [messages]
  if (!list.length || list.length > 20) throw new Error('forwardMessages: da 1 a 20 messaggi')
  const send = need(conn, 'sendMessage')
  const results = []
  for (const [index, message] of list.entries()) {
    if (index && delayMs > 0) await new Promise(resolve => setTimeout(resolve, Math.min(Number(delayMs) || 0, 5000)))
    results.push(await send(normalizeJid(jid), { forward: message, force: Boolean(force) }))
  }
  return results
}
export async function sendVoiceNote(conn, jid, audio, { seconds = null, quoted = null, mentions = [] } = {}) {
  if (!audio) throw new Error('sendVoiceNote: audio mancante')
  return need(conn, 'sendMessage')(normalizeJid(jid), params({ audio, ptt: true, mimetype: 'audio/ogg; codecs=opus', seconds: seconds ? Math.max(1, Math.round(Number(seconds))) : undefined, mentions: mentions.length ? mentions.map(normalizeJid) : undefined }), { quoted })
}
