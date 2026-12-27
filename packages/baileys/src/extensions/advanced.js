import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { proto } from 'protococktail'
import { BufferJSON } from '@itstheadvanced/baileys/internal/Utils/generics.js'
import { generateWAMessageFromContent, prepareWAMessageMedia } from '@itstheadvanced/baileys/internal/Utils/messages.js'
import { initAuthCreds } from '@itstheadvanced/baileys/internal/Utils/auth-utils.js'
import { normalizeUsername, validateUsername } from '@itstheadvanced/baileys/internal/Utils/username.js'
import { sendButtons, sendCarousel } from './helpers.js'
import { normalizeJid } from './jid.js'

const need = (conn, name) => {
  if (typeof conn?.[name] !== 'function') throw new Error(`@itstheadvanced/baileys: socket senza ${name}`)
  return conn[name].bind(conn)
}
const textContent = content => typeof content === 'string' ? { text: content } : { ...content }
const contextInfo = ({ mentions = [], quoted = null } = {}) => mentions.length ? { mentionedJid: mentions.map(normalizeJid) } : undefined
async function relay(conn, jid, content, { quoted = null, additionalNodes = null, additionalAttributes = null } = {}) {
  const msg = generateWAMessageFromContent(jid, content, { quoted, userJid: conn.user?.id })
  await need(conn, 'relayMessage')(jid, msg.message, { messageId: msg.key.id, ...(additionalNodes ? { additionalNodes } : {}), ...(additionalAttributes ? { additionalAttributes } : {}) })
  return msg
}
const cleanCell = value => String(value ?? '').replace(/\s+/g, ' ').trim()
export function formatTable(rows = [], { title = '', headers = null } = {}) {
  const body = rows.map(row => Array.isArray(row) ? row.map(cleanCell) : Object.values(row).map(cleanCell))
  const head = headers ? headers.map(cleanCell) : null
  const width = Math.max(head?.length || 0, ...body.map(row => row.length), 0)
  if (!width) throw new Error('formatTable: nessuna colonna')
  const pad = row => [...row, ...Array(Math.max(0, width - row.length)).fill('')]
  const widths = Array.from({ length: width }, (_, i) => Math.max(...[head, ...body].filter(Boolean).map(row => [...(pad(row)[i] || '')].length), 3))
  const line = row => `| ${pad(row).map((cell, i) => cell.padEnd(widths[i])).join(' | ')} |`
  const separator = `| ${widths.map(w => '-'.repeat(w)).join(' | ')} |`
  return [title, head ? line(head) : null, head ? separator : null, ...body.map(line)].filter(Boolean).join('\n')
}
export function formatCodeBlock(code = '', language = '') {
  const safe = String(code).replace(/```/g, '``\u200b`')
  return `\`\`\`${String(language).replace(/[^\w+-]/g, '')}\n${safe}\n\`\`\``
}
export class AIRichBuilder {
  constructor() {
    this.blocks = []
  }
  text(value) {
    this.blocks.push({ type: 'text', text: String(value) })
    return this
  }
  table(rows, options = {}) {
    this.blocks.push({ type: 'table', rows, ...options })
    return this
  }
  code(code, language = '') {
    this.blocks.push({ type: 'code', code: String(code), language })
    return this
  }
  latex(value) {
    this.blocks.push({ type: 'latex', text: String(value) })
    return this
  }
  image(url, { text = '', alignment = 'center', tapLinkUrl = null, previewUrl = null, sourceUrl = null } = {}) {
    this.blocks.push({ type: 'image', url: String(url || ''), text: String(text || ''), alignment, tapLinkUrl, previewUrl, sourceUrl })
    return this
  }
  gridImage(urls = [], { gridUrl = null } = {}) {
    this.blocks.push({ type: 'gridImage', urls: Array.isArray(urls) ? urls : [urls], gridUrl })
    return this
  }
  dynamic(url, { gif = true, loopCount = 0, version = 1 } = {}) {
    this.blocks.push({ type: 'dynamic', url: String(url || ''), gif: Boolean(gif), loopCount, version })
    return this
  }
  map({ latitude, longitude, latitudeDelta = 0.01, longitudeDelta = 0.01, annotations = [], showInfoList = true } = {}) {
    this.blocks.push({ type: 'map', latitude, longitude, latitudeDelta, longitudeDelta, annotations, showInfoList })
    return this
  }
  reels(items = []) {
    this.blocks.push({ type: 'reels', items: Array.isArray(items) ? items : [items] })
    return this
  }
  suggest(promptText) {
    this.blocks.push({ type: 'suggest', text: String(promptText || '').trim() })
    return this
  }
  section(section, fallbackText = '') {
    this.blocks.push({ type: 'section', section, text: String(fallbackText || '') })
    return this
  }
  a2ui(card) {
    this.blocks.push({ type: 'a2ui', card })
    return this
  }
  card(card) {
    return this.a2ui(card)
  }
  menuTabs(menu) {
    this.blocks.push({ type: 'a2ui', card: richMenuCard(menu) })
    return this
  }
  tabsMenu(menu) {
    return this.menuTabs(menu)
  }
  build() {
    return this.blocks.map(block => ({ ...block }))
  }
  toText() {
    return this.blocks.map(block => {
      if (block.type === 'table') return formatTable(block.rows, block)
      if (block.type === 'code') return formatCodeBlock(block.code, block.language)
      if (block.type === 'image') return [block.text, block.url].filter(Boolean).join('\n')
      if (block.type === 'gridImage') return block.urls.map(item => typeof item === 'string' ? item : item?.url || item?.imageHighResUrl || '').filter(Boolean).join('\n')
      if (block.type === 'dynamic') return block.url
      if (block.type === 'map') return `https://maps.google.com/?q=${block.latitude},${block.longitude}`
      if (block.type === 'reels') return block.items.map(item => [item?.title, item?.videoUrl || item?.url].filter(Boolean).join(' ')).filter(Boolean).join('\n')
      if (block.type === 'a2ui') return block.card?.fallbackText || ''
      return block.text
    }).filter(Boolean).join('\n\n')
  }
}
const highlightNames = ['DEFAULT', 'KEYWORD', 'METHOD', 'STRING', 'NUMBER', 'COMMENT']
const codeKeywords = new Set('async await break case catch class const continue debugger default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while yield'.split(' '))
export function tokenizeCode(code = '', language = 'javascript') {
  const source = String(code)
  const blocks = []
  const push = (highlightType, codeContent) => {
    if (!codeContent) return
    const last = blocks[blocks.length - 1]
    if (last && last.highlightType === highlightType) last.codeContent += codeContent
    else blocks.push({ highlightType, codeContent })
  }
  const pattern = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*)|('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)|\b(\d+(?:\.\d+)?)\b|([A-Za-z_$][\w$]*)|(\s+)|([\s\S])/g
  let match
  while ((match = pattern.exec(source)) !== null) {
    if (match[1]) push(5, match[1])
    else if (match[2]) push(3, match[2])
    else if (match[3]) push(4, match[3])
    else if (match[4]) {
      const rest = source.slice(pattern.lastIndex)
      push(codeKeywords.has(match[4]) ? 1 : /^\s*\(/.test(rest) ? 2 : 0, match[4])
    } else push(0, match[5] || match[6])
  }
  return blocks.length ? blocks : [{ highlightType: 0, codeContent: source }]
}

const a2uiCatalog = 'https://meta.ai/a2ui/catalogs/meta_ai/v5/catalog.json'
const isA2uiComponent = value => Boolean(value && typeof value === 'object' && typeof value.component === 'string' && value.component)
export function flattenA2uiComponents(components = []) {
  if (!Array.isArray(components) || !components.length) throw new Error('a2ui: at least one component is required')
  const used = new Set(['root'])
  const collect = value => {
    if (Array.isArray(value)) return value.forEach(collect)
    if (!value || typeof value !== 'object') return
    if (isA2uiComponent(value) && value.id !== undefined) {
      const id = String(value.id)
      if (used.has(id)) throw new Error(`a2ui: duplicate component id "${id}"`)
      used.add(id)
    }
    Object.values(value).forEach(collect)
  }
  collect(components)
  let next = 0
  const freeId = () => {
    while (used.has(`c${next}`)) next++
    const id = `c${next++}`
    used.add(id)
    return id
  }
  const add = (component, out) => {
    if (!isA2uiComponent(component)) throw new Error('a2ui: every component needs a component name')
    const id = component.id === undefined ? freeId() : String(component.id)
    const entry = { ...component, id }
    out.push(entry)
    for (const [key, value] of Object.entries(component)) {
      if (isA2uiComponent(value)) entry[key] = add(value, out)
      else if (Array.isArray(value)) entry[key] = value.map(item => isA2uiComponent(item) ? add(item, out) : item && typeof item === 'object' && isA2uiComponent(item.child) ? { ...item, child: add(item.child, out) } : item)
    }
    return id
  }
  const flat = []
  const children = components.map(component => add(component, flat))
  return [{ id: 'root', component: 'Column', children }, ...flat]
}
export function a2uiSection(card = {}) {
  const fallbackText = String(card.fallbackText || '').trim()
  if (!fallbackText) throw new Error('a2ui: fallbackText is required')
  const messages = [
    { version: '1.0', createSurface: { surfaceId: 'card', catalogId: a2uiCatalog, ...(card.palette ? { metadata: { extensions: { palette: String(card.palette) } } } : {}) } },
    { version: '1.0', updateComponents: { surfaceId: 'card', components: flattenA2uiComponents(card.components) } },
    ...(card.data ? [{ version: '1.0', updateDataModel: { surfaceId: 'card', path: '/', value: card.data } }] : [])
  ]
  return { __typename: 'GenAIUnifiedResponseSection', view_model: { primitive: { format: 'a2ui/1.0', version: 2, uuid: randomUUID(), ui_json: JSON.stringify(messages), fallback_text: fallbackText, is_streaming: false, __typename: 'GenAIDeclarativeUIPrimitive' }, __typename: 'GenAISingleLayoutViewModel' } }
}
export function suggestSection(promptText) {
  const text = String(promptText || '').trim()
  if (!text) throw new Error('suggestSection: prompt text is required')
  return { __typename: 'GenAIUnifiedResponseSection', view_model: { primitive: { prompt_text: text, prompt_type: 'SUGGESTED_PROMPT', __typename: 'GenAIFollowUpSuggestionPillPrimitive' }, __typename: 'GenAISingleLayoutViewModel' } }
}
export function richMenuCard({ title = '', subtitle = '', tabs = [], fallbackText = '', palette = '', submitLabel = 'Invia', selectedLabel = 'Comando scelto', actionName = 'rich_menu_submit' } = {}) {
  const cleanTabs = (Array.isArray(tabs) ? tabs : []).map(tab => ({
    title: String(tab?.title || '').trim(),
    options: (Array.isArray(tab?.options) ? tab.options : tab?.commands || []).map(option => typeof option === 'string' ? { label: option, value: option } : { label: String(option?.label || option?.text || option?.value || '').trim(), value: String(option?.value || option?.id || option?.label || option?.text || '').trim(), ...(option?.description ? { description: String(option.description) } : {}) }).filter(option => option.label && option.value)
  })).filter(tab => tab.title && tab.options.length)
  if (!cleanTabs.length) throw new Error('richMenuCard: at least one tab with options is required')
  const fallback = String(fallbackText || '').trim() || [title, subtitle, ...cleanTabs.flatMap(tab => [`${tab.title}:`, ...tab.options.map(option => option.label)])].filter(Boolean).join('\n')
  const components = [
    ...(title ? [{ id: 'menu-title', component: 'Text', text: String(title), variant: 'h2' }] : []),
    ...(subtitle ? [{ id: 'menu-subtitle', component: 'Text', text: String(subtitle), variant: 'caption' }] : []),
    { id: 'menu-tabs', component: 'Tabs', tabs: cleanTabs.map((tab, index) => ({ title: tab.title, child: { id: `menu-picker-${index}`, component: 'ChoicePicker', label: `${tab.title} · ${tab.options.length}`, variant: 'mutuallyExclusive', options: tab.options, value: { '@path': '/selected' } } })) },
    { id: 'menu-selected', component: 'Text', text: { '@call': 'formatString', args: { value: `${String(selectedLabel)}: \${/selected}` } }, variant: 'body' },
    { id: 'menu-submit', component: 'Button', variant: 'default', child: { id: 'menu-submit-label', component: 'Text', text: String(submitLabel), variant: 'body' }, action: { event: { name: String(actionName), userMessage: { '@call': 'formatString', args: { value: '\${/selected}' } }, context: { selected: { '@path': '/selected' } } } } }
  ]
  return { components, fallbackText: fallback, ...(palette ? { palette } : {}), data: { selected: [] } }
}
export const createRichMenuCard = richMenuCard
const richUrl = value => {
  const url = String(value || '').trim()
  if (!/^https?:\/\//i.test(url)) throw new Error('AIRich: serve un URL http/https')
  return url
}
const richImageUrl = value => {
  if (typeof value === 'string') return { imagePreviewUrl: richUrl(value), imageHighResUrl: richUrl(value) }
  const high = richUrl(value?.imageHighResUrl || value?.highResUrl || value?.url)
  return {
    imagePreviewUrl: richUrl(value?.imagePreviewUrl || value?.previewUrl || high),
    imageHighResUrl: high,
    ...(value?.sourceUrl ? { sourceUrl: richUrl(value.sourceUrl) } : {})
  }
}

export function extractInlineEntities(text = '') {
  const source = String(text || '')
  const entities = []
  const pattern = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s)]+)|\*\*([^*]+)\*\*|`([^`]+)`/g
  let match
  while ((match = pattern.exec(source)) !== null) {
    if (match[1] && match[2]) entities.push({ type: 'link', text: match[1], url: match[2], offset: match.index, length: match[0].length })
    else if (match[3]) entities.push({ type: 'link', text: match[3], url: match[3], offset: match.index, length: match[3].length })
    else if (match[4]) entities.push({ type: 'bold', text: match[4], offset: match.index, length: match[0].length })
    else if (match[5]) entities.push({ type: 'code', text: match[5], offset: match.index, length: match[0].length })
  }
  return entities
}
export const extractIE = extractInlineEntities
const richSubmessages = blocks => blocks.map(block => {
  if (block.type === 'table') {
    const rows = block.rows.map(row => Array.isArray(row) ? row : Object.values(row))
    const all = block.headers ? [block.headers, ...rows] : rows
    return {
      messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_TABLE,
      tableMetadata: {
        title: block.title || undefined,
        rows: all.map((row, index) => ({ items: row.map(cleanCell), isHeading: Boolean(block.headers && index === 0) }))
      }
    }
  }
  if (block.type === 'code') {
    return {
      messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_CODE,
      codeMetadata: {
        codeLanguage: block.language || 'javascript',
        codeBlocks: tokenizeCode(block.code, block.language || 'javascript')
      }
    }
  }
  if (block.type === 'image') {
    const alignments = { leading: 0, left: 0, trailing: 1, right: 1, center: 2 }
    return {
      messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_INLINE_IMAGE,
      imageMetadata: {
        imageUrl: richImageUrl({ url: block.url, previewUrl: block.previewUrl, sourceUrl: block.sourceUrl }),
        imageText: block.text || undefined,
        alignment: alignments[String(block.alignment || 'center').toLowerCase()] ?? 2,
        tapLinkUrl: block.tapLinkUrl ? richUrl(block.tapLinkUrl) : undefined
      }
    }
  }
  if (block.type === 'gridImage') {
    const urls = block.urls.map(richImageUrl).slice(0, 10)
    if (!urls.length) throw new Error('AIRich gridImage: nessuna immagine')
    return {
      messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_GRID_IMAGE,
      gridImageMetadata: { gridImageUrl: block.gridUrl ? richImageUrl(block.gridUrl) : urls[0], imageUrls: urls }
    }
  }
  if (block.type === 'dynamic') {
    return {
      messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_DYNAMIC,
      dynamicMetadata: { type: block.gif ? 2 : 1, version: Math.max(1, Math.floor(Number(block.version) || 1)), url: richUrl(block.url), loopCount: Math.max(0, Math.floor(Number(block.loopCount) || 0)) }
    }
  }
  if (block.type === 'map') {
    const latitude = Number(block.latitude)
    const longitude = Number(block.longitude)
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw new Error('AIRich map: coordinate non valide')
    return {
      messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_MAP,
      mapMetadata: {
        centerLatitude: latitude,
        centerLongitude: longitude,
        latitudeDelta: Math.abs(Number(block.latitudeDelta) || 0.01),
        longitudeDelta: Math.abs(Number(block.longitudeDelta) || 0.01),
        annotations: (block.annotations || []).slice(0, 10).map((item, index) => ({
          annotationNumber: index + 1,
          latitude: Number(item.latitude ?? latitude),
          longitude: Number(item.longitude ?? longitude),
          title: item.title ? String(item.title) : undefined,
          body: item.body ? String(item.body) : undefined
        })),
        showInfoList: Boolean(block.showInfoList)
      }
    }
  }
  if (block.type === 'reels') {
    const items = block.items.slice(0, 10).map(item => ({
      reelItem: {
        title: item?.title ? String(item.title) : undefined,
        profileIconUrl: item?.profileIconUrl ? richUrl(item.profileIconUrl) : undefined,
        thumbnailUrl: item?.thumbnailUrl ? richUrl(item.thumbnailUrl) : undefined,
        videoUrl: richUrl(item?.videoUrl || item?.url)
      }
    }))
    if (!items.length) throw new Error('AIRich reels: nessun elemento')
    return {
      messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_CONTENT_ITEMS,
      contentItemsMetadata: { itemsMetadata: items, contentType: 1 }
    }
  }
  if (block.type === 'a2ui') {
    a2uiSection(block.card)
    return { messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_TEXT, messageText: block.card.fallbackText }
  }
  if (block.type === 'suggest' || block.type === 'section') {
    if (block.type === 'suggest') suggestSection(block.text)
    return { messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_TEXT, messageText: block.text || '' }
  }
  if (block.type === 'latex') {
    return {
      messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_LATEX,
      messageText: block.text,
      latexMetadata: { text: block.text, expressions: [{ latexExpression: block.text }] }
    }
  }
  return { messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_TEXT, messageText: block.text }
})
const richUnified = (blocks, submessages, responseId) => ({
  __typename: 'GenAIUnifiedResponse',
  response_id: responseId,
  sections: submessages.map((submessage, index) => {
    const block = blocks[index]
    if (block?.type === 'a2ui') return a2uiSection(block.card)
    if (block?.type === 'suggest') return suggestSection(block.text)
    if (block?.type === 'section') return block.section
    if (submessage.messageType === proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_TABLE) {
      const table = submessage.tableMetadata
      return { __typename: 'GenAIUnifiedResponseSection', view_model: { primitive: { title: table.title, rows: table.rows.map(row => ({ is_header: Boolean(row.isHeading), cells: row.items, markdown_cells: row.items.map(item => ({ text: item })) })), __typename: 'GenATableUXPrimitive' }, __typename: 'GenAISingleLayoutViewModel' } }
    }
    if (submessage.messageType === proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_CODE) {
      const code = submessage.codeMetadata
      return { __typename: 'GenAIUnifiedResponseSection', view_model: { primitive: { language: code.codeLanguage, code_blocks: code.codeBlocks.map(block => ({ content: block.codeContent, type: highlightNames[block.highlightType] || 'DEFAULT' })), __typename: 'GenAICodeUXPrimitive' }, __typename: 'GenAISingleLayoutViewModel' } }
    }
    if (submessage.messageType === proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_TEXT) {
      return { __typename: 'GenAIUnifiedResponseSection', view_model: { primitive: { text: submessage.messageText, inline_entities: extractInlineEntities(submessage.messageText || ''), __typename: 'GenAIMarkdownTextUXPrimitive' }, __typename: 'GenAISingleLayoutViewModel' } }
    }
    const fallback = block?.type === 'image'
      ? [block.text, block.url].filter(Boolean).join('\n')
      : block?.type === 'gridImage'
        ? block.urls.map(item => typeof item === 'string' ? item : item?.url || item?.imageHighResUrl || '').filter(Boolean).join('\n')
        : block?.type === 'dynamic'
          ? block.url
          : block?.type === 'map'
            ? `https://maps.google.com/?q=${block.latitude},${block.longitude}`
            : block?.type === 'reels'
              ? block.items.map(item => [item?.title, item?.videoUrl || item?.url].filter(Boolean).join(' ')).filter(Boolean).join('\n')
              : block?.type === 'latex'
                ? block.text
                : ''
    return { __typename: 'GenAIUnifiedResponseSection', view_model: { primitive: { text: fallback, inline_entities: extractInlineEntities(fallback), __typename: 'GenAIMarkdownTextUXPrimitive' }, __typename: 'GenAISingleLayoutViewModel' } }
  })
})
const quotedContext = (quoted, jid, userJid) => {
  if (!quoted?.key?.id || !quoted.message) return {}
  let content = quoted.message
  for (let i = 0; i < 5; i++) {
    const inner = content.ephemeralMessage || content.viewOnceMessage || content.viewOnceMessageV2 || content.botForwardedMessage || content.documentWithCaptionMessage
    if (!inner?.message) break
    content = inner.message
  }
  const type = Object.keys(content).find(key => key === 'conversation' || key.includes('Message'))
  if (!type) return {}
  const quotedContent = content[type]
  const clean = typeof quotedContent === 'object' && quotedContent && 'contextInfo' in quotedContent
    ? Object.fromEntries(Object.entries(quotedContent).filter(([key]) => key !== 'contextInfo'))
    : quotedContent
  const participant = quoted.key.fromMe ? userJid : quoted.participant || quoted.key.participant || quoted.key.remoteJid
  return {
    ...(participant ? { participant: normalizeJid(participant) } : {}),
    stanzaId: quoted.key.id,
    quotedMessage: { [type]: clean },
    ...(jid && quoted.key.remoteJid && quoted.key.remoteJid !== jid ? { remoteJid: quoted.key.remoteJid } : {})
  }
}
export function buildRichMessage(input, { mentions = [], disclaimerText = '', quoted = null, jid = null, userJid = null, botJid = '867051314767696@bot' } = {}) {
  const builder = input instanceof AIRichBuilder ? input : new AIRichBuilder().text(input)
  const blocks = builder.build()
  if (!blocks.length) throw new Error('buildRichMessage: nessun blocco')
  const submessages = richSubmessages(blocks)
  const responseId = randomUUID()
  const unified = Buffer.from(JSON.stringify(richUnified(blocks, submessages, responseId)), 'utf8')
  const richResponseMessage = proto.AIRichResponseMessage.create({
    messageType: proto.AIRichResponseMessageType.AI_RICH_RESPONSE_TYPE_STANDARD,
    submessages,
    unifiedResponse: { data: unified },
    contextInfo: {
      isForwarded: true,
      forwardingScore: 1,
      forwardedAiBotMessageInfo: { botJid },
      botMessageSharingInfo: { botEntryPointOrigin: 31, forwardScore: 1 },
      forwardOrigin: 4,
      ...(mentions.length ? { mentionedJid: mentions.map(normalizeJid) } : {}),
      ...quotedContext(quoted, jid, userJid)
    }
  })
  return {
    botForwardedMessage: { message: { richResponseMessage } },
    messageContextInfo: {
      botMetadata: {
        botResponseId: responseId,
        ...(disclaimerText ? { messageDisclaimerText: disclaimerText } : {})
      }
    }
  }
}
export async function sendRichMessage(conn, jid, input, { quoted = null, mentions = [], fallbackText = false, disclaimerText = '' } = {}) {
  const builder = input instanceof AIRichBuilder ? input : new AIRichBuilder().text(input)
  if (fallbackText === true) return need(conn, 'sendMessage')(jid, { text: builder.toText(), mentions }, { quoted })
  try {
    const content = buildRichMessage(builder, { mentions, disclaimerText, quoted, jid, userJid: conn.user?.id })
    return await relay(conn, jid, content, { quoted: null })
  } catch (error) {
    conn?.logger?.warn?.({ err: error }, 'rich message failed')
    if (fallbackText === 'on-error') return need(conn, 'sendMessage')(jid, { text: builder.toText(), mentions }, { quoted })
    throw error
  }
}
export const sendTable = (conn, jid, rows, { title = '', headers = null, headerText = '', footerText = '', suggestions = [], quoted = null, mentions = [], fallbackText = false } = {}) => {
  const builder = new AIRichBuilder()
  if (headerText) builder.text(headerText)
  builder.table(rows, { title, headers })
  if (footerText) builder.text(footerText)
  for (const suggestion of Array.isArray(suggestions) ? suggestions : [suggestions]) if (suggestion) builder.suggest(suggestion)
  return sendRichMessage(conn, jid, builder, { quoted, mentions, fallbackText })
}
export const sendRichMenuTabs = (conn, jid, menu, { quoted = null, mentions = [], fallbackText = false, disclaimerText = '' } = {}) => sendRichMessage(conn, jid, new AIRichBuilder().menuTabs(menu), { quoted, mentions, fallbackText, disclaimerText })
export const sendA2uiCard = (conn, jid, card, { quoted = null, mentions = [], fallbackText = false, disclaimerText = '' } = {}) => sendRichMessage(conn, jid, new AIRichBuilder().a2ui(card), { quoted, mentions, fallbackText, disclaimerText })
export const sendCodeBlock = (conn, jid, code, { language = '', headerText = '', footerText = '', quoted = null, mentions = [], fallbackText = false } = {}) => {
  const builder = new AIRichBuilder()
  if (headerText) builder.text(headerText)
  builder.code(code, language || 'javascript')
  if (footerText) builder.text(footerText)
  return sendRichMessage(conn, jid, builder, { quoted, mentions, fallbackText })
}
export class ButtonBuilder {
  constructor(options = {}) {
    this.options = { ...options, buttons: [] }
  }
  text(value) {
    this.options.text = value
    return this
  }
  footer(value) {
    this.options.footer = value
    return this
  }
  title(value) {
    this.options.title = value
    return this
  }
  image(value) {
    this.options.image = value
    return this
  }
  quick(id, text) {
    this.options.buttons.push({ id, text })
    return this
  }
  url(text, url) {
    this.options.buttons.push({ text, url })
    return this
  }
  call(text, phone) {
    this.options.buttons.push({ text, phone })
    return this
  }
  copy(text, copy) {
    this.options.buttons.push({ text, copy })
    return this
  }
  location(text = 'Invia posizione') {
    this.options.buttons.push({ type: 'location', text })
    return this
  }
  build() {
    if (!this.options.buttons.length) throw new Error('ButtonBuilder: nessun bottone')
    return { ...this.options, buttons: this.options.buttons.slice(0, 10).map(button => ({ ...button })) }
  }
  send(conn, jid, options = {}) {
    return sendButtons(conn, jid, { ...this.build(), ...options })
  }
}
export class CarouselBuilder {
  constructor(options = {}) {
    this.options = { ...options, cards: [] }
  }
  text(value) {
    this.options.text = value
    return this
  }
  footer(value) {
    this.options.footer = value
    return this
  }
  card(card) {
    this.options.cards.push({ ...card, buttons: [...(card.buttons || [])] })
    return this
  }
  build() {
    if (!this.options.cards.length) throw new Error('CarouselBuilder: nessuna card')
    return { ...this.options, cards: this.options.cards.slice(0, 10).map(card => ({ ...card, buttons: [...(card.buttons || [])] })) }
  }
  send(conn, jid, options = {}) {
    return sendCarousel(conn, jid, { ...this.build(), ...options })
  }
}
export async function sendStickerPack(conn, jid, { id, name, publisher = '', description = '', caption = '', stickers = [], media = null, cover = null, quoted = null, mentions = [] } = {}) {
  if (!name) throw new Error('sendStickerPack: nome mancante')
  if (!stickers.length) throw new Error('sendStickerPack: nessuno sticker')
  const nativeStickers = stickers.slice(0, 60).map(sticker => ({ data: sticker?.data || sticker?.buffer || sticker?.sticker || sticker, emojis: (sticker?.emojis || []).slice(0, 3), accessibilityLabel: sticker?.accessibilityLabel || sticker?.label || undefined }))
  if (!media && nativeStickers.every(sticker => sticker.data && typeof sticker.data === 'object')) {
    return need(conn, 'sendMessage')(jid, { stickerPack: { name, publisher: publisher || 'Baileys', cover: cover || nativeStickers[0].data, stickers: nativeStickers, ...(description ? { description } : {}), ...(id ? { packId: String(id) } : {}) }, mentions }, { quoted })
  }
  let uploaded = {}
  if (media) {
    const prepared = await prepareWAMessageMedia({ document: media, mimetype: 'application/zip' }, { upload: conn.waUploadToServer })
    const doc = prepared.documentMessage || {}
    uploaded = {
      fileLength: doc.fileLength,
      fileSha256: doc.fileSha256,
      fileEncSha256: doc.fileEncSha256,
      mediaKey: doc.mediaKey,
      directPath: doc.directPath,
      mediaKeyTimestamp: doc.mediaKeyTimestamp
    }
  }
  const stickerPackMessage = proto.Message.StickerPackMessage.create({
    stickerPackId: id || randomBytes(16).toString('hex'),
    name,
    publisher,
    packDescription: description || undefined,
    caption: caption || undefined,
    stickers: stickers.slice(0, 60).map((sticker, index) => ({
      fileName: sticker.fileName || `${index + 1}.webp`,
      isAnimated: Boolean(sticker.isAnimated),
      emojis: sticker.emojis || [],
      accessibilityLabel: sticker.label || sticker.accessibilityLabel || undefined,
      mimetype: sticker.mimetype || 'image/webp'
    })),
    stickerPackSize: stickers.length,
    contextInfo: contextInfo({ mentions }),
    ...uploaded
  })
  return relay(conn, jid, { stickerPackMessage }, { quoted })
}
const amount1000 = amount => {
  const value = Math.round(Number(amount) * 1000)
  if (!Number.isFinite(value) || value <= 0) throw new Error('importo non valido')
  return value
}
export async function sendPayment(conn, jid, { amount, currency = 'EUR', note = '', requestFrom = null, expirySeconds = 86400, requestMessageKey = null, quoted = null, mentions = [] } = {}) {
  const noteMessage = note || mentions.length ? { extendedTextMessage: { text: note || '💸', contextInfo: contextInfo({ mentions }) } } : undefined
  if (requestMessageKey) {
    return relay(conn, jid, { sendPaymentMessage: proto.Message.SendPaymentMessage.create({ noteMessage, requestMessageKey }) }, { quoted })
  }
  const requestPaymentMessage = proto.Message.RequestPaymentMessage.create({
    noteMessage,
    currencyCodeIso4217: String(currency).toUpperCase(),
    amount1000: amount1000(amount),
    requestFrom: requestFrom ? normalizeJid(requestFrom) : normalizeJid(jid),
    expiryTimestamp: Math.floor(Date.now() / 1000) + Math.max(60, expirySeconds)
  })
  return relay(conn, jid, { requestPaymentMessage }, { quoted })
}
export async function sendProduct(conn, jid, { product = {}, businessOwnerJid = null, body = '', footer = '', image = null, quoted = null, mentions = [] } = {}) {
  if (!product.title) throw new Error('sendProduct: titolo mancante')
  let productImage
  if (image) {
    const prepared = await prepareWAMessageMedia({ image }, { upload: conn.waUploadToServer })
    productImage = prepared.imageMessage
  }
  const productMessage = proto.Message.ProductMessage.create({
    product: {
      productImage,
      productId: product.id || product.productId || undefined,
      title: product.title,
      description: product.description || undefined,
      currencyCode: String(product.currency || 'EUR').toUpperCase(),
      retailerId: product.retailerId || undefined,
      url: product.url || undefined,
      productImageCount: image ? 1 : 0
    },
    businessOwnerJid: businessOwnerJid ? normalizeJid(businessOwnerJid) : conn.user?.id,
    body: body || undefined,
    footer: footer || undefined,
    contextInfo: contextInfo({ mentions })
  })
  return relay(conn, jid, { productMessage }, { quoted })
}
export async function sendOrder(conn, jid, { orderId, title = '', message = '', itemCount = 1, total, currency = 'EUR', sellerJid = null, token = '', status = 1, surface = 1, quoted = null, mentions = [] } = {}) {
  if (!orderId) throw new Error('sendOrder: orderId mancante')
  const orderMessage = proto.Message.OrderMessage.create({
    orderId: String(orderId),
    itemCount: Math.max(1, Math.round(itemCount)),
    status,
    surface,
    message: message || undefined,
    orderTitle: title || undefined,
    sellerJid: sellerJid ? normalizeJid(sellerJid) : conn.user?.id,
    token: token || undefined,
    totalAmount1000: total === undefined ? undefined : amount1000(total),
    totalCurrencyCode: String(currency).toUpperCase(),
    contextInfo: contextInfo({ mentions }),
    messageVersion: 1
  })
  return relay(conn, jid, { orderMessage }, { quoted })
}
export async function sendQuiz(conn, jid, { question, options = [], correctIndex = 0, endTime = null, hideParticipantName = false, quoted = null, mentions = [] } = {}) {
  const values = [...new Set(options.map(option => String(option).trim()).filter(Boolean))].slice(0, 12)
  if (!question || values.length < 2) throw new Error('sendQuiz: domanda o opzioni mancanti')
  if (correctIndex < 0 || correctIndex >= values.length) throw new Error('sendQuiz: correctIndex non valido')
  const secret = randomBytes(32)
  const pollCreationMessageV5 = proto.Message.PollCreationMessage.create({
    name: String(question),
    options: values.map(optionName => ({ optionName })),
    selectableOptionsCount: 1,
    contextInfo: contextInfo({ mentions }),
    pollContentType: proto.Message.PollContentType.TEXT,
    pollType: proto.Message.PollType.QUIZ,
    correctAnswer: { optionName: values[correctIndex] },
    endTime: endTime ? new Date(endTime).getTime() : undefined,
    hideParticipantName: hideParticipantName || undefined
  })
  return relay(conn, jid, { pollCreationMessageV5, messageContextInfo: { messageSecret: secret } }, { quoted, additionalNodes: [{ tag: 'meta', attrs: { polltype: 'creation', contenttype: 'text' } }] })
}
export async function sendStatusMention(conn, content, { mentions = [], statusJidList = [] } = {}) {
  const targets = [...new Set(mentions.map(normalizeJid))].slice(0, 5)
  if (!targets.length) throw new Error('sendStatusMention: nessuna menzione')
  return need(conn, 'sendMessage')('status@broadcast', { ...textContent(content), statusJidList }, { broadcast: true, statusMentions: targets })
}
export async function sendGroupStatus(conn, groupJid, content, { mentions = [] } = {}) {
  if (!String(groupJid).endsWith('@g.us')) throw new Error('sendGroupStatus: serve un gruppo')
  const targets = [...new Set(mentions.map(normalizeJid))].slice(0, 5)
  return need(conn, 'sendMessage')(groupJid, textContent(content), { groupStatus: true, ...(targets.length ? { statusMentions: targets } : {}) })
}
const innerMessage = content => {
  if (typeof content === 'string') return { extendedTextMessage: { text: content } }
  if (content?.text) return { extendedTextMessage: { text: content.text, contextInfo: content.mentions?.length ? { mentionedJid: content.mentions.map(normalizeJid) } : undefined } }
  return content
}
export const viewOnce = content => ({ viewOnceMessage: { message: innerMessage(content) } })
export const spoiler = content => ({ spoilerMessage: proto.Message.FutureProofMessage.create({ message: innerMessage(content) }) })
export const ephemeral = content => ({ ephemeralMessage: { message: innerMessage(content) } })
export async function sendViewOnce(conn, jid, content, { quoted = null } = {}) {
  const value = textContent(content)
  return need(conn, 'sendMessage')(jid, { ...value, viewOnce: true }, { quoted })
}
export async function sendSpoiler(conn, jid, content, { quoted = null } = {}) {
  return relay(conn, jid, spoiler(content), { quoted })
}
export async function sendEphemeral(conn, jid, content, { quoted = null, expiration = 86400 } = {}) {
  return need(conn, 'sendMessage')(jid, textContent(content), { quoted, ephemeralExpiration: expiration })
}
const pairingAlphabet = '123456789ABCDEFGHJKLMNPQRSTVWXYZ'
export function validatePairingCode(code) {
  const value = String(code || '').replace(/[\s-]/g, '').toUpperCase()
  if (value.length !== 8) return { valid: false, code: value, reason: 'length' }
  if ([...value].some(char => !pairingAlphabet.includes(char))) return { valid: false, code: value, reason: 'alphabet' }
  return { valid: true, code: value, reason: null }
}
export function generatePairingCode() {
  return [...randomBytes(8)].map(byte => pairingAlphabet[byte % pairingAlphabet.length]).join('')
}
export async function pairWithCode(conn, number, code = generatePairingCode()) {
  const checked = validatePairingCode(code)
  if (!checked.valid) throw new Error(`pairWithCode: codice non valido (${checked.reason})`)
  return need(conn, 'requestPairingCode')(String(number).replace(/\D/g, ''), checked.code)
}
export async function resolveUsername(conn, username, { key = null } = {}) {
  const normalized = normalizeUsername(String(username).replace(/^@/, ''))
  const error = validateUsername(normalized)
  if (error) throw new Error(`resolveUsername: username non valido (${error})`)
  return need(conn, 'resolveUsername')(normalized, key ? { key } : {})
}
export async function fetchUsernames(conn, jids = []) {
  return need(conn, 'fetchUsernames')(jids.map(normalizeJid))
}
const deriveKey = (password, salt) => scryptSync(String(password), salt, 32)
export async function useEncryptedAuthState(file, password) {
  if (!password) throw new Error('useEncryptedAuthState: password mancante')
  let data = { creds: initAuthCreds(), keys: {} }
  try {
    const raw = JSON.parse(await readFile(file, 'utf8'))
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(password, Buffer.from(raw.salt, 'base64')), Buffer.from(raw.iv, 'base64'))
    decipher.setAuthTag(Buffer.from(raw.tag, 'base64'))
    const plain = Buffer.concat([decipher.update(Buffer.from(raw.data, 'base64')), decipher.final()]).toString('utf8')
    data = JSON.parse(plain, BufferJSON.reviver)
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('useEncryptedAuthState: file non leggibile o password errata')
  }
  let writing = Promise.resolve()
  const save = () => {
    writing = writing.then(async () => {
      const salt = randomBytes(16)
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', deriveKey(password, salt), iv)
      const encrypted = Buffer.concat([cipher.update(JSON.stringify(data, BufferJSON.replacer), 'utf8'), cipher.final()])
      const payload = JSON.stringify({
        version: 1,
        salt: salt.toString('base64'),
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        data: encrypted.toString('base64')
      })
      await mkdir(dirname(file), { recursive: true })
      const temporary = `${file}.tmp-${process.pid}`
      await writeFile(temporary, payload, { mode: 0o600 })
      await rename(temporary, file)
    })
    return writing
  }
  const state = {
    creds: data.creds,
    keys: {
      get: async (type, ids) => Object.fromEntries(ids.map(id => [id, data.keys[type]?.[id]]).filter(([, value]) => value !== undefined)),
      set: async values => {
        for (const [type, entries] of Object.entries(values || {})) {
          data.keys[type] ||= {}
          for (const [id, value] of Object.entries(entries || {})) {
            if (value === null || value === undefined) delete data.keys[type][id]
            else data.keys[type][id] = value
          }
        }
        await save()
      }
    }
  }
  return { state, saveCreds: save }
}
export class PollTracker {
  constructor({ name = '', options = [], selectableCount = 1 } = {}) {
    this.name = name
    this.options = options.map(option => String(option))
    this.selectableCount = Math.max(1, selectableCount)
    this.votes = new Map()
  }
  record(voter, selected = []) {
    const values = (Array.isArray(selected) ? selected : [selected]).map(value => typeof value === 'number' ? this.options[value] : String(value)).filter(value => this.options.includes(value))
    const unique = [...new Set(values)].slice(0, this.selectableCount)
    if (unique.length) this.votes.set(normalizeJid(voter), unique)
    else this.votes.delete(normalizeJid(voter))
    return this.snapshot()
  }
  remove(voter) {
    this.votes.delete(normalizeJid(voter))
    return this.snapshot()
  }
  snapshot() {
    const counts = Object.fromEntries(this.options.map(option => [option, 0]))
    for (const selected of this.votes.values()) for (const option of selected) counts[option]++
    const voters = this.votes.size
    const results = this.options.map(option => ({ option, votes: counts[option], percent: voters ? Math.round(counts[option] * 1000 / voters) / 10 : 0 }))
    const max = Math.max(0, ...results.map(result => result.votes))
    return { name: this.name, voters, results, winners: max ? results.filter(result => result.votes === max).map(result => result.option) : [] }
  }
}
export const createPollTracker = options => new PollTracker(options)
const rsvpAliases = new Map([
  ['yes', 'yes'], ['si', 'yes'], ['sì', 'yes'], ['going', 'yes'], ['partecipo', 'yes'],
  ['no', 'no'], ['not_going', 'no'], ['non_partecipo', 'no'],
  ['maybe', 'maybe'], ['forse', 'maybe'], ['interested', 'maybe']
])
export class EventRsvpTracker {
  constructor({ name = '', capacity = null } = {}) {
    this.name = name
    this.capacity = capacity
    this.responses = new Map()
  }
  respond(user, response, { guests = 0 } = {}) {
    const normalized = rsvpAliases.get(String(response).toLowerCase().replace(/\s+/g, '_'))
    if (!normalized) throw new Error('EventRsvpTracker: risposta non valida')
    this.responses.set(normalizeJid(user), { response: normalized, guests: Math.max(0, Math.round(guests)) })
    return this.snapshot()
  }
  remove(user) {
    this.responses.delete(normalizeJid(user))
    return this.snapshot()
  }
  snapshot() {
    const groups = { yes: [], no: [], maybe: [] }
    let guests = 0
    for (const [user, value] of this.responses) {
      groups[value.response].push(user)
      if (value.response === 'yes') guests += value.guests
    }
    const attending = groups.yes.length + guests
    return {
      name: this.name,
      yes: groups.yes,
      no: groups.no,
      maybe: groups.maybe,
      guests,
      attending,
      capacity: this.capacity,
      spotsLeft: this.capacity === null ? null : Math.max(0, this.capacity - attending),
      full: this.capacity !== null && attending >= this.capacity
    }
  }
}
export const createEventRsvpTracker = options => new EventRsvpTracker(options)
