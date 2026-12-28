export const isLid = jid => typeof jid === 'string' && (jid.endsWith('@lid') || jid.endsWith('@hosted.lid'))
export const isPn = jid => typeof jid === 'string' && (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@hosted'))
export const isGroup = jid => typeof jid === 'string' && jid.endsWith('@g.us')
export const isNewsletter = jid => typeof jid === 'string' && jid.endsWith('@newsletter')
export const isBroadcast = jid => typeof jid === 'string' && jid.endsWith('@broadcast')
export const userPart = jid => String(jid || '').split('@')[0].split(':')[0]
export const devicePart = jid => {
  const m = String(jid || '').match(/:(\d+)@/)
  return m ? Number(m[1]) : 0
}
export const toPnJid = number => `${String(number).replace(/\D/g, '')}@s.whatsapp.net`
export const toGroupJid = id => String(id).endsWith('@g.us') ? String(id) : `${id}@g.us`
export const toNewsletterJid = id => String(id).endsWith('@newsletter') ? String(id) : `${id}@newsletter`
export function normalizeJid(jid) {
  if (!jid) return null
  const s = String(jid)
  if (s.includes('@')) return `${userPart(s)}@${s.split('@')[1]}`
  return toPnJid(s)
}
export class LidPnMap {
  constructor(entries = []) {
    this.lidToPn = new Map()
    this.pnToLid = new Map()
    for (const [lid, pn] of entries) this.set(lid, pn)
  }
  set(lid, pn) {
    if (!lid || !pn) return
    const l = normalizeJid(lid)
    const p = normalizeJid(pn)
    const pair = isLid(l) && isPn(p) ? [l, p] : isPn(l) && isLid(p) ? [p, l] : null
    if (!pair) return
    const [lidJid, pnJid] = pair
    const oldPn = this.lidToPn.get(lidJid)
    const oldLid = this.pnToLid.get(pnJid)
    if (oldPn && oldPn !== pnJid) this.pnToLid.delete(oldPn)
    if (oldLid && oldLid !== lidJid) this.lidToPn.delete(oldLid)
    this.lidToPn.set(lidJid, pnJid)
    this.pnToLid.set(pnJid, lidJid)
  }
  learnFromParticipants(participants = []) {
    for (const p of participants) {
      const lid = p?.lid || (isLid(p?.id) ? p.id : null) || (isLid(p?.jid) ? p.jid : null)
      const pn = p?.phoneNumber || p?.pn || (isPn(p?.id) ? p.id : null) || (isPn(p?.jid) ? p.jid : null)
      if (lid && pn) this.set(lid, pn)
    }
    return this
  }
  toPn(jid) {
    const n = normalizeJid(jid)
    return isLid(n) ? (this.lidToPn.get(n) || null) : n
  }
  toLid(jid) {
    const n = normalizeJid(jid)
    return isPn(n) ? (this.pnToLid.get(n) || null) : n
  }
  sameUser(a, b) {
    if (!a || !b) return false
    if (normalizeJid(a) === normalizeJid(b)) return true
    const pa = this.toPn(a)
    const pb = this.toPn(b)
    return Boolean(pa && pb && pa === pb)
  }
  entries() {
    return [...this.lidToPn.entries()]
  }
}
export function mentionsFromText(text, map = null) {
  const out = []
  for (const m of String(text || '').matchAll(/@(\d{5,20})/g)) {
    const pn = toPnJid(m[1])
    out.push(map?.toLid(pn) || pn)
  }
  return [...new Set(out)]
}
export function mentionText(jid, map = null) {
  const pn = map ? map.toPn(jid) : (isPn(jid) ? jid : null)
  return pn ? `@${userPart(pn)}` : '@utente'
}
