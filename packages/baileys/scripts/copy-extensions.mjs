import { cp, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
await mkdir(join(root, 'lib/extensions'), { recursive: true })
await cp(join(root, 'src/extensions'), join(root, 'lib/extensions'), { recursive: true })
