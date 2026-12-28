'use strict';
const {test,after}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {session,MAX_CHUNK}=require('./transfer');
const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
const payload=Buffer.from('example trusted payload');
const manifest=require('../liferaft-shared/fixtures/examples')['content-manifest.json'].good[0];
const entry={manifest,category:'safety',priority:0,license:'CC0-1.0',rights:'redistributable',source:'Example publisher',download_bytes:payload.length,installed_bytes:2100,media_hash:crypto.createHash('sha256').update(payload).digest('hex'),storage:'disk',languages:['en'],region:'Example'};
const catalogBytes=Buffer.from(JSON.stringify({schema:'liferaft.depot-catalog/1',revision:2,created:'2026-12-26',entries:[entry]}));
const signature=crypto.sign(null,catalogBytes,privateKey),dirs=[];
function dir(){const x=fs.mkdtempSync(path.join(os.tmpdir(),'lr-staging-'));dirs.push(x);return x}
function make(root,over={}){return session(root,{catalogBytes,signature,trustedKey:publicKey,id:manifest.id,approvedIds:[manifest.id],availableBytes:payload.length,...over})}
after(()=>{for(const x of dirs)fs.rmSync(x,{recursive:true,force:true})});
test('resume from exact offset and verify before atomic store',async()=>{const root=dir(),s=make(root);s.append(0,payload.subarray(0,5));a.equal(make(root).status().received,5);const r=make(root);r.append(5,payload.subarray(5));a.equal((await r.finish()).state,'verified');a.deepEqual(fs.readFileSync(path.join(root,entry.media_hash+'.lrpack')),payload);a.equal((await make(root).finish()).state,'verified')});
test('corrupted payload does not promote',async()=>{const root=dir(),s=make(root);s.append(0,Buffer.alloc(payload.length));await a.rejects(s.finish(),/integrity/);a.equal(fs.existsSync(path.join(root,entry.media_hash+'.lrpack')),false)});
test('unapproved, insufficient budget, offset, oversize and incomplete fail closed',async()=>{const root=dir();a.throws(()=>make(root,{approvedIds:[]}),/approval/);a.throws(()=>make(root,{minimumRevision:3}),/catalog/);a.throws(()=>make(root,{availableBytes:0}).append(0,payload),/budget/);const s=make(root);a.throws(()=>s.append(1,payload),/chunk/);a.throws(()=>s.append(0,Buffer.alloc(MAX_CHUNK+1)),/chunk/);await a.rejects(s.finish(),/incomplete/)});
test('completed file reverified, modified payload rejected',async()=>{const root=dir(),s=make(root);s.append(0,payload);await s.finish();fs.writeFileSync(path.join(root,entry.media_hash+'.lrpack'),Buffer.alloc(payload.length));await a.rejects(s.finish(),/integrity/)});

test('an approved restart recovers a full corrupt stage, but never deletes the verified store',async()=>{
 const root=dir(),s=make(root),part=path.join(root,entry.media_hash+'.part'),done=path.join(root,entry.media_hash+'.lrpack');
 s.append(0,Buffer.alloc(payload.length));
 await a.rejects(s.finish(),/integrity/);
 a.deepEqual(s.status(),{state:'staging',received:payload.length,total:payload.length});
 a.throws(()=>s.append(payload.length,payload),/chunk/);
 a.throws(()=>s.discard(),/approval/);
 a.deepEqual(fs.readFileSync(part),Buffer.alloc(payload.length));
 a.deepEqual(make(root).discard(true),{state:'staging',received:0,total:payload.length});
 a.throws(()=>s.append(payload.length,payload),/chunk/);
 s.append(0,payload);
 a.equal((await s.finish()).state,'verified');
 a.deepEqual(fs.readFileSync(done),payload);
 a.throws(()=>make(root).discard(true),/verified-store/);
 a.deepEqual(fs.readFileSync(done),payload);
});
test('restart cannot remove staging while another session verifies the same hash',async()=>{
 const root=dir(),s=make(root),r=make(root),part=path.join(root,entry.media_hash+'.part');
 s.append(0,payload);
 const finishing=s.finish();
 try{
  a.throws(()=>r.discard(true),/busy/);
  await a.rejects(r.finish(),/busy/);
  a.deepEqual(fs.readFileSync(part),payload);
 }finally{a.equal((await finishing).state,'verified')}
 a.equal((await r.finish()).state,'verified');
});
test('restart refuses a multiply-linked staging file without deleting either link',()=>{
 const root=dir(),s=make(root),part=path.join(root,entry.media_hash+'.part'),other=path.join(root,'synthetic.bin');
 fs.writeFileSync(other,payload);
 fs.linkSync(other,part);
 a.throws(()=>s.discard(true),/unsafe-file/);
 a.deepEqual(fs.readFileSync(part),payload);
 a.deepEqual(fs.readFileSync(other),payload);
});

