import { createHash, randomBytes } from 'node:crypto'
import { proto } from 'protococktail'
import { generateWAMessage, generateWAMessageFromContent, prepareWAMessageMedia } from '@itstheadvanced/baileys/internal/Utils/messages.js'
import { extractDeviceJids } from '@itstheadvanced/baileys/internal/Utils/signal.js'
import { USyncQuery } from '@itstheadvanced/baileys/internal/WAUSync/USyncQuery.js'
import { USyncUser } from '@itstheadvanced/baileys/internal/WAUSync/USyncUser.js'
import { normalizeJid, toNewsletterJid } from './jid.js'
import { sendButtons, sendList } from './helpers.js'
import { AIRichBuilder, sendRichMessage } from './advanced.js'

const need = (conn, name) => {
  if (typeof conn?.[name] !== 'function') throw new Error(`@itstheadvanced/baileys: socket senza ${name}`)
  return conn[name].bind(conn)
}
const firstMethod = (conn, names) => {
  for (const name of names) if (typeof conn?.[name] === 'function' && !conn[name].__extension) return { name, fn: conn[name].bind(conn) }
  return null
}
const asArray = value => Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]
const cleanText = value => String(value ?? '').replace(/\s+/g, ' ').trim()
async function relay(conn, jid, content, { quoted = null, additionalNodes = null, ...options } = {}) {
  const msg = generateWAMessageFromContent(jid, content, { quoted, userJid: conn.user?.id })
  await need(conn, 'relayMessage')(jid, msg.message, {
    messageId: msg.key.id,
    ...(additionalNodes ? { additionalNodes } : {}),
    ...options
  })
  return msg
}
const interactiveNodes = () => [{
  tag: 'biz',
  attrs: {},
  content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }]
}]
export function normalizeChannel(channel = {}) {
  const raw = channel.node || channel.newsletter || channel.channel || channel
  const thread = raw.thread_metadata || raw.threadMetadata || {}
  const id = raw.id || raw.jid || raw.newsletterJid || raw.newsletter_id
  return {
    id: id ? toNewsletterJid(id) : null,
    jid: id ? toNewsletterJid(id) : null,
    name: cleanText(raw.name?.text || raw.name || thread.name?.text || thread.name || raw.title || ''),
    description: cleanText(raw.description?.text || raw.description || thread.description?.text || thread.description || ''),
    invite: raw.invite || thread.invite || raw.inviteCode || null,
    followers: Number(raw.followers ?? raw.subscribers ?? raw.subscribers_count ?? thread.subscribers_count ?? raw.followerCount ?? 0) || 0,
    verified: raw.verification === 'VERIFIED' || raw.verified === true,
    picture: raw.picture || thread.picture || null,
    raw
  }
}
export function normalizeChannelList(result) {
  const found = []
  const visit = value => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) {
      for (const item of value) visit(item)
      return
    }
    if (value.id || value.jid || value.newsletterJid || value.newsletter_id) found.push(normalizeChannel(value))
    for (const key of ['channels', 'newsletters', 'results', 'items', 'edges', 'recommended', 'similar', 'data']) {
      if (value[key]) visit(value[key])
    }
  }
  visit(result)
  const seen = new Set()
  return found.filter(channel => {
    const key = channel.jid || channel.name
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}
async function channelQuery(conn, names, args, { queryId = null, dataPath = null, variables = null } = {}) {
  const method = firstMethod(conn, names)
  if (method) return method.fn(...args)
  if (queryId && dataPath && typeof conn?.executeWMexQuery === 'function') {
    return conn.executeWMexQuery(variables || args[0] || {}, queryId, dataPath)
  }
  throw new Error(`@itstheadvanced/baileys: funzione canale non esposta dal socket (${names.join('/')}); passa queryId/dataPath MEX o usa un socket con supporto directory`)
}
export async function searchChannels(conn, query = '', { categories = [], limit = 20, cursor = null, country = null, language = null, queryId = null, dataPath = null } = {}) {
  const options = { query: String(query), categories: asArray(categories), limit, cursor, country, language }
  const result = await channelQuery(
    conn,
    ['newsletterDirectorySearch', 'channelDirectorySearch', 'searchChannels', 'newsletterSearch', 'searchNewsletters'],
    [options],
    { queryId, dataPath, variables: options }
  )
  return { channels: normalizeChannelList(result), cursor: result?.cursor || result?.nextCursor || null, raw: result }
}
export const channelDirectorySearch = searchChannels
export async function recommendedChannels(conn, { categories = [], limit = 20, cursor = null, country = null, language = null, queryId = null, dataPath = null } = {}) {
  const options = { categories: asArray(categories), limit, cursor, country, language }
  const result = await channelQuery(
    conn,
    ['newsletterDirectoryRecommended', 'channelDirectoryRecommended', 'recommendedChannels', 'newsletterRecommended'],
    [options],
    { queryId, dataPath, variables: options }
  )
  return { channels: normalizeChannelList(result), cursor: result?.cursor || result?.nextCursor || null, raw: result }
}
export async function similarChannels(conn, channel, { limit = 20, cursor = null, queryId = null, dataPath = null } = {}) {
  const jid = toNewsletterJid(channel?.jid || channel?.id || channel)
  const options = { newsletter_id: jid, jid, limit, cursor }
  const result = await channelQuery(
    conn,
    ['newsletterDirectorySimilar', 'channelDirectorySimilar', 'similarChannels', 'newsletterSimilar'],
    [jid, options],
    { queryId, dataPath, variables: options }
  )
  return { channels: normalizeChannelList(result).filter(item => item.jid !== jid), cursor: result?.cursor || result?.nextCursor || null, raw: result }
}
export async function channelFollowers(conn, channel, { limit = 100, cursor = null, queryId = null, dataPath = null } = {}) {
  const jid = toNewsletterJid(channel?.jid || channel?.id || channel)
  const method = firstMethod(conn, ['newsletterFollowers', 'channelFollowers', 'newsletterDirectoryFollowers'])
  let result
  if (method) result = await method.fn(jid, { limit, cursor })
  else if (queryId && dataPath && typeof conn?.executeWMexQuery === 'function') result = await conn.executeWMexQuery({ newsletter_id: jid, limit, cursor }, queryId, dataPath)
  else if (typeof conn?.newsletterSubscribers === 'function') result = await conn.newsletterSubscribers(jid)
  else throw new Error('@itstheadvanced/baileys: socket senza newsletterFollowers/newsletterSubscribers')
  const list = result?.followers || result?.subscribers || result?.users || result?.items || result
  const followers = asArray(list).map(user => typeof user === 'string' ? { jid: normalizeJid(user) } : { ...user, jid: user.jid || user.id ? normalizeJid(user.jid || user.id) : null })
  return { jid, followers: followers.slice(0, limit), total: result?.total || result?.count || followers.length, cursor: result?.cursor || result?.nextCursor || null, raw: result }
}
export async function channelInsights(conn, channel, { queryId = null, dataPath = null } = {}) {
  const jid = toNewsletterJid(channel?.jid || channel?.id || channel)
  const method = firstMethod(conn, ['newsletterInsights', 'channelInsights', 'newsletterAnalytics', 'channelAnalytics'])
  if (method) {
    const raw = await method.fn(jid)
    return { jid, ...raw, raw }
  }
  if (queryId && dataPath && typeof conn?.executeWMexQuery === 'function') {
    const raw = await conn.executeWMexQuery({ newsletter_id: jid }, queryId, dataPath)
    return { jid, ...raw, raw }
  }
  const [metadata, subscribers, admins] = await Promise.allSettled([
    typeof conn?.newsletterMetadata === 'function' ? conn.newsletterMetadata('jid', jid) : Promise.reject(new Error('metadata assente')),
    channelFollowers(conn, jid),
    typeof conn?.newsletterAdminCount === 'function' ? conn.newsletterAdminCount(jid) : Promise.reject(new Error('admin count assente'))
  ])
  const channelInfo = metadata.status === 'fulfilled' ? normalizeChannel(metadata.value) : { jid, followers: 0 }
  return {
    jid,
    name: channelInfo.name || '',
    followers: channelInfo.followers || subscribers.value?.total || 0,
    subscribers: subscribers.status === 'fulfilled' ? subscribers.value.total : null,
    admins: admins.status === 'fulfilled' ? admins.value : null,
    verified: Boolean(channelInfo.verified),
    raw: { metadata: metadata.value || null, subscribers: subscribers.value?.raw || null }
  }
}
export async function channelReactionSenders(conn, channel, serverMessageId, { limit = 100, queryId = null, dataPath = null } = {}) {
  const jid = toNewsletterJid(channel?.jid || channel?.id || channel)
  const method = firstMethod(conn, ['newsletterReactionSenders', 'channelReactionSenders', 'newsletterMessageReactions', 'channelMessageReactions'])
  let result
  if (method) result = await method.fn(jid, String(serverMessageId), { limit })
  else if (queryId && dataPath && typeof conn?.executeWMexQuery === 'function') {
    result = await conn.executeWMexQuery({ newsletter_id: jid, server_message_id: String(serverMessageId), limit }, queryId, dataPath)
  } else if (typeof conn?.newsletterFetchMessages === 'function') {
    result = await conn.newsletterFetchMessages(jid, limit)
  } else {
    throw new Error('@itstheadvanced/baileys: socket senza channelReactionSenders/newsletterFetchMessages')
  }
  const reactions = []
  const visit = value => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) return value.forEach(visit)
    const sender = value.sender || value.senderJid || value.participant || value.userJid || value.jid
    const code = value.code || value.reaction || value.emoji
    if (sender && code) reactions.push({ jid: normalizeJid(sender), reaction: code, serverMessageId: String(value.serverMessageId || value.server_id || serverMessageId) })
    for (const item of Object.values(value)) if (item && typeof item === 'object') visit(item)
  }
  visit(result?.reactions || result?.senders || result)
  const seen = new Set()
  return {
    jid,
    serverMessageId: String(serverMessageId),
    reactions: reactions.filter(item => {
      const key = `${item.jid}:${item.reaction}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }).slice(0, limit),
    raw: result
  }
}
export async function pinChannelMessage(conn, channel, key, { pin = true, time = 604800 } = {}) {
  const jid = toNewsletterJid(channel?.jid || channel?.id || channel)
  const method = firstMethod(conn, ['newsletterPinMessage', 'pinNewsletterMessage', 'channelPinMessage', 'pinChannelMessage'])
  if (method) return method.fn(jid, key, { pin, time })
  const messageKey = typeof key === 'object' ? { ...key, remoteJid: key.remoteJid || jid } : { remoteJid: jid, id: String(key), fromMe: true }
  return need(conn, 'sendMessage')(jid, { pin: messageKey, type: pin ? 1 : 2, time })
}
export const unpinChannelMessage = (conn, channel, key, options = {}) => pinChannelMessage(conn, channel, key, { ...options, pin: false })
export async function scheduleChannelPost(conn, channel, content, when, options = {}) {
  const jid = toNewsletterJid(channel?.jid || channel?.id || channel)
  const at = when instanceof Date ? when : new Date(when)
  if (!Number.isFinite(at.getTime()) || at.getTime() <= Date.now()) throw new Error('scheduleChannelPost: data futura richiesta')
  const payload = typeof content === 'string' ? { text: content } : { ...content }
  if (payload.viewOnce) throw new Error('scheduleChannelPost: viewOnce non programmabile')
  const method = firstMethod(conn, ['newsletterSchedulePost', 'scheduleNewsletterPost', 'channelSchedulePost'])
  if (method) return method.fn(jid, payload, at, options)
  return need(conn, 'sendMessage')(jid, payload, { ...options, scheduledTimestamp: Math.floor(at.getTime() / 1000) })
}
export async function voteChannelPoll(conn, channel, pollKey, selected = [], { options = [], quoted = null } = {}) {
  const jid = toNewsletterJid(channel?.jid || channel?.id || channel)
  const values = asArray(selected).map(value => typeof value === 'number' ? options[value] : value).filter(Boolean).map(String)
  if (!values.length) throw new Error('voteChannelPoll: nessuna opzione selezionata')
  const method = firstMethod(conn, ['newsletterPollVote', 'channelPollVote', 'sendNewsletterPollVote', 'sendPollVote'])
  if (method) return method.fn(jid, pollKey, values)
  const key = typeof pollKey === 'object' ? { ...pollKey, remoteJid: pollKey.remoteJid || jid } : { remoteJid: jid, id: String(pollKey), fromMe: false }
  const pollUpdateMessage = proto.Message.PollUpdateMessage.create({
    pollCreationMessageKey: key,
    vote: {
      selectedOptions: values.map(value => createHash('sha256').update(value).digest())
    },
    senderTimestampMs: Date.now()
  })
  return relay(conn, jid, { pollUpdateMessage }, { quoted })
}
export async function sendChannelStatus(conn, channel, content, options = {}) {
  const jid = toNewsletterJid(channel?.jid || channel?.id || channel)
  const payload = typeof content === 'string' ? { text: content } : { ...content }
  const method = firstMethod(conn, ['newsletterStatus', 'sendNewsletterStatus', 'channelStatus', 'sendChannelStatus'])
  if (method && method.fn !== sendChannelStatus) return method.fn(jid, payload, options)
  return need(conn, 'sendMessage')(jid, payload, { ...options, newsletterStatus: true })
}
export function sanitizeHtml(html = '') {
  return String(html)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '')
}
const decodeEntities = value => String(value)
  .replace(/&nbsp;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>')
  .replace(/&quot;/gi, '"')
  .replace(/&#39;|&apos;/gi, "'")
export function parseHtml(html = '') {
  const safe = sanitizeHtml(html)
  const title = cleanText(decodeEntities(safe.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || safe.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]+>/g, ' ') || ''))
  const buttons = []
  for (const match of safe.matchAll(/<(a|button)\b([^>]*)>([\s\S]*?)<\/\1>/gi)) {
    const attrs = match[2] || ''
    const text = cleanText(decodeEntities(match[3].replace(/<[^>]+>/g, ' ')))
    if (!text) continue
    const href = attrs.match(/\bhref\s*=\s*(["'])(.*?)\1/i)?.[2]
    const action = attrs.match(/\bdata-action\s*=\s*(["'])(.*?)\1/i)?.[2]
    if (href && /^https?:\/\//i.test(href)) buttons.push({ text, url: href })
    else buttons.push({ id: action || `html:${buttons.length + 1}`, text })
  }
  const blocks = []
  const withBreaks = safe
    .replace(/<(a|button)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<h[1-6][^>]*>/gi, '\n')
  for (const line of withBreaks.replace(/<[^>]+>/g, ' ').split('\n')) {
    const text = cleanText(decodeEntities(line))
    if (text && text !== title && !buttons.some(button => button.text === text)) blocks.push(text)
  }
  return { title, blocks: [...new Set(blocks)], buttons: buttons.slice(0, 10), html: safe }
}
export class HtmlApp {
  constructor({ title = '', html = '', css = '' } = {}) {
    this.title = title
    this.html = html
    this.css = css
  }
  setTitle(title) {
    this.title = title
    return this
  }
  add(html) {
    this.html += String(html)
    return this
  }
  heading(text, level = 1) {
    const tag = `h${Math.min(6, Math.max(1, level))}`
    return this.add(`<${tag}>${text}</${tag}>`)
  }
  paragraph(text) {
    return this.add(`<p>${text}</p>`)
  }
  button(text, actionOrUrl) {
    const attr = /^https?:\/\//i.test(actionOrUrl) ? `href="${actionOrUrl}"` : `data-action="${actionOrUrl}"`
    return this.add(`<button ${attr}>${text}</button>`)
  }
  build() {
    const parsed = parseHtml(this.html)
    return { title: this.title || parsed.title, blocks: parsed.blocks, buttons: parsed.buttons, html: this.toHtml() }
  }
  toHtml() {
    return `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${this.title || 'App'}</title>${this.css ? `<style>${String(this.css).replace(/<\/style/gi, '')}</style>` : ''}</head><body>${sanitizeHtml(this.html)}</body></html>`
  }
  send(conn, jid, options = {}) {
    return sendHtml(conn, jid, this, options)
  }
}
export const createHtmlApp = options => new HtmlApp(options)
export async function sendHtml(conn, jid, input, { title = '', footer = '', mode = 'interactive', quoted = null, mentions = [], fileName = 'app.html' } = {}) {
  const app = input instanceof HtmlApp ? input.build() : parseHtml(typeof input === 'string' ? input : input?.html || '')
  const heading = title || app.title || 'App'
  const text = [heading, ...app.blocks].filter(Boolean).join('\n\n')
  if (mode === 'document') {
    const html = input instanceof HtmlApp ? input.toHtml() : `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>${heading}</title></head><body>${app.html}</body></html>`
    return need(conn, 'sendMessage')(jid, { document: Buffer.from(html), mimetype: 'text/html', fileName, caption: heading }, { quoted })
  }
  if (mode === 'rich' || !app.buttons.length) {
    const builder = new AIRichBuilder().text(heading)
    for (const block of app.blocks) builder.text(block)
    return sendRichMessage(conn, jid, builder, { quoted, mentions })
  }
  return sendButtons(conn, jid, { text, footer, title: heading, buttons: app.buttons, quoted, mentions })
}
export class A2UIBuilder {
  constructor({ title = '', footer = '' } = {}) {
    this.title = title
    this.footer = footer
    this.widgets = []
  }
  add(widget) {
    this.widgets.push({ ...widget })
    return this
  }
  text(text) {
    return this.add({ type: 'text', text })
  }
  heading(text) {
    return this.add({ type: 'heading', text })
  }
  button(text, actionOrUrl) {
    return this.add(/^https?:\/\//i.test(actionOrUrl) ? { type: 'button', text, url: actionOrUrl } : { type: 'button', text, id: actionOrUrl })
  }
  input(id, label, placeholder = '') {
    return this.add({ type: 'input', id, label, placeholder })
  }
  select(id, label, options = []) {
    return this.add({ type: 'select', id, label, options })
  }
  list(items = []) {
    return this.add({ type: 'list', items })
  }
  image(image, caption = '') {
    return this.add({ type: 'image', image, caption })
  }
  divider() {
    return this.add({ type: 'divider' })
  }
  build() {
    return { title: this.title, footer: this.footer, widgets: this.widgets.map(widget => ({ ...widget })) }
  }
  send(conn, jid, options = {}) {
    return sendA2UI(conn, jid, this.build(), options)
  }
}
export const createA2UI = options => new A2UIBuilder(options)
export function a2uiToText(app = {}) {
  const lines = [app.title].filter(Boolean)
  for (const widget of app.widgets || []) {
    if (widget.type === 'heading') lines.push(`*${widget.text}*`)
    else if (widget.type === 'text') lines.push(widget.text)
    else if (widget.type === 'divider') lines.push('──────────')
    else if (widget.type === 'input') lines.push(`${widget.label}${widget.placeholder ? `: ${widget.placeholder}` : ''}`)
    else if (widget.type === 'list') lines.push(...asArray(widget.items).map(item => `• ${typeof item === 'string' ? item : item.title || item.text || ''}`))
    else if (widget.type === 'image' && widget.caption) lines.push(widget.caption)
  }
  return lines.filter(Boolean).join('\n\n')
}
export async function sendA2UI(conn, jid, app, { quoted = null, mentions = [] } = {}) {
  const value = app instanceof A2UIBuilder ? app.build() : app
  const widgets = value.widgets || []
  const select = widgets.find(widget => widget.type === 'select')
  const buttons = widgets.filter(widget => widget.type === 'button').map(widget => widget.url ? { text: widget.text, url: widget.url } : { id: widget.id, text: widget.text })
  const image = widgets.find(widget => widget.type === 'image')?.image || null
  const text = a2uiToText(value)
  if (select) {
    return sendList(conn, jid, {
      text: [text, select.label].filter(Boolean).join('\n\n'),
      footer: value.footer || '',
      title: value.title || '',
      buttonText: select.label || 'Scegli',
      rows: asArray(select.options).map((option, index) => typeof option === 'string'
        ? { id: `${select.id}:${index + 1}`, title: option }
        : { id: option.id || `${select.id}:${index + 1}`, title: option.title || option.text, description: option.description || '' }),
      image,
      quoted,
      mentions
    })
  }
  if (buttons.length) return sendButtons(conn, jid, { text, footer: value.footer || '', title: value.title || '', buttons, image, quoted, mentions })
  return sendRichMessage(conn, jid, text, { quoted, mentions })
}
export const sendWidget = sendA2UI
export async function resolvePrivateRelayTargets(conn, groupJid, { include = null, exclude = [], participants = null } = {}) {
  let roster = participants
  if (!roster && (!include || exclude.length)) {
    const metadata = await need(conn, 'groupMetadata')(groupJid)
    roster = (metadata.participants || []).map(participant => participant.id || participant.jid || participant.phoneNumber || participant.lid)
  }
  const excluded = new Set(asArray(exclude).map(normalizeJid))
  const source = include ? asArray(include) : roster || []
  const targets = [...new Set(source.map(normalizeJid).filter(jid => jid && !excluded.has(jid)))]
  if (!targets.length) throw new Error('sendPrivateRelay: nessun destinatario')
  return targets
}
export async function preparePrivateRelay(conn, groupJid, include, { announceText = null, pauseMs = 700 } = {}) {
  const targets = await resolvePrivateRelayTargets(conn, groupJid, { include })
  const users = new Set(targets.map(jid => String(jid).split('@')[0].split(':')[0].replace(/\D/g, '')).filter(Boolean))
  const keys = conn.authState?.keys
  let removed = []
  let devices = []
  let sessionsRefreshed = 0
  const cache = conn.userDevicesCache
  if (cache?.del) {
    const cacheKeys = new Set()
    for (const target of targets) {
      const [userPart, server] = String(target).split('@')
      const user = userPart.split(':')[0]
      if (!user || !server) continue
      cacheKeys.add(`${user}@${server}`)
      if (server === 's.whatsapp.net' || server === 'hosted' || server === 'c.us') cacheKeys.add(`${user}@s.whatsapp.net`)
      if (server === 'lid' || server === 'hosted.lid') cacheKeys.add(`${user}@lid`)
    }
    await Promise.all([...cacheKeys].map(key => Promise.resolve(cache.del(key)).catch(() => {})))
  }
  if (typeof conn.executeUSyncQuery === 'function' && typeof conn.assertSessions === 'function') {
    try {
      const query = new USyncQuery().withContext('message').withDeviceProtocol().withLIDProtocol()
      for (const target of targets) query.withUser(new USyncUser().withId(target))
      const result = await conn.executeUSyncQuery(query)
      devices = extractDeviceJids(result?.list || [], conn.user?.id, conn.user?.lid, false)
        .map(device => `${device.user}${device.device ? `:${device.device}` : ''}@${device.server}`)
      const primaries = [...new Set(devices.filter(jid => !jid.split('@')[0].includes(':')))]
      if (primaries.length) {
        await conn.assertSessions(primaries, true)
        sessionsRefreshed = primaries.length
      }
    } catch { /* optional hook */ }
  }
  if (keys?.get && keys?.set) {
    const store = await keys.get('sender-key-memory', [groupJid]).catch(() => null)
    const memory = store?.[groupJid]
    if (memory && typeof memory === 'object') {
      const next = { ...memory }
      for (const jid of Object.keys(next)) {
        const user = String(jid).split('@')[0].split(':')[0].replace(/\D/g, '')
        if (users.has(user)) {
          removed.push(jid)
          delete next[jid]
        }
      }
      if (removed.length) await keys.set({ 'sender-key-memory': { [groupJid]: next } }).catch(() => {})
    }
    const patch = {}
    for (const user of users) patch[user] = null
    if (Object.keys(patch).length) await keys.set({ 'device-list': patch }).catch(() => {})
  }
  globalThis.groupMetadataCache?.delete?.(groupJid)
  if (announceText) {
    await need(conn, 'sendMessage')(groupJid, { text: announceText })
    if (pauseMs > 0) await new Promise(resolve => setTimeout(resolve, pauseMs))
  }
  return { targets, removed, devices, sessionsRefreshed }
}
export async function sendPrivateRelay(conn, groupJid, content, { include = null, exclude = [], participants = null, quoted = null, prepare = false, announceText = null, options = {} } = {}) {
  if (!String(groupJid).endsWith('@g.us')) throw new Error('sendPrivateRelay: serve un gruppo')
  const targets = await resolvePrivateRelayTargets(conn, groupJid, { include, exclude, participants })
  if (prepare) await preparePrivateRelay(conn, groupJid, targets, { announceText })
  const method = firstMethod(conn, ['sendPrivateRelay', 'privateRelay', 'sendSelectiveRelay'])
  if (method && method.fn !== sendPrivateRelay) return method.fn(groupJid, content, { include: targets, exclude, quoted, ...options })
  let message
  if (typeof content === 'string') message = { extendedTextMessage: { text: content } }
  else if (content?.message) message = content.message
  else if (content && Object.keys(content).some(key => key.endsWith('Message'))) message = content
  else {
    const generated = await generateWAMessage(groupJid, content, {
      quoted,
      userJid: conn.user?.id,
      upload: conn.waUploadToServer,
      mediaCache: conn.mediaCache
    })
    message = generated.message
    const msg = await relay(conn, groupJid, message, { quoted, groupDirectReceivers: targets, ...options })
    msg.privateRelayTargets = targets
    return msg
  }
  const msg = await relay(conn, groupJid, message, { quoted, groupDirectReceivers: targets, ...options })
  msg.privateRelayTargets = targets
  return msg
}
export const privateRelay = sendPrivateRelay
export async function groupParticipantJids(conn, groupJid) {
  const metadata = await need(conn, 'groupMetadata')(groupJid)
  return [...new Set((metadata.participants || []).map(p => normalizeJid(p.id || p.jid || p.phoneNumber || p.lid)).filter(Boolean))]
}
export async function sendWithNativeOptions(conn, jid, content = {}, options = {}, rawSend = null) {
  const send = rawSend || need(conn, 'sendMessage')
  const body = typeof content === 'string' ? { text: content } : { ...content }
  const ghost = body.ghost ?? options.ghost
  const hidetag = body.hidetag ?? options.hidetag
  const perMember = body.perMember ?? options.perMember
  const typingMs = Number(body.typingMs ?? options.typingMs ?? 0) || 0
  delete body.ghost
  delete body.hidetag
  delete body.perMember
  delete body.typingMs
  const opts = { ...options }
  delete opts.ghost
  delete opts.hidetag
  delete opts.perMember
  delete opts.typingMs
  if (typingMs > 0 && typeof conn.sendPresenceUpdate === 'function') {
    await conn.sendPresenceUpdate('composing', jid).catch(() => {})
    await new Promise(resolve => setTimeout(resolve, Math.min(typingMs, 30000)))
  }
  try {
    if (perMember) {
      if (!String(jid).endsWith('@g.us')) throw new Error('perMember: serve un gruppo')
      const members = typeof perMember === 'function' || perMember === true
        ? await groupParticipantJids(conn, jid)
        : Object.keys(perMember)
      const results = []
      for (const [index, member] of members.entries()) {
        const value = typeof perMember === 'function'
          ? await perMember(member, index)
          : perMember === true ? body : perMember[member]
        if (value === null || value === undefined || value === false) continue
        const memberContent = typeof value === 'string' ? { ...body, text: value } : { ...body, ...value }
        results.push(await sendPrivateRelay(conn, jid, memberContent, { include: [member], quoted: opts.quoted || null, prepare: Boolean(opts.prepare) }))
      }
      return results
    }
    if (ghost) {
      const config = Array.isArray(ghost) ? { include: ghost } : ghost === true ? {} : ghost
      return sendPrivateRelay(conn, jid, body, {
        include: config.include || config.to || null,
        exclude: config.exclude || [],
        participants: config.participants || null,
        quoted: opts.quoted || null,
        prepare: Boolean(config.prepare ?? opts.prepare),
        announceText: config.announceText || null
      })
    }
    if (hidetag) {
      const tagged = hidetag === true ? await groupParticipantJids(conn, jid) : asArray(hidetag).map(normalizeJid).filter(Boolean)
      body.mentions = [...new Set([...(body.mentions || []), ...tagged])]
    }
    return send(jid, body, opts)
  } finally {
    if (typingMs > 0 && typeof conn.sendPresenceUpdate === 'function') await conn.sendPresenceUpdate('paused', jid).catch(() => {})
  }
}
export const sendGhost = (conn, jid, content, ghost = true, options = {}) => sendWithNativeOptions(conn, jid, content, { ...options, ghost })
export const sendHidetag = (conn, jid, content, hidetag = true, options = {}) => sendWithNativeOptions(conn, jid, content, { ...options, hidetag })
export const sendPerMember = (conn, jid, content, perMember, options = {}) => sendWithNativeOptions(conn, jid, content, { ...options, perMember })
const contentObject = content => typeof content === 'string' ? { text: content } : { ...content }
export const lottie = content => {
  const value = contentObject(content)
  if (value.sticker || value.stickerMessage) return { ...value, isLottie: true }
  return { sticker: value, isLottie: true }
}
export const ai = (content, { icon = null, persona = null } = {}) => ({
  ...contentObject(content),
  ai: true,
  ...(icon || persona ? { contextInfo: { ...(contentObject(content).contextInfo || {}), aiIcon: icon || undefined, botPersona: persona || undefined } } : {})
})
export const secureMeta = content => ({ ...contentObject(content), secureMetaServiceLabel: true })
export const mentionAll = content => ({ ...contentObject(content), mentionAll: true })
export const raw = content => {
  if (!content || typeof content !== 'object') throw new Error('raw: contenuto proto richiesto')
  return content.message || content
}
export const wrapLottie = lottie
export const wrapAi = ai
export const wrapSecureMeta = secureMeta
export const wrapMentionAll = mentionAll
export const wrapRaw = raw
export async function sendWrapped(conn, jid, content, { quoted = null, options = {} } = {}) {
  if (content && Object.keys(content).some(key => key.endsWith('Message'))) return relay(conn, jid, content, { quoted, ...options })
  return need(conn, 'sendMessage')(jid, content, { quoted, ...options })
}
export const sendLottieSticker = (conn, jid, sticker, options = {}) => sendWrapped(conn, jid, lottie({ sticker }), options)
export const sendAi = (conn, jid, content, options = {}) => sendWrapped(conn, jid, ai(content, options), options)
export const sendSecureMeta = (conn, jid, content, options = {}) => sendWrapped(conn, jid, secureMeta(content), options)
export const sendMentionAll = (conn, jid, content, options = {}) => sendWrapped(conn, jid, mentionAll(content), options)
export const sendRaw = (conn, jid, content, options = {}) => sendWrapped(conn, jid, raw(content), options)
export class MemberLabelStore {
  constructor() {
    this.labels = new Map()
  }
  key(groupJid, userJid) {
    return `${groupJid}:${normalizeJid(userJid)}`
  }
  set(groupJid, userJid, label) {
    const value = { groupJid, userJid: normalizeJid(userJid), label: cleanText(label), updatedAt: Date.now() }
    if (!value.label) throw new Error('MemberLabelStore: etichetta vuota')
    this.labels.set(this.key(groupJid, userJid), value)
    return value
  }
  get(groupJid, userJid) {
    return this.labels.get(this.key(groupJid, userJid)) || null
  }
  remove(groupJid, userJid) {
    return this.labels.delete(this.key(groupJid, userJid))
  }
  list(groupJid = null) {
    return [...this.labels.values()].filter(item => !groupJid || item.groupJid === groupJid)
  }
  toJSON() {
    return this.list()
  }
  fromJSON(items = []) {
    this.labels.clear()
    for (const item of items) this.labels.set(this.key(item.groupJid, item.userJid), item)
    return this
  }
}
export const createMemberLabelStore = () => new MemberLabelStore()
export async function setMemberLabel(conn, groupJid, userJid, label, { store = conn?.memberLabels || null } = {}) {
  const value = store ? store.set(groupJid, userJid, label) : { groupJid, userJid: normalizeJid(userJid), label: cleanText(label) }
  const self = normalizeJid(userJid) === normalizeJid(conn?.user?.id || '') || normalizeJid(userJid) === normalizeJid(conn?.user?.lid || '')
  if (self && typeof conn?.updateMemberLabel === 'function') return { ...value, synced: true, result: await conn.updateMemberLabel(groupJid, value.label) }
  const method = firstMethod(conn, ['groupMemberLabelUpdate', 'setGroupMemberLabel', 'updateGroupMemberLabel', 'setMemberLabel'])
  if (!method) return { ...value, synced: false }
  const result = await method.fn(groupJid, normalizeJid(userJid), value.label)
  return { ...value, synced: true, result }
}
export async function removeMemberLabel(conn, groupJid, userJid, { store = conn?.memberLabels || null } = {}) {
  const removed = store ? store.remove(groupJid, userJid) : false
  const method = firstMethod(conn, ['groupMemberLabelRemove', 'removeGroupMemberLabel', 'removeMemberLabel'])
  if (!method) return { groupJid, userJid: normalizeJid(userJid), removed, synced: false }
  const result = await method.fn(groupJid, normalizeJid(userJid))
  return { groupJid, userJid: normalizeJid(userJid), removed, synced: true, result }
}
export const getMemberLabel = (conn, groupJid, userJid, { store = conn?.memberLabels || null } = {}) => store?.get(groupJid, userJid) || null
export const listMemberLabels = (conn, groupJid = null, { store = conn?.memberLabels || null } = {}) => store?.list(groupJid) || []
export class MultiSessionManager {
  constructor({ factory = null, maxSessions = 50 } = {}) {
    this.factory = factory
    this.maxSessions = maxSessions
    this.sessions = new Map()
  }
  async createSocket(options, extra) {
    if (this.factory) return this.factory(options, extra)
    const { createSocket } = await import('./index.js')
    return createSocket(options, extra)
  }
  async add(id, options = {}, extra = {}) {
    const key = String(id)
    if (this.sessions.has(key)) throw new Error(`MultiSessionManager: sessione ${key} già presente`)
    if (this.sessions.size >= this.maxSessions) throw new Error('MultiSessionManager: limite sessioni raggiunto')
    const conn = await this.createSocket(options, extra)
    const session = { id: key, conn, createdAt: Date.now(), state: 'starting', lastError: null }
    this.sessions.set(key, session)
    conn.ev?.on?.('connection.update', update => {
      if (update.connection) session.state = update.connection
      if (update.lastDisconnect?.error) session.lastError = update.lastDisconnect.error.message || String(update.lastDisconnect.error)
    })
    conn.ev?.on?.('creds.update', () => {
      session.credsUpdatedAt = Date.now()
    })
    return session
  }
  get(id) {
    return this.sessions.get(String(id))?.conn || null
  }
  session(id) {
    return this.sessions.get(String(id)) || null
  }
  has(id) {
    return this.sessions.has(String(id))
  }
  list() {
    return [...this.sessions.values()].map(session => ({
      id: session.id,
      state: session.state,
      user: session.conn.user?.id || null,
      name: session.conn.user?.name || null,
      createdAt: session.createdAt,
      credsUpdatedAt: session.credsUpdatedAt || null,
      lastError: session.lastError
    }))
  }
  async stop(id, { logout = false } = {}) {
    const session = this.sessions.get(String(id))
    if (!session) return false
    if (logout && typeof session.conn.logout === 'function') await session.conn.logout()
    else if (typeof session.conn.end === 'function') session.conn.end(new Error('sessione fermata'))
    else session.conn.ws?.close?.()
    session.state = 'closed'
    return true
  }
  async remove(id, options = {}) {
    const stopped = await this.stop(id, options)
    this.sessions.delete(String(id))
    return stopped
  }
  async restart(id, options = {}, extra = {}) {
    const old = this.session(id)
    if (!old) throw new Error(`MultiSessionManager: sessione ${id} assente`)
    await this.remove(id)
    return this.add(id, options, extra)
  }
  async broadcast(jid, content, { sessions = null, options = {} } = {}) {
    const selected = sessions ? asArray(sessions).map(id => this.session(id)).filter(Boolean) : [...this.sessions.values()]
    const results = []
    for (const session of selected) {
      try {
        results.push({ id: session.id, ok: true, result: await session.conn.sendMessage(jid, typeof content === 'string' ? { text: content } : content, options) })
      } catch (error) {
        results.push({ id: session.id, ok: false, error: error.message })
      }
    }
    return { total: selected.length, sent: results.filter(item => item.ok).length, failed: results.filter(item => !item.ok).length, results }
  }
  async health() {
    return this.list().map(session => ({ ...session, ok: session.state === 'open' || Boolean(session.user) }))
  }
  async stopAll(options = {}) {
    const results = []
    for (const id of [...this.sessions.keys()]) results.push({ id, stopped: await this.stop(id, options) })
    return results
  }
}
export const createMultiSessionManager = options => new MultiSessionManager(options)
export async function sendPhotoPoll(conn, jid, { question, name = null, options = [], selectableCount = 1, quoted = null, mentions = [], delayMs = 150 } = {}) {
  const title = question || name
  const values = options.map(option => typeof option === 'string' ? { label: option } : option).slice(0, 12)
  if (!title || values.length < 2) throw new Error('sendPhotoPoll: domanda o opzioni mancanti')
  const hashes = values.map(option => {
    if (option.hash) return Buffer.isBuffer(option.hash) ? option.hash : Buffer.from(option.hash, 'base64')
    if (Buffer.isBuffer(option.image)) return createHash('sha256').update(option.image).digest()
    throw new Error('sendPhotoPoll: per immagini URL serve hash SHA-256')
  })
  const poll = await need(conn, 'sendMessage')(jid, {
    poll: {
      name: title,
      values: values.map(option => String(option.label || option.title || option.name)),
      selectableCount,
      contentType: 'IMAGE',
      optionImageHashes: hashes
    },
    mentions
  }, { quoted })
  const images = []
  for (const option of values) {
    if (!option.image) continue
    images.push(await need(conn, 'sendMessage')(jid, {
      image: option.image,
      caption: option.caption || '',
      association: { type: 'MEDIA_POLL', parent: poll.key }
    }, { quoted }))
    if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs))
  }
  return { poll, images }
}
export async function sendLocationButton(conn, jid, { text = '', footer = '', title = '', buttonText = 'Invia posizione', image = null, quoted = null, mentions = [] } = {}) {
  const IM = proto.Message.InteractiveMessage
  let header = IM.Header.create({ title, hasMediaAttachment: false })
  if (image) {
    const media = await prepareWAMessageMedia({ image }, { upload: conn.waUploadToServer })
    header = IM.Header.create({ title, hasMediaAttachment: true, imageMessage: media.imageMessage })
  }
  const interactiveMessage = IM.create({
    header,
    body: IM.Body.create({ text }),
    footer: footer ? IM.Footer.create({ text: footer }) : undefined,
    nativeFlowMessage: IM.NativeFlowMessage.create({
      messageVersion: 1,
      buttons: [{ name: 'send_location', buttonParamsJson: JSON.stringify({ display_text: cleanText(buttonText).slice(0, 24) }) }]
    }),
    contextInfo: mentions.length ? { mentionedJid: mentions.map(normalizeJid) } : undefined
  })
  return relay(conn, jid, {
    viewOnceMessage: {
      message: {
        messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
        interactiveMessage
      }
    }
  }, { quoted, additionalNodes: interactiveNodes() })
}
export const sendButtonLocation = sendLocationButton
export function channelTools(conn) {
  return {
    search: (query, options) => searchChannels(conn, query, options),
    recommended: options => recommendedChannels(conn, options),
    similar: (channel, options) => similarChannels(conn, channel, options),
    insights: (channel, options) => channelInsights(conn, channel, options),
    followers: (channel, options) => channelFollowers(conn, channel, options),
    reactionSenders: (channel, serverMessageId, options) => channelReactionSenders(conn, channel, serverMessageId, options),
    pin: (channel, key, options) => pinChannelMessage(conn, channel, key, options),
    unpin: (channel, key, options) => unpinChannelMessage(conn, channel, key, options),
    schedulePost: (channel, content, when, options) => scheduleChannelPost(conn, channel, content, when, options),
    votePoll: (channel, pollKey, selected, options) => voteChannelPoll(conn, channel, pollKey, selected, options),
    status: (channel, content, options) => sendChannelStatus(conn, channel, content, options)
  }
}
export const createChannelTools = channelTools
