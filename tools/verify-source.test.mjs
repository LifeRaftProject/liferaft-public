import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
const verifier=fileURLToPath(new URL('./verify-source.mjs',import.meta.url))
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'lr-source-check-')), source=path.join(root,'source')
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 fs.mkdirSync(path.join(source,'nested'),{recursive:true})
 const files=[{path:'empty.txt',bytes:Buffer.alloc(0)},{path:'nested/source.txt',bytes:Buffer.from('synthetic source material')}]
 for(const f of files)fs.writeFileSync(path.join(source,f.path),f.bytes)
 const entries=files.map(f=>({path:f.path,bytes:f.bytes.length,sha256:hash(f.bytes)}))
 function manifests(items=entries){
  const raw=Buffer.from(JSON.stringify({count:items.length,bytes:items.reduce((n,f)=>n+f.bytes,0),files:items}))
  fs.writeFileSync(path.join(source,'PUBLIC_MANIFEST.json'),raw)
  fs.writeFileSync(path.join(source,'SHA256SUMS'),items.map(f=>`${f.sha256} *${f.path}`).concat(`${hash(raw)} *PUBLIC_MANIFEST.json`).join('\n')+'\n')
 }
 manifests()
 const hook=path.join(root,'observe.cjs')
 // The verifier process must never bulk-read the monitored artifact. A
 // synthetic observer turns each read request into a measurable contract.
 fs.writeFileSync(hook,`const fs=require('node:fs'), path=require('node:path'), { syncBuiltinESMExports }=require('node:module');
 const target=process.env.LR_MONITORED; const match=p=>typeof p==='string'&&path.resolve(p)===target;
 const bulk=fs.readFileSync, open=fs.openSync, close=fs.closeSync, read=fs.readSync; const tracked=new Set(); let replaced=false;
 fs.readFileSync=function(p,...a){if(match(p)){process.stderr.write('PROHIBITED BULK READ\\n');throw Error('synthetic bulk read guard')}return bulk.call(fs,p,...a)}
 function substitute(){if(replaced)return;replaced=true;
   fs.renameSync(target,process.env.LR_HELD);
   if(process.env.LR_SIM_REPLACE==='link')fs.symlinkSync(process.env.LR_HELD,target);
   else fs.writeFileSync(target,'different synthetic source');
 }
 fs.openSync=function(p,...a){const fd=open.call(fs,p,...a);if(match(p)){
   tracked.add(fd);
   if(process.env.LR_SIM_REPLACE&&process.env.LR_SIM_REPLACE!=='final-file')substitute();
 }return fd}
 const stat=fs.fstatSync;let statCalls=0;
 fs.fstatSync=function(fd,opts){const st=stat.call(fs,fd,opts);if(tracked.has(fd)&&++statCalls===2){
   if(process.env.LR_SIM_CHANGE==='1')return {...st,mtimeNs:st.mtimeNs+1n};
   if(process.env.LR_SIM_REPLACE==='final-file')substitute();
 }return st}
 fs.closeSync=function(fd){tracked.delete(fd);return close.call(fs,fd)}
 fs.readSync=function(fd,b,o,n,p){if(tracked.has(fd)){if(n>65536){process.stderr.write('READ TOO LARGE\\n');throw Error('synthetic oversized read guard')}if(process.env.LR_SIM_TRUNCATE==='1')return 0;return read.call(fs,fd,b,o,Math.min(n,3),p)}return read.call(fs,fd,b,o,n,p)}
 syncBuiltinESMExports();`)
 const run=(target=null,truncate=false,change=false,replace='')=>spawnSync(process.execPath,[...(target?['--require',hook]:[]),verifier,source],{encoding:'utf8',env:{...process.env,LR_MONITORED:target?path.join(source,target):'',LR_SIM_TRUNCATE:truncate?'1':'0',LR_SIM_CHANGE:change?'1':'0',LR_SIM_REPLACE:replace,LR_HELD:path.join(root,'held-original')},timeout:10000})
 return {source,entries,manifests,run}
}
test('valid snapshot including empty file passes with bounded short payload reads',t=>{
 const f=fixture(t), result=f.run('nested/source.txt')
 assert.equal(result.status,0,result.stderr)
 assert.match(result.stdout,/Verified 2 source files/)
 assert.doesNotMatch(result.stderr,/PROHIBITED BULK READ|READ TOO LARGE/)
 const bytes=Buffer.alloc(150*1024,0x61);fs.writeFileSync(path.join(f.source,'nested/source.txt'),bytes)
 f.manifests([{...f.entries[0]},{...f.entries[1],bytes:bytes.length,sha256:hash(bytes)}]);const multiple=f.run('nested/source.txt');assert.equal(multiple.status,0,multiple.stderr)
})
test('incorrect actual size fails without bulk reading unexpected payload',t=>{
 const f=fixture(t)
 fs.writeFileSync(path.join(f.source,'nested/source.txt'),Buffer.alloc(128*1024))
 const result=f.run('nested/source.txt')
 assert.equal(result.status,1)
 assert.doesNotMatch(result.stderr,/PROHIBITED BULK READ|READ TOO LARGE/)
 assert.match(result.stderr,/Source verification failed/)
 assert(!result.stderr.includes(f.source))
})
test('oversized metadata is refused before a bulk read',t=>{
 const f=fixture(t)
 const bad=path.join(f.source,'PUBLIC_MANIFEST.json')
 fs.truncateSync(bad,32*1024*1024+1) // sparse synthetic file, no data acquisition
 const result=f.run('PUBLIC_MANIFEST.json')
 assert.equal(result.status,1)
 assert.doesNotMatch(result.stderr,/PROHIBITED BULK READ|READ TOO LARGE/)
 f.manifests();fs.truncateSync(path.join(f.source,'SHA256SUMS'),32*1024*1024+1)
 const sums=f.run('SHA256SUMS');assert.equal(sums.status,1);assert.doesNotMatch(sums.stderr,/PROHIBITED BULK READ|READ TOO LARGE/)
})
test('hash mismatch, early EOF and an unexpected file fail closed',t=>{
 const f=fixture(t)
 const file=path.join(f.source,'nested/source.txt')
 const prior=fs.readFileSync(file);prior[0]^=1;fs.writeFileSync(file,prior)
 assert.equal(f.run().status,1)
 fs.writeFileSync(file,Buffer.from('synthetic source material'))
 assert.equal(f.run('nested/source.txt',true).status,1)
 assert.equal(f.run('nested/source.txt',false,true).status,1)
 fs.writeFileSync(path.join(f.source,'extra.txt'),'extra')
 assert.equal(f.run().status,1)
})
test('unsafe manifest paths, duplicate folded names and altered sums remain rejected',t=>{
 const f=fixture(t)
 f.manifests([...f.entries,{path:'../outside.txt',bytes:0,sha256:hash('')}]);assert.equal(f.run().status,1)
 f.manifests([...f.entries,{path:'EMPTY.txt',bytes:0,sha256:hash('')}]);assert.equal(f.run().status,1)
 f.manifests();fs.appendFileSync(path.join(f.source,'SHA256SUMS'),'extra');assert.equal(f.run().status,1)
})