test('short staging writes append the entire chunk before reporting its new offset',async(t)=>{
 const root=dir(),s=make(root),part=path.join(root,entry.media_hash+'.part'),originalWrite=fs.writeSync;
 let calls=0;
 t.mock.method(fs,'writeSync',(fd,bytes,offset,length,position)=>{
  calls++;
  return originalWrite(fd,bytes,offset,Math.min(length,3),position);
 });
 a.deepEqual(s.append(0,payload),{state:'staging',received:payload.length,total:payload.length});
 a.ok(calls>1);
 a.deepEqual(fs.readFileSync(part),payload);
 t.mock.restoreAll();
 a.equal((await s.finish()).state,'verified');
});
test('zero write progress fails promptly and the staged prefix can be retried',async(t)=>{
 const root=dir(),s=make(root),part=path.join(root,entry.media_hash+'.part'),done=path.join(root,entry.media_hash+'.lrpack'),originalWrite=fs.writeSync;
 let calls=0;
 t.mock.method(fs,'writeSync',(fd,bytes,offset,length,position)=>{
  if(++calls===1)return originalWrite(fd,bytes,offset,5,position);
  if(calls===2)return 0;
  throw Error('unexpected retry after zero progress');
 });
 a.throws(()=>s.append(0,payload),/write-no-progress/);
 a.equal(calls,2);
 t.mock.restoreAll();
 a.deepEqual(fs.readFileSync(part),payload.subarray(0,5));
 a.equal(fs.existsSync(done),false);
 const r=make(root);
 a.deepEqual(r.status(),{state:'staging',received:5,total:payload.length});
 await a.rejects(r.finish(),/incomplete/);
 a.throws(()=>r.append(0,payload),/chunk/);
 r.append(5,payload.subarray(5));
 a.equal((await r.finish()).state,'verified');
 a.deepEqual(fs.readFileSync(done),payload);
});
test('ENOSPC after a short write preserves the exact retry offset and never promotes early',async(t)=>{
 const root=dir(),s=make(root),part=path.join(root,entry.media_hash+'.part'),done=path.join(root,entry.media_hash+'.lrpack'),originalWrite=fs.writeSync;
 let calls=0;
 t.mock.method(fs,'writeSync',(fd,bytes,offset,length,position)=>{
  if(++calls===1)return originalWrite(fd,bytes,offset,5,position);
  throw Object.assign(Error('No space left'),{code:'ENOSPC'});
 });
 a.throws(()=>s.append(0,payload),{code:'ENOSPC'});
 t.mock.restoreAll();
 a.deepEqual(fs.readFileSync(part),payload.subarray(0,5));
 a.equal(fs.existsSync(done),false);
 const r=make(root);
 a.equal(r.status().received,5);
 a.throws(()=>r.append(0,payload),/chunk/);
 r.append(5,payload.subarray(5));
 a.equal((await r.finish()).state,'verified');
 a.deepEqual(fs.readFileSync(done),payload);
});
