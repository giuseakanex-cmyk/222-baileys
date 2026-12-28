import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fetchContactUsernames, getMyUsername, getUsernameRecommendations, setUsernamePin } from '../packages/baileys/src/extensions/toolkit.js'

const fixtures = JSON.parse(await readFile(new URL('./fixtures/protocol-nodes.json', import.meta.url), 'utf8'))

test('fixture protocollo anonimizzate username LID cambio numero ingressi quote errori', () => {
  assert.equal(fixtures.usernameMessage.attrs.participant_username, 'utente.test')
  assert.equal(fixtures.lidOnlyQuote.message.extendedTextMessage.contextInfo.participant.endsWith('@lid'), true)
  assert.equal(fixtures.numberChange.content[0].content[0].attrs.phone_number.endsWith('@s.whatsapp.net'), true)
  assert.equal(fixtures.groupJoin.action, 'add')
  assert.equal(fixtures.groupJoin.participants[0].username, 'nuovo.test')
  assert.equal(fixtures.errorStanza.content[0].attrs.code, '429')
})

test('alias username extensions usano metodi core reali', async () => {
  const calls = []
  const conn = {
    getUsername: async () => ({ username: 'utente.test' }),
    setUsernameKey: async key => calls.push(['key', key]),
    fetchUsernames: async (...jids) => calls.push(['fetch', jids])
  }
  assert.deepEqual(await getMyUsername(conn), { username: 'utente.test' })
  await setUsernamePin(conn, '1234')
  await fetchContactUsernames(conn, ['100000000000001@lid', '390000000002@s.whatsapp.net'])
  assert.deepEqual(calls, [['key', '1234'], ['fetch', ['100000000000001@lid', '390000000002@s.whatsapp.net']]])
  await assert.rejects(() => getUsernameRecommendations(conn, 'utente'), /unsupported/)
})