test('pathname replaced after open does not verify old descriptor bytes',t=>{
 const f=fixture(t), result=f.run('nested/source.txt',false,false,'file')
 assert.equal(fs.readFileSync(path.join(f.source,'nested/source.txt'),'utf8'),'different synthetic source')
 assert.equal(result.status,1,result.stdout+result.stderr)
 assert.match(result.stderr,/Source verification failed/)
 assert(!result.stderr.includes(f.source))
})
test('pathname changed to a leaf symlink after open is refused',{skip:process.platform==='win32'?'requires POSIX symlink fixture':false},t=>{
 const f=fixture(t), result=f.run('nested/source.txt',false,false,'link')
 assert(fs.lstatSync(path.join(f.source,'nested/source.txt')).isSymbolicLink())
 assert.equal(result.status,1,result.stdout+result.stderr)
 assert.match(result.stderr,/Source verification failed/)
 assert(!result.stderr.includes(f.source))
})

test('pathname replacement after final descriptor stat is refused',t=>{
 const f=fixture(t), result=f.run('nested/source.txt',false,false,'final-file')
 assert.equal(fs.readFileSync(path.join(f.source,'nested/source.txt'),'utf8'),'different synthetic source')
 assert.equal(result.status,1,result.stdout+result.stderr)
 assert.match(result.stderr,/Source verification failed/)
 assert(!result.stderr.includes(f.source))
})
test('manifest pathname replacement is also refused',t=>{
 const f=fixture(t), result=f.run('PUBLIC_MANIFEST.json',false,false,'file')
 assert.equal(fs.readFileSync(path.join(f.source,'PUBLIC_MANIFEST.json'),'utf8'),'different synthetic source')
 assert.equal(result.status,1,result.stdout+result.stderr)
 assert.match(result.stderr,/Source verification failed/)
 assert(!result.stderr.includes(f.source))
})

function addFile(f,name,body='synthetic namespace fixture'){
 const bytes=Buffer.from(body), at=path.join(f.source,...name.split('/'))
 fs.mkdirSync(path.dirname(at),{recursive:true});fs.writeFileSync(at,bytes)
 f.entries.push({path:name,bytes:bytes.length,sha256:hash(bytes)})
 f.manifests()
}
function portableRefusal(f){
 const result=f.run();assert.equal(result.status,1,result.stdout+result.stderr)
 assert.match(result.stderr,/Source verification failed/);assert(!result.stderr.includes(f.source))
}
const caseFixture={skip:process.platform==='win32'||process.platform==='darwin'?'requires case-sensitive synthetic filesystem':false}
test('case-conflicting directory prefixes are refused',caseFixture,t=>{
 const f=fixture(t);addFile(f,'Nested/other.txt');portableRefusal(f)
})
test('case-folded file and directory conflicts are refused',caseFixture,t=>{
 const f=fixture(t);addFile(f,'EMPTY.TXT/other.txt');portableRefusal(f)
})
test('an empty case-folded directory alias also fails the actual walk',caseFixture,t=>{
 const f=fixture(t);fs.mkdirSync(path.join(f.source,'NESTED'));portableRefusal(f)
})
test('empty unsafe directory names are refused even without manifest entries',t=>{
 const f=fixture(t);fs.mkdirSync(path.join(f.source,'.git'));portableRefusal(f)
})
test('Windows reserved superscript device components are refused',{skip:process.platform==='win32'?'requires a filesystem permitting the invalid portable name':false},t=>{
 const f=fixture(t);addFile(f,'nested/COM¹.txt');portableRefusal(f)
})
test('shared directory prefixes and safe empty directories remain valid',t=>{
 const f=fixture(t);addFile(f,'nested/other.txt');addFile(f,'nested/deeper/leaf.txt')
 fs.mkdirSync(path.join(f.source,'unused'));const result=f.run();assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/Verified 4 source files/)
})
