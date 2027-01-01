import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
const roots=['src','bin','scripts']
const bad=[/\beval\s*\(/,/new Function\s*\(/,/followNewsletter\s*\([^)]*\)\s*\/\/\s*auto/i]
let findings=[]
async function walk(dir){for(const e of await readdir(dir,{withFileTypes:true})){const p=join(dir,e.name);if(e.isDirectory())await walk(p);else if(/\.(js|ts|mjs)$/.test(e.name)&&!p.includes('__tests__')&&!p.endsWith('security-audit.mjs')){const s=await readFile(p,'utf8');for(const re of bad)if(re.test(s))findings.push(`${p}: ${re}`)}}}
for(const r of roots)await walk(r)
console.log(JSON.stringify({ok:findings.length===0,findings},null,2))
process.exitCode=findings.length?1:0
