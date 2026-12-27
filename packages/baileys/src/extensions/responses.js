import { createHash, randomBytes } from 'node:crypto'
import { proto } from 'protococktail'
import { generateWAMessageFromContent } from '@itstheadvanced/baileys/internal/Utils/messages.js'
import { AIRichBuilder, sendRichMessage } from './advanced.js'
import { unwrapMessage } from './helpers.js'
import { isGroup, normalizeJid } from './jid.js'
import { sendPollResult } from './next.js'
import { validateOutgoingWrapper } from './transport.js'

const need = (conn, name) => {
  if (typeof conn?.[name] !== 'function') throw new Error(`@itstheadvanced/baileys: socket senza ${name}`)
  return conn[name].bind(conn)
}
const clean = (value, fallback = '') => String(value ?? fallback).replace(/\s+/g, ' ').trim()
const asArray = value => Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]
const parseJson = value => {
  if (!value) return null
  if (typeof value === 'object') return value
  try {
    const parsed = JSON.parse(String(value))
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}
const firstString = (...values) => {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return null
}
const senderOf = message => {
  const key = message?.key || {}
  const participant = normalizeJid(key.participant || message?.participant || null)
  const participantAlt = normalizeJid(key.participantAlt || null)
  const remoteJid = normalizeJid(key.remoteJid || null)
  const remoteJidAlt = normalizeJid(key.remoteJidAlt || null)
  const jid = participant || (!isGroup(remoteJid) ? remoteJid : null)
  const altJid = participantAlt || (!isGroup(remoteJid) ? remoteJidAlt : null)
  const username = clean(key.participantUsername || key.remoteJidUsername || message?.authorUsername || message?.username || '').replace(/^@/, '') || null
  return { jid, altJid, participant, remoteJid, pushName: clean(message?.pushName || '') || null, username, fromMe: Boolean(key.fromMe) }
}
const contextOf = content => {
  const info = content?.contextInfo || {}
  return {
    stanzaId: info.stanzaId || null,
    participant: normalizeJid(info.participant || null),
    remoteJid: normalizeJid(info.remoteJid || null),
    quotedMessage: info.quotedMessage || null
  }
}
const responseBase = (message, kind, content) => ({
  kind,
  id: null,
  text: '',
  value: null,
  selected: [],
  action: null,
  sender: senderOf(message),
  context: contextOf(content),
  messageKey: message?.key || null,
  timestampMs: Number(message?.messageTimestamp || 0) ? Number(message.messageTimestamp) * (Number(message.messageTimestamp) < 100000000000 ? 1000 : 1) : null
})
const selectedValues = value => asArray(value).flatMap(item => {
  if (Array.isArray(item)) return selectedValues(item)
  if (item && typeof item === 'object') return selectedValues(item.value ?? item.id ?? item.selected ?? item.label ?? item.text)
  return item === undefined || item === null || item === '' ? [] : [String(item)]
})
function findA2uiAction(value, depth = 0, seen = new WeakSet()) {
  if (!value || depth > 8) return null
  if (typeof value === 'string') {
    const parsed = parseJson(value.trim())
    return parsed ? findA2uiAction(parsed, depth + 1, seen) : null
  }
  if (typeof value !== 'object' || seen.has(value)) return null
  seen.add(value)
  const actionName = firstString(value.actionName, value.action?.name, value.action?.event?.name, value.event?.name, value.name)
  const hasSelected = [value.context?.selected, value.action?.context?.selected, value.action?.event?.context?.selected, value.event?.context?.selected, value.selected, value.dataModel?.selected, value.data?.selected].some(item => item !== undefined)
  if (actionName && (hasSelected || actionName.includes('submit') || value.action || value.event)) {
    const selected = selectedValues(value.context?.selected ?? value.action?.context?.selected ?? value.action?.event?.context?.selected ?? value.event?.context?.selected ?? value.selected ?? value.dataModel?.selected ?? value.data?.selected ?? value.userMessage ?? value.action?.event?.userMessage)
    return { action: actionName, selected, context: value.context || value.action?.context || value.action?.event?.context || value.event?.context || null, data: value.dataModel || value.data || null }
  }
  for (const [key, item] of Object.entries(value)) {
    if (key === 'contextInfo' || key === 'quotedMessage') continue
    const found = findA2uiAction(item, depth + 1, seen)
    if (found) return found
  }
  return null
}
const pollOptionNames = (message, options) => {
  const supplied = asArray(options.pollOptions || options.options).map(option => clean(option?.optionName || option?.name || option?.text || option)).filter(Boolean)
  if (supplied.length) return supplied
  const content = unwrapMessage(message) || {}
  const poll = content.pollCreationMessageV6 || content.pollCreationMessageV5 || content.pollCreationMessageV4 || content.pollCreationMessageV3 || content.pollCreationMessageV2 || content.pollCreationMessage
  return asArray(poll?.options).map(option => clean(option?.optionName || option?.name)).filter(Boolean)
}
const decodePollSelected = (selected, names) => {
  const byHash = new Map(names.map(name => [createHash('sha256').update(name).digest('base64'), name]))
  return asArray(selected).map(item => {
    if (typeof item === 'string' && names.includes(item)) return item
    const bytes = item instanceof Uint8Array || Buffer.isBuffer(item) ? Buffer.from(item) : item?.type === 'Buffer' && Array.isArray(item.data) ? Buffer.from(item.data) : null
    if (bytes) return byHash.get(bytes.toString('base64')) || null
    if (typeof item === 'string') return byHash.get(item) || null
    return null
  }).filter(Boolean)
}
const eventResponseName = value => {
  const names = { 0: 'unknown', 1: 'going', 2: 'not_going', 3: 'maybe', GOING: 'going', NOT_GOING: 'not_going', MAYBE: 'maybe', going: 'going', notGoing: 'not_going', not_going: 'not_going', maybe: 'maybe' }
  return names[value] || null
}
export function decodeResponse(message, options = {}) {
  if (!message || typeof message !== 'object') return null
  const content = unwrapMessage(message) || {}
  const buttons = content.buttonsResponseMessage
  if (buttons) {
    const result = responseBase(message, 'button', buttons)
    result.id = firstString(buttons.selectedButtonId, buttons.selectedId)
    result.text = clean(buttons.selectedDisplayText || buttons.displayText || '')
    result.value = result.id
    result.selected = result.id ? [result.id] : []
    return result.id || result.text ? result : null
  }
  const template = content.templateButtonReplyMessage
  if (template) {
    const result = responseBase(message, 'button', template)
    result.id = firstString(template.selectedId, template.selectedButtonId, template.id)
    result.text = clean(template.selectedDisplayText || template.displayText || '')
    result.value = result.id
    result.selected = result.id ? [result.id] : []
    result.template = true
    return result.id || result.text ? result : null
  }
  const list = content.listResponseMessage
  if (list) {
    const result = responseBase(message, 'list', list)
    result.id = firstString(list.singleSelectReply?.selectedRowId, list.singleSelectReply?.selectedId, list.selectedRowId, list.selectedId)
    result.text = clean(list.title || list.description || '')
    result.value = result.id
    result.selected = result.id ? [result.id] : []
    return result.id || result.text ? result : null
  }
  const interactive = content.interactiveResponseMessage
  if (interactive) {
    const native = interactive.nativeFlowResponseMessage || {}
    const params = parseJson(native.paramsJson) || {}
    const a2ui = findA2uiAction(params) || findA2uiAction(native) || findA2uiAction(interactive)
    if (a2ui) {
      const result = responseBase(message, 'a2ui', interactive)
      result.action = a2ui.action
      result.selected = a2ui.selected
      result.id = a2ui.selected[0] || null
      result.value = a2ui.selected.length === 1 ? a2ui.selected[0] : a2ui.selected
      result.text = clean(interactive.body?.text || a2ui.selected.join(', '))
      result.params = params
      result.a2ui = a2ui
      return result
    }
    const result = responseBase(message, 'native-flow', interactive)
    result.action = firstString(native.name, params.name, params.action)
    result.id = firstString(params.id, params.selectedId, params.selectedRowId, params.selected_row_id, params.rowId, params.selected_id, native.id, native.selectedId, native.selectedRowId)
    result.text = clean(params.display_text || params.displayText || params.title || interactive.body?.text || '')
    result.value = result.id
    result.selected = result.id ? [result.id] : selectedValues(params.selected)
    if (!result.id && result.selected.length) result.id = result.selected[0]
    result.params = params
    return result.id || result.action || result.text ? result : null
  }
  const pollUpdate = content.pollUpdateMessage
  if (pollUpdate) {
    const result = responseBase(message, 'poll', pollUpdate)
    const names = pollOptionNames(message, options)
    result.selected = decodePollSelected(pollUpdate.vote?.selectedOptions || [], names)
    result.id = pollUpdate.pollCreationMessageKey?.id || null
    result.value = result.selected
    result.pollKey = pollUpdate.pollCreationMessageKey || null
    result.encrypted = Boolean(pollUpdate.vote?.encPayload || pollUpdate.vote?.encIv)
    result.timestampMs = Number(pollUpdate.senderTimestampMs || result.timestampMs || 0) || null
    return result
  }
  if (Array.isArray(message.pollUpdates) && message.pollUpdates.length) {
    const update = message.pollUpdates[message.pollUpdates.length - 1]
    const result = responseBase(message, 'poll', content.pollCreationMessage || content)
    const names = pollOptionNames(message, options)
    result.selected = decodePollSelected(update.vote?.selectedOptions || [], names)
    result.id = update.pollUpdateMessageKey?.id || message.key?.id || null
    result.value = result.selected
    result.pollKey = message.key || null
    result.sender.jid = normalizeJid(update.pollUpdateMessageKey?.participant || update.pollUpdateMessageKey?.remoteJid || result.sender.jid)
    return result
  }
  const eventResponse = content.eventResponseMessage || content.eventResponse
  if (eventResponse) {
    const result = responseBase(message, 'event', eventResponse)
    result.value = eventResponseName(eventResponse.response)
    result.id = result.value
    result.selected = result.value ? [result.value] : []
    result.extraGuestCount = Math.max(0, Math.floor(Number(eventResponse.extraGuestCount) || 0))
    result.timestampMs = Number(eventResponse.timestampMs || result.timestampMs || 0) || null
    return result.value ? result : null
  }
  if (Array.isArray(message.eventResponses) && message.eventResponses.length) {
    const update = message.eventResponses[message.eventResponses.length - 1]
    const response = update.response || update.eventResponseMessage || {}
    const result = responseBase(message, 'event', content.eventMessage || content)
    result.value = eventResponseName(response.response)
    result.id = result.value
    result.selected = result.value ? [result.value] : []
    result.extraGuestCount = Math.max(0, Math.floor(Number(response.extraGuestCount) || 0))
    result.sender.jid = normalizeJid(update.eventResponseMessageKey?.participant || update.eventResponseMessageKey?.remoteJid || result.sender.jid)
    return result.value ? result : null
  }
  const locationUpdate = content.requestLocationUpdateMessage
  if (locationUpdate) {
    const result = responseBase(message, 'location-request', locationUpdate)
    result.value = Number(locationUpdate.updateType) === 1 ? 'cancel' : 'unknown'
    result.id = locationUpdate.key?.id || null
    result.selected = [result.value]
    result.requestKey = locationUpdate.key || null
    return result
  }
  const text = clean(content.conversation || content.extendedTextMessage?.text || '')
  const a2ui = text ? findA2uiAction(text) : null
  if (a2ui) {
    const result = responseBase(message, 'a2ui', content.extendedTextMessage || content)
    result.action = a2ui.action
    result.selected = a2ui.selected
    result.id = a2ui.selected[0] || null
    result.value = a2ui.selected.length === 1 ? a2ui.selected[0] : a2ui.selected
    result.text = text
    result.a2ui = a2ui
    return result
  }
  return null
}
export const parseResponse = decodeResponse
const contactIndex = contacts => {
  const index = new Map()
  const add = (jid, contact) => {
    const normalized = normalizeJid(jid)
    if (normalized && contact) index.set(normalized, contact)
  }
  if (contacts instanceof Map) for (const [jid, contact] of contacts) add(jid, contact)
  else if (Array.isArray(contacts)) for (const contact of contacts) {
    add(contact?.id || contact?.jid, contact)
    add(contact?.lid, contact)
    add(contact?.phoneNumber || contact?.pn, contact)
  } else if (contacts && typeof contacts === 'object') for (const [jid, contact] of Object.entries(contacts)) add(jid, contact)
  return index
}
const cleanDisplayName = value => {
  const name = clean(value)
  if (!name || name === 'Nuovo membro' || name === 'Membro uscito') return null
  if (/^\d{5,20}$/.test(name)) return null
  if (name.includes('@')) return null
  return name
}
export function cleanVoterName(voter, { contacts = null, resolveName = null, lidPnMap = null } = {}) {
  const jid = normalizeJid(voter?.jid || voter?.id || voter?.user || voter?.participant || voter)
  const altJid = normalizeJid(voter?.altJid || voter?.participantAlt || voter?.phoneNumber || voter?.lid || null)
  const mappedPn = lidPnMap?.toPn?.(jid) || null
  const mappedLid = lidPnMap?.toLid?.(jid) || null
  const forms = [...new Set([jid, altJid, mappedPn, mappedLid].filter(Boolean))]
  const index = contactIndex(contacts)
  const contact = forms.map(form => index.get(form)).find(Boolean) || null
  const resolved = typeof resolveName === 'function' ? resolveName({ jid, altJid, forms, voter, contact }) : null
  const username = clean(voter?.username || contact?.username || resolved?.username || '').replace(/^@/, '')
  const name = cleanDisplayName(resolved?.name || resolved?.pushName || resolved) ||
    cleanDisplayName(voter?.name || voter?.pushName || voter?.notify || voter?.verifiedName) ||
    cleanDisplayName(contact?.name || contact?.pushName || contact?.notify || contact?.verifiedName)
  if (name) return { jid, altJid, name, username: username || null, displayName: name }
  if (username) return { jid, altJid, name: `@${username}`, username, displayName: `@${username}` }
  return { jid, altJid, name: 'Utente', username: null, displayName: 'Utente' }
}
const voterKey = (voter, lidPnMap) => {
  const jid = normalizeJid(voter?.jid || voter?.id || voter?.user || voter?.participant || voter)
  if (!jid) return null
  return lidPnMap?.toPn?.(jid) || jid
}
export function getPollResultSnapshot(input = {}, options = {}) {
  const name = clean(input.name || input.question || 'Risultati sondaggio', 'Risultati sondaggio')
  const optionNames = [...new Set(asArray(input.options || input.values).map(option => clean(option?.optionName || option?.name || option?.text || option)).filter(Boolean))]
  const votesByVoter = new Map()
  const addVote = (voter, selected) => {
    const key = voterKey(voter, options.lidPnMap)
    if (!key) return
    const values = selectedValues(selected).map(value => clean(value)).filter(value => !optionNames.length || optionNames.includes(value))
    if (!values.length) votesByVoter.delete(key)
    else votesByVoter.set(key, { voter: typeof voter === 'object' ? voter : { jid: voter }, selected: [...new Set(values)] })
  }
  if (input.votes instanceof Map) for (const [voter, selected] of input.votes) addVote(voter, selected)
  else if (Array.isArray(input.votes)) for (const vote of input.votes) {
    if (vote?.voter || vote?.jid || vote?.id || vote?.user || vote?.participant) addVote(vote.voter || vote, vote.selected ?? vote.options ?? vote.option ?? vote.value)
    else if (vote?.optionName || vote?.name) {
      const optionName = clean(vote.optionName || vote.name)
      if (!optionNames.includes(optionName)) optionNames.push(optionName)
      for (const voter of asArray(vote.voters)) addVote(voter, [optionName])
    }
  } else if (input.votes && typeof input.votes === 'object') for (const [voter, selected] of Object.entries(input.votes)) addVote(voter, selected)
  for (const result of asArray(input.results)) {
    const optionName = clean(result?.option || result?.optionName || result?.name)
    if (!optionName) continue
    if (!optionNames.includes(optionName)) optionNames.push(optionName)
    for (const voter of asArray(result.voters)) addVote(voter, [optionName])
  }
  for (const vote of votesByVoter.values()) for (const selected of vote.selected) if (!optionNames.includes(selected)) optionNames.push(selected)
  if (!optionNames.length) throw new Error('getPollResultSnapshot: nessuna opzione')
  const results = optionNames.map(option => {
    const voters = [...votesByVoter.values()].filter(vote => vote.selected.includes(option)).map(vote => cleanVoterName(vote.voter, options))
    return { option, optionName: option, votes: voters.length, count: voters.length, voters, percent: votesByVoter.size ? Math.round(voters.length * 1000 / votesByVoter.size) / 10 : 0 }
  })
  const max = Math.max(0, ...results.map(result => result.votes))
  return {
    name,
    totalVoters: votesByVoter.size,
    totalVotes: results.reduce((sum, result) => sum + result.votes, 0),
    results,
    winners: max ? results.filter(result => result.votes === max).map(result => result.option) : [],
    pollVotes: results.map(result => ({ optionName: result.option, optionVoteCount: result.votes }))
  }
}
export const pollResultSnapshot = getPollResultSnapshot
export function formatPollResultSnapshot(snapshot, { includeVoters = true } = {}) {
  const lines = [snapshot.name]
  for (const result of snapshot.results) {
    lines.push(`${result.option}: ${result.votes} (${result.percent}%)`)
    if (includeVoters && result.voters.length) lines.push(result.voters.map(voter => voter.displayName).join(', '))
  }
  return lines.join('\n')
}
export async function sendPollResultSnapshot(conn, jid, input = {}, { quoted = null, mentions = [], includeVotersText = false, pollType = 0, ...options } = {}) {
  const snapshot = getPollResultSnapshot(input, options)
  const sent = await sendPollResult(conn, normalizeJid(jid), { name: snapshot.name, votes: snapshot.pollVotes, pollType, quoted, mentions })
  let votersMessage = null
  if (includeVotersText) votersMessage = await need(conn, 'sendMessage')(normalizeJid(jid), { text: formatPollResultSnapshot(snapshot), mentions }, { quoted })
  return { snapshot, message: sent, votersMessage }
}
const dateValue = (value, label) => {
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime())) throw new Error(`sendEventInvite: ${label} non valida`)
  return date
}
const eventLocation = location => {
  if (!location) return null
  if (typeof location === 'string') return { name: clean(location) }
  const latitude = location.latitude ?? location.degreesLatitude
  const longitude = location.longitude ?? location.degreesLongitude
  return {
    name: clean(location.name || '') || undefined,
    address: clean(location.address || '') || undefined,
    degreesLatitude: latitude === undefined || latitude === null ? undefined : Number(latitude),
    degreesLongitude: longitude === undefined || longitude === null ? undefined : Number(longitude)
  }
}
export function formatEventInviteText({ name, description = '', startTime, endTime = null, location = null, joinLink = null, callLink = null, reminderOffsetSec = null } = {}) {
  const start = dateValue(startTime, 'data inizio')
  const place = typeof location === 'string' ? location : [location?.name, location?.address].filter(Boolean).join(', ')
  const link = clean(joinLink || callLink || '')
  return [
    clean(name, 'Evento'),
    clean(description),
    `Inizio: ${start.toLocaleString('it-IT', { timeZone: 'Europe/Rome' })}`,
    endTime ? `Fine: ${dateValue(endTime, 'data fine').toLocaleString('it-IT', { timeZone: 'Europe/Rome' })}` : '',
    place ? `Luogo: ${place}` : '',
    link ? `Link: ${link}` : '',
    reminderOffsetSec !== null && reminderOffsetSec !== undefined ? `Promemoria: ${Math.round(Number(reminderOffsetSec) / 60)} minuti prima` : ''
  ].filter(Boolean).join('\n')
}
export async function sendEventInvite(conn, jid, { name, title = '', description = '', startTime, startDate = null, endTime = null, endDate = null, location = null, joinLink = null, callLink = null, call = null, reminderOffsetSec = null, reminderMinutes = null, extraGuestsAllowed = false, isScheduleCall = false, quoted = null, mentions = [], fallbackText = true } = {}) {
  const eventName = clean(name || title)
  if (!eventName) throw new Error('sendEventInvite: nome mancante')
  const start = dateValue(startDate || startTime, 'data inizio')
  const end = endDate || endTime ? dateValue(endDate || endTime, 'data fine') : null
  if (end && end.getTime() <= start.getTime()) throw new Error('sendEventInvite: fine deve essere dopo inizio')
  const reminder = reminderOffsetSec !== null && reminderOffsetSec !== undefined ? Math.floor(Number(reminderOffsetSec)) : reminderMinutes !== null && reminderMinutes !== undefined ? Math.floor(Number(reminderMinutes) * 60) : null
  if (reminder !== null && (!Number.isFinite(reminder) || reminder < 0)) throw new Error('sendEventInvite: promemoria non valido')
  const link = clean(joinLink || callLink || '') || null
  if (link && !/^https:\/\//i.test(link)) throw new Error('sendEventInvite: link chiamata deve essere https')
  const place = eventLocation(location)
  const text = typeof fallbackText === 'string' && fallbackText.trim() ? fallbackText : formatEventInviteText({ name: eventName, description, startTime: start, endTime: end, location, joinLink: link, reminderOffsetSec: reminder })
  try {
    let sent
    if (link) {
      const eventMessage = proto.Message.EventMessage.create({
        name: eventName,
        description: clean(description) || undefined,
        startTime: Math.floor(start.getTime() / 1000),
        endTime: end ? Math.floor(end.getTime() / 1000) : undefined,
        location: place ? proto.Message.LocationMessage.create(place) : undefined,
        joinLink: link,
        isCanceled: false,
        extraGuestsAllowed: Boolean(extraGuestsAllowed),
        isScheduleCall: Boolean(isScheduleCall || call),
        hasReminder: reminder !== null,
        reminderOffsetSec: reminder === null ? undefined : reminder,
        contextInfo: mentions.length ? { mentionedJid: mentions.map(normalizeJid).filter(Boolean) } : undefined
      })
      const content = { eventMessage, messageContextInfo: { messageSecret: randomBytes(32) } }
      validateOutgoingWrapper(content)
      const msg = generateWAMessageFromContent(normalizeJid(jid), content, { quoted, userJid: conn.user?.id })
      await need(conn, 'relayMessage')(normalizeJid(jid), msg.message, { messageId: msg.key.id })
      sent = msg
    } else {
      sent = await need(conn, 'sendMessage')(normalizeJid(jid), {
        event: {
          name: eventName,
          description: clean(description) || undefined,
          startDate: start,
          endDate: end || undefined,
          location: place || undefined,
          call: call === 'audio' || call === 'video' ? call : undefined,
          extraGuestsAllowed: Boolean(extraGuestsAllowed),
          isScheduleCall: Boolean(isScheduleCall || call),
          reminderOffsetSec: reminder === null ? undefined : reminder
        },
        mentions
      }, { quoted })
    }
    if (sent && typeof sent === 'object') sent.fallbackText = text
    return sent
  } catch (error) {
    if (!fallbackText) throw error
    const sent = await need(conn, 'sendMessage')(normalizeJid(jid), { text, mentions }, { quoted })
    if (sent && typeof sent === 'object') {
      sent.fallbackText = text
      sent.nativeError = error?.message || String(error)
    }
    return sent
  }
}
export async function cancelLocationRequest(conn, jid, request, { quoted = null, fallbackText = false } = {}) {
  const key = request?.key || request
  if (!key?.id) throw new Error('cancelLocationRequest: chiave richiesta posizione mancante')
  const target = normalizeJid(jid || key.remoteJid)
  if (!target) throw new Error('cancelLocationRequest: jid mancante')
  const requestKey = { remoteJid: normalizeJid(key.remoteJid || target), fromMe: key.fromMe !== false, id: String(key.id), ...(key.participant ? { participant: normalizeJid(key.participant) } : {}) }
  try {
    const updateType = proto.Message.RequestLocationUpdateMessage?.UpdateType?.CANCEL ?? 1
    const content = { requestLocationUpdateMessage: proto.Message.RequestLocationUpdateMessage.create({ key: requestKey, updateType, senderTimestampMs: Date.now() }) }
    validateOutgoingWrapper(content)
    const msg = generateWAMessageFromContent(target, content, { quoted, userJid: conn.user?.id })
    await need(conn, 'relayMessage')(target, msg.message, { messageId: msg.key.id })
    return msg
  } catch (error) {
    if (!fallbackText) throw error
    return need(conn, 'sendMessage')(target, { text: typeof fallbackText === 'string' ? fallbackText : 'Richiesta posizione annullata.' }, { quoted })
  }
}
export const RICH_SECTION_POLICY = Object.freeze({
  task: 'fallback-table',
  progress: 'fallback-table',
  tip: 'fallback-text-suggest',
  nativePrimitiveVerified: false,
  reason: 'AIRichResponseSubMessageType has no task, progress or tip type in the current proto, so these sections use verified text, table and suggestion primitives only'
})
const progressBar = percent => {
  const filled = Math.max(0, Math.min(10, Math.round(percent / 10)))
  return `${'█'.repeat(filled)}${'░'.repeat(10 - filled)}`
}
export function richTaskSection({ title = 'Attività', tasks = [] } = {}) {
  const rows = asArray(tasks).map(task => {
    const label = clean(task?.label || task?.title || task?.text || task)
    const status = clean(task?.status || (task?.done ? 'done' : 'todo')).toLowerCase()
    const mark = ['done', 'complete', 'completed', 'finished', 'fatto'].includes(status) ? '✓' : ['doing', 'executing', 'in_progress', 'in corso'].includes(status) ? '…' : '○'
    return [mark, label, status]
  }).filter(row => row[1])
  if (!rows.length) throw new Error('richTaskSection: nessuna attività')
  const builder = new AIRichBuilder().table(rows, { title: clean(title, 'Attività'), headers: ['', 'Attività', 'Stato'] })
  return { kind: 'task', nativePrimitiveVerified: false, fallbackText: builder.toText(), builder }
}
export function richProgressSection({ title = 'Avanzamento', value = null, total = null, percent = null, steps = [] } = {}) {
  const computed = percent !== null && percent !== undefined ? Number(percent) : total ? Number(value || 0) * 100 / Number(total) : NaN
  if (!Number.isFinite(computed)) throw new Error('richProgressSection: percent o value/total richiesti')
  const safePercent = Math.max(0, Math.min(100, Math.round(computed * 10) / 10))
  const rows = [[progressBar(safePercent), `${safePercent}%`]]
  for (const step of asArray(steps)) rows.push([clean(step?.label || step?.title || step), clean(step?.status || '')])
  const builder = new AIRichBuilder().table(rows.filter(row => row[0]), { title: clean(title, 'Avanzamento'), headers: ['Progresso', 'Valore'] })
  return { kind: 'progress', percent: safePercent, nativePrimitiveVerified: false, fallbackText: builder.toText(), builder }
}
export function richTipSection({ title = 'Consiglio', text = '', suggestion = null } = {}) {
  const body = clean(text)
  if (!body) throw new Error('richTipSection: testo mancante')
  const builder = new AIRichBuilder().text(`${clean(title, 'Consiglio')}\n${body}`)
  if (suggestion) builder.suggest(clean(suggestion))
  return { kind: 'tip', nativePrimitiveVerified: false, fallbackText: builder.toText(), builder }
}
const sendRichSection = (conn, jid, section, { quoted = null, mentions = [], fallbackText = false } = {}) => sendRichMessage(conn, normalizeJid(jid), section.builder, { quoted, mentions, fallbackText })
export const sendRichTask = (conn, jid, options = {}) => sendRichSection(conn, jid, richTaskSection(options), options)
export const sendRichProgress = (conn, jid, options = {}) => sendRichSection(conn, jid, richProgressSection(options), options)
export const sendRichTip = (conn, jid, options = {}) => sendRichSection(conn, jid, richTipSection(options), options)
