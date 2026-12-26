#!/usr/bin/env node
// Standalone source snapshot integrity checker. This is not a signature or a
// privacy audit. Run before building, from an unpacked source snapshot.
import {readFileSync, readdirSync, lstatSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
const hash=b=>createHash('sha256').update(b).digest('hex')
const root=resolve(process.argv[2]||'.'), manifest='PUBLIC_MANIFEST.json', sums='SHA256SUMS'
function check(ok){if(!ok)throw Error('Source snapshot is incomplete or has changed.')}
function safe(p){return typeof p==='string'&&p===p.normalize('NFC')&&p.split('/').every(q=>q&&!/^[.]$|^[.][.]$|[. ]$|[\\:\x00-\x1f<>"|?*]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)|^\.git$/i.test(q))}
try {
  check(lstatSync(root).isDirectory()&&!lstatSync(root).isSymbolicLink())
  for(const p of [manifest,sums])check(lstatSync(join(root,p)).isFile()&&!lstatSync(join(root,p)).isSymbolicLink())
  const raw=readFileSync(join(root,manifest)), m=JSON.parse(raw)
  check(Array.isArray(m.files)&&m.files.length===m.count&&m.bytes===m.files.reduce((n,f)=>n+f.bytes,0))
  const found=new Set(), folded=new Set([manifest.toLowerCase(),sums.toLowerCase()])
  for(const f of m.files){check(safe(f.path)&&!folded.has(f.path.toLowerCase())&&Number.isSafeInteger(f.bytes)&&f.bytes>=0&&/^[0-9a-f]{64}$/.test(f.sha256));found.add(f.path);folded.add(f.path.toLowerCase())}
  const walk=(dir,prefix='')=>{for(const e of readdirSync(dir,{withFileTypes:true})){const p=prefix+e.name,at=join(dir,e.name),st=lstatSync(at);check(!st.isSymbolicLink());if(st.isDirectory())walk(at,p+'/');else {check(st.isFile());if(p!==manifest&&p!==sums)check(found.delete(p))}}}
  walk(root);check(found.size===0)
  for(const f of m.files){const b=readFileSync(join(root,...f.path.split('/')));check(b.length===f.bytes&&hash(b)===f.sha256)}
  check(readFileSync(join(root,sums),'utf8')===m.files.map(f=>`${f.sha256} *${f.path}`).concat(`${hash(raw)} *${manifest}`).join('\n')+'\n')
  console.log(`Verified ${m.count} source files. Integrity check only; verify release signatures separately.`)
} catch {console.error('Source verification failed. Obtain a fresh source snapshot.');process.exitCode=1}
