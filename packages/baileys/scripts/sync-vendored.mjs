import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const target = process.argv[2]
if (!target) throw new Error('Uso: node scripts/sync-vendored.mjs <target directory>')
await mkdir(target, { recursive: true })
for (const name of await readdir(join(root, 'src/extensions'))) {
  if (!name.endsWith('.js')) continue
  let text = await readFile(join(root, 'src/extensions', name), 'utf8')
  text = text.replaceAll("from 'protococktail'", "from 'baileys'")
  text = text.replace(/from '@itstheadvanced\/baileys\/internal\/[^']+'/g, "from 'baileys'")
  text = text.replace("import { normalizeUsername, validateUsername } from 'baileys'", "const normalizeUsername = u => String(u).replace(/^@/, '')\nconst validateUsername = u => /^[a-z0-9._]{3,}$/i.test(u) ? undefined : 'username non valido'")
  text = text.replace(/@itstheadvanced\/baileys:(?= socket| funzione| serve| chiave)/g, 'extensions:')
  text = text.replaceAll('data.keys[type] ||= {}', 'data.keys[type] = data.keys[type] || {}')
  await writeFile(join(target, name), text)
}
console.log(`Extension modules synced in ${target}`)
