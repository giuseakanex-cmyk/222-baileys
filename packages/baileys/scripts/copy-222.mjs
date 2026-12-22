import { cp, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
await mkdir(join(root, 'lib/222'), { recursive: true })
await cp(join(root, 'src/222'), join(root, 'lib/222'), { recursive: true })
