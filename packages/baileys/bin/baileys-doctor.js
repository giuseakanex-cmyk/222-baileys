#!/usr/bin/env node
import { formatDoctor, runDoctor } from '../lib/extensions/signature.js'

const args = process.argv.slice(2)
const valueAfter = flag => {
  const index = args.indexOf(flag)
  return index >= 0 ? args[index + 1] || null : null
}
if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: baileys-doctor [--json] [--auth-dir <dir>] [--latest-wa-version <x.y.z>]')
  console.log('Read-only: opens no socket and never prints credentials or auth contents.')
  process.exit(0)
}
const latest = valueAfter('--latest-wa-version')
const report = await runDoctor({
  authDir: valueAfter('--auth-dir'),
  latestWaVersion: latest ? latest.split('.').map(Number) : null
})
console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : formatDoctor(report))
process.exitCode = report.ok ? 0 : 1
