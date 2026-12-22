import { sendInteractive } from './helpers.js'
import { normalizeJid } from './jid.js'

const clean = (value, fallback = '') => String(value ?? fallback).trim()
const params = value => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined && item !== null && item !== ''))
export const nativeButton = (name, displayText, extra = {}) => ({ name, buttonParamsJson: JSON.stringify(params({ display_text: clean(displayText, name), ...extra })) })
export const reminderButton = (text = 'Ricordamelo', id = 'reminder') => nativeButton('cta_reminder', text, { id })
export const cancelReminderButton = (text = 'Annulla promemoria', id = 'reminder') => nativeButton('cta_cancel_reminder', text, { id })
export const addressButton = (text = 'Invia indirizzo', id = 'address') => nativeButton('address_message', text, { id })
export const locationRequestButton = (text = 'Invia posizione', id = 'location') => nativeButton('send_location', text, { id })
export const contactRequestButton = (text = 'Invia contatto', id = 'contact') => nativeButton('contact_info_request', text, { id })
export const otpButton = (text = 'Copia codice', code = '') => nativeButton('cta_copy', text, { copy_code: clean(code) })
export const authenticationButton = (text = 'Autenticati', token = '') => nativeButton('authentication_button', text, { token: clean(token) })
export const webviewButton = (text = 'Apri', url = '') => nativeButton('open_webview', text, { title: clean(text, 'Apri'), link: { in_app_webview: true, url: clean(url) } })
export const openChatButton = (text, jid) => nativeButton('cta_open_chat', text, { target_jid: normalizeJid(jid), phone_number: normalizeJid(jid).split('@')[0] })
export const scheduleButton = (text = 'Programma', id = 'schedule') => nativeButton('cta_schedule', text, { id })
export const copyAddressButton = (text = 'Copia indirizzo', address = '') => nativeButton('cta_copy_address', text, { copy_code: clean(address), address: clean(address) })
export const catalogButton = (text = 'Catalogo', businessJid = '') => nativeButton('cta_catalog', text, { business_phone_number: clean(businessJid).split('@')[0] })
export const orderButton = (kind, text, order = {}) => nativeButton(kind, text, params({ reference_id: clean(order.referenceId || order.id || order.orderId || kind), token: clean(order.token) }))
export const reviewAndPayButton = (text = 'Rivedi e paga', order = {}) => orderButton('review_and_pay', text, order)
export const orderDetailsButton = (text = 'Dettagli ordine', order = {}) => orderButton('review_and_pay', text, order)
export const orderStatusButton = (text = 'Stato ordine', order = {}) => orderButton('order_status', text, order)
export const trackOrderButton = (text = 'Traccia ordine', order = {}) => orderButton('order_status', text, order)
export const reorderButton = (text = 'Riordina', order = {}) => orderButton('review_order', text, order)
export const cancelOrderButton = (text = 'Annulla ordine', order = {}) => orderButton('order_status', text, order)
export const paymentMethodButton = (text = 'Metodo pagamento', order = {}) => orderButton('payment_method', text, order)
export const paymentStatusButton = (text = 'Stato pagamento', order = {}) => orderButton('payment_status', text, order)

