import { normalizeJid, toNewsletterJid } from './jid.js'

const need = (conn, name) => {
  if (typeof conn?.[name] !== 'function') throw new Error(`222-baileys: socket senza ${name}`)
  return conn[name].bind(conn)
}
export async function sendStatus(conn, content, { statusJidList = [], mentions = [] } = {}) {
  return need(conn, 'sendMessage')('status@broadcast', { ...content, statusJidList, mentions }, { broadcast: true })
}
export async function sendGroupStatus(conn, groupJid, content) {
  return need(conn, 'sendMessage')(groupJid, content, { groupStatus: true })
}
export const setPresence = (conn, type, jid) => need(conn, 'sendPresenceUpdate')(type, jid)
export const subscribePresence = (conn, jid) => need(conn, 'presenceSubscribe')(normalizeJid(jid))
export const fetchPrivacy = conn => need(conn, 'fetchPrivacySettings')()
export async function setPrivacy(conn, settings = {}) {
  const map = {
    lastSeen: 'updateLastSeenPrivacy',
    online: 'updateOnlinePrivacy',
    profilePicture: 'updateProfilePicturePrivacy',
    status: 'updateStatusPrivacy',
    readReceipts: 'updateReadReceiptsPrivacy',
    groupsAdd: 'updateGroupsAddPrivacy',
    call: 'updateCallPrivacy',
    messages: 'updateMessagesPrivacy',
    linkPreviews: 'updateDisableLinkPreviewsPrivacy'
  }
  const out = {}
  for (const [key, value] of Object.entries(settings)) {
    if (map[key]) out[key] = await need(conn, map[key])(value)
  }
  return out
}
export const archiveChat = (conn, jid, archive = true) => need(conn, 'chatModify')({ archive }, normalizeJid(jid))
export const muteChat = (conn, jid, seconds = 0) => need(conn, 'chatModify')({ mute: seconds ? Date.now() + seconds * 1000 : null }, normalizeJid(jid))
export const pinChat = (conn, jid, pin = true) => need(conn, 'chatModify')({ pin }, normalizeJid(jid))
export const markRead = (conn, keys) => need(conn, 'readMessages')(Array.isArray(keys) ? keys : [keys])
export const starMessage = (conn, jid, key, star = true) => need(conn, 'chatModify')({ star: { messages: [{ id: key.id, fromMe: key.fromMe }], star } }, normalizeJid(jid))
export const deleteMessage = (conn, jid, key) => need(conn, 'sendMessage')(normalizeJid(jid), { delete: key })
export const editMessage = (conn, jid, key, text) => need(conn, 'sendMessage')(normalizeJid(jid), { text, edit: key })
export const forwardMessage = (conn, jid, message, force = false) => need(conn, 'sendMessage')(normalizeJid(jid), { forward: message, force })
export const blockUser = (conn, jid, block = true) => need(conn, 'updateBlockStatus')(normalizeJid(jid), block ? 'block' : 'unblock')
export const fetchBlocklist = conn => need(conn, 'fetchBlocklist')()
export const setProfileName = (conn, name) => need(conn, 'updateProfileName')(name)
export const setProfileStatus = (conn, status) => need(conn, 'updateProfileStatus')(status)
export const setProfilePicture = (conn, jid, image) => need(conn, 'updateProfilePicture')(normalizeJid(jid), image)
export const removeProfilePicture = (conn, jid) => need(conn, 'removeProfilePicture')(normalizeJid(jid))
export const profilePicture = (conn, jid, type = 'image') => need(conn, 'profilePictureUrl')(normalizeJid(jid), type)
export const onWhatsApp = (conn, numbers) => need(conn, 'onWhatsApp')(...(Array.isArray(numbers) ? numbers : [numbers]))
export const addLabel = (conn, label) => need(conn, 'addLabel')(label)
export const labelChat = (conn, jid, labelId, add = true) => need(conn, add ? 'addChatLabel' : 'removeChatLabel')(normalizeJid(jid), labelId)
export const labelMessage = (conn, jid, messageId, labelId, add = true) => need(conn, add ? 'addMessageLabel' : 'removeMessageLabel')(normalizeJid(jid), messageId, labelId)
export const addQuickReply = (conn, reply) => need(conn, 'addOrEditQuickReply')(reply)
export const removeQuickReply = (conn, id) => need(conn, 'removeQuickReply')(id)
export const getCatalog = (conn, jid, limit = 100, cursor = null) => need(conn, 'getCatalog')({ jid: normalizeJid(jid), limit, cursor })
export const getCollections = (conn, jid, limit = 100) => need(conn, 'getCollections')(normalizeJid(jid), limit)
export const createProduct = (conn, product) => need(conn, 'productCreate')(product)
export const updateProduct = (conn, id, product) => need(conn, 'productUpdate')(id, product)
export const deleteProduct = (conn, ids) => need(conn, 'productDelete')(Array.isArray(ids) ? ids : [ids])
export const getBusinessProfile = (conn, jid) => need(conn, 'getBusinessProfile')(normalizeJid(jid))
export const groupInfo = (conn, jid) => need(conn, 'groupMetadata')(jid)
export const groupInvite = (conn, jid) => need(conn, 'groupInviteCode')(jid)
export const groupParticipants = (conn, jid, participants, action) => need(conn, 'groupParticipantsUpdate')(jid, participants.map(normalizeJid), action)
export const groupSubject = (conn, jid, subject) => need(conn, 'groupUpdateSubject')(jid, subject)
export const groupDescription = (conn, jid, description) => need(conn, 'groupUpdateDescription')(jid, description)
export const groupSetting = (conn, jid, setting) => need(conn, 'groupSettingUpdate')(jid, setting)
export const communityInfo = (conn, jid) => need(conn, 'communityMetadata')(jid)
export const communityGroups = (conn, jid) => need(conn, 'communityFetchLinkedGroups')(jid)
export const communityParticipants = (conn, jid, participants, action) => need(conn, 'communityParticipantsUpdate')(jid, participants.map(normalizeJid), action)
export const createNewsletter = (conn, name, description = '') => need(conn, 'newsletterCreate')(name, description)
export const deleteNewsletter = (conn, jid) => need(conn, 'newsletterDelete')(toNewsletterJid(jid))
export const newsletterSubscribers = (conn, jid) => need(conn, 'newsletterSubscribers')(toNewsletterJid(jid))
export const newsletterMessages = (conn, jid, count = 50) => need(conn, 'newsletterFetchMessages')(toNewsletterJid(jid), count)
export const rejectCall = (conn, callId, from) => need(conn, 'rejectCall')(callId, from)
export const createCallLink = (conn, type = 'audio') => need(conn, 'createCallLink')(type)
export const requestPairing = (conn, number, code) => need(conn, 'requestPairingCode')(String(number).replace(/\D/g, ''), code)
