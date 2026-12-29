import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  IdentityRegistry,
  ReplayRecorder,
  builtinFixtures,
  createGroupMetadataCache,
  createHealthMonitor,
  formatDoctor,
  formatPairingCode,
  normalizeE164,
  parsePairingCode,
  runDoctor,
  runFixtureKit,
  runReplay,
  sanitizeForReplay
} from '../packages/baileys/src/extensions/signature.js'

test('E164 e pairing XXXX-XXXX', () => {
  assert.deepEqual(normalizeE164('+39 333 1234567'), { valid: true, e164: '+393331234567', digits: '393331234567', jid: '393331234567@s.whatsapp.net', reason: null })
  assert.equal(normalizeE164('00393331234567').e164, '+393331234567')
  assert.equal(normalizeE164('3331234567').valid, false)
  assert.equal(normalizeE164('03331234567', { defaultCountryCode: '39' }).e164, '+393331234567')
  assert.equal(normalizeE164('+0123').valid, false)
  assert.equal(formatPairingCode('abcd2345'), 'ABCD-2345')
  assert.deepEqual(parsePairingCode('abcd-2345'), { valid: true, code: 'ABCD2345', formatted: 'ABCD-2345', reason: null })
  assert.equal(parsePairingCode('ABCD-2340').valid, false)
})

test('IdentityRegistry rifiuta collisioni username LID PN', () => {
  const registry = new IdentityRegistry()
  assert.equal(registry.learn({ lid: '111@lid', pn: '393331234567@s.whatsapp.net', username: '@Ada' }).ok, true)
  const clash = registry.learn({ lid: '111@lid', pn: '393339999999@s.whatsapp.net' })
  assert.equal(clash.ok, false)
  assert.deepEqual(clash.conflict, ['pn'])
  assert.equal(registry.resolve('ada').pn, '393331234567@s.whatsapp.net')
  assert.equal(registry.learn({ lid: '111@lid', pn: '393339999999@s.whatsapp.net' }, { replace: true }).ok, true)
  assert.equal(registry.resolve('111@lid').pn, '393339999999@s.whatsapp.net')
  assert.equal(registry.sameUser('111@lid', '@ada'), true)
  assert.equal(registry.size, 1)
})

test('groupMetadata cache TTL e single-flight', async () => {
  let calls = 0
  let clock = 1000
  const conn = { groupMetadata: async jid => {
    calls++
    await new Promise(r => setTimeout(r, 5))
    return { id: jid, calls }
  } }
  const cache = createGroupMetadataCache(conn, { ttlMs: 100, now: () => clock })
  const [a, b] = await Promise.all([cache.get('123@g.us'), cache.get('123@g.us')])
  assert.equal(a, b)
  assert.equal(calls, 1)
  await cache.get('123@g.us')
  assert.equal(calls, 1)
  clock += 101
  await cache.get('123@g.us')
  assert.equal(calls, 2)
  assert.deepEqual(cache.stats(), { hits: 1, misses: 2, shared: 1, errors: 0, size: 1, inflight: 0, ttlMs: 100, maxEntries: 256 })
})

test('health score opt-in senza segreti ne contenuti', () => {
  const seen = []
  const monitor = createHealthMonitor(null, { onTelemetry: snapshot => seen.push(snapshot) })
  monitor.setConnection('open')
  monitor.recordAck(120)
  monitor.recordKeepalive(80)
  assert.equal(monitor.snapshot().status, 'healthy')
  assert.equal(monitor.snapshot().score, 100)
  monitor.recordError(429)
  monitor.recordDisconnect(429)
  monitor.setOfflineQueue(150)
  const snapshot = monitor.snapshot()
  assert.equal(snapshot.status, 'critical')
  assert.equal(snapshot.recent.rateLimited, 2)
  assert.equal(snapshot.recent.disconnects, 1)
  assert.equal(JSON.stringify(snapshot).includes('@'), false)
  assert.equal(seen.length >= 2, true)
  assert.throws(() => { snapshot.score = 1 })
})

test('replay sanitizza numeri chiavi contenuti e username', async () => {
  const recorder = new ReplayRecorder()
  recorder.record('contacts.update', [{ id: '393331234567@s.whatsapp.net', lid: '987654321@lid', username: 'ada', pushName: 'Ada', message: { conversation: 'secret text' }, mediaKey: Buffer.from('key'), code: 429 }])
  const exported = recorder.export()
  const text = JSON.stringify(exported)
  assert.equal(text.includes('393331234567'), false)
  assert.equal(text.includes('987654321'), false)
  assert.equal(text.includes('secret text'), false)
  assert.equal(text.includes('ada'), false)
  assert.match(text, /user1@s\.whatsapp\.net/)
  assert.match(text, /user2@lid/)
  assert.equal(sanitizeForReplay('+393331234567'), '[number]')
  const replay = await runReplay(exported)
  assert.deepEqual(replay.byType, { 'contacts.update': 1 })
})

test('fixture kit locale senza account', async () => {
  const types = []
  const result = await runFixtureKit(type => types.push(type))
  assert.equal(result.ok, true)
  assert.equal(result.total, 5)
  assert.equal(result.statusCodes['515'], 1)
  assert.equal(result.statusCodes['429'], 1)
  assert.equal(result.statusCodes['463'], 1)
  assert.equal(types.includes('identity.number-change'), true)
  assert.equal(JSON.stringify(builtinFixtures()).match(/\d{7,}/), null)
})

test('doctor read-only conta auth senza esporre contenuti', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'baileys-doctor-'))
  try {
    await writeFile(join(dir, 'creds.json'), JSON.stringify({ noiseKey: 'do-not-print-this' }))
    await writeFile(join(dir, 'session.json'), '{}')
    const report = await runDoctor({ authDir: dir, cwd: dir })
    assert.equal(report.ok, true)
    assert.equal(report.auth.files, 2)
    assert.equal(report.auth.credsPresent, true)
    assert.equal(report.auth.credsParseable, true)
    assert.equal(JSON.stringify(report).includes('do-not-print-this'), false)
    assert.match(formatDoctor(report), /Protocol Doctor/)
    const drift = await runDoctor({ cwd: dir, latestWaVersion: [2, 3000, 1060042243] })
    assert.equal(drift.waWeb.drift, 'current')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