async function card(conn, jid, { text, footer = '', title = '', buttons = [], quoted = null, mentions = [], image = null } = {}) {
  return sendInteractive(conn, jid, { text: clean(text, title || '222 Baileys'), footer, title, buttons, quoted, mentions, image })
}
export const sendReminderCard = (conn, jid, options = {}) => card(conn, jid, { ...options, text: options.text || 'Vuoi un promemoria?', buttons: [reminderButton(options.buttonText, options.id), ...(options.buttons || [])] })
export const sendCancelReminderCard = (conn, jid, options = {}) => card(conn, jid, { ...options, text: options.text || 'Annullare il promemoria?', buttons: [cancelReminderButton(options.buttonText, options.id), ...(options.buttons || [])] })
export const sendAddressRequest = (conn, jid, options = {}) => card(conn, jid, { ...options, text: options.text || 'Inviami il tuo indirizzo', buttons: [addressButton(options.buttonText, options.id)] })
export const sendLocationRequest = (conn, jid, options = {}) => card(conn, jid, { ...options, text: options.text || 'Inviami la tua posizione', buttons: [locationRequestButton(options.buttonText, options.id)] })
export const sendContactInfoRequest = (conn, jid, options = {}) => card(conn, jid, { ...options, text: options.text || 'Inviami il tuo contatto', buttons: [contactRequestButton(options.buttonText, options.id)] })
export const sendOtpCard = (conn, jid, { code, ...options } = {}) => card(conn, jid, { ...options, text: options.text || `Codice: ${clean(code)}`, buttons: [otpButton(options.buttonText, code)] })
export const sendWebviewCard = (conn, jid, { url, buttonText = 'Apri nel browser', ...options } = {}) => card(conn, jid, { ...options, text: options.text || clean(url), buttons: [webviewButton(buttonText, url), ...(options.buttons || [])] })
export const sendOrderCard = (conn, jid, { order = {}, actions = ['details', 'status', 'track'], ...options } = {}) => {
  const builders = { details: orderDetailsButton, status: orderStatusButton, track: trackOrderButton, reorder: reorderButton, cancel: cancelOrderButton, pay: reviewAndPayButton, method: paymentMethodButton, paymentStatus: paymentStatusButton }
  const buttons = actions.map(action => builders[action]?.(undefined, order)).filter(Boolean)
  return card(conn, jid, { ...options, text: options.text || `Ordine ${clean(order.id || order.orderId)}`, buttons })
}
export async function sendAdvancedPoll(conn, jid, { name, options = [], selectableCount = 1, hideParticipantName = false, allowAddOption = false, endTime = null, toAnnouncementGroup = false, quoted = null, mentions = [] } = {}) {
  const poll = params({ name: clean(name), values: options.map(option => clean(option?.text || option)).filter(Boolean), selectableCount, hideParticipantName: hideParticipantName || undefined, allowAddOption: allowAddOption || undefined, endTime: endTime ? Math.floor(new Date(endTime).getTime() / 1000) : undefined, toAnnouncementGroup: toAnnouncementGroup || undefined })
  if (!poll.name || poll.values.length < 2) throw new Error('sendAdvancedPoll: nome e almeno 2 opzioni')
  return conn.sendMessage(jid, { poll, mentions }, { quoted })
}
export async function sendPollVote(conn, pollMessage, selectedOptions = [], { messageSecret = null } = {}) {
  const key = pollMessage?.key || pollMessage
  if (!key?.id || !key?.remoteJid) throw new Error('sendPollVote: chiave sondaggio mancante')
  return conn.sendMessage(key.remoteJid, { pollVote: params({ key, selectedOptions: Array.isArray(selectedOptions) ? selectedOptions : [selectedOptions], messageSecret }) })
}
export const addPollOption = (conn, pollMessage, optionName, { messageSecret = null } = {}) => {
  const key = pollMessage?.key || pollMessage
  if (!key?.id || !key?.remoteJid) throw new Error('addPollOption: chiave sondaggio mancante')
  return conn.sendMessage(key.remoteJid, { addPollOption: params({ key, optionName: clean(optionName), messageSecret }) })
}
export const respondToEvent = (conn, eventMessage, response = 'going', { extraGuestCount = 0, messageSecret = null } = {}) => {
  const key = eventMessage?.key || eventMessage
  if (!key?.id || !key?.remoteJid) throw new Error('respondToEvent: chiave evento mancante')
  return conn.sendMessage(key.remoteJid, { eventResponse: params({ key, response, extraGuestCount: extraGuestCount || undefined, messageSecret }) })
}
export function parsePollDetails(message = {}) {
  const content = message.message || message
  const poll = content.pollCreationMessageV6 || content.pollCreationMessageV5 || content.pollCreationMessageV4 || content.pollCreationMessageV3 || content.pollCreationMessageV2 || content.pollCreationMessage || null
  if (!poll) return null
  return { name: poll.name || '', options: (poll.options || []).map(option => option.optionName || option.name || ''), selectableCount: poll.selectableOptionsCount || 1, hideParticipantName: !!poll.hideParticipantName, allowAddOption: !!poll.allowAddOption, endTime: poll.endTime || null }
}
export function getSpoilerText(message = {}) {
  const content = message.message || message
  const inner = content.spoilerMessage?.message || content.viewOnceMessage?.message || content.ephemeralMessage?.message || content
  return inner.extendedTextMessage?.text || inner.conversation || ''
}
export async function sendEnhancedSticker(conn, jid, sticker, { isAiSticker = false, isAvatar = false, isLottie = false, accessibilityLabel = '', quoted = null, mentions = [] } = {}) {
  return conn.sendMessage(jid, params({ sticker, isAiSticker: isAiSticker || undefined, isAvatar: isAvatar || undefined, isLottie: isLottie || undefined, accessibilityLabel: clean(accessibilityLabel) || undefined, mentions }), { quoted })
}
export async function sendCloseFriendsStatus(conn, content, { audience = [], mentions = [] } = {}) {
  const statusJidList = [...new Set(audience.map(normalizeJid))]
  return conn.sendMessage('status@broadcast', { ...content, mentions }, { statusJidList, broadcast: true })
}
export const addOrEditContact = (conn, jid, contact = {}) => {
  if (typeof conn.addOrEditContact !== 'function') throw new Error('addOrEditContact non supportato da questa Baileys')
  return conn.addOrEditContact(normalizeJid(jid), contact)
}
export const removeContact = (conn, jid) => {
  if (typeof conn.removeContact === 'function') return conn.removeContact(normalizeJid(jid))
  if (typeof conn.addOrEditContact === 'function') return conn.addOrEditContact(normalizeJid(jid), { deleted: true })
  throw new Error('removeContact non supportato da questa Baileys')
}
export async function waitForConnection(conn, { timeoutMs = 30000 } = {}) {
  if (conn.user?.id) return conn.user
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error('waitForConnection: timeout')) }, timeoutMs)
    const cleanup = () => { clearTimeout(timer); conn.ev?.off?.('connection.update', onUpdate) }
    const onUpdate = update => {
      if (update.connection === 'open') { cleanup(); resolve(conn.user || true) }
      if (update.connection === 'close') { cleanup(); reject(update.lastDisconnect?.error || new Error('waitForConnection: chiuso')) }
    }
    conn.ev?.on?.('connection.update', onUpdate)
  })
}
export async function pingConnection(conn, { timeoutMs = 5000 } = {}) {
  const started = Date.now()
  if (typeof conn.query !== 'function') return { ok: !!conn.user?.id, latencyMs: Date.now() - started }
  await Promise.race([conn.query({ tag: 'iq', attrs: { to: 's.whatsapp.net', type: 'get', xmlns: 'w:p' }, content: [{ tag: 'ping', attrs: {} }] }), new Promise((_, reject) => setTimeout(() => reject(new Error('ping timeout')), timeoutMs))])
  return { ok: true, latencyMs: Date.now() - started }
}
export function filterOptInRecipients(recipients = [], optedIn = []) {
  const allowed = new Set(optedIn.map(value => normalizeJid(value)))
  return [...new Set(recipients.map(normalizeJid))].filter(jid => allowed.has(jid))
}
export function parseMarkdownTable(markdown = '') {
  const rows = clean(markdown).split('\n').map(line => line.trim()).filter(line => line.startsWith('|')).map(line => line.slice(1, -1).split('|').map(cell => cell.trim())).filter(row => !row.every(cell => /^:?-{3,}:?$/.test(cell)))
  return rows.length ? { headers: rows[0], rows: rows.slice(1) } : { headers: [], rows: [] }
}
