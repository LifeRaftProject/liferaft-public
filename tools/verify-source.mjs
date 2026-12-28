#!/usr/bin/env node
// Standalone source snapshot integrity checker. This is not a signature or a
// privacy audit. Run before building, from an unpacked source snapshot.
import {closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
const hash=b=>createHash('sha256').update(b).digest('hex')
const root=resolve(process.argv[2]||'.'), manifest='PUBLIC_MANIFEST.json', sums='SHA256SUMS'
const CHUNK=64*1024, MAX_METADATA=32*1024*1024
function check(ok){if(!ok)throw Error('Source snapshot is incomplete or has changed.')}
function safe(p){return typeof p==='string'&&p===p.normalize('NFC')&&p.split('/').every(q=>q&&!/^[.]$|^[.][.]$|[. ]$|[\\:\x00-\x1f<>"|?*]|^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)|^\.git$/i.test(q))}
// Apply the existing portable lowercase rule to each directory's names,
// not just complete file paths. Windows naming rules also reserve COM/LPT
// followed by the three superscript digits. This is not a complete model of
// every filesystem's Unicode equivalences.
// https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file
function namespace(){
  const root=new Map()
  return (p,isDir)=>{
    check(safe(p))
    const parts=p.split('/')
    let names=root
    for(let i=0;i<parts.length;i++){
      const name=parts[i], key=name.toLowerCase(), directory=i<parts.length-1||isDir
      let old=names.get(key)
      if(old){check(old.name===name&&directory&&old.children!==null)}
      else {old={name,children:directory?new Map():null};names.set(key,old)}
      if(directory)names=old.children
    }
  }
}
function sameFile(a,b){
  return a.isFile()&&b.isFile()&&a.dev===b.dev&&a.ino===b.ino&&a.mode===b.mode&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs
}
function withFile(file,expected,limit,consume){
  // Use the real opened-file size before any payload allocation or read.
  // This is a check of an owner-controlled snapshot, not a hostile filesystem
  // sandbox; refuse observed changes, nonregular files and leaf symlinks.
  const named=lstatSync(file,{bigint:true})
  check(named.isFile())
  const fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0))
  try {
    const before=fstatSync(fd,{bigint:true})
    check(sameFile(named,before)&&before.size>=0n&&before.size<=BigInt(limit))
    if(expected!==null)check(before.size===BigInt(expected))
    const length=Number(before.size)
    const result=consume(fd,length)
    check(readSync(fd,Buffer.alloc(1),0,1,null)===0)
    const after=fstatSync(fd,{bigint:true})
    // The old descriptor can stay readable after its name was replaced.
    // Verify the pathname again before reporting success.
    check(sameFile(before,after)&&sameFile(after,lstatSync(file,{bigint:true})))
    return result
  } finally {closeSync(fd)}
}
function readBounded(file){
  return withFile(file,null,MAX_METADATA,(fd,length)=>{
    const out=Buffer.alloc(length)
    for(let at=0;at<length;){
      const wanted=Math.min(CHUNK,length-at), got=readSync(fd,out,at,wanted,null)
      check(Number.isInteger(got)&&got>0&&got<=wanted);at+=got
    }
    return out
  })
}
function hashFile(file,expected){
  return withFile(file,expected,expected,(fd,length)=>{
    const h=createHash('sha256'), block=Buffer.alloc(CHUNK)
    for(let at=0;at<length;){
      const wanted=Math.min(block.length,length-at),got=readSync(fd,block,0,wanted,null)
      check(Number.isInteger(got)&&got>0&&got<=wanted)
      h.update(block.subarray(0,got));at+=got
    }
    return h.digest('hex')
  })
}
try {
  check(lstatSync(root).isDirectory()&&!lstatSync(root).isSymbolicLink())
  const raw=readBounded(join(root,manifest)), m=JSON.parse(raw)
  check(Array.isArray(m.files)&&m.files.length===m.count&&Number.isSafeInteger(m.bytes)&&m.bytes>=0)
  const found=new Set(), recordManifest=namespace(), recordWalk=namespace()
  recordManifest(manifest,false);recordManifest(sums,false)
  let total=0
  for(const f of m.files){check(Number.isSafeInteger(f.bytes)&&f.bytes>=0&&/^[0-9a-f]{64}$/.test(f.sha256));recordManifest(f.path,false);total+=f.bytes;check(Number.isSafeInteger(total));found.add(f.path)}
  check(total===m.bytes)
  const walk=(dir,prefix='')=>{for(const e of readdirSync(dir,{withFileTypes:true})){const p=prefix+e.name,at=join(dir,e.name),st=lstatSync(at);check(!st.isSymbolicLink());recordWalk(p,st.isDirectory());if(st.isDirectory())walk(at,p+'/');else {check(st.isFile());if(p!==manifest&&p!==sums)check(found.delete(p))}}}
  walk(root);check(found.size===0)
  for(const f of m.files)check(hashFile(join(root,...f.path.split('/')),f.bytes)===f.sha256)
  check(readBounded(join(root,sums)).toString('utf8')===m.files.map(f=>`${f.sha256} *${f.path}`).concat(`${hash(raw)} *${manifest}`).join('\n')+'\n')
  console.log(`Verified ${m.count} source files. Integrity check only; verify release signatures separately.`)
} catch {console.error('Source verification failed. Obtain a fresh source snapshot.');process.exitCode=1}
