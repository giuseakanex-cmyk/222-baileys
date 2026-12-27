import { createHash } from 'node:crypto'
import { sendQuiz, sendStickerPack } from './advanced.js'
import { sendPhotoPoll } from './plus.js'
import { sendKeepMessage, sendVideoNote } from './toolkit.js'
import { sendReaction } from './helpers.js'

const needSend = conn => {
  if (typeof conn?.sendMessage !== 'function') throw new Error('@itstheadvanced/baileys: socket senza sendMessage')
  return conn.sendMessage.bind(conn)
}

export async function sendRoundVideoNote(conn, jid, options = {}) {
  return sendVideoNote(conn, jid, options)
}

export async function sendNativeStickerPack(conn, jid, { packId = null, ...options } = {}) {
  return sendStickerPack(conn, jid, { ...options, id: packId || options.id })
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
  return sendReaction(conn, jid, key, '🎉')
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
    keepInChat: typeof conn?.relayMessage === 'function',
    groupAddYours: typeof conn?.sendMessage === 'function',
    afterReadMessage: typeof conn?.sendMessage === 'function' && typeof conn?.ev?.on === 'function',
    groupStatuses: typeof conn?.sendMessage === 'function'
  }
}

import { generateWAMessageFromContent } from '@itstheadvanced/baileys/internal/Utils/messages.js'
import { sendAdvancedPoll } from './frontier.js'

async function relayNative(conn, jid, content, quoted = null) {
  if (typeof conn?.relayMessage !== 'function') throw new Error('@itstheadvanced/baileys: socket senza relayMessage')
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
  return sendKeepMessage(conn, jid, key, keep, { quoted })
}

export async function sendGroupAddYours(conn, groupJid, { prompt, image = null, caption = '', quoted = null } = {}) {
  if (!String(groupJid).endsWith('@g.us')) throw new Error('sendGroupAddYours: serve un gruppo')
  const text = String(prompt || '').trim().slice(0, 200)
  if (!text) throw new Error('sendGroupAddYours: prompt mancante')
  const send = needSend(conn)
  const parent = await send(groupJid, image ? { image, caption: caption || text } : { text }, { groupStatus: true, quoted })
  if (!parent?.key) throw new Error('sendGroupAddYours: stato padre non creato')
  const child = await send(groupJid, { text, association: { type: 'STATUS_ADD_YOURS', parent: parent.key } }, { groupStatus: true })
  return { parent, child }
}

export async function sendStatusAddYours(conn, { prompt, image = null, caption = '', statusJidList = [] } = {}) {
  const text = String(prompt || '').trim().slice(0, 200)
  if (!text) throw new Error('sendStatusAddYours: prompt mancante')
  const send = needSend(conn)
  const parent = await send('status@broadcast', image ? { image, caption: caption || text } : { text }, { broadcast: true, statusJidList })
  if (!parent?.key) throw new Error('sendStatusAddYours: stato padre non creato')
  const child = await send('status@broadcast', { text, association: { type: 'STATUS_ADD_YOURS', parent: parent.key } }, { broadcast: true, statusJidList })
  return { parent, child }
}

export const AFTER_READ_TIMERS = { '5m': 5 * 60, '1h': 60 * 60, '12h': 12 * 60 * 60 }
const afterReadPending = new WeakMap()

function trackAfterRead(conn, jid, key, seconds) {
  if (typeof conn?.ev?.on !== 'function' || !key?.id) return false
  let pending = afterReadPending.get(conn)
  if (!pending) {
    pending = new Map()
    afterReadPending.set(conn, pending)
    conn.ev.on('messages.update', updates => {
      for (const update of updates || []) {
        const entry = pending.get(update?.key?.id)
        if (!entry || Number(update?.update?.status) < 4) continue
        pending.delete(update.key.id)
        entry.timer = setTimeout(() => {
          conn.sendMessage(entry.jid, { delete: entry.key }).catch(() => {})
        }, entry.seconds * 1000)
        entry.timer.unref?.()
      }
    })
  }
  pending.set(key.id, { jid, key, seconds, timer: null })
  return true
}

export async function sendAfterReadMessage(conn, jid, content, { afterRead = '5m', quoted = null } = {}) {
  const seconds = AFTER_READ_TIMERS[String(afterRead).toLowerCase()]
  if (!seconds) throw new Error('sendAfterReadMessage: timer valido 5m, 1h o 12h')
  const value = typeof content === 'string' ? { text: content } : content
  const sent = await needSend(conn)(jid, value, { quoted, ephemeralExpiration: 24 * 60 * 60 })
  const tracked = trackAfterRead(conn, jid, sent?.key, seconds)
  return { ...sent, afterReadSeconds: seconds, tracked }
}

export const GROUP_STATUS_SAFETY_LIMIT = 100

export async function sendGroupStatuses(conn, groupJid, texts, { repeat = false, max, safetyLimit = max ?? GROUP_STATUS_SAFETY_LIMIT, pauseMs = 0, concurrency = 30, onProgress = null } = {}) {
  if (!String(groupJid).endsWith('@g.us')) throw new Error('sendGroupStatuses: serve un gruppo')
  const items = (Array.isArray(texts) ? texts : [texts]).map(text => String(text || '').trim().slice(0, 700)).filter(Boolean)
  if (!items.length) throw new Error('sendGroupStatuses: nessun testo')
  const limit = Math.max(1, Math.min(GROUP_STATUS_SAFETY_LIMIT, Math.floor(Number(safetyLimit)) || GROUP_STATUS_SAFETY_LIMIT))
  const requested = repeat ? limit : Math.min(items.length, limit)
  const pause = Math.max(0, Number(pauseMs) || 0)
  const parallel = Math.max(1, Math.min(30, Math.floor(Number(concurrency)) || 1))
  const send = needSend(conn)
  const published = []
  let error = null
  for (let start = 0; start < requested && !error; start += parallel) {
    const batch = Array.from({ length: Math.min(parallel, requested - start) }, (_, offset) => start + offset)
    const results = await Promise.allSettled(batch.map(index => send(groupJid, { text: items[index % items.length] }, { groupStatus: true })))
    for (const result of results) {
      if (result.status === 'fulfilled') published.push(result.value)
      else if (!error) error = result.reason
    }
    onProgress?.({ published: published.length, requested, safetyLimit: limit })
    if (!error && start + parallel < requested && pause) await new Promise(resolve => setTimeout(resolve, pause))
  }
  const stoppedBy = error ? 'rejected' : repeat && published.length >= limit ? 'safety' : 'complete'
  return { published, requested, error, stoppedBy, safetyLimit: limit }
}
