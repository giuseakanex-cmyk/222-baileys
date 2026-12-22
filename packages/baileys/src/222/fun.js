import { createHash } from 'node:crypto'
import { sendQuiz } from './advanced.js'
import { sendPhotoPoll } from './plus.js'
import { sendVideoNote } from './toolkit.js'

const needSend = conn => {
  if (typeof conn?.sendMessage !== 'function') throw new Error('222-baileys: socket senza sendMessage')
  return conn.sendMessage.bind(conn)
}

export async function sendRoundVideoNote(conn, jid, options = {}) {
  return sendVideoNote(conn, jid, options)
}

export async function sendNativeStickerPack(conn, jid, { name, publisher = '222 Baileys', cover = null, stickers = [], description = '', packId = null, quoted = null } = {}) {
  const items = stickers.slice(0, 60).map(sticker => {
    const data = sticker?.data || sticker?.buffer || sticker?.sticker || sticker
    if (!data) throw new Error('sendNativeStickerPack: sticker senza dati')
    return { data, emojis: (sticker?.emojis || []).slice(0, 3), accessibilityLabel: sticker?.accessibilityLabel || sticker?.label || undefined }
  })
  if (!name || !items.length) throw new Error('sendNativeStickerPack: nome o sticker mancanti')
  return needSend(conn)(jid, {
    stickerPack: {
      name: String(name).slice(0, 80),
      publisher: String(publisher || '222 Baileys').slice(0, 80),
      cover: cover || items[0].data,
      stickers: items,
      ...(description ? { description: String(description).slice(0, 200) } : {}),
      ...(packId ? { packId: String(packId) } : {})
    }
  }, { quoted })
}

export async function sendNativePhotoPoll(conn, jid, options = {}) {
  return sendPhotoPoll(conn, jid, options)
}

export async function sendNativeQuiz(conn, jid, options = {}) {
  return sendQuiz(conn, jid, options)
}

export async function setOwnMemberLabel(conn, groupJid, label) {
  if (!String(groupJid).endsWith('@g.us')) throw new Error('setOwnMemberLabel: serve un gruppo')
  const value = String(label || '').trim().slice(0, 30)
  if (typeof conn?.updateMemberLabel !== 'function') throw new Error('setOwnMemberLabel: socket senza updateMemberLabel')
  return conn.updateMemberLabel(groupJid, value)
}

export async function setMemberLabelFor(conn, groupJid, userJid, label) {
  throw new Error('setMemberLabelFor: WhatsApp applica il titolo solo al mittente del protocolMessage, non a un altro utente')
}

export async function sendConfettiReaction(conn, jid, key) {
  if (!key) throw new Error('sendConfettiReaction: chiave messaggio mancante')
  return needSend(conn)(jid, { react: { text: '🎉', key } })
}

export const photoPollHash = image => createHash('sha256').update(image).digest()

export function funCapabilities(conn) {
  return {
    roundVideoNote: typeof conn?.sendMessage === 'function',
    nativeStickerPack: typeof conn?.sendMessage === 'function',
    nativePhotoPoll: typeof conn?.sendMessage === 'function',
    nativeQuiz: typeof conn?.relayMessage === 'function',
    ownMemberLabel: typeof conn?.updateMemberLabel === 'function',
    otherMemberLabel: false,
    proPoll: typeof conn?.sendMessage === 'function',
    nativeComment: typeof conn?.relayMessage === 'function',
    scheduledCallCard: typeof conn?.relayMessage === 'function',
    keepInChat: typeof conn?.relayMessage === 'function'
  }
}

import { generateWAMessageFromContent } from 'baileys'
import { sendAdvancedPoll } from './frontier.js'

async function relayNative(conn, jid, content, quoted = null) {
  if (typeof conn?.relayMessage !== 'function') throw new Error('222-baileys: socket senza relayMessage')
  const msg = generateWAMessageFromContent(jid, content, { quoted, userJid: conn.user?.id })
  await conn.relayMessage(jid, msg.message, { messageId: msg.key.id })
  return msg
}

export async function sendProPoll(conn, jid, options = {}) {
  return sendAdvancedPoll(conn, jid, options)
}

export async function sendNativeComment(conn, jid, { text, targetKey, quoted = null } = {}) {
  if (!text || !targetKey?.id) throw new Error('sendNativeComment: testo o messaggio target mancante')
  return relayNative(conn, jid, { commentMessage: { message: { conversation: String(text).slice(0, 1000) }, targetMessageKey: targetKey } }, quoted)
}

export async function sendScheduledCallCard(conn, jid, { title = 'Chiamata 𝟐𝟐𝟐 𝐁𝚯𝐓', startTime, video = false, quoted = null } = {}) {
  const when = new Date(startTime).getTime()
  if (!Number.isFinite(when) || when <= Date.now()) throw new Error('sendScheduledCallCard: orario futuro mancante')
  return relayNative(conn, jid, { scheduledCallCreationMessage: { scheduledTimestampMs: when, callType: video ? 2 : 1, title: String(title).slice(0, 80) } }, quoted)
}

export async function sendKeepInChat(conn, jid, { key, keep = true, quoted = null } = {}) {
  if (!key?.id) throw new Error('sendKeepInChat: chiave messaggio mancante')
  return relayNative(conn, jid, { keepInChatMessage: { key, keepType: keep ? 1 : 2, timestampMs: Date.now() } }, quoted)
}
