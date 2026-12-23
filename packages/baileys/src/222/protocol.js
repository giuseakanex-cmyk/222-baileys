import { isGroup, isNewsletter, normalizeJid, toNewsletterJid } from './jid.js'

const need = (conn, name) => {
  if (typeof conn?.[name] !== 'function') throw new Error(`@itstheadvanced/baileys: socket senza ${name} (serve una versione Baileys che lo esponga)`)
  return conn[name].bind(conn)
}
const asArray = value => Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]
const cleanJids = values => [...new Set(asArray(values).map(value => normalizeJid(value?.jid || value?.id || value)).filter(Boolean))]
const groupJid = jid => {
  const value = normalizeJid(jid)
  if (!isGroup(value)) throw new Error('@itstheadvanced/baileys: serve un JID gruppo @g.us')
  return value
}
const channelJid = jid => {
  const value = toNewsletterJid(jid?.jid || jid?.id || jid)
  if (!isNewsletter(value)) throw new Error('@itstheadvanced/baileys: serve un JID canale @newsletter')
  return value
}
const messageKey = (key, jid) => {
  if (!key?.id) throw new Error('@itstheadvanced/baileys: chiave messaggio mancante')
  return { ...key, remoteJid: key.remoteJid || jid }
}
const chunks = (values, size) => {
  const out = []
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size))
  return out
}

export async function listGroupJoinRequests(conn, jid) {
  const requests = await need(conn, 'groupRequestParticipantsList')(groupJid(jid))
  return asArray(requests).map(request => ({
    ...request,
    jid: normalizeJid(request?.jid || request?.id || request),
    requestedAt: Number(request?.request_time || request?.requestTime || request?.t || 0) || null,
    method: request?.request_method || request?.requestMethod || request?.method || null
  })).filter(request => request.jid)
}

export async function updateGroupJoinRequests(conn, jid, participants, action = 'approve', { chunkSize = 50, delayMs = 250 } = {}) {
  if (!['approve', 'reject'].includes(action)) throw new Error('updateGroupJoinRequests: action deve essere approve o reject')
  const group = groupJid(jid)
  const targets = cleanJids(participants)
  const size = Math.max(1, Math.min(100, Math.floor(Number(chunkSize) || 50)))
  const results = []
  for (const [index, part] of chunks(targets, size).entries()) {
    try {
      const updated = await need(conn, 'groupRequestParticipantsUpdate')(group, part, action)
      const byJid = new Map(asArray(updated).map(item => [normalizeJid(item?.jid || item?.id), item]))
      for (const target of part) {
        const item = byJid.get(target)
        const status = String(item?.status || '200')
        results.push({ jid: target, action, status, ok: status === '200' })
      }
    } catch (err) {
      for (const target of part) results.push({ jid: target, action, status: 'error', ok: false, error: err?.message || String(err) })
    }
    if (delayMs > 0 && index < Math.ceil(targets.length / size) - 1) await new Promise(resolve => setTimeout(resolve, delayMs))
  }
  return {
    action,
    requested: targets.length,
    ok: results.filter(item => item.ok).length,
    failed: results.filter(item => !item.ok).length,
    results
  }
}

export const approveGroupJoinRequests = (conn, jid, participants, options) => updateGroupJoinRequests(conn, jid, participants, 'approve', options)
export const rejectGroupJoinRequests = (conn, jid, participants, options) => updateGroupJoinRequests(conn, jid, participants, 'reject', options)
export const setGroupJoinApproval = (conn, jid, enabled) => need(conn, 'groupJoinApprovalMode')(groupJid(jid), enabled ? 'on' : 'off')
export const setGroupMemberAddMode = (conn, jid, allMembers) => need(conn, 'groupMemberAddMode')(groupJid(jid), allMembers ? 'all_member_add' : 'admin_add')
export const setGroupAdminReports = (conn, jid, enabled) => need(conn, 'groupAllowAdminReports')(groupJid(jid), Boolean(enabled))
export const fetchGroupAdminReports = (conn, jid) => need(conn, 'groupFetchAdminReports')(groupJid(jid))
export const reportGroupMessageToAdmins = (conn, jid, messageId) => {
  const id = typeof messageId === 'object' ? messageId?.id : messageId
  if (!id) throw new Error('reportGroupMessageToAdmins: messageId mancante')
  return need(conn, 'groupReportMessageToAdmins')(groupJid(jid), String(id))
}
export const setGroupMemberShareHistoryMode = (conn, jid, allMembers) => need(conn, 'groupMemberShareHistoryMode')(groupJid(jid), allMembers ? 'all_member_share' : 'admin_share')

