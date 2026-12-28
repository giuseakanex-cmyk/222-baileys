import test from 'node:test'
import assert from 'node:assert/strict'
import { LidPnMap, isLid, mentionText, mentionsFromText, normalizeJid } from '../packages/baileys/src/extensions/jid.js'
import { RateLimiter, backoffDelay, disconnectAction } from '../packages/baileys/src/extensions/queue.js'
import { adReplyContext, clip, linkPreviewContext, newsletterContext, parseInteractiveReply, unwrapMessage } from '../packages/baileys/src/extensions/helpers.js'

test('jid e mappa LID/PN', () => {
  assert.equal(normalizeJid('393331234567:4@s.whatsapp.net'), '393331234567@s.whatsapp.net')
  assert.equal(isLid('123456789@lid'), true)
  const map = new LidPnMap()
  map.learnFromParticipants([{ id: '123456789@lid', phoneNumber: '393331234567@s.whatsapp.net' }])
  assert.equal(map.toPn('123456789@lid'), '393331234567@s.whatsapp.net')
  assert.equal(map.sameUser('123456789@lid', '393331234567@s.whatsapp.net'), true)
  assert.deepEqual(mentionsFromText('ciao @393331234567', map), ['123456789@lid'])
})
test('queue anti-ban e backoff', async () => {
  const limiter = new RateLimiter({ maxPerMinute: 600, minDelayMs: 1, burst: 2 })
  const order = []
  await Promise.all([limiter.run(async () => order.push(1)), limiter.run(async () => order.push(2))])
  assert.deepEqual(order, [1, 2])
  assert.equal(backoffDelay(0, { baseMs: 5000, jitter: false }), 5000)
  assert.equal(backoffDelay(10, { baseMs: 5000, maxMs: 300000, jitter: false }), 300000)
  assert.equal(disconnectAction(401), 'logout')
  assert.equal(disconnectAction(403), 'banned-wait')
  assert.equal(disconnectAction(402), 'banned-wait')
  assert.equal(disconnectAction(406), 'banned-wait')
  assert.throws(() => new RateLimiter({ maxPerMinute: 0 }))
  assert.equal(mentionText('123456789@lid'), '@utente')
})
test('contesti newsletter adReply link preview', () => {
  assert.equal(newsletterContext('123@newsletter', 'Canale').forwardedNewsletterMessageInfo.newsletterName, 'Canale')
  assert.equal(adReplyContext({ title: 'T', url: 'https://example.com' }).sourceUrl, 'https://example.com')
  assert.equal(linkPreviewContext({ url: 'https://example.com', title: 'T' }).previewType, 0)
  assert.equal(clip('testo molto lungo da tagliare', 10).length <= 10, true)
})
test('parse risposte interattive', () => {
  assert.equal(parseInteractiveReply({ message: { templateButtonReplyMessage: { selectedId: 'a' } } }).id, 'a')
  assert.equal(parseInteractiveReply({ message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'b' } } } }).id, 'b')
  assert.equal(parseInteractiveReply({ message: { interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: '{"id":"c"}' } } } }).id, 'c')
  assert.equal(unwrapMessage({ message: { ephemeralMessage: { message: { conversation: 'ciao' } } } }).conversation, 'ciao')
})
import { sendButtons, sendList, sendCarousel, sendPoll } from '../packages/baileys/src/extensions/helpers.js'
import { archiveChat, setPrivacy } from '../packages/baileys/src/extensions/extras.js'
test('payload interattivi mock socket', async () => {
  const sent = []
  const conn = { user: { id: '1@s.whatsapp.net' }, relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }), sendMessage: async (jid, content) => sent.push({ jid, content }) }
  await sendButtons(conn, '2@s.whatsapp.net', { text: 'ciao', buttons: [{ id: 'a', text: 'A' }, { text: 'Sito', url: 'https://example.com' }] })
  assert.equal(sent[0].message.viewOnceMessage.message.interactiveMessage.nativeFlowMessage.buttons.length, 2)
  await sendList(conn, '2@s.whatsapp.net', { text: 'scegli', rows: [{ id: '1', title: 'Uno' }] })
  assert.equal(sent[1].message.listMessage.sections[0].rows[0].rowId, '1')
  await sendCarousel(conn, '2@s.whatsapp.net', { text: 'cards', cards: [{ image: { url: 'https://example.com/a.jpg' }, text: 'c1', buttons: [{ id: 'x', text: 'X' }] }] })
  assert.equal(sent[2].content.interactive.carousel.cards[0].header.image.url, 'https://example.com/a.jpg')
  assert.equal(sent[2].content.interactive.carousel.cards[0].buttons[0].type, 'quick_reply')
  await sendPoll(conn, '2@s.whatsapp.net', { name: 'Pizza?', options: ['Sì', 'No'], mentions: ['3@s.whatsapp.net'] })
  assert.deepEqual(sent[3].content.mentions, ['3@s.whatsapp.net'])
})
test('extras privacy chat actions', async () => {
  const calls = []
  const conn = { updateLastSeenPrivacy: async v => calls.push(['lastSeen', v]), chatModify: async (m, jid) => calls.push([m, jid]) }
  await setPrivacy(conn, { lastSeen: 'contacts' })
  await archiveChat(conn, '393331234567')
  assert.deepEqual(calls[0], ['lastSeen', 'contacts'])
  assert.equal(calls[1][1], '393331234567@s.whatsapp.net')
})
import { AIRichBuilder, ButtonBuilder, CarouselBuilder, createEventRsvpTracker, createPollTracker, formatCodeBlock, formatTable, generatePairingCode, pairWithCode, resolveUsername, sendCodeBlock, sendEphemeral, sendGroupStatus, sendOrder, sendPayment, sendProduct, sendQuiz, sendRichMenuTabs, sendRichMessage, sendSpoiler, sendStatusMention, sendStickerPack, sendTable, sendViewOnce, useEncryptedAuthState, validatePairingCode } from '../packages/baileys/src/extensions/advanced.js'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
test('advanced rich builders payload mock', async () => {
  const sent = []
  const conn = { user: { id: '1@s.whatsapp.net' }, relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }), sendMessage: async (jid, content, opts) => sent.push({ jid, content, opts }) }
  assert.match(formatTable([['A', 1]], { headers: ['Nome', 'Punti'] }), /Nome/)
  assert.match(formatCodeBlock('const x = 1', 'js'), /```js/)
  await sendTable(conn, '2@s.whatsapp.net', [['Giuse', 222]], { headers: ['Nome', 'Punti'] })
  assert.equal(sent[0].message.botForwardedMessage.message.richResponseMessage.submessages[0].tableMetadata.rows[1].items[0], 'Giuse')
  await sendCodeBlock(conn, '2@s.whatsapp.net', 'console.log(222)', { language: 'js' })
  assert.equal(sent[1].message.botForwardedMessage.message.richResponseMessage.submessages[0].codeMetadata.codeLanguage, 'js')
  await sendRichMessage(conn, '2@s.whatsapp.net', new AIRichBuilder().text('ciao').latex('x^2'))
  assert.equal(sent[2].message.botForwardedMessage.message.richResponseMessage.submessages.length, 2)
  const buttons = new ButtonBuilder().text('Scegli').quick('a', 'A').url('Sito', 'https://example.com').build()
  assert.equal(buttons.buttons.length, 2)
  const carousel = new CarouselBuilder().text('Cards').card({ text: 'Uno', buttons: [{ id: '1', text: 'Apri' }] }).build()
  assert.equal(carousel.cards[0].text, 'Uno')
  await sendTable(conn, '2@s.whatsapp.net', [['Voce', "Cos'è"], ['Messenger', 'Chat']], { headers: null, suggestions: ['.test18 Messenger'] })
  const tableUnified = JSON.parse(Buffer.from(sent.at(-1).message.botForwardedMessage.message.richResponseMessage.unifiedResponse.data).toString('utf8'))
  assert.equal(tableUnified.sections[1].view_model.primitive.__typename, 'GenAIFollowUpSuggestionPillPrimitive')
  assert.equal(tableUnified.sections[1].view_model.primitive.prompt_text, '.test18 Messenger')
  await sendRichMenuTabs(conn, '2@s.whatsapp.net', { title: 'solace', subtitle: 'Scegli un comando', tabs: [{ title: 'Info', options: ['.edit', '.ping'] }, { title: 'Admin', options: ['.kick'] }] })
  const menuUnified = JSON.parse(Buffer.from(sent.at(-1).message.botForwardedMessage.message.richResponseMessage.unifiedResponse.data).toString('utf8'))
  const primitive = menuUnified.sections[0].view_model.primitive
  assert.equal(primitive.__typename, 'GenAIDeclarativeUIPrimitive')
  assert.match(primitive.fallback_text, /Info:/)
  const messages = JSON.parse(primitive.ui_json)
  const components = messages[1].updateComponents.components
  assert.equal(components[0].component, 'Column')
  assert.ok(components.some(component => component.component === 'Tabs'))
  const picker = components.find(component => component.component === 'ChoicePicker')
  assert.equal(picker.variant, 'mutuallyExclusive')
  assert.equal(picker.displayStyle, undefined)
  assert.equal(menuUnified.__typename, 'GenAIUnifiedResponse')
  assert.equal(menuUnified.sections[0].__typename, 'GenAIUnifiedResponseSection')
  assert.deepEqual(Object.keys(sent.at(-1).message)[0], 'botForwardedMessage')
  assert.equal(sent.at(-1).message.botForwardedMessage.message.richResponseMessage.contextInfo.botMessageSharingInfo.botEntryPointOrigin, 31)
  assert.equal(sent.at(-1).message.botForwardedMessage.message.richResponseMessage.contextInfo.botMessageSharingInfo.forwardScore, 1)
  assert.ok(sent.at(-1).message.messageContextInfo.botMetadata.verificationMetadata == null)
  assert.deepEqual(picker.value, { '@path': '/selected' })
  assert.equal(picker.filterable, undefined)
  const tabs = components.find(component => component.component === 'Tabs')
  assert.equal(components.find(component => component.id === tabs.tabs[0].child).component, 'ChoicePicker')
  const selectedText = components.find(component => component.component === 'Text' && component.text?.['@call'] === 'formatString')
  assert.equal(selectedText.text.args.value, 'Comando scelto: ${/selected}')
  const submit = components.find(component => component.component === 'Button')
  assert.equal(submit.variant, 'primary')
  assert.equal(submit['@checks'], undefined)
  assert.equal(submit.id, 'menu-submit')
  assert.equal(submit.action.event.name, 'rich_menu_submit')
  assert.equal(submit.action.event.userMessage.args.value, '${/selected}')
  assert.deepEqual(submit.action.event.context.selected, { '@path': '/selected' })
})
test('advanced commerce quiz sticker payload mock', async () => {
  const sent = []
  const conn = { user: { id: '1@s.whatsapp.net' }, relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }), sendMessage: async (jid, content, opts) => sent.push({ jid, content, opts }) }
  await sendStickerPack(conn, '2@s.whatsapp.net', { name: 'Pack', publisher: 'Giuse', stickers: [{ fileName: 'a.webp', emojis: ['🔥'] }] })
  assert.equal(sent[0].content.stickerPack.name, 'Pack')
  assert.deepEqual(sent[0].content.stickerPack.stickers[0].emojis, ['🔥'])
  await sendPayment(conn, '2@s.whatsapp.net', { amount: 12.5, currency: 'eur', note: 'Grazie' })
  assert.equal(sent[1].message.requestPaymentMessage.amount1000, 12500)
  await sendProduct(conn, '2@s.whatsapp.net', { product: { id: 'p1', title: 'Prodotto', currency: 'eur' } })
  assert.equal(sent[2].message.productMessage.product.title, 'Prodotto')
  await sendOrder(conn, '2@s.whatsapp.net', { orderId: 'o1', title: 'Ordine', total: 20 })
  assert.equal(sent[3].message.orderMessage.totalAmount1000, 20000)
  await sendQuiz(conn, '2@s.whatsapp.net', { question: '2+2?', options: ['3', '4'], correctIndex: 1 })
  assert.equal(sent[4].message.pollCreationMessageV5.correctAnswer.optionName, '4')
})
test('advanced status wrappers payload mock', async () => {
  const sent = []
  const conn = { user: { id: '1@s.whatsapp.net' }, relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }), sendMessage: async (jid, content, opts) => sent.push({ jid, content, opts }) }
  await sendStatusMention(conn, 'ciao', { mentions: ['393331234567'] })
  assert.deepEqual(sent[0].opts.statusMentions, ['393331234567@s.whatsapp.net'])
  await sendGroupStatus(conn, '123@g.us', 'stato gruppo', { mentions: ['393331234567'] })
  assert.equal(sent[1].opts.groupStatus, true)
  await sendViewOnce(conn, '2@s.whatsapp.net', { image: Buffer.from('x') })
  assert.equal(sent[2].content.viewOnce, true)
  await sendSpoiler(conn, '2@s.whatsapp.net', 'segreto')
  assert.equal(sent[3].message.spoilerMessage.message.extendedTextMessage.text, 'segreto')
  await sendEphemeral(conn, '2@s.whatsapp.net', 'temporaneo', { expiration: 3600 })
  assert.equal(sent[4].opts.ephemeralExpiration, 3600)
})
test('advanced pairing username trackers auth', async () => {
  assert.equal(validatePairingCode('2222-2222').valid, true)
  assert.equal(validatePairingCode('2222-2220').valid, false)
  assert.equal(validatePairingCode(generatePairingCode()).valid, true)
  const calls = []
  const conn = {
    requestPairingCode: async (number, code) => calls.push([number, code]),
    resolveUsername: async (username, options) => ({ username, options })
  }
  await pairWithCode(conn, '+39 333 1234567', '2222-2222')
  assert.deepEqual(calls[0], ['393331234567', '22222222'])
  assert.equal((await resolveUsername(conn, '@giuse_222', { key: '1234' })).username, 'giuse_222')
  const poll = createPollTracker({ name: 'Pizza?', options: ['Sì', 'No'] })
  poll.record('393331234567', ['Sì'])
  assert.equal(poll.snapshot().winners[0], 'Sì')
  const rsvp = createEventRsvpTracker({ name: 'Live', capacity: 3 })
  rsvp.respond('393331234567', 'partecipo', { guests: 1 })
  assert.equal(rsvp.snapshot().attending, 2)
  const dir = await mkdtemp(join(tmpdir(), 'itstheadvanced-baileys-'))
  const file = join(dir, 'auth.enc.json')
  try {
    const first = await useEncryptedAuthState(file, 'password-test')
    await first.state.keys.set({ session: { abc: Buffer.from('segreto') } })
    await first.saveCreds()
    assert.equal((await readFile(file, 'utf8')).includes('segreto'), false)
    const second = await useEncryptedAuthState(file, 'password-test')
    assert.equal(Buffer.from((await second.state.keys.get('session', ['abc'])).abc).toString(), 'segreto')
    await assert.rejects(() => useEncryptedAuthState(file, 'sbagliata'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
import { AntiDelete, AutoReply, MemoryStore, Mutex, Scheduler, TTLCache, TaskQueue, CheckNum, banViolationMap, checkNum, contactIntegrity, contactIntegrityQuery, checkUsername, checkUsernameAvailability, reserveUsername, numcheck, violationMap, createMemoryAuthAdapter, healthCheck, scheduleMessage, sendBroadcast, sendCatalog, sendFlow, sendGroupInvite, sendInvoice, sendKeepMessage, sendLivePhoto, sendMusic, sendSplitPayment, sendVideoNote, setChatTheme, setChatWallpaper, useDatabaseAuthState } from '../packages/baileys/src/extensions/toolkit.js'
test('toolkit cache mutex queue store', async () => {
  const cache = new TTLCache({ ttlMs: 1000, max: 2 })
  cache.set('a', 1)
  cache.set('b', 2)
  cache.set('c', 3)
  assert.equal(cache.get('a'), undefined)
  assert.equal(cache.get('c'), 3)
  const mutex = new Mutex()
  const order = []
  await Promise.all([mutex.run(async () => order.push(1)), mutex.run(async () => order.push(2))])
  assert.deepEqual(order, [1, 2])
  const queue = new TaskQueue({ concurrency: 2 })
  assert.deepEqual(await Promise.all([queue.add(async () => 1), queue.add(async () => 2)]), [1, 2])
  assert.equal(queue.stats().completed, 2)
  const store = new MemoryStore({ maxMessagesPerChat: 2 })
  store.addMessage({ key: { remoteJid: '2@s.whatsapp.net', id: '1' }, messageTimestamp: 1, message: { conversation: 'ciao giuse' } })
  store.addMessage({ key: { remoteJid: '2@s.whatsapp.net', id: '2' }, messageTimestamp: 2, message: { conversation: 'menu' } })
  assert.equal(store.lastMessage('2@s.whatsapp.net').key.id, '2')
  assert.equal(store.search('giuse')[0].key.id, '1')
  assert.equal(new MemoryStore().fromJSON(store.toJSON()).history('2@s.whatsapp.net').length, 2)
})
test('toolkit autoreply scheduler antidelete', async () => {
  const sent = []
  const conn = { user: { id: '1@s.whatsapp.net' }, sendMessage: async (jid, content, opts) => sent.push({ jid, content, opts }) }
  const auto = new AutoReply(conn, { cooldownMs: 0 })
  auto.add('ciao', 'Ciao!')
  await auto.handle({ key: { remoteJid: '2@s.whatsapp.net', id: 'a' }, message: { conversation: 'ciao bot' } })
  assert.equal(sent[0].content.text, 'Ciao!')
  const scheduler = new Scheduler()
  scheduleMessage(conn, scheduler, '2@s.whatsapp.net', 'programmato', 1)
  assert.equal(scheduler.list().length, 1)
  await new Promise(resolve => setTimeout(resolve, 15))
  assert.equal(sent[1].content.text, 'programmato')
  const anti = new AntiDelete(conn)
  anti.remember({ key: { remoteJid: '2@s.whatsapp.net', id: 'x' }, message: { conversation: 'segreto' } })
  const record = await anti.handle({ key: { remoteJid: '2@s.whatsapp.net', id: 'y' }, message: { protocolMessage: { type: 0, key: { remoteJid: '2@s.whatsapp.net', id: 'x' } } } })
  assert.equal(record.original.message.conversation, 'segreto')
})
test('toolkit username theme broadcast media', async () => {
  const calls = []
  const conn = {
    user: { id: '1@s.whatsapp.net', name: '222' },
    ws: { readyState: 1 },
    checkUsernameAvailability: async username => { calls.push(['check', username]); return { available: true, suggestions: [] } },
    chatModify: async (payload, jid) => calls.push(['theme', payload, jid]),
    sendMessage: async (jid, content, opts) => {
      calls.push(['send', jid, content, opts])
      return { key: { remoteJid: jid, id: String(calls.length) } }
    }
  }
  assert.equal((await checkUsername(conn, '@giuse_222', { cooldownMs: 0 })).status, 'AVAILABLE')
  assert.deepEqual(calls[0], ['check', 'giuse_222'])
  await setChatTheme(conn, '2@s.whatsapp.net', { color: '#8ace00', animated: true })
  assert.equal(calls[1][1].chatTheme.color, '8ace00')
  await setChatWallpaper(conn, '2@s.whatsapp.net', 'wallpaper-id')
  assert.equal(calls[2][1].chatTheme.wallpaper, 'wallpaper-id')
  const broadcast = await sendBroadcast(conn, ['393331234567', '393339876543'], 'annuncio', { delayMs: 0 })
  assert.equal(broadcast.sent, 2)
  await sendKeepMessage(conn, '2@s.whatsapp.net', { id: 'm1' })
  await sendMusic(conn, '2@s.whatsapp.net', { audio: Buffer.from('mp3'), title: 'Brano', artist: 'Artista' })
  await sendVideoNote(conn, '2@s.whatsapp.net', { video: Buffer.from('mp4') })
  await sendLivePhoto(conn, '2@s.whatsapp.net', { image: Buffer.from('jpg'), video: Buffer.from('mp4'), delayMs: 0 })
  await sendGroupInvite(conn, '2@s.whatsapp.net', { groupJid: '123@g.us', inviteCode: 'https://chat.whatsapp.com/abc123', groupName: 'Gruppo' })
  const sends = calls.filter(call => call[0] === 'send')
  assert.equal(sends.at(-6)[2].keep.keep, true)
  assert.equal(sends.at(-5)[2].contextInfo.externalAdReply.title, 'Brano')
  assert.equal(sends.at(-4)[2].ptv, true)
  assert.equal(sends.at(-1)[2].groupInvite.inviteCode, 'abc123')
  assert.equal((await healthCheck(conn)).ok, true)
})
test('toolkit flow catalog invoice split auth database', async () => {
  const sent = []
  const conn = { user: { id: '1@s.whatsapp.net' }, relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }) }
  await sendFlow(conn, '2@s.whatsapp.net', { text: 'Apri', flowId: 'flow-1', buttonText: 'Inizia' })
  assert.equal(sent[0].message.viewOnceMessage.message.interactiveMessage.nativeFlowMessage.buttons[0].name, 'galaxy_message')
  await sendCatalog(conn, '2@s.whatsapp.net', { text: 'Prodotti', businessJid: '393331234567@s.whatsapp.net' })
  assert.equal(sent[1].message.viewOnceMessage.message.interactiveMessage.nativeFlowMessage.buttons[0].name, 'cta_catalog')
  await sendInvoice(conn, '2@s.whatsapp.net', { invoiceId: 'inv-1', total: 25.5, items: [{ name: 'Pack', amount: 25.5 }] })
  assert.equal(sent[2].message.invoiceMessage.totalAmount1000, 25500)
  const split = await sendSplitPayment(conn, '123@g.us', { total: 30, participants: ['393331234567', '393339876543'], note: 'Cena' })
  assert.equal(split.share, 15)
  assert.equal(sent.length, 5)
  const adapter = createMemoryAuthAdapter()
  const first = await useDatabaseAuthState(adapter, { session: 'test' })
  await first.state.keys.set({ session: { abc: Buffer.from('chiave') } })
  await first.saveCreds()
  const second = await useDatabaseAuthState(adapter, { session: 'test' })
  assert.equal(Buffer.from((await second.state.keys.get('session', ['abc'])).abc).toString(), 'chiave')
})
import { A2UIBuilder, HtmlApp, MemberLabelStore, MultiSessionManager, ai, channelFollowers, channelInsights, channelReactionSenders, lottie, mentionAll, parseHtml, raw, recommendedChannels, scheduleChannelPost, searchChannels, secureMeta, sendA2UI, sendChannelStatus, sendHtml, sendLocationButton, sendPhotoPoll, preparePrivateRelay, sendPrivateRelay, sendWithNativeOptions, setMemberLabel, similarChannels, voteChannelPoll, pinChannelMessage } from '../packages/baileys/src/extensions/plus.js'
test('plus channel directory insights followers reactions', async () => {
  const calls = []
  const conn = {
    newsletterDirectorySearch: async options => { calls.push(['search', options]); return { channels: [{ id: '111@newsletter', name: 'Canale Uno', subscribers_count: '222' }], cursor: 'next' } },
    newsletterDirectoryRecommended: async () => [{ id: '222@newsletter', name: 'Consigliato' }],
    newsletterDirectorySimilar: async jid => [{ id: jid, name: 'Stesso' }, { id: '333@newsletter', name: 'Simile' }],
    newsletterMetadata: async () => ({ id: '111@newsletter', name: 'Canale Uno', subscribers: 222, verification: 'VERIFIED' }),
    newsletterSubscribers: async () => ({ subscribers: ['393331234567@s.whatsapp.net'], total: 222 }),
    newsletterAdminCount: async () => 2,
    newsletterReactionSenders: async () => [{ sender: '393331234567@s.whatsapp.net', code: '🔥' }],
    sendMessage: async (jid, content, opts) => { calls.push(['send', jid, content, opts]); return { key: { remoteJid: jid, id: 'm1' } } },
    relayMessage: async (jid, message, opts) => calls.push(['relay', jid, message, opts]),
    user: { id: '1@s.whatsapp.net' }
  }
  assert.equal((await searchChannels(conn, 'musica')).channels[0].followers, 222)
  assert.equal((await recommendedChannels(conn)).channels[0].name, 'Consigliato')
  assert.equal((await similarChannels(conn, '111@newsletter')).channels[0].jid, '333@newsletter')
  assert.equal((await channelFollowers(conn, '111@newsletter')).total, 222)
  const insights = await channelInsights(conn, '111@newsletter')
  assert.equal(insights.followers, 222)
  assert.equal(insights.admins, 2)
  assert.equal((await channelReactionSenders(conn, '111@newsletter', '99')).reactions[0].reaction, '🔥')
  await pinChannelMessage(conn, '111@newsletter', '99')
  assert.equal(calls.at(-1)[2].pin.id, '99')
  await scheduleChannelPost(conn, '111@newsletter', 'Post', Date.now() + 3600000)
  assert.equal(typeof calls.at(-1)[3].scheduledTimestamp, 'number')
  await voteChannelPoll(conn, '111@newsletter', 'poll1', ['Sì'])
  assert.equal(calls.at(-1)[2].pollUpdateMessage.vote.selectedOptions.length, 1)
  await sendChannelStatus(conn, '111@newsletter', 'Stato canale')
  assert.equal(calls.at(-1)[3].newsletterStatus, true)
})
test('plus html a2ui widget', async () => {
  const sent = []
  const conn = { user: { id: '1@s.whatsapp.net' }, relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }), sendMessage: async (jid, content, opts) => sent.push({ jid, content, opts }) }
  const parsed = parseHtml('<h1>Titolo</h1><p>Ciao <b>Giuse</b></p><script>alert(1)</script><button data-action="ok" onclick="x()">Conferma</button><a href="https://example.com">Sito</a>')
  assert.equal(parsed.title, 'Titolo')
  assert.deepEqual(parsed.blocks, ['Ciao Giuse'])
  assert.equal(parsed.buttons.length, 2)
  await sendHtml(conn, '2@s.whatsapp.net', new HtmlApp({ title: 'App' }).paragraph('Testo').button('Apri', 'open'))
  assert.equal(sent[0].message.viewOnceMessage.message.interactiveMessage.nativeFlowMessage.buttons[0].name, 'quick_reply')
  await sendHtml(conn, '2@s.whatsapp.net', '<h1>Doc</h1>', { mode: 'document' })
  assert.equal(sent[1].content.mimetype, 'text/html')
  await sendA2UI(conn, '2@s.whatsapp.net', new A2UIBuilder({ title: 'Menu' }).text('Scegli').select('pizza', 'Pizza', ['Margherita', 'Diavola']))
  assert.equal(sent[2].message.listMessage.sections[0].rows[1].rowId, 'pizza:2')
  await sendA2UI(conn, '2@s.whatsapp.net', new A2UIBuilder({ title: 'Card' }).text('Testo').button('Vai', 'go'))
  assert.equal(sent[3].message.viewOnceMessage.message.interactiveMessage.body.text.includes('Testo'), true)
})
test('plus private relay wrappers labels', async () => {
  const sent = []
  const conn = {
    user: { id: '1@s.whatsapp.net' },
    groupMetadata: async () => ({ participants: [{ id: '393331234567@s.whatsapp.net' }, { id: '393339876543@s.whatsapp.net' }, { id: '393330000000@s.whatsapp.net' }] }),
    relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }),
    sendMessage: async (jid, content, opts) => sent.push({ jid, content, opts })
  }
  const relayed = await sendPrivateRelay(conn, '123@g.us', 'solo voi', { exclude: ['393330000000'] })
  assert.deepEqual(relayed.privateRelayTargets, ['393331234567@s.whatsapp.net', '393339876543@s.whatsapp.net'])
  assert.deepEqual(sent[0].opts.groupDirectReceivers, relayed.privateRelayTargets)
  const cacheDeleted = []
  const sessionsForced = []
  conn.userDevicesCache = { del: async key => cacheDeleted.push(key) }
  conn.executeUSyncQuery = async query => ({
    list: query.users.map(user => ({ id: user.id, devices: { deviceList: [{ id: 0 }, { id: 2, keyIndex: 1 }] } }))
  })
  conn.assertSessions = async (jids, force) => sessionsForced.push([jids, force])
  const prepared = await preparePrivateRelay(conn, '123@g.us', ['393331234567@s.whatsapp.net', '123456789@lid'])
  assert.equal(cacheDeleted.includes('393331234567@s.whatsapp.net'), true)
  assert.equal(cacheDeleted.includes('123456789@lid'), true)
  assert.equal(cacheDeleted.includes('393331234567@lid'), false)
  assert.equal(cacheDeleted.includes('123456789@s.whatsapp.net'), false)
  assert.deepEqual(prepared.devices, ['393331234567@s.whatsapp.net', '393331234567:2@s.whatsapp.net', '123456789@lid', '123456789:2@lid'])
  assert.deepEqual(sessionsForced, [[['393331234567@s.whatsapp.net', '123456789@lid'], true]])
  assert.equal(prepared.sessionsRefreshed, 2)
  assert.equal(lottie({ sticker: Buffer.from('x') }).isLottie, true)
  assert.equal(ai('ciao').ai, true)
  assert.equal(secureMeta('ciao').secureMetaServiceLabel, true)
  assert.equal(mentionAll('ciao').mentionAll, true)
  assert.equal(raw({ extendedTextMessage: { text: 'x' } }).extendedTextMessage.text, 'x')
  const store = new MemberLabelStore()
  conn.memberLabels = store
  const label = await setMemberLabel(conn, '123@g.us', '393331234567', 'Admin')
  assert.equal(label.synced, false)
  assert.equal(store.get('123@g.us', '393331234567').label, 'Admin')
})
test('plus multisession photo poll location button', async () => {
  const manager = new MultiSessionManager({
    factory: async options => ({
      user: { id: options.id, name: options.name },
      ev: { on: () => {} },
      sendMessage: async (jid, content) => ({ key: { remoteJid: jid, id: options.id }, content }),
      end: () => {}
    })
  })
  await manager.add('uno', { id: '1@s.whatsapp.net', name: 'Uno' })
  await manager.add('due', { id: '2@s.whatsapp.net', name: 'Due' })
  assert.equal(manager.list().length, 2)
  assert.equal((await manager.broadcast('3@s.whatsapp.net', 'ciao')).sent, 2)
  assert.equal((await manager.health()).every(item => item.ok), true)
  await manager.remove('due')
  assert.equal(manager.has('due'), false)
  const sent = []
  const conn = {
    user: { id: '1@s.whatsapp.net' },
    relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }),
    sendMessage: async (jid, content, opts) => { sent.push({ jid, content, opts }); return { key: { remoteJid: jid, id: `m${sent.length}` } } }
  }
  const photoPoll = await sendPhotoPoll(conn, '2@s.whatsapp.net', {
    question: 'Quale?',
    delayMs: 0,
    options: [{ label: 'A', image: Buffer.from('a') }, { label: 'B', image: Buffer.from('b') }]
  })
  assert.equal(sent[0].content.poll.contentType, 'IMAGE')
  assert.equal(sent[0].content.poll.optionImageHashes.length, 2)
  assert.equal(sent[1].content.association.type, 'MEDIA_POLL')
  assert.equal(photoPoll.images.length, 2)
  await sendLocationButton(conn, '2@s.whatsapp.net', { text: 'Dove sei?' })
  assert.equal(sent.at(-1).message.viewOnceMessage.message.interactiveMessage.nativeFlowMessage.buttons[0].name, 'send_location')
})
import { channelLink, clearChat, deleteMessageForMe, extractChannelCode, forwardMessages, getContactInfoResponse, getNewsletterInvite, getRichResponse, markChatUnread, parseChannelTarget, parseMarkdownTables, pinMessage, sendArticleCard, sendLatex, sendLimitedOfferCard, sendMarkdownTables, sendVoiceNote, starMessages, unpinMessage } from '../packages/baileys/src/extensions/next.js'
test('next orbit pin chat article latex markdown parser', async () => {
  const sent = []
  const mods = []
  const conn = {
    user: { id: '1@s.whatsapp.net' },
    relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }),
    sendMessage: async (jid, content, opts) => { sent.push({ jid, content, opts }); return { key: { remoteJid: jid, id: `m${sent.length}` } } },
    chatModify: async (mod, jid) => mods.push({ mod, jid })
  }
  await pinMessage(conn, '123@g.us', { remoteJid: '123@g.us', id: 'a', fromMe: false }, { duration: 86400 })
  assert.deepEqual(sent[0].content, { pin: { remoteJid: '123@g.us', id: 'a', fromMe: false }, type: 1, time: 86400 })
  await unpinMessage(conn, '123@g.us', { id: 'a' })
  assert.equal(sent[1].content.type, 2)
  await assert.rejects(() => pinMessage(conn, '123@g.us', { id: 'a' }, { duration: 60 }), /durata/)
  await markChatUnread(conn, '393331234567', [{ key: { remoteJid: '393331234567@s.whatsapp.net', id: 'x', fromMe: false }, messageTimestamp: 1 }])
  assert.equal(mods[0].mod.markRead, false)
  await clearChat(conn, '393331234567', { keepStarred: true })
  assert.equal(mods[1].mod.keepStarred, true)
  await deleteMessageForMe(conn, '393331234567', { id: 'x', fromMe: false }, { timestamp: 123 })
  assert.equal(mods[2].mod.deleteForMe.timestamp, 123)
  await starMessages(conn, '123@g.us', [{ id: 'a', fromMe: false, participant: '2@s.whatsapp.net' }, { id: 'b', fromMe: true }])
  assert.equal(mods.length, 5)
  await sendArticleCard(conn, '2@s.whatsapp.net', { text: 'Leggi', title: 'Titolo', body: 'Corpo', url: 'https://example.com/articolo', thumbnailUrl: 'https://example.com/a.jpg' })
  assert.equal(sent.at(-1).message.extendedTextMessage.contextInfo.externalAdReply.sourceUrl, 'https://example.com/articolo')
  assert.equal(sent.at(-1).message.extendedTextMessage.contextInfo.externalAdReply.showAdAttribution, false)
  await assert.rejects(() => sendArticleCard(conn, '2@s.whatsapp.net', { url: 'javascript:alert(1)' }), /URL/)
  await sendLatex(conn, '2@s.whatsapp.net', 'E = mc^2', { text: 'Formula' })
  assert.equal(sent.at(-1).message.botForwardedMessage.message.richResponseMessage.submessages[1].latexMetadata.expressions[0].latexExpression, 'E = mc^2')
  const tables = parseMarkdownTables('intro\n| Nome | Punti |\n| :--- | ---: |\n| Giuse \\| 222 | 10 |\n\n| A |\n| --- |\n| 1 |')
  assert.equal(tables.length, 2)
  assert.deepEqual(tables[0].alignments, ['left', 'right'])
  assert.equal(tables[0].rows[0][0], 'Giuse | 222')
  await sendMarkdownTables(conn, '2@s.whatsapp.net', '| A | B |\n| --- | --- |\n| 1 | 2 |', { title: 'Dati' })
  assert.equal(sent.at(-1).message.botForwardedMessage.message.richResponseMessage.submessages[0].tableMetadata.title, 'Dati')
  assert.equal(extractChannelCode('https://whatsapp.com/channel/0029VbExample'), '0029VbExample')
  assert.equal(channelLink('0029VbExample'), 'https://whatsapp.com/channel/0029VbExample')
  assert.equal(parseChannelTarget('111@newsletter').kind, 'jid')
  assert.equal(getNewsletterInvite({ message: { newsletterAdminInviteMessage: { newsletterJid: '111@newsletter', newsletterName: 'Canale', inviteExpiration: 1700000000 } } }).name, 'Canale')
  assert.equal(getContactInfoResponse({ message: { contactMessage: { displayName: 'Giuse', vcard: 'BEGIN:VCARD\nFN:Giuse\nTEL;type=CELL;waid=393331234567:+393331234567\nEND:VCARD' } } })[0].jid, '393331234567@s.whatsapp.net')
  assert.equal(getRichResponse({ message: { richResponseMessage: { submessages: [{ messageText: 'ciao' }, { latexMetadata: { text: 'x^2', expressions: [{ latexExpression: 'x^2' }] } }] } } }).blocks[1].type, 'latex')
  const forwarded = await forwardMessages(conn, '2@s.whatsapp.net', [{ key: { id: 'a' } }, { key: { id: 'b' } }], { delayMs: 0 })
  assert.equal(forwarded.length, 2)
  await sendVoiceNote(conn, '2@s.whatsapp.net', Buffer.from('ogg'), { seconds: 3 })
  assert.equal(sent.at(-1).content.ptt, true)
})

test('native send options ghost hidetag perMember typingMs', async () => {
  const sent = []
  const presence = []
  const conn = {
    user: { id: '1@s.whatsapp.net' },
    groupMetadata: async () => ({ participants: [{ id: '393331234567@s.whatsapp.net' }, { id: '393339876543@s.whatsapp.net' }] }),
    relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }),
    sendMessage: async (jid, content, opts) => { sent.push({ jid, content, opts }); return { key: { id: 'x' } } },
    sendPresenceUpdate: async (state, jid) => presence.push([state, jid])
  }
  await sendWithNativeOptions(conn, '123@g.us', { text: 'ghost', ghost: ['393331234567'] })
  assert.deepEqual(sent.at(-1).opts.groupDirectReceivers, ['393331234567@s.whatsapp.net'])
  await sendWithNativeOptions(conn, '123@g.us', { text: 'hi', hidetag: true, typingMs: 1 })
  assert.deepEqual(sent.at(-1).content.mentions, ['393331234567@s.whatsapp.net', '393339876543@s.whatsapp.net'])
  assert.equal('hidetag' in sent.at(-1).content, false)
  assert.deepEqual(presence, [['composing', '123@g.us'], ['paused', '123@g.us']])
  const per = await sendWithNativeOptions(conn, '123@g.us', { text: 'base' }, { perMember: jid => `ciao ${jid}` })
  assert.equal(per.length, 2)
  assert.deepEqual(sent.slice(-2).map(x => x.opts.groupDirectReceivers[0]), ['393331234567@s.whatsapp.net', '393339876543@s.whatsapp.net'])
})

test('limited offer validation', async () => {
  const sent = []
  const conn = { sendMessage: async (jid, content) => sent.push({ jid, content }) }
  await sendLimitedOfferCard(conn, '1@s.whatsapp.net', { text: 'VIP', copyCode: 'VIP10', expirationTime: Date.now() + 3600000, buttons: [{ copy: 'VIP10', text: 'Copia' }] })
  assert.equal(sent[0].content.interactive.nativeFlow.limitedTimeOffer.copyCode, 'VIP10')
  await assert.rejects(sendLimitedOfferCard(conn, '1@s.whatsapp.net', { expirationTime: 'mai' }), /expirationTime/)
  await assert.rejects(sendLimitedOfferCard(conn, '1@s.whatsapp.net', { buttons: [1,2,3,4].map(i => ({ url: 'https://example.com/' + i, text: 'Apri' })) }), /massimo 3/)
})

test('toolkit checkNum native signals', async () => {
  const active = {
    onWhatsApp: async number => [{ jid: `${number}@s.whatsapp.net`, exists: true, lid: '123@lid' }],
    getUSyncDevices: async () => [{ jid: '393331234567@s.whatsapp.net', device: 0 }, { jid: '393331234567:2@s.whatsapp.net', device: 2 }],
    fetchStatus: async jid => [{ id: jid, status: { status: 'ciao' } }],
    profilePictureUrl: async () => 'https://example.invalid/p.jpg'
  }
  const a = await checkNum(active, '+39 333 1234567')
  assert.equal(a.status, 'ACTIVE')
  assert.equal(a.exists, true)
  assert.equal(a.likelyBanned, false)
  assert.equal(a.banned, false)
  assert.equal(a.banOfficial, null)
  assert.equal(a.violation_type, null)
  assert.equal(a.violationType, null)
  assert.equal(numcheck, checkNum)
  assert.equal(CheckNum, checkNum)
  assert.equal(violationMap, banViolationMap)
  assert.match(banViolationMap['14'], /non ufficiali/)
  assert.equal(a.deviceCount, 2)
  assert.equal(a.source, 'whatsapp-native')
  const banned = {
    onWhatsApp: async number => [{ jid: `${number}@s.whatsapp.net`, exists: true }],
    getUSyncDevices: async () => [],
    fetchStatus: async () => [],
    profilePictureUrl: async () => undefined
  }
  const b = await checkNum(banned, '393331234567')
  assert.equal(b.status, 'LIKELY_BANNED')
  assert.equal(b.banned, true)
  assert.equal(b.violation_type, null)
  const off = { ...banned, onWhatsApp: async number => [{ jid: `${number}@s.whatsapp.net`, exists: false }] }
  assert.equal((await checkNum(off, '393331234567')).status, 'OFF_WHATSAPP')
  await assert.rejects(() => checkNum(active, '123'), /non valido/)
  assert.equal(contactIntegrity, checkNum)
  assert.equal(contactIntegrityQuery, checkNum)
  let probes = 0
  const counted = { ...active, onWhatsApp: async number => { probes++; return [{ jid: `${number}@s.whatsapp.net`, exists: true }] } }
  const first = await contactIntegrity(counted, '393331234567', { cooldownMs: 0 })
  const second = await contactIntegrity(counted, '393331234567', { cooldownMs: 0 })
  assert.equal(first.cached, false)
  assert.equal(second.cached, true)
  assert.equal(probes, 1)
  assert.equal(first.partial, false)
  assert.equal(first.integrity.score, 100)
  const partialConn = { ...active, getUSyncDevices: async () => { throw new Error('429 too many requests') } }
  const partial = await contactIntegrity(partialConn, '393331234567', { cooldownMs: 0 })
  assert.equal(partial.partial, true)
  assert.equal(partial.rateLimited, true)
  assert.equal(partial.integrity.signalsOk, 3)
  assert.equal(partial.integrity.signalsTotal, 4)
})

test('toolkit username checker cache cooldown reserve separato', async () => {
  let calls = 0
  const conn = {
    checkUsernameAvailability: async name => { calls++; return name === 'libero.nome' ? { available: true, suggestions: [] } : { available: false, suggestions: ['altro.nome'] } },
    setUsername: async name => { conn.set = name }
  }
  const a = await checkUsernameAvailability(conn, '@Libero.Nome', { cooldownMs: 0 })
  assert.equal(a.status, 'AVAILABLE')
  assert.equal(a.username, 'libero.nome')
  const b = await checkUsernameAvailability(conn, 'libero.nome', { cooldownMs: 0 })
  assert.equal(b.cached, true)
  assert.equal(calls, 1)
  const c = await checkUsernameAvailability(conn, 'occupato', { cooldownMs: 0 })
  assert.equal(c.status, 'TAKEN')
  assert.deepEqual(c.suggestions, ['altro.nome'])
  assert.equal((await checkUsernameAvailability(conn, 'x', { cooldownMs: 0 })).status, 'INVALID')
  const limited = { checkUsernameAvailability: async () => { const e = new Error('rate limit'); e.output = { statusCode: 429 }; throw e } }
  const d = await checkUsernameAvailability(limited, 'qualcuno', { cooldownMs: 0 })
  assert.equal(d.status, 'RATE_LIMITED')
  assert.equal(d.available, null)
  await assert.rejects(() => reserveUsername(conn, 'libero.nome'), /confirm true/)
  assert.equal(conn.set, undefined)
  const r = await reserveUsername(conn, 'libero.nome', { confirm: true })
  assert.equal(r.reserved, true)
  assert.equal(conn.set, 'libero.nome')
})

import { reactSticker, removeReactSticker } from '../packages/baileys/src/extensions/next.js'
test('next reactSticker associazione nativa e rimozione', async () => {
  const sent = []
  const conn = { sendMessage: async (jid, content, options) => { sent.push({ jid, content, options }); return { key: { id: 'REACT1', remoteJid: jid } } } }
  const key = { id: 'MSG1', remoteJid: '123@g.us', participant: '456@s.whatsapp.net' }
  const sticker = Buffer.from('webp')
  const out = await reactSticker(conn, '123@g.us', { key, sticker })
  assert.equal(out.key.id, 'REACT1')
  assert.equal(sent[0].content.sticker, sticker)
  assert.deepEqual(sent[0].content.association, { type: 'STICKER_ANNOTATION', parent: key })
  await removeReactSticker(conn, '123@g.us', out.key)
  assert.deepEqual(sent[1].content, { delete: out.key })
  await assert.rejects(() => reactSticker(conn, '123@g.us', { sticker }), /messaggio da reagire/)
  await assert.rejects(() => reactSticker(conn, '123@g.us', { key }), /sticker mancante/)
})

import { EventEmitter } from 'node:events'
import { ReceiptTracker, trackMessageReceipts, waitForAck } from '../packages/baileys/src/extensions/toolkit.js'
test('toolkit receipt tracker aggregato e waitForAck', async () => {
  const ev = new EventEmitter()
  const conn = { ev }
  const tracker = trackMessageReceipts(conn, { max: 10 })
  assert.equal(tracker instanceof ReceiptTracker, true)
  const key = { id: 'ACK1', remoteJid: '123@g.us', fromMe: true }
  tracker.track({ key }, { label: 'critico' })
  const waiting = waitForAck(conn, key, { status: 'read', timeoutMs: 1000 })
  ev.emit('messages.update', [{ key, update: { status: 2 } }])
  assert.equal(tracker.get(key).status, 'server')
  ev.emit('message-receipt.update', [{ key, receipt: { userJid: '456@s.whatsapp.net', receiptTimestamp: 10 } }])
  assert.equal(tracker.get(key).status, 'delivered')
  ev.emit('message-receipt.update', [{ key, receipt: { userJid: '456@s.whatsapp.net', readTimestamp: 11 } }])
  const done = await waiting
  assert.equal(done.status, 'read')
  assert.equal(done.timedOut, false)
  assert.equal(done.users, 1)
  const timeout = await tracker.waitFor({ id: 'ACK2', remoteJid: '123@g.us' }, { status: 'played', timeoutMs: 5 })
  assert.equal(timeout.timedOut, true)
  const stats = tracker.stats()
  assert.equal(stats.totalTracked, 2)
  assert.equal(stats.read, 1)
  assert.equal(stats.pending, 1)
  assert.equal(stats.timeouts, 1)
  await assert.rejects(() => tracker.waitFor(key, { status: 'boh' }), /non valido/)
})

import { sendBottomSheetMenu, sendNativeListSheet } from '../packages/baileys/src/extensions/next.js'
test('bottom sheet nativo non listMessage', async () => {
  const sent = []
  const conn = { user: { id: '1@s.whatsapp.net' }, relayMessage: async (jid, message, opts) => sent.push({ jid, message, opts }), sendMessage: async (jid, content) => sent.push({ jid, content }) }
  await sendBottomSheetMenu(conn, '2@g.us', { title: 'Menu', text: 'Scegli', buttonText: 'Apri menu', sections: [{ title: 'Categorie', rows: [{ id: '.menusheet info', title: 'INFO' }, { id: '.menusheet admin', title: 'ADMIN' }, { id: '.menusheet fun', title: 'FUN' }] }, { title: 'Altro', rows: [{ id: '.menusheet tutti', title: 'Tutti i comandi' }] }] })
  assert.equal(sent[0].message, undefined)
  assert.deepEqual(sent[0].content.interactive.nativeFlow.buttons.map(button => button.type), ['quick_reply', 'quick_reply', 'quick_reply', 'quick_reply'])
  assert.deepEqual(JSON.parse(sent[0].content.interactive.nativeFlow.messageParamsJson), { bottom_sheet: { in_thread_buttons_limit: 1, divider_indices: [3], list_title: 'Menu', button_title: 'Apri menu' } })
  await sendBottomSheetMenu(conn, '2@g.us', { title: 'Menu', text: 'Scegli', buttonText: 'Apri menu', sections: [{ title: 'Categorie', rows: [{ id: '.menusheet info', title: 'INFO' }, { id: '.menusheet admin', title: 'ADMIN' }, { id: '.menusheet fun', title: 'FUN' }] }, { title: 'Altro', rows: [{ title: 'Tutti i comandi', url: 'https://example.com/note', webview: true }] }] })
  const mixed = sent[1].content.interactive.nativeFlow.buttons
  assert.deepEqual(mixed.slice(0, 3).map(button => button.type), ['quick_reply', 'quick_reply', 'quick_reply'])
  assert.equal(mixed[3].name, 'cta_url')
  assert.deepEqual(JSON.parse(mixed[3].buttonParamsJson), { display_text: 'Tutti i comandi', url: 'https://example.com/note', merchant_url: 'https://example.com/note', canonical_url: 'https://example.com/note', landing_page_url: 'https://example.com/note', webview_interaction: true, use_webview: true, use_webview_presentation: 'full' })
  await sendBottomSheetMenu(conn, '2@g.us', { text: 'Lista', buttonText: 'Apri', fallback: 'list', sections: [{ title: 'A', rows: [{ id: '1', title: 'Uno' }, { id: '2', title: 'Due' }, { id: '3', title: 'Tre' }, { id: '4', title: 'Quattro' }] }] })
  assert.equal(sent[2].message.listMessage.listType, 1)
})
import { printBanner } from '../packages/baileys/src/extensions/index.js'
test('banner avvio due righe', () => {
  let out = ''
  const text = printBanner({ isTTY: false, write: s => { out += s } })
  assert.equal(text, 'advanced, in every function.\nthe real advanced baileys is online!')
  assert.equal(out, text + '\n')
  let colored = ''
  printBanner({ isTTY: true, write: s => { colored += s } })
  assert.equal(colored.includes('\x1b[1;'), true)
  assert.equal(colored.replace(/\x1b\[[0-9;]*m/g, ''), text + '\n')
})

import { buildInteractiveMessage, getBizNodeForMessage, getNativeFlowName } from '../packages/baileys/lib/Utils/interactive-messages.js'
test('list sheet nativo menu_options', async () => {
  const sent = []
  const conn = { user: { id: '1@s.whatsapp.net' }, sendMessage: async (jid, content) => sent.push({ jid, content }) }
  await sendNativeListSheet(conn, '2@g.us', { title: 'Menu', text: 'Scegli', buttonText: 'Apri menu', menus: [{ title: 'INFO', sections: [{ title: 'INFO', rows: [{ id: '.ping', title: '.ping' }] }] }, { title: 'Tutti i comandi', sections: [{ title: 'INFO', rows: [{ id: '.ping', title: '.ping' }] }, { title: 'FUN', rows: [{ id: '.quiz', title: '.quiz' }] }] }] })
  const flow = sent[0].content.interactive.nativeFlow
  assert.deepEqual(flow.buttons.map(button => button.type), ['single_select', 'single_select'])
  assert.deepEqual(flow.bottomSheet, { buttonText: 'Apri menu', title: 'Menu', dividers: [] })
  const built = await buildInteractiveMessage(sent[0].content.interactive, async () => ({}))
  const params = JSON.parse(built.nativeFlowMessage.messageParamsJson)
  assert.deepEqual(params.bottom_sheet, { in_thread_buttons_limit: 1, divider_indices: [], list_title: 'Menu', button_title: 'Apri menu' })
  assert.equal(getNativeFlowName({ interactiveMessage: built }), 'menu_options')
  assert.equal(getBizNodeForMessage({ interactiveMessage: built }).content[0].content[0].attrs.name, 'menu_options')
  const gathered = await buildInteractiveMessage({ body: 'Menu', nativeFlow: { repliesTitle: 'Altro', buttons: [{ type: 'quick_reply', id: '.ping', text: 'Ping' }, { type: 'single_select', title: 'FUN', sections: [{ title: 'FUN', rows: [{ id: '.quiz', title: '.quiz' }] }] }] } }, async () => ({}))
  assert.deepEqual(gathered.nativeFlowMessage.buttons.map(button => button.name), ['single_select', 'single_select'])
  assert.equal(getNativeFlowName({ interactiveMessage: gathered }), 'menu_options')
})
