import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
const suites = new WeakMap()
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function withTimeout(promise, ms, label, onLate) {
  let timer
  const tracked = Promise.resolve(promise)
  tracked.then(value => { if (timer === null) onLate?.(value) }).catch(() => {})
  try {
    return await Promise.race([
      tracked,
      new Promise((_, reject) => { timer = setTimeout(() => { const late = timer; timer = null; reject(new Error(`${label} timeout dopo ${ms}ms`)) }, ms) })
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function linkParts(input, fallbackMedia = 'audio') {
  const raw = String(input?.url || input?.token || input || '').trim()
  const match = raw.match(/^https:\/\/(?:call(?:\.[a-z0-9.-]+)?\.whatsapp\.com|web\.whatsapp\.com\/call)\/(voice|audio|video)\/([^/?#]+)/i)
  const token = match ? decodeURIComponent(match[2]) : raw.replace(/^.*\//, '')
  const media = match ? (match[1].toLowerCase() === 'video' ? 'video' : 'audio') : (input?.media || fallbackMedia)
  if (!token) throw new Error('Token call-link mancante')
  return { token, media, url: `https://call.whatsapp.com/${media === 'video' ? 'video' : 'voice'}/${encodeURIComponent(token)}` }
}

function admissionError(err) {
  return /ended before admission|media offer|admission/i.test(String(err?.message || err || ''))
}

export function getCallSuite(conn, options = {}) {
  if (!conn || typeof conn !== 'object') throw new Error('Socket WhatsApp mancante')
  let suite = suites.get(conn)
  if (!suite) {
    suite = new CallSuite222(conn, options)
    suites.set(conn, suite)
  } else {
    if (options.loadVoip) suite.loadVoip = options.loadVoip
    if (options.onIncomingAnswered) suite.onIncomingAnswered = options.onIncomingAnswered
    if (options.onCallEvent) suite.onCallEvent = options.onCallEvent
    if (options.onError) suite.onError = options.onError
    if (options.voiceChatParkMs !== undefined) suite.voiceChatParkMs = Math.max(0, Number(options.voiceChatParkMs) || 0)
    if (options.voiceChatAcceptDelayMs !== undefined) suite.voiceChatAcceptDelayMs = Math.max(0, Number(options.voiceChatAcceptDelayMs) || 0)
    if (options.onVoiceChatParked) suite.onVoiceChatParked = options.onVoiceChatParked
    if (options.voiceChatIdentityFile) suite.setIdentityFile(options.voiceChatIdentityFile)
    if (options.voiceChatPresence !== undefined) suite.voiceChatPresence = options.voiceChatPresence !== false
    suite.startPresenceKeepalive()
  }
  return suite
}

export class CallSuite222 {
  constructor(conn, { loadVoip, onIncomingAnswered, onCallEvent, onError, voiceChatParkMs = 0, voiceChatAcceptDelayMs = 2500, onVoiceChatParked, voiceChatIdentityFile, voiceChatPresence = true } = {}) {
    this.conn = conn
    this.loadVoip = loadVoip || (() => import('baileys-voip'))
    this.onIncomingAnswered = onIncomingAnswered
    this.onCallEvent = onCallEvent
    this.voiceChatParkMs = Math.max(0, Number(voiceChatParkMs) || 0)
    this.voiceChatAcceptDelayMs = Math.max(0, Number(voiceChatAcceptDelayMs) || 0)
    this.onVoiceChatParked = onVoiceChatParked
    this.parkTimer = null
    this.parkAttemptTimer = null
    this.parkingVoiceChat = false
    this.onError = onError || (err => console.error('[222 calls]', err?.message || err))
    this.voip = null
    this.manager = null
    this.active = null
    this.activeInfo = null
    this.autoAnswerUntil = 0
    this.autoAnswerMedia = null
    this.cleanupFiles = []
    this.players = new Set()
    this.mediaGeneration = 0
    this.pendingOffers = new Map()
    this.ongoingGroupCalls = new Map()
    this.callIdAliases = new Map()
    this.pendingOwnJoin = null
    this.stanzaTranslationInstalled = false
    this.rawCallListener = node => this.noteRawCallNode(node)
    this.voiceChatPresence = voiceChatPresence !== false
    this.presenceTimer = null
    this.identityFile = null
    try { this.conn.ws?.on?.('CB:call', this.rawCallListener) } catch {}
    try { this.conn.ws?.on?.('CB:notification', this.rawCallListener) } catch {}
    try { this.conn.ws?.on?.('CB:presence', this.rawCallListener) } catch {}
    if (voiceChatIdentityFile) this.setIdentityFile(voiceChatIdentityFile)
    this.startPresenceKeepalive()
  }

  setIdentityFile(file) {
    if (!file || this.identityFile === file) return
    this.identityFile = String(file)
    try {
      if (!existsSync(this.identityFile)) return
      const saved = JSON.parse(readFileSync(this.identityFile, 'utf8'))
      for (const [groupJid, identity] of Object.entries(saved || {})) {
        if (!identity?.callId || !identity?.creator) continue
        if (Date.now() - Number(identity.lastSeen || 0) > 2 * 60 * 60 * 1000) continue
        if (!this.ongoingGroupCalls.has(groupJid)) this.ongoingGroupCalls.set(groupJid, { ...identity, groupJid })
      }
      if (this.ongoingGroupCalls.size) console.log(`[call vc] identità chat vocale ripristinate da disco gruppi=${this.ongoingGroupCalls.size}`)
    } catch {}
  }

  saveIdentities() {
    if (!this.identityFile) return
    try {
      mkdirSync(dirname(this.identityFile), { recursive: true })
      const tmp = `${this.identityFile}.tmp`
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.ongoingGroupCalls)), { mode: 0o600 })
      renameSync(tmp, this.identityFile)
    } catch {}
  }

  async ensurePresence() {
    if (!this.voiceChatPresence || typeof this.conn.sendPresenceUpdate !== 'function') return false
    try {
      await this.conn.sendPresenceUpdate('available')
      return true
    } catch {
      return false
    }
  }

  startPresenceKeepalive() {
    if (!this.voiceChatPresence || !this.voiceChatParkMs || this.presenceTimer) return
    const declare = () => this.ensurePresence().then(ok => console.log(`[call vc] presenza online dichiarata=${ok ? 'si' : 'no'}: WhatsApp manda avvisi chat vocale solo ai dispositivi online`))
    declare()
    try { this.conn.ev?.on?.('connection.update', update => { if (update?.connection === 'open') declare() }) } catch {}
    this.presenceTimer = setInterval(() => { this.ensurePresence().catch(() => {}) }, 45000)
    this.presenceTimer.unref?.()
  }

  async discoverVoiceChat(groupJid, waitMs = 3000) {
    const known = () => this.parkedVoiceChat(groupJid) || this.ongoingGroupCall(groupJid) || this.pendingGroupOffer(groupJid)
    if (known()) return known()
    await this.ensurePresence()
    console.log('[call vc] scoperta chat vocale esistente: presenza online, query gruppo, attesa avviso')
    if (typeof this.conn.query === 'function') {
      try {
        const result = await withTimeout(this.conn.query({
          tag: 'iq',
          attrs: { to: groupJid, type: 'get', xmlns: 'w:g2' },
          content: [{ tag: 'query', attrs: { request: 'interactive' } }]
        }), 4000, 'query gruppo scoperta vc')
        const tags = []
        const scan = item => {
          if (!item || typeof item !== 'object') return
          if (item.tag) tags.push(item.tag)
          const attrs = item.attrs || {}
          if (attrs['call-id'] && (attrs['group-jid'] === groupJid || item.tag === 'call')) {
            this.noteRawCallNode({ tag: 'call', attrs: { from: groupJid }, content: [{ tag: 'group_update', attrs: { 'call-id': attrs['call-id'], 'call-creator': attrs['call-creator'], 'group-jid': groupJid, lightweight: attrs.lightweight || '1' }, content: Array.isArray(item.content) ? item.content : [] }] })
          }
          for (const sub of Array.isArray(item.content) ? item.content : []) scan(sub)
        }
        scan(result)
        console.log(`[call vc] query gruppo scoperta figli=${[...new Set(tags)].slice(0, 24).join(',') || '-'}`)
      } catch (err) {
        console.log(`[call vc] query gruppo scoperta fallita: ${err?.message || err}`)
      }
    }
    const deadline = Date.now() + Math.max(0, waitMs)
    while (!known() && Date.now() < deadline) await sleep(250)
    const found = known()
    console.log(`[call vc] scoperta chat vocale esistente esito=${found ? 'trovata' : 'nessun avviso dal server'}`)
    return found
  }

  noteRawCallNode(node) {
    try {
      if (node?.tag && node.tag !== 'call') {
        const scan = item => {
          if (!item || typeof item !== 'object') return
          const attrs = item.attrs || {}
          if (attrs['call-id'] && attrs['group-jid']) {
            console.log(`[call vc] avviso chat vocale da ${node.tag}/${item.tag} silence=${attrs.silence || '-'} lightweight=${attrs.lightweight === '1'}`)
            this.noteRawCallNode({ tag: 'call', attrs: { from: attrs['group-jid'], participant: node.attrs?.participant }, content: [{ tag: 'group_update', attrs, content: Array.isArray(item.content) ? item.content : [] }] })
          }
          for (const sub of Array.isArray(item.content) ? item.content : []) scan(sub)
        }
        scan(node)
        return
      }
      const child = Array.isArray(node?.content) ? node.content[0] : null
      if (!child?.tag) return
      console.log(`[call vc] stanza call ricevuta tag=${child.tag} gruppo=${child.attrs?.['group-jid'] || String(node.attrs?.from || '').endsWith('@g.us') ? 'si' : 'no'}`)
      const attrs = child.attrs || {}
      const callId = String(attrs['call-id'] || '')
      const groupJid = attrs['group-jid'] || (String(node.attrs?.from || '').endsWith('@g.us') ? node.attrs.from : null)
      if (!groupJid) {
        if ((child.tag === 'terminate' || child.tag === 'reject') && callId) {
          this.pendingOffers.delete(callId)
          const ended = Array.isArray(child.content) && child.content.some(item => item.tag === 'call_summary')
          if (ended) {
            for (const [jid, current] of this.ongoingGroupCalls) {
              if (current.callId === callId) this.ongoingGroupCalls.delete(jid)
            }
            this.saveIdentities()
          }
        }
        return
      }
      const creator = attrs['call-creator'] || node.attrs?.participant || node.attrs?.from || null
      const users = []
      const walk = item => {
        if (!item || typeof item !== 'object') return
        if (['user', 'participant', 'bot'].includes(item.tag) && item.attrs?.jid) users.push(item.attrs)
        for (const sub of Array.isArray(item.content) ? item.content : []) walk(sub)
      }
      walk(child)
      const connected = users.filter(user => ['connected', '1', 'creating', 'active'].includes(String(user.state ?? '').toLowerCase().replace(/[\s_-]/g, '')) || !user.state)
      const silence = Array.isArray(child.content) ? child.content.find(item => item.tag === 'silence')?.attrs?.reason : null
      if (['offer', 'offer_notice', 'group_update'].includes(child.tag)) {
        const previous = this.ongoingGroupCalls.get(groupJid)
        if (child.tag === 'group_update' && users.length && !connected.length) {
          this.ongoingGroupCalls.delete(groupJid)
          this.saveIdentities()
          return
        }
        this.ongoingGroupCalls.set(groupJid, {
          groupJid,
          callId: callId || previous?.callId || null,
          creator: creator || previous?.creator || null,
          connected: connected.map(user => user.user_pn || user.jid),
          connectedCount: connected.length || previous?.connectedCount || 0,
          silence: silence || previous?.silence || null,
          lightweight: attrs.lightweight === '1' || previous?.lightweight || false,
          joinable: attrs.joinable === '1' || previous?.joinable || false,
          isVideo: Boolean(previous?.isVideo || (Array.isArray(child.content) && child.content.some(item => item.tag === 'video'))),
          lastSeen: Date.now()
        })
        this.saveIdentities()
        if ((/^vc_/.test(String(silence || '')) || attrs.lightweight === '1')) {
          if (child.tag !== 'group_update') console.log(`[call vc] offerta chat vocale ricevuta tag=${child.tag} silence=${silence || '-'} lightweight=${attrs.lightweight === '1'}: parcheggio`)
          this.scheduleVoiceChatPark(groupJid)
        }
      } else if (child.tag === 'terminate' || child.tag === 'reject') {
        const current = this.ongoingGroupCalls.get(groupJid)
        const ended = Array.isArray(child.content) && child.content.some(item => item.tag === 'call_summary')
        if (current && callId && current.callId === callId && ended) {
          this.ongoingGroupCalls.delete(groupJid)
          this.saveIdentities()
          console.log('[call vc] chat vocale terminata davvero: identità cancellata')
        } else if (current && callId && current.callId === callId) {
          console.log('[call vc] terminate sul nostro ingresso: identità chat vocale conservata per join offer propria')
        }
        if (callId) this.pendingOffers.delete(callId)
      }
    } catch {}
  }

  ongoingGroupCall(groupJid) {
    const current = this.ongoingGroupCalls.get(groupJid)
    if (!current) return null
    if (Date.now() - current.lastSeen > 2 * 60 * 60 * 1000) {
      this.ongoingGroupCalls.delete(groupJid)
      return null
    }
    return current
  }

  pendingGroupOffer(groupJid) {
    const now = Date.now()
    let found = null
    for (const [id, entry] of this.pendingOffers) {
      if (now - entry.at > 45000) {
        this.pendingOffers.delete(id)
        continue
      }
      if (entry.offer?.isGroup && entry.offer?.groupJid === groupJid && (!found || entry.at > found.at)) found = entry
    }
    return found?.offer || null
  }

  parkedVoiceChat(groupJid) {
    if (!this.active || !this.activeInfo?.parked) return null
    if (groupJid && this.activeInfo.target !== groupJid) return null
    return { call: this.active, groupJid: this.activeInfo.target, parkedAt: this.activeInfo.startedAt }
  }

  scheduleVoiceChatPark(groupJid, attempt = 0) {
    if (!this.voiceChatParkMs || this.active || this.parkingVoiceChat || Date.now() <= this.autoAnswerUntil) return
    clearTimeout(this.parkAttemptTimer)
    this.parkAttemptTimer = setTimeout(() => {
      this.parkVoiceChat(groupJid, attempt).then(parked => {
        if (!parked && attempt < 20 && !this.active) this.scheduleVoiceChatPark(groupJid, attempt + 1)
        else if (!parked && !this.active) console.log('[call vc] parcheggio non riuscito: offerta non agganciabile entro la scadenza')
      }).catch(err => {
        console.log(`[call vc] parcheggio fallito tentativo=${attempt + 1}: ${err?.message || err}`)
        if (attempt < 20 && !this.active) this.scheduleVoiceChatPark(groupJid, attempt + 1)
        else this.onError(err)
      })
    }, attempt ? 500 : 300)
    this.parkAttemptTimer.unref?.()
  }

  async parkVoiceChat(groupJid, attempt = 0) {
    if (!this.voiceChatParkMs || this.active || this.parkingVoiceChat || Date.now() <= this.autoAnswerUntil) return null
    const ongoing = this.ongoingGroupCall(groupJid)
    if (!ongoing || !(/^vc_/.test(String(ongoing.silence || '')) || ongoing.lightweight)) {
      if (!attempt) console.log(`[call vc] parcheggio in attesa: stato chat vocale non ancora completo ongoing=${!!ongoing} silence=${ongoing?.silence || '-'} lightweight=${!!ongoing?.lightweight}`)
      return null
    }
    const offer = this.pendingGroupOffer(groupJid)
    if (!offer) {
      if (!attempt) console.log('[call vc] parcheggio in attesa: offerta non ancora trattenuta dal motore voip')
      if (attempt >= 3 && ongoing.callId && ongoing.creator) {
        this.parkingVoiceChat = true
        try {
          const joined = await this.joinVoiceChatOwnOffer(groupJid, { parked: true, timeoutMs: 20000 })
          return joined?.call || null
        } finally {
          this.parkingVoiceChat = false
        }
      }
      return null
    }
    this.parkingVoiceChat = true
    try {
      console.log(`[call vc] parcheggio: ingresso in chat vocale esistente tentativo=${attempt + 1}`)
      let call
      try {
        call = await withTimeout(this.acceptOffer(offer, { video: false }), 20000, 'parcheggio chat vocale', late => Promise.resolve().then(() => late?.hangup?.()).catch(() => {}))
      } catch (err) {
        if (!/ended|terminate/i.test(String(err?.message || err))) throw err
        console.log(`[call vc] parcheggio accept fallito: ${err?.message || err}, provo join offer propria`)
        this.pendingOffers.delete(String(offer.id))
        const joined = await this.joinVoiceChatOwnOffer(groupJid, { parked: true, timeoutMs: 20000 }).catch(joinErr => {
          console.log(`[call vc] join offer propria parcheggio fallita: ${joinErr?.message || joinErr}`)
          return null
        })
        if (joined?.call) return joined.call
        throw err
      }
      this.pendingOffers.delete(String(offer.id))
      this.track(call, { mode: 'vc-park', target: groupJid, video: false, native: true, nativeMode: 'voice_chat_park', joinedExisting: true, parked: true })
      clearTimeout(this.parkTimer)
      this.parkTimer = setTimeout(() => {
        if (this.active === call && this.activeInfo?.parked) this.stop().catch(err => this.onError(err))
      }, this.voiceChatParkMs)
      this.parkTimer.unref?.()
      console.log(`[call vc] parcheggiato in chat vocale esistente, attesa comando ${Math.round(this.voiceChatParkMs / 1000)}s`)
      try { this.onVoiceChatParked?.({ groupJid, call }) } catch {}
      return call
    } finally {
      this.parkingVoiceChat = false
    }
  }

  async preacceptGroupOffer(offer) {
    const manager = this.manager || await this.ready().catch(() => null)
    const engine = manager?.engine
    if (!offer?.isGroup || typeof engine?.preacceptGroupInvite !== 'function' || offer._222PreacceptAt) return false
    offer._222PreacceptAt = Date.now()
    console.log('[call vc] preaccept anticipato invito gruppo')
    await engine.preacceptGroupInvite(String(offer.id))
    console.log('[call vc] preaccept anticipato inviato, attesa prima accept')
    return true
  }

  async acceptOffer(offer, options = {}) {
    const manager = this.manager || await this.ready().catch(() => null)
    const engine = manager?.engine
    if (offer?.isGroup && typeof engine?.preacceptGroupInvite === 'function' && typeof engine?.acceptGroupInvite === 'function') {
      await this.preacceptGroupOffer(offer)
      const waitMs = Math.max(0, (offer._222PreacceptAt || Date.now()) + this.voiceChatAcceptDelayMs - Date.now())
      if (waitMs) {
        console.log(`[call vc] attesa ${waitMs}ms tra preaccept e accept chat vocale`)
        await sleep(waitMs)
      }
      console.log('[call vc] accept call-scoped invito gruppo')
      await engine.acceptGroupInvite(String(offer.id))
      console.log('[call vc] accept call-scoped inviato, attacco media')
    }
    return offer.accept(options)
  }

  translateOutgoingCallNode(node) {
    if (node?.tag !== 'call' || !Array.isArray(node.content)) return node
    for (const child of node.content) {
      if (!child?.attrs) continue
      const generated = String(child.attrs['call-id'] || '')
      const alias = generated ? this.callIdAliases.get(generated) : null
      if (alias) {
        child.attrs['call-id'] = alias.existing
        if (child.attrs['call-creator']) child.attrs['call-creator'] = alias.creator
        if (!child.attrs['group-jid'] && alias.groupJid) child.attrs['group-jid'] = alias.groupJid
        continue
      }
      const pending = this.pendingOwnJoin
      if (pending && child.tag === 'offer' && generated && (!child.attrs['group-jid'] || child.attrs['group-jid'] === pending.groupJid)) {
        this.callIdAliases.set(generated, { existing: pending.existing, creator: pending.creator, groupJid: pending.groupJid, ownCreator: child.attrs['call-creator'] || null })
        child.attrs['call-id'] = pending.existing
        child.attrs['call-creator'] = pending.creator
        child.attrs['group-jid'] = pending.groupJid
        child.attrs.lightweight = '1'
        child.attrs.joinable = '1'
        delete child.attrs.type
        child.content = (Array.isArray(child.content) ? child.content : []).filter(item => item?.tag !== 'silence' && item?.tag !== 'video')
        const gi = child.content.findIndex(item => item?.tag === 'group_info' || item?.tag === 'group-info')
        const silence = { tag: 'silence', attrs: { reason: 'vc_wave' } }
        if (gi >= 0) child.content.splice(gi, 0, silence)
        else child.content.push(silence)
        pending.mutated = true
        console.log(`[call vc] join offer propria inviata call-id esistente riusato creator riusato figli=${child.content.map(item => item?.tag).join(',')}`)
      }
    }
    return node
  }

  translateIncomingCallNode(node) {
    if (node?.tag !== 'call' || !Array.isArray(node.content)) return node
    for (const child of node.content) {
      if (!child?.attrs) continue
      for (const [generated, alias] of this.callIdAliases) {
        if (String(child.attrs['call-id'] || '') === alias.existing) {
          child.attrs['call-id'] = generated
          if (alias.ownCreator && child.attrs['call-creator']) child.attrs['call-creator'] = alias.ownCreator
          console.log(`[call vc] stanza ${child.tag} stanza esistente tradotta per motore`)
          break
        }
      }
    }
    return node
  }

  installStanzaTranslation() {
    if (this.stanzaTranslationInstalled) return
    this.stanzaTranslationInstalled = true
    if (typeof this.conn.sendNode === 'function') {
      const originalSendNode = this.conn.sendNode
      this.conn.sendNode = async node => originalSendNode.call(this.conn, this.translateOutgoingCallNode(node))
    }
    if (typeof this.conn.setCallStanzaHandler === 'function') {
      const originalSet = this.conn.setCallStanzaHandler
      this.conn.setCallStanzaHandler = handler => {
        if (!handler) return originalSet.call(this.conn, handler)
        return originalSet.call(this.conn, node => handler(this.translateIncomingCallNode(node)))
      }
    }
  }

  async joinVoiceChatOwnOffer(groupJid, { audioFile, onEnded, timeoutMs = 30000, loop = false, audioLoop, closeOnMediaEnd, parked = false, log = () => {} } = {}) {
    const identity = this.ongoingGroupCall(groupJid)
    if (!identity?.callId || !identity?.creator) return null
    const manager = await this.ready()
    this.installStanzaTranslation()
    if (this.active) throw new Error('Chiamata già attiva')
    const own = new Set([this.conn.user?.id, this.conn.user?.lid].filter(Boolean).map(jid => String(jid).split('@')[0].split(':')[0]))
    let targets = [...new Set((identity.connected || []).map(String))].filter(jid => !own.has(jid.split('@')[0].split(':')[0]))
    if (!targets.length && !own.has(String(identity.creator).split('@')[0].split(':')[0])) targets = [String(identity.creator)]
    if (!targets.length) return null
    log(`join offer propria identità riusata destinatari=${targets.length}`)
    console.log(`[call vc] join offer propria identità riusata destinatari=${targets.length} parcheggio=${parked}`)
    const pending = { groupJid, existing: String(identity.callId), creator: String(identity.creator), mutated: false }
    this.pendingOwnJoin = pending
    let call
    try {
      call = await withTimeout(manager.placeGroupCall(targets, { group: groupJid, video: false }), Math.max(5000, timeoutMs), 'join offer propria', late => Promise.resolve().then(() => late?.hangup?.()).catch(() => {}))
    } finally {
      if (this.pendingOwnJoin === pending) this.pendingOwnJoin = null
    }
    if (!pending.mutated) {
      await Promise.resolve().then(() => call?.hangup?.()).catch(() => {})
      throw new Error('join offer propria: offer non intercettata')
    }
    this.track(call, { mode: parked ? 'vc-park' : 'vc', target: groupJid, video: false, native: true, nativeMode: 'voice_chat_own_offer_join', joinedExisting: true, parked, onEnded })
    if (parked) {
      clearTimeout(this.parkTimer)
      this.parkTimer = setTimeout(() => {
        if (this.active === call && this.activeInfo?.parked) this.stop().catch(err => this.onError(err))
      }, this.voiceChatParkMs)
      this.parkTimer.unref?.()
      console.log('[call vc] parcheggiato con join offer propria')
      try { this.onVoiceChatParked?.({ groupJid, call }) } catch {}
    }
    if (audioFile) this.playAudio(audioFile, { loop: audioLoop ?? loop, closeOnMediaEnd: closeOnMediaEnd ?? !loop })
    await this.waitActive(call, Math.min(20000, Math.max(5000, timeoutMs))).catch(err => log(`join offer propria attesa active ${err?.message || err}`))
    if (call?.status === this.voip.CallStatus.Ended) throw new Error('join offer propria terminata dal server')
    log('join offer propria agganciata')
    return { call, native: true, nativeMode: 'voice_chat_own_offer_join', nativeVerified: true, joinedExisting: true, rosterSeen: true, link: null }
  }

  async ready() {
    if (typeof this.conn.setCallStanzaHandler !== 'function') {
      throw new Error('Socket senza setCallStanzaHandler: serve Baileys 7.2+ con supporto chiamate')
    }
    if (!this.voip) {
      this.voip = await this.loadVoip()
      await import('node-datachannel').catch(() => {})
    }
    if (!this.manager) {
      this.installStanzaTranslation()
      this.manager = this.voip.createCallManager(this.conn)
      this.manager.on('error', err => this.onError(err))
      this.manager.on('incoming', offer => this.handleIncoming(offer).catch(err => this.onError(err)))
      this.manager.on('groupCallNotice', notice => {
        this.lastGroupNotice = notice
        this.onGroupCallNotice?.(notice)
      })
      const forget = callId => { if (callId) this.pendingOffers.delete(String(callId)) }
      this.manager.on('missed', forget)
      this.manager.on('endedElsewhere', forget)
    }
    return this.manager
  }

  get busy() {
    return !!this.active
  }

  async handleIncoming(offer) {
    if (offer?.id) this.pendingOffers.set(String(offer.id), { offer, at: Date.now() })
    if (offer?.isGroup && offer?.groupJid) {
      if (this.voiceChatParkMs) console.log('[call vc] offerta gruppo trattenuta dal motore voip: parcheggio se chat vocale')
      const previous = this.ongoingGroupCalls.get(offer.groupJid)
      this.ongoingGroupCalls.set(offer.groupJid, {
        groupJid: offer.groupJid,
        callId: String(offer.id || previous?.callId || '') || null,
        creator: offer.caller || previous?.creator || null,
        connected: (offer.participants || []).filter(participant => !participant.state || participant.state === 'connected').map(participant => participant.jid),
        connectedCount: (offer.participants || []).filter(participant => !participant.state || participant.state === 'connected').length || previous?.connectedCount || 0,
        silence: previous?.silence || null,
        lightweight: previous?.lightweight || false,
        joinable: previous?.joinable || false,
        isVideo: !!offer.isVideo,
        lastSeen: Date.now()
      })
      this.saveIdentities()
      if (this.voiceChatParkMs && (/^vc_/.test(String(previous?.silence || '')) || previous?.lightweight)) this.preacceptGroupOffer(offer).catch(err => console.log(`[call vc] preaccept anticipato fallito: ${err?.message || err}`))
      this.scheduleVoiceChatPark(offer.groupJid)
    }
    if (Date.now() > this.autoAnswerUntil || this.active) return
    this.pendingOffers.delete(String(offer.id))
    const call = await this.acceptOffer(offer, { video: !!offer.isVideo })
    this.track(call, { mode: 'attendi', from: offer.callerPn || offer.caller, video: !!offer.isVideo, onEnded: this.autoAnswerMedia?.onEnded })
    this.playMedia(this.autoAnswerMedia, { video: !!offer.isVideo, loop: !!this.autoAnswerMedia?.loop })
    await this.onIncomingAnswered?.(offer, call)
  }

  track(call, info = {}) {
    this.active = call
    this.activeInfo = { ...info, startedAt: Date.now() }
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      clearTimeout(this.parkTimer)
      const onEnded = this.active === call ? (this.activeInfo?.onEnded || info.onEnded) : info.onEnded
      if (this.active === call) {
        this.active = null
        this.activeInfo = null
      }
      if (call?.id) this.callIdAliases.delete(String(call.id))
      this.stopPlayers()
      const files = this.cleanupFiles.splice(0)
      try { onEnded?.(files) } catch {}
    }
    this.activeFinish = finish
    call.on('stateChange', (_from, state) => {
      if (state?.status === this.voip.CallStatus.Ended) finish()
    })
    for (const event of ['rosterUpdate', 'participantJoin', 'participantLeave', 'handRaised', 'reaction', 'screenShare', 'waitingRoom', 'videoUpgradeRequest', 'peerVideo']) {
      call.on?.(event, (...args) => {
        try { this.onCallEvent?.({ type: event, args, call, info: this.activeInfo }) } catch (err) { this.onError(err) }
      })
    }
    return call
  }

  stopPlayers() {
    this.mediaGeneration++
    for (const player of this.players) {
      try { player.stop?.() } catch {}
    }
    this.players.clear()
  }

  loopPlayer(player, call, restart) {
    const generation = this.mediaGeneration
    let failures = 0
    let startedAt = Date.now()
    this.players.add(player)
    player.on?.('error', err => this.onError(err))
    player.on?.('stateChange', (_from, state) => {
      if (state?.status !== 'idle') return
      if (generation !== this.mediaGeneration || this.active !== call || call?.status === this.voip?.CallStatus?.Ended) return
      failures = Date.now() - startedAt < 100 ? failures + 1 : 0
      if (failures > 5) {
        this.onError(new Error('Media chiamata non ripartibile in loop'))
        return
      }
      setTimeout(() => {
        if (generation !== this.mediaGeneration || this.active !== call || call?.status === this.voip?.CallStatus?.Ended) return
        try {
          startedAt = Date.now()
          restart()
        } catch (err) {
          this.onError(err)
        }
      }, Math.min(2000, 100 * 2 ** failures)).unref?.()
    })
    return player
  }

  playMedia(media, { video = false, loop = false, audioLoop, videoLoop, closeOnMediaEnd } = {}) {
    if (!this.active || !media) return null
    const close = closeOnMediaEnd ?? !loop
    const audio = media.audioFile ? this.playAudio(media.audioFile, { loop: audioLoop ?? loop, closeOnMediaEnd: close }) : null
    const videoPlayer = video && media.videoFile ? this.playVideo(media.videoFile, { ...(media.videoOptions || {}), loop: videoLoop ?? loop, closeOnMediaEnd: close }) : null
    return { audio, video: videoPlayer }
  }

  watchPlayerEnd(player, call) {
    const generation = this.mediaGeneration
    let started = false
    this.players.add(player)
    player.on?.('error', err => this.onError(err))
    player.on?.('stateChange', (_from, state) => {
      if (state?.status !== 'idle') {
        started = true
        return
      }
      if (!started) return
      if (generation !== this.mediaGeneration || this.active !== call || call?.status === this.voip?.CallStatus?.Ended) return
      this.stop().catch(err => this.onError(err))
    })
    return player
  }

  playAudio(file, { loop = false, closeOnMediaEnd = !loop } = {}) {
    if (!this.active || !file) return null
    const call = this.active
    const player = this.voip.createAudioPlayer()
    call.subscribe(player)
    const start = () => player.play(this.voip.createAudioResource(file))
    if (loop) this.loopPlayer(player, call, start)
    else if (closeOnMediaEnd) this.watchPlayerEnd(player, call)
    else this.players.add(player)
    start()
    return player
  }

  playVideo(file, options = {}) {
    const { loop = false, closeOnMediaEnd = !loop, ...videoOptions } = options || {}
    options = videoOptions
    if (!this.active || !file) return null
    const call = this.active
    const player = this.voip.createVideoPlayer()
    call.subscribe(player)
    const resourceOptions = {
      width: options.width || 1280,
      height: options.height || 720,
      fps: options.fps || 30,
      bitrate: options.bitrate || 4500000,
      keyframeInterval: (options.fps || 30) * 2
    }
    if (options.h264 && this.voip.VideoStreamType?.H264) resourceOptions.inputType = this.voip.VideoStreamType.H264
    const start = () => player.play(this.voip.createVideoResource(file, resourceOptions))
    if (loop) this.loopPlayer(player, call, start)
    else if (closeOnMediaEnd) this.watchPlayerEnd(player, call)
    else this.players.add(player)
    start()
    return player
  }

  async waitActive(call, timeoutMs = 45000) {
    await this.voip.entersState(call, this.voip.CallStatus.Active, timeoutMs)
    return call
  }

  requireActive(method) {
    if (!this.active) throw new Error('Nessuna chiamata attiva')
    if (method && typeof this.active[method] !== 'function') throw new Error(`Chiamata senza ${method}: aggiorna baileys-voip`)
    return this.active
  }

  roster() {
    const call = this.requireActive()
    let groupState = null
    let participants = []
    try { groupState = call.groupState || null } catch {}
    try { participants = Array.isArray(call.participants) ? call.participants : [] } catch {}
    const snapshotParticipants = groupState?.snapshot?.participants || groupState?.participants || []
    return {
      active: true,
      info: this.activeInfo,
      status: call.status || null,
      kind: call.kind || null,
      muted: Boolean(call.muted),
      videoEnabled: Boolean(call.videoEnabled),
      participants,
      roster: snapshotParticipants,
      raisedHands: groupState?.raisedHands || groupState?.snapshot?.raisedHands || [],
      screenShares: groupState?.screenShares || groupState?.snapshot?.screenShares || [],
      waitingRoom: groupState?.waitingRoom || call.waitingRoom || null,
      groupState
    }
  }

  async raiseHand(raised = true) {
    await this.requireActive('raiseHand').raiseHand(Boolean(raised))
    return { raised: Boolean(raised) }
  }

  async wave() {
    await this.raiseHand(true)
    await sleep(1200)
    await this.raiseHand(false)
    return { waved: true }
  }

  react(emoji = '👋') {
    const value = String(emoji ?? '')
    this.requireActive('react').react(value)
    return { emoji: value }
  }

  async setMuted(muted = true) {
    await this.requireActive('setMuted').setMuted(Boolean(muted))
    return { muted: Boolean(muted) }
  }

  async startScreenShare(screenShareId) {
    await this.requireActive('startScreenShare').startScreenShare(screenShareId)
    return { screenShare: true }
  }

  async stopScreenShare() {
    await this.requireActive('stopScreenShare').stopScreenShare()
    return { screenShare: false }
  }

  async invite(jid) {
    if (!jid) throw new Error('invite: JID mancante')
    await this.requireActive('invite').invite(jid)
    return { invited: jid }
  }

  async ring(jid) {
    if (!jid) throw new Error('ring: JID mancante')
    await this.requireActive('ring').ring(jid)
    return { ringing: jid }
  }

  async setApprovalRequired(required = true) {
    await this.requireActive('setApprovalRequired').setApprovalRequired(Boolean(required))
    return { approvalRequired: Boolean(required) }
  }

  async admit(jid) {
    if (!jid) throw new Error('admit: JID mancante')
    await this.requireActive('admit').admit(jid)
    return { admitted: jid }
  }

  async deny(jid) {
    if (!jid) throw new Error('deny: JID mancante')
    await this.requireActive('deny').deny(jid)
    return { denied: jid }
  }

  async acceptVideo(options = {}) {
    await this.requireActive('acceptVideo').acceptVideo(options)
    return { video: true }
  }

  async startVideo(options = {}) {
    await this.requireActive('startVideo').startVideo(options)
    return { video: true }
  }

  async stopVideo() {
    await this.requireActive('stopVideo').stopVideo()
    return { video: false }
  }

  async startDirect(jid, { video = false, fps = 30, audioFile, videoFile, videoOptions, onEnded, loop = false, audioLoop, videoLoop, closeOnMediaEnd } = {}) {
    const manager = await this.ready()
    if (this.active) throw new Error('Chiamata già attiva')
    const call = await manager.place(jid, { video, fps })
    this.track(call, { mode: video ? 'video' : 'voce', target: jid, video, onEnded })
    this.playMedia({ audioFile, videoFile, videoOptions }, { video, loop, audioLoop, videoLoop, closeOnMediaEnd })
    return call
  }

  async startGroupRing(groupJid, { video = false, fps = 30, audioFile, videoFile, videoOptions, onEnded, loop = false, audioLoop, videoLoop, closeOnMediaEnd } = {}) {
    const manager = await this.ready()
    if (this.active) throw new Error('Chiamata già attiva')
    const call = await manager.placeGroupCall(groupJid, { video, fps })
    this.track(call, { mode: 'gruppo', target: groupJid, video, onEnded })
    this.playMedia({ audioFile, videoFile, videoOptions }, { video, loop, audioLoop, videoLoop, closeOnMediaEnd })
    return call
  }

  async cleanupManagerCalls(manager, except = null, timeoutMs = 2500) {
    const calls = manager?.active ? [...manager.active.values()] : []
    const targets = calls.filter(call => call !== except)
    if (!targets.length) return
    await withTimeout(Promise.allSettled(targets.map(call => call.hangup?.())), timeoutMs, 'cleanup chiamate').catch(() => {})
    await sleep(Math.min(600, Math.max(0, timeoutMs - 500)))
  }

  async waitAdmission(call, timeoutMs = 25000) {
    const ended = () => call?.status === this.voip.CallStatus.Ended || call?.state?.status === this.voip.CallStatus.Ended
    if (ended()) throw new Error('call-link ended before admission')
    const deadline = Date.now() + timeoutMs
    let triedAdmit = false
    const admitSelf = async () => {
      if (triedAdmit) return
      triedAdmit = true
      await withTimeout(call.setApprovalRequired?.(false), Math.max(100, Math.min(1500, deadline - Date.now())), 'setApprovalRequired').catch(() => {})
      for (const jid of [this.conn.user?.id, this.conn.user?.lid].filter(Boolean)) {
        await withTimeout(call.admit?.(jid), Math.max(100, Math.min(1500, deadline - Date.now())), 'admit').catch(() => {})
      }
    }
    while (Date.now() < deadline) {
      const status = call?.status || call?.state?.status
      if (status === this.voip.CallStatus.Active) return call
      if (status === this.voip.CallStatus.Ended) throw new Error('call-link ended before admission')
      if (status === this.voip.CallStatus.Waiting) await admitSelf()
      await sleep(250)
    }
    if (ended()) throw new Error('call-link ended before admission')
    throw new Error('call-link admission timeout')
  }

  async joinLinkRobust(manager, link, { video = false, fps = 30, deadline = Date.now() + 15000, log = () => {} } = {}) {
    const parts = linkParts(link, video ? 'video' : 'audio')
    const remaining = () => deadline - Date.now()
    log('preview link')
    await withTimeout(manager.previewCallLink?.(parts.url, parts.media), Math.min(2500, Math.max(1, remaining())), 'preview call-link').catch(() => null)
    const forms = [parts.token, parts.url]
    let lastError = null
    for (let i = 0; i < forms.length; i++) {
      if (remaining() <= 1000) break
      try {
        log(`join link forma ${i + 1}/${forms.length}`)
        const joinMs = Math.min(7000, remaining() - 500)
        const call = await withTimeout(manager.joinCallLink(forms[i], { media: parts.media, video, fps }), joinMs, 'join call-link', late => Promise.resolve().then(() => late?.hangup?.()).catch(() => {}))
        log('attesa admission')
        return await this.waitAdmission(call, Math.max(500, remaining() - 300))
      } catch (err) {
        lastError = err
        log(`join fallito: ${err?.message || err}`)
        await this.cleanupManagerCalls(manager, null, Math.min(2000, Math.max(300, remaining() - 500)))
        if (!admissionError(err) || i === forms.length - 1 || remaining() <= 2500) throw err
        await sleep(Math.min(700, Math.max(0, remaining() - 2000)))
      }
    }
    throw lastError || new Error('Join call-link in timeout')
  }

  async joinExistingGroupCall(groupJid, { audioFile, onEnded, timeoutMs = 30000, waitOfferMs = 3000, loop = false, audioLoop, closeOnMediaEnd, log = () => {} } = {}) {
    const parked = this.parkedVoiceChat(groupJid)
    if (parked) {
      clearTimeout(this.parkTimer)
      this.activeInfo = { ...this.activeInfo, mode: 'vc', nativeMode: 'voice_chat_park_claim', parked: false, onEnded }
      log('chat vocale esistente già agganciata, avvio musica')
      if (audioFile) this.playAudio(audioFile, { loop: audioLoop ?? loop, closeOnMediaEnd: closeOnMediaEnd ?? !loop })
      return { call: parked.call, native: true, nativeMode: 'voice_chat_park_claim', nativeVerified: true, joinedExisting: true, rosterSeen: true, link: null }
    }
    const manager = await this.ready()
    if (this.active) throw new Error('Chiamata già attiva')
    if (!this.pendingGroupOffer(groupJid) && !this.ongoingGroupCall(groupJid)) {
      await this.discoverVoiceChat(groupJid, Math.max(0, waitOfferMs)).catch(() => null)
    }
    let offer = this.pendingGroupOffer(groupJid)
    const deadline = Date.now() + Math.max(0, waitOfferMs)
    while (!offer && this.ongoingGroupCall(groupJid) && Date.now() < deadline) {
      await sleep(250)
      offer = this.pendingGroupOffer(groupJid)
    }
    if (!offer) {
      const ringing = manager.ringing ? [...manager.ringing.values()].filter(item => item?.isGroup && item?.groupJid === groupJid) : []
      offer = ringing.at(-1) || null
      if (offer?.id) this.pendingOffers.set(String(offer.id), { offer, at: Date.now() })
    }
    if (!offer) {
      const own = await this.joinVoiceChatOwnOffer(groupJid, { audioFile, onEnded, timeoutMs, loop, audioLoop, closeOnMediaEnd, log }).catch(err => {
        log(`join offer propria fallita: ${err?.message || err}`)
        return null
      })
      return own
    }
    log(`ingresso chiamata gruppo già in corso partecipanti=${offer.participants?.length || this.ongoingGroupCall(groupJid)?.connectedCount || 0}`)
    this.pendingOffers.delete(String(offer.id))
    let call
    try {
      call = await withTimeout(this.acceptOffer(offer, { video: false }), Math.max(5000, timeoutMs), 'ingresso chiamata gruppo in corso', late => Promise.resolve().then(() => late?.hangup?.()).catch(() => {}))
    } catch (err) {
      if (!/ended|terminate/i.test(String(err?.message || err))) throw err
      log(`accept offerta fallito: ${err?.message || err}, provo join offer propria`)
      const own = await this.joinVoiceChatOwnOffer(groupJid, { audioFile, onEnded, timeoutMs, loop, audioLoop, closeOnMediaEnd, log }).catch(joinErr => {
        log(`join offer propria fallita: ${joinErr?.message || joinErr}`)
        return null
      })
      if (own) return own
      throw err
    }
    this.track(call, { mode: 'vc', target: groupJid, video: false, native: true, nativeMode: 'join_existing', joinedExisting: true, onEnded })
    if (audioFile) this.playAudio(audioFile, { loop: audioLoop ?? loop, closeOnMediaEnd: closeOnMediaEnd ?? !loop })
    await this.waitActive(call, Math.min(25000, Math.max(5000, timeoutMs))).catch(err => log(`ingresso in corso: attesa active ${err?.message || err}`))
    if (call?.status === this.voip.CallStatus.Ended) throw new Error('chiamata gruppo in corso terminata durante ingresso')
    return { call, native: true, nativeMode: 'join_existing', nativeVerified: true, joinedExisting: true, rosterSeen: true, link: null }
  }

  async startVoiceChat(groupJid, { audioFile, onEnded, timeoutMs = 45000, onPhase, requesterJid, participantJids, loop = false, audioLoop, closeOnMediaEnd } = {}) {
    const started = Date.now()
    const totalMs = Math.max(5000, Math.min(45000, timeoutMs || 45000))
    const deadline = started + totalMs
    const fallbackReserveMs = 6000
    const log = phase => {
      const line = `[call vc] ${phase} (+${Date.now() - started}ms)`
      console.log(line)
      try { onPhase?.(phase, Date.now() - started) } catch {}
    }
    const remaining = () => deadline - Date.now()
    const bare = jid => String(jid || '').split('@')[0].split(':')[0]
    const sanitized = (node, depth = 0) => {
      if (!node || typeof node !== 'object' || depth > 4) return null
      const safeAttrs = {}
      for (const [key, value] of Object.entries(node.attrs || {})) {
        if (['reason', 'type', 'joinable', 'lightweight', 'video', 'v'].includes(key)) safeAttrs[key] = String(value).slice(0, 32)
        else safeAttrs[key] = '<redacted>'
      }
      const children = Array.isArray(node.content) ? node.content : []
      return {
        tag: String(node.tag || '?'),
        attrs: safeAttrs,
        children: children.slice(0, 40).map(child => sanitized(child, depth + 1)).filter(Boolean),
        childCount: children.length,
        destinationCount: children.filter(child => child?.tag === 'destination').reduce((sum, child) => sum + (Array.isArray(child.content) ? child.content.filter(item => item?.tag === 'to').length : 0), 0)
      }
    }
    log('avvio')
    const manager = await withTimeout(this.ready(), Math.min(8000, remaining() - fallbackReserveMs), 'ready voip')
    if (this.active) throw new Error('Chiamata già attiva')
    try {
      if (!this.parkedVoiceChat(groupJid) && !this.ongoingGroupCall(groupJid) && !this.pendingGroupOffer(groupJid)) {
        await this.discoverVoiceChat(groupJid, 3500).catch(err => log(`scoperta chat vocale fallita: ${err?.message || err}`))
      }
      const joined = await this.joinExistingGroupCall(groupJid, { audioFile, onEnded, loop, audioLoop, closeOnMediaEnd, timeoutMs: Math.min(30000, remaining() - fallbackReserveMs), waitOfferMs: this.ongoingGroupCall(groupJid) ? 3000 : 0, log })
      if (joined) {
        log('entrato in chiamata gruppo già in corso')
        return joined
      }
      if (this.ongoingGroupCall(groupJid)) log('chiamata gruppo in corso rilevata senza offer trattenuta: provo avvio nativo')
    } catch (err) {
      log(`ingresso chiamata in corso fallito: ${err?.message || err}`)
      await this.cleanupManagerCalls(manager, null, 1200).catch(() => {})
      if (this.active) throw err
    }
    let nativeError = null
    let existingVoiceChat = false
    const ownUsers = new Set([this.conn.user?.id, this.conn.user?.lid].filter(Boolean).map(bare))
    let participants = []
    if (Array.isArray(participantJids) && participantJids.length) {
      participants = participantJids.map(jid => ({ id: jid }))
    } else if (typeof this.conn.groupMetadata === 'function') {
      try {
        const metadata = await withTimeout(this.conn.groupMetadata(groupJid), Math.min(4000, Math.max(500, remaining() - fallbackReserveMs - 8000)), 'groupMetadata vc')
        participants = Array.isArray(metadata?.participants) ? metadata.participants : []
      } catch (err) {
        log(`metadata gruppo non disponibile: ${err?.message || err}`)
      }
    }
    const forms = participant => [participant?.lid, participant?.id, participant?.jid, participant?.phoneNumber, participant?.pn].filter(Boolean).map(String)
    const isOwn = participant => forms(participant).some(jid => ownUsers.has(bare(jid)))
    const others = participants.filter(participant => !isOwn(participant))
    const pick = keys => [...new Set(others.map(participant => keys.map(key => participant?.[key]).find(Boolean)).filter(Boolean).map(String))]
    const lidTargets = pick(['lid', 'id', 'jid', 'phoneNumber', 'pn'])
    const pnTargets = pick(['phoneNumber', 'pn', 'jid', 'id', 'lid'])
    if (requesterJid && !lidTargets.length && !ownUsers.has(bare(requesterJid))) lidTargets.push(String(requesterJid))
    log(`partecipanti gruppo=${participants.length} destinatari=${lidTargets.length}`)
    const vcTargets = lidTargets.length ? lidTargets : groupJid
    const attempts = [
      { name: 'joinable-solo-silence-prima-group-info', targets: vcTargets, silenceAt: 'before-group-info', reason: 'vc_init', attrs: { joinable: '1' } },
      { name: 'lightweight-solo-silence-prima-group-info', targets: vcTargets, silenceAt: 'before-group-info', reason: 'vc_init', attrs: { lightweight: '1' } },
      { name: 'joinable-lightweight-silence-prima-group-info', targets: vcTargets, silenceAt: 'before-group-info', reason: 'vc_init', attrs: { joinable: '1', lightweight: '1' } },
      { name: 'vc-wave-dopo-destination-joinable-solo', targets: vcTargets, silenceAt: 'after-destination', reason: 'vc_wave', attrs: { joinable: '1' } },
      { name: 'group-info-vuoto-joinable-solo', targets: vcTargets, silenceAt: 'before-group-info', reason: 'vc_init', attrs: { joinable: '1' }, emptyGroupInfo: true }
    ]
    if (typeof this.conn.sendNode === 'function') {
      for (const attempt of attempts) {
        if (remaining() <= fallbackReserveMs + 5000) break
        const originalSendNode = this.conn.sendNode
        let mutated = false
        const vcSendNode = async node => {
          try {
            const offer = node?.tag === 'call' && Array.isArray(node.content)
              ? node.content.find(child => child?.tag === 'offer' && (!child.attrs?.['group-jid'] || child.attrs['group-jid'] === groupJid))
              : null
            if (offer && !mutated) {
              offer.attrs = { ...(offer.attrs || {}) }
              delete offer.attrs.joinable
              delete offer.attrs.lightweight
              Object.assign(offer.attrs, attempt.attrs)
              if (!offer.attrs['group-jid']) offer.attrs['group-jid'] = groupJid
              offer.content = Array.isArray(offer.content) ? offer.content : []
              offer.content = offer.content.filter(child => child?.tag !== 'silence' && child?.tag !== 'video')
              delete offer.attrs.type
              const groupInfoIndex = () => offer.content.findIndex(child => child?.tag === 'group_info' || child?.tag === 'group-info')
              if (attempt.emptyGroupInfo) {
                const gi = groupInfoIndex()
                if (gi >= 0) offer.content[gi] = { tag: offer.content[gi].tag, attrs: {} }
                else {
                  const di = offer.content.findIndex(child => child?.tag === 'destination')
                  offer.content.splice(di >= 0 ? di : offer.content.length, 0, { tag: 'group_info', attrs: {} })
                }
              }
              const silence = { tag: 'silence', attrs: { reason: attempt.reason || 'vc_init' } }
              const destinationIndex = offer.content.findIndex(child => child?.tag === 'destination')
              const giIndex = groupInfoIndex()
              if (attempt.silenceAt === 'before-group-info' && giIndex >= 0) offer.content.splice(giIndex, 0, silence)
              else if (attempt.silenceAt === 'after-destination' && destinationIndex >= 0) offer.content.splice(destinationIndex + 1, 0, silence)
              else if (destinationIndex >= 0) offer.content.splice(destinationIndex, 0, silence)
              else offer.content.push(silence)
              mutated = true
              log(`offer ${attempt.name} figli=${offer.content.map(child => child?.tag).join(',')} attrs=${JSON.stringify(attempt.attrs)} reason=${silence.attrs.reason}`)
            }
          } catch (err) {
            log(`mutazione offer fallita: ${err?.message || err}`)
          }
          return originalSendNode.call(this.conn, node)
        }
        let call = null
        try {
          this.conn.sendNode = vcSendNode
          log(`tentativo nativo vc_init ${attempt.name} destinatari=${Array.isArray(attempt.targets) ? attempt.targets.length : 'group-jid'}`)
          const nativeDeadline = Math.min(deadline - fallbackReserveMs, Date.now() + 4000)
          const options = Array.isArray(attempt.targets) ? { group: groupJid, video: false } : { video: false }
          call = await withTimeout(manager.placeGroupCall(attempt.targets, options), Math.min(2500, Math.max(500, nativeDeadline - Date.now() - 1200)), 'placeGroupCall vc_init', late => Promise.resolve().then(() => late?.hangup?.()).catch(() => {}))
          if (!mutated) throw new Error('offer vc_init non intercettata')
          let rosterSeen = false
          let bannerSeen = false
          let verified = false
          let lastFlags = 'nessun-roster'
          let normalSince = 0
          while (Date.now() < nativeDeadline) {
            const status = call?.status || call?.state?.status
            const snapshot = call?.groupState?.snapshot
            const roster = snapshot?.participants || []
            if (snapshot) rosterSeen = true
            if (snapshot && (snapshot.joinable === true || snapshot.isJoinableCall === true || roster.some(participant => participant.state === 'connected'))) bannerSeen = true
            const flags = {
              joinable: snapshot?.joinable ?? snapshot?.isJoinableCall ?? null,
              lightweight: snapshot?.lightweight ?? snapshot?.isLightweight ?? null,
              audioChat: snapshot?.isAudioChat ?? snapshot?.audioChat ?? snapshot?.voiceChat ?? snapshot?.isVoiceChat ?? null,
              silence: snapshot?.silenceReason ?? snapshot?.silence?.reason ?? null,
              stati: [...new Set(roster.map(participant => String(participant.state || '?')))].join('|') || '-'
            }
            lastFlags = JSON.stringify(flags)
            const ringing = roster.some(participant => /ring|incoming/i.test(String(participant.state || '')))
            if (status === this.voip.CallStatus.Ringing || ringing) {
              await Promise.resolve().then(() => call.hangup?.()).catch(() => {})
              const err = new Error(`silence ignorato: partecipanti in squillo flags=${lastFlags}`)
              err.noNativeRetry = true
              throw err
            }
            if (status === this.voip.CallStatus.Ended) throw new Error(`voice chat terminata dal server${call?.endReason ? `: ${call.endReason}` : ''} flags=${lastFlags}`)
            const vcFlag = flags.audioChat === true || flags.lightweight === true || flags.lightweight === 1 || flags.lightweight === '1' || /^vc_/.test(String(flags.silence || ''))
            if (vcFlag && (status === this.voip.CallStatus.Active || snapshot?.joinable || roster.length)) {
              verified = true
              break
            }
            const normalBanner = snapshot && flags.joinable === true && roster.some(participant => participant.state === 'connected')
            if (normalBanner) {
              if (!normalSince) normalSince = Date.now()
              else if (Date.now() - normalSince >= 1200) break
            } else normalSince = 0
            await sleep(200)
          }
          if (call?.status === this.voip.CallStatus.Ended) throw new Error('voice chat terminata dal server')
          const lightweightBanner = attempt.name.startsWith('lightweight-solo') && bannerSeen && call?.status !== this.voip.CallStatus.Ended
          if (!verified && lightweightBanner) log(`chat vocale lightweight accettata senza flag roster flags=${lastFlags} stato=${call?.status || 'sconosciuto'}`)
          if (!verified && !lightweightBanner) {
            await Promise.resolve().then(() => call?.hangup?.()).catch(() => {})
            throw new Error(`banner normale o vc non verificata, chiusa flags=${lastFlags} stato=${call?.status || 'sconosciuto'}`)
          }
          this.track(call, { mode: 'vc', target: groupJid, video: false, native: true, nativeMode: 'vc_init', nativeAttempt: attempt.name, onEnded })
          if (audioFile) { log('musica chat vocale avvio'); this.playAudio(audioFile, { loop: audioLoop ?? loop, closeOnMediaEnd: closeOnMediaEnd ?? !loop }) }
          log(`chat vocale vc_init creata tentativo=${attempt.name} roster=${rosterSeen} verificata=${verified} stato=${call?.status || 'sconosciuto'}`)
          return { call, native: true, nativeMode: 'vc_init', nativeAttempt: attempt.name, nativeVerified: verified, rosterSeen, link: null }
        } catch (err) {
          nativeError = err
          if (/\b411\b/.test(String(err?.message || err))) existingVoiceChat = true
          log(`nativo vc_init ${attempt.name} fallito: ${err?.message || err}`)
          await Promise.resolve().then(() => call?.hangup?.()).catch(() => {})
          await this.cleanupManagerCalls(manager, null, Math.min(700, Math.max(200, remaining() - fallbackReserveMs - 1000)))
          if (err?.noNativeRetry || existingVoiceChat) break
        } finally {
          if (this.conn.sendNode === vcSendNode) this.conn.sendNode = originalSendNode
        }
      }
    } else {
      nativeError = new Error('sendNode non disponibile per offer vc_init')
      log(`nativo saltato: ${nativeError.message}`)
    }
    if (existingVoiceChat) {
      log('chat vocale esistente rilevata da rifiuto 411: niente fallback link')
      return { call: null, native: false, link: null, linkOnly: false, existingVoiceChat: true, nativeError, joinError: null }
    }
    let joinError = null
    for (let attempt = 0; attempt < 2; attempt++) {
      if (remaining() <= fallbackReserveMs + 3000) break
      let link = null
      try {
        log(`creazione link tentativo ${attempt + 1}/2`)
        link = await withTimeout(this.createLink('audio'), Math.min(5000, remaining() - fallbackReserveMs - 2000), 'createCallLink')
        const joinDeadline = Math.min(deadline - fallbackReserveMs, Date.now() + 13000)
        const call = await this.joinLinkRobust(manager, link, { video: false, deadline: joinDeadline, log })
        this.track(call, { mode: 'vc', target: groupJid, video: false, native: false, link, onEnded })
        if (audioFile) this.playAudio(audioFile, { loop: audioLoop ?? loop, closeOnMediaEnd: closeOnMediaEnd ?? !loop })
        log('chat vocale tramite link attiva')
        return { call, native: false, link, nativeError }
      } catch (err) {
        joinError = err
        log(`link tentativo ${attempt + 1} fallito: ${err?.message || err}`)
        await this.cleanupManagerCalls(manager, null, Math.min(1800, Math.max(300, remaining() - fallbackReserveMs - 500)))
        if (attempt === 0 && remaining() > fallbackReserveMs + 8000) await sleep(700)
      }
    }
    log('fallback link finale')
    const link = await withTimeout(this.createLink('audio'), Math.max(1000, remaining() - 500), 'createCallLink fallback').catch(err => {
      log(`fallback link fallito: ${err?.message || err}`)
      return null
    })
    if (link) {
      log('fallback link pronto')
      return { call: null, native: false, link, linkOnly: true, nativeError, joinError }
    }
    throw joinError || nativeError || new Error('Chat vocale non avviata entro 45 secondi')
  }
  async createLink(media = 'audio') {
    const manager = await this.ready()
    if (typeof manager.createCallLink === 'function') return linkParts(await manager.createCallLink(media), media)
    if (typeof this.conn.createCallLink === 'function') {
      const token = await this.conn.createCallLink(media)
      return linkParts({ token, media }, media)
    }
    throw new Error('createCallLink non disponibile')
  }

  async previewLink(link, media) {
    const manager = await this.ready()
    const parts = linkParts(link, media || 'audio')
    if (typeof manager.previewCallLink !== 'function') return null
    return manager.previewCallLink(parts.url, parts.media)
  }

  async joinLink(link, { video = false, fps = 30, audioFile, videoFile, videoOptions, onEnded, loop = false, audioLoop, videoLoop, closeOnMediaEnd } = {}) {
    const manager = await this.ready()
    if (this.active) throw new Error('Chiamata già attiva')
    const call = await this.joinLinkRobust(manager, link, { video, fps })
    this.track(call, { mode: 'link', target: linkParts(link, video ? 'video' : 'audio').url, video, onEnded })
    this.playMedia({ audioFile, videoFile, videoOptions }, { video, loop, audioLoop, videoLoop, closeOnMediaEnd })
    return call
  }

  async autoAnswer(minutes = 5, media = null) {
    await this.ready()
    this.autoAnswerUntil = Date.now() + Math.max(1, minutes) * 60000
    this.autoAnswerMedia = media
    return this.autoAnswerUntil
  }

  cancelAutoAnswer() {
    const media = this.autoAnswerMedia
    this.autoAnswerUntil = 0
    this.autoAnswerMedia = null
    if (!this.active) try { media?.onEnded?.() } catch {}
  }

  async stop() {
    clearTimeout(this.parkTimer)
    clearTimeout(this.parkAttemptTimer)
    this.cancelAutoAnswer()
    if (!this.active) {
      this.stopPlayers()
      return false
    }
    const call = this.active
    const finish = this.activeFinish
    this.active = null
    this.activeInfo = null
    this.stopPlayers()
    await call.hangup().catch(() => {})
    finish?.()
    return true
  }
}

export async function startCall222(conn, options = {}) {
  const suite = getCallSuite(conn, options)
  if (options.mode === 'gruppo') return suite.startGroupRing(options.target, options)
  if (options.mode === 'vc') return suite.startVoiceChat(options.target, options)
  if (options.mode === 'join' || options.mode === 'vc-join') return suite.joinExistingGroupCall(options.target, options)
  if (options.mode === 'link') return suite.joinLink(options.target, options)
  return suite.startDirect(options.target, options)
}
