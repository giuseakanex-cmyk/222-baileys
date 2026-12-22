const suites = new WeakMap()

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

  async startVoiceChat(groupJid, { audioFile, onEnded } = {}) {
    const manager = await this.ready()
    if (this.active) throw new Error('Chiamata già attiva')
    try {
      const call = await manager.placeGroupCall([], { group: groupJid, video: false })
      this.track(call, { mode: 'vc', target: groupJid, video: false, native: true, onEnded })
      if (audioFile) this.playAudio(audioFile)
      return { call, native: true, link: null }
    } catch (nativeError) {
      const link = await manager.createCallLink('audio')
      const call = await manager.joinCallLink(link.url || link.token, { video: false })
      this.track(call, { mode: 'vc', target: groupJid, video: false, native: false, link, onEnded })
      if (audioFile) this.playAudio(audioFile)
      return { call, native: false, link, nativeError }
    }
  }

  async createLink(media = 'audio') {
    const manager = await this.ready()
    if (typeof manager.createCallLink === 'function') return manager.createCallLink(media)
    if (typeof this.conn.createCallLink === 'function') {
      const token = await this.conn.createCallLink(media)
      const segment = media === 'video' ? 'video' : 'voice'
      return { token, media, url: `https://call.whatsapp.com/${segment}/${token}` }
    }
    throw new Error('createCallLink non disponibile')
  }

  async joinLink(link, { video = false, fps = 30, audioFile, videoFile, videoOptions, onEnded } = {}) {
    const manager = await this.ready()
    if (this.active) throw new Error('Chiamata già attiva')
    const call = await manager.joinCallLink(link, { video, fps })
    this.track(call, { mode: 'link', target: link, video, onEnded })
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
