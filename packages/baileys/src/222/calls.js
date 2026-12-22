const suites = new WeakMap()
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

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
  } else if (options.loadVoip) suite.loadVoip = options.loadVoip
  return suite
}

export class CallSuite222 {
  constructor(conn, { loadVoip, onIncomingAnswered, onError } = {}) {
    this.conn = conn
    this.loadVoip = loadVoip || (() => import('baileys-voip'))
    this.onIncomingAnswered = onIncomingAnswered
    this.onError = onError || (err => console.error('[222 calls]', err?.message || err))
    this.voip = null
    this.manager = null
    this.active = null
    this.activeInfo = null
    this.autoAnswerUntil = 0
    this.autoAnswerMedia = null
    this.cleanupFiles = []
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
      this.manager = this.voip.createCallManager(this.conn)
      this.manager.on('error', err => this.onError(err))
      this.manager.on('incoming', offer => this.handleIncoming(offer).catch(err => this.onError(err)))
      this.manager.on('groupCallNotice', notice => {
        this.lastGroupNotice = notice
        this.onGroupCallNotice?.(notice)
      })
    }
    return this.manager
  }

  get busy() {
    return !!this.active
  }

  async handleIncoming(offer) {
    if (Date.now() > this.autoAnswerUntil || this.active) return
    const call = await offer.accept({ video: !!offer.isVideo })
    this.track(call, { mode: 'attendi', from: offer.callerPn || offer.caller, video: !!offer.isVideo })
    if (this.autoAnswerMedia?.audioFile) this.playAudio(this.autoAnswerMedia.audioFile)
    if (this.autoAnswerMedia?.videoFile) this.playVideo(this.autoAnswerMedia.videoFile, this.autoAnswerMedia.videoOptions)
    await this.onIncomingAnswered?.(offer, call)
  }

  track(call, info = {}) {
    this.active = call
    this.activeInfo = { ...info, startedAt: Date.now() }
    call.on('stateChange', (_from, state) => {
      if (state?.status === this.voip.CallStatus.Ended && this.active === call) {
        this.active = null
        this.activeInfo = null
        const files = this.cleanupFiles.splice(0)
        if (info.onEnded) info.onEnded(files)
      }
    })
    return call
  }

  playAudio(file) {
    if (!this.active || !file) return null
    const player = this.voip.createAudioPlayer()
    this.active.subscribe(player)
    player.play(this.voip.createAudioResource(file))
    return player
  }

  playVideo(file, options = {}) {
    if (!this.active || !file) return null
    const player = this.voip.createVideoPlayer()
    this.active.subscribe(player)
    const resourceOptions = {
      width: options.width || 1280,
      height: options.height || 720,
      fps: options.fps || 30,
      bitrate: options.bitrate || 4500000,
      keyframeInterval: (options.fps || 30) * 2
    }
    if (options.h264 && this.voip.VideoStreamType?.H264) resourceOptions.inputType = this.voip.VideoStreamType.H264
    player.play(this.voip.createVideoResource(file, resourceOptions))
    return player
  }

  async waitActive(call, timeoutMs = 45000) {
    await this.voip.entersState(call, this.voip.CallStatus.Active, timeoutMs)
    return call
  }

  async startDirect(jid, { video = false, fps = 30, audioFile, videoFile, videoOptions, onEnded } = {}) {
    const manager = await this.ready()
    if (this.active) throw new Error('Chiamata già attiva')
    const call = await manager.place(jid, { video, fps })
    this.track(call, { mode: video ? 'video' : 'voce', target: jid, video, onEnded })
    if (audioFile) this.playAudio(audioFile)
    if (video && videoFile) this.playVideo(videoFile, videoOptions)
    return call
  }

  async startGroupRing(groupJid, { video = false, fps = 30, audioFile, videoFile, videoOptions, onEnded } = {}) {
    const manager = await this.ready()
    if (this.active) throw new Error('Chiamata già attiva')
    const call = await manager.placeGroupCall(groupJid, { video, fps })
    this.track(call, { mode: 'gruppo', target: groupJid, video, onEnded })
    if (audioFile) this.playAudio(audioFile)
    if (video && videoFile) this.playVideo(videoFile, videoOptions)
    return call
  }

  async cleanupManagerCalls(manager, except = null) {
    const calls = manager?.active ? [...manager.active.values()] : []
    await Promise.allSettled(calls.filter(call => call !== except).map(call => call.hangup?.()))
    if (calls.length) await sleep(1200)
  }

  async waitAdmission(call, timeoutMs = 25000) {
    const ended = () => call?.status === this.voip.CallStatus.Ended || call?.state?.status === this.voip.CallStatus.Ended
    if (ended()) throw new Error('call-link ended before admission')
    let triedAdmit = false
    const admitSelf = async () => {
      if (triedAdmit) return
      triedAdmit = true
      await call.setApprovalRequired?.(false).catch(() => {})
      for (const jid of [this.conn.user?.id, this.conn.user?.lid].filter(Boolean)) {
        await call.admit?.(jid).catch(() => {})
      }
    }
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const status = call?.status || call?.state?.status
      if (status === this.voip.CallStatus.Active) return call
      if (status === this.voip.CallStatus.Ended) throw new Error('call-link ended before admission')
      if (status === this.voip.CallStatus.Waiting) await admitSelf()
      await sleep(250)
    }
    if (ended()) throw new Error('call-link ended before admission')
    return call
  }

  async joinLinkRobust(manager, link, { video = false, fps = 30 } = {}) {
    const parts = linkParts(link, video ? 'video' : 'audio')
    await manager.previewCallLink?.(parts.url, parts.media).catch(() => null)
    const forms = [parts.token, parts.url]
    let lastError = null
    for (let i = 0; i < forms.length; i++) {
      try {
        const call = await manager.joinCallLink(forms[i], { media: parts.media, video, fps })
        return await this.waitAdmission(call)
      } catch (err) {
        lastError = err
        await this.cleanupManagerCalls(manager)
        if (!admissionError(err) || i === forms.length - 1) throw err
        await sleep(1500)
        await manager.previewCallLink?.(parts.url, parts.media).catch(() => null)
      }
    }
    throw lastError
  }

  async startVoiceChat(groupJid, { audioFile, onEnded } = {}) {
    const manager = await this.ready()
    if (this.active) throw new Error('Chiamata già attiva')
    let nativeError = null
    try {
      let timedOut = false
      const placing = manager.placeGroupCall([], { group: groupJid, video: false })
      placing.then(call => { if (timedOut) call.hangup?.().catch(() => {}) }).catch(() => {})
      const call = await Promise.race([
        placing,
        sleep(15000).then(() => { timedOut = true; throw new Error('Avvio chat vocale nativa in timeout') })
      ])
      await this.waitAdmission(call, 20000)
      this.track(call, { mode: 'vc', target: groupJid, video: false, native: true, onEnded })
      if (audioFile) this.playAudio(audioFile)
      return { call, native: true, link: null }
    } catch (err) {
      nativeError = err
      await this.cleanupManagerCalls(manager)
    }
    let joinError = null
    for (let attempt = 0; attempt < 3; attempt++) {
      let link = null
      try {
        link = await this.createLink('audio')
        const call = await this.joinLinkRobust(manager, link, { video: false })
        this.track(call, { mode: 'vc', target: groupJid, video: false, native: false, link, onEnded })
        if (audioFile) this.playAudio(audioFile)
        return { call, native: false, link, nativeError }
      } catch (err) {
        joinError = err
        await this.cleanupManagerCalls(manager)
        if (attempt < 2) await sleep(2000 * (attempt + 1))
      }
    }
    const link = await this.createLink('audio').catch(() => null)
    if (link) return { call: null, native: false, link, linkOnly: true, nativeError, joinError }
    throw joinError || nativeError || new Error('Chat vocale non avviata')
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

  async joinLink(link, { video = false, fps = 30, audioFile, videoFile, videoOptions, onEnded } = {}) {
    const manager = await this.ready()
    if (this.active) throw new Error('Chiamata già attiva')
    const call = await this.joinLinkRobust(manager, link, { video, fps })
    this.track(call, { mode: 'link', target: linkParts(link, video ? 'video' : 'audio').url, video, onEnded })
    if (audioFile) this.playAudio(audioFile)
    if (video && videoFile) this.playVideo(videoFile, videoOptions)
    return call
  }

  async autoAnswer(minutes = 5, media = null) {
    await this.ready()
    this.autoAnswerUntil = Date.now() + Math.max(1, minutes) * 60000
    this.autoAnswerMedia = media
    return this.autoAnswerUntil
  }

  cancelAutoAnswer() {
    this.autoAnswerUntil = 0
    this.autoAnswerMedia = null
  }

  async stop() {
    this.cancelAutoAnswer()
    if (!this.active) return false
    const call = this.active
    this.active = null
    this.activeInfo = null
    await call.hangup().catch(() => {})
    return true
  }
}

export async function startCall222(conn, options = {}) {
  const suite = getCallSuite(conn, options)
  if (options.mode === 'gruppo') return suite.startGroupRing(options.target, options)
  if (options.mode === 'vc') return suite.startVoiceChat(options.target, options)
  if (options.mode === 'link') return suite.joinLink(options.target, options)
  return suite.startDirect(options.target, options)
}