export async function groupProtocolState(conn, jid) {
  const metadata = await need(conn, 'groupMetadata')(groupJid(jid))
  return {
    id: metadata.id,
    subject: metadata.subject || '',
    suspended: Boolean(metadata.suspended),
    joinApprovalMode: Boolean(metadata.joinApprovalMode),
    memberAddMode: Boolean(metadata.memberAddMode),
    allowAdminReports: Boolean(metadata.allowAdminReports),
    memberShareGroupHistoryMode: metadata.memberShareGroupHistoryMode || null,
    announce: Boolean(metadata.announce),
    restrict: Boolean(metadata.restrict),
    ephemeralDuration: metadata.ephemeralDuration || 0,
    size: metadata.size || metadata.participants?.length || 0,
    metadata
  }
}

export async function sendGroupHistory222(conn, jid, receivers, messages, options = {}) {
  const group = groupJid(jid)
  const targets = cleanJids(receivers)
  if (!targets.length) throw new Error('sendGroupHistory222: nessun destinatario')
  if (!Array.isArray(messages) || !messages.length) throw new Error('sendGroupHistory222: nessun messaggio da condividere')
  const limit = Math.max(1, Math.min(100, Math.floor(Number(options.limit) || 100)))
  return need(conn, 'sendGroupHistory')(group, targets, messages.slice(0, limit), { ...options, limit })
}

export const updateChannelName = (conn, jid, name) => {
  const value = String(name || '').trim()
  if (!value) throw new Error('updateChannelName: nome mancante')
  return need(conn, 'newsletterUpdateName')(channelJid(jid), value)
}
export const updateChannelDescription = (conn, jid, description) => need(conn, 'newsletterUpdateDescription')(channelJid(jid), String(description ?? ''))
export const updateChannelPicture = (conn, jid, picture) => {
  if (!picture) throw new Error('updateChannelPicture: immagine mancante')
  return need(conn, 'newsletterUpdatePicture')(channelJid(jid), picture)
}
export const removeChannelPicture = (conn, jid) => need(conn, 'newsletterRemovePicture')(channelJid(jid))
export const channelAdminCount = (conn, jid) => need(conn, 'newsletterAdminCount')(channelJid(jid))
export const demoteChannelAdmin = (conn, jid, userJid) => need(conn, 'newsletterDemote')(channelJid(jid), normalizeJid(userJid))
export const changeChannelOwner = async (conn, jid, userJid, { confirm = false } = {}) => {
  if (!confirm) throw new Error('changeChannelOwner: passa { confirm: true } per trasferire il canale')
  return need(conn, 'newsletterChangeOwner')(channelJid(jid), normalizeJid(userJid))
}
export const subscribeChannelLiveUpdates = (conn, jid) => need(conn, 'subscribeNewsletterUpdates')(channelJid(jid))

export const setDefaultDisappearingMode = (conn, seconds) => {
  const duration = Math.max(0, Math.floor(Number(seconds) || 0))
  return need(conn, 'updateDefaultDisappearingMode')(duration)
}
export const sendRequestLocation = (conn, jid, { quoted = null } = {}) => need(conn, 'sendMessage')(normalizeJid(jid), { requestLocation: true }, { quoted })
export const sendRequestPhoneNumber = (conn, jid, { quoted = null } = {}) => need(conn, 'sendMessage')(normalizeJid(jid), { requestPhoneNumber: true }, { quoted })
export const sendSharePhoneNumber = (conn, jid, { quoted = null } = {}) => need(conn, 'sendMessage')(normalizeJid(jid), { sharePhoneNumber: true }, { quoted })
export const sendLimitSharing = (conn, jid, limited = true, { quoted = null } = {}) => need(conn, 'sendMessage')(normalizeJid(jid), { limitSharing: Boolean(limited) }, { quoted })
export const setChatDisappearingMessages = (conn, jid, duration, { quoted = null } = {}) => need(conn, 'sendMessage')(normalizeJid(jid), { disappearingMessagesInChat: duration }, { quoted })

export function detectGroupStatusMessage(message) {
  const content = message?.message || message
  if (!content || typeof content !== 'object') return false
  if (content.groupStatusMessageV2?.message || content.groupStatusMessage?.message) return true
  const visit = value => {
    if (!value || typeof value !== 'object') return false
    if (value.contextInfo?.isGroupStatus) return true
    return Object.values(value).some(visit)
  }
  return visit(content)
}

export const reactGroupStatus = (conn, jid, key, emoji = '❤️') => need(conn, 'sendMessage')(groupJid(jid), { react: { key: messageKey(key, jid), text: String(emoji ?? '') } }, { groupStatus: true })
export const deleteGroupStatus = (conn, jid, key) => need(conn, 'sendMessage')(groupJid(jid), { delete: messageKey(key, jid) }, { groupStatus: true })
export const replyGroupStatus = (conn, jid, quoted, text, { mentions = [] } = {}) => need(conn, 'sendMessage')(groupJid(jid), { text: String(text || ''), mentions: cleanJids(mentions) }, { quoted })
export const readGroupStatus = (conn, keys) => need(conn, 'readMessages')(asArray(keys).map(key => messageKey(key, key?.remoteJid)))

export function createChatLockTracker(conn, { onChange = null } = {}) {
  if (!conn?.ev?.on) throw new Error('createChatLockTracker: socket senza eventi')
  const locked = new Map()
  const favorites = new Set()
  const onLock = update => {
    if (!update?.id) return
    locked.set(normalizeJid(update.id), Boolean(update.locked))
    onChange?.({ type: 'lock', id: normalizeJid(update.id), locked: Boolean(update.locked) })
  }
  const onLockSettings = settings => onChange?.({ type: 'lock-settings', settings })
  const onFavorites = update => {
    for (const item of asArray(update?.favorites || update)) {
      const jid = normalizeJid(item?.jid || item?.id || item)
      if (jid) favorites.add(jid)
    }
    onChange?.({ type: 'favorites', favorites: [...favorites] })
  }
  conn.ev.on('chats.lock', onLock)
  conn.ev.on('chats.lock-settings', onLockSettings)
  conn.ev.on('favorites.update', onFavorites)
  return {
    isLocked: jid => Boolean(locked.get(normalizeJid(jid))),
    lockedChats: () => [...locked.entries()].filter(([, value]) => value).map(([jid]) => jid),
    favorites: () => [...favorites],
    stop: () => {
      conn.ev.off?.('chats.lock', onLock)
      conn.ev.off?.('chats.lock-settings', onLockSettings)
      conn.ev.off?.('favorites.update', onFavorites)
    }
  }
}

export function protocolCapabilities(conn) {
  const has = name => typeof conn?.[name] === 'function'
  return {
    groupJoinRequests: has('groupRequestParticipantsList') && has('groupRequestParticipantsUpdate'),
    groupJoinApproval: has('groupJoinApprovalMode'),
    groupMemberAddMode: has('groupMemberAddMode'),
    groupAdminReports: has('groupAllowAdminReports') && has('groupFetchAdminReports') && has('groupReportMessageToAdmins'),
    groupShareHistoryMode: has('groupMemberShareHistoryMode'),
    groupHistory: has('sendGroupHistory'),
    channelAdmin: has('newsletterUpdateName') && has('newsletterUpdateDescription') && has('newsletterAdminCount'),
    channelOwnerTransfer: has('newsletterChangeOwner') && has('newsletterDemote'),
    defaultDisappearingMode: has('updateDefaultDisappearingMode'),
    groupStatus: has('sendMessage'),
    chatLockEvents: Boolean(conn?.ev?.on)
  }
}
