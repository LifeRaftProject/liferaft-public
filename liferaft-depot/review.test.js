'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto')
const {pack}=require('../liferaft-shared/tools/make-lrpack')
const examples=require('../liferaft-shared/fixtures/examples')
const {session}=require('./transfer')
const {review,commit,current}=require('./review')
const publisher=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'})
const authority=crypto.generateKeyPairSync('ed25519')
const hash=b=>crypto.createHash('sha256').update(b).digest('hex')
function temp(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lr-review-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 return fs.realpathSync(dir)
}
async function stage(root,n,fault=''){
 const manifest=structuredClone(examples['content-manifest.json'].good[0])
 let data=Buffer.from(JSON.stringify({example:n}))
 const files={}
 manifest.version='1.0.'+n
 manifest.files=[{path:'index.json',size:data.length,sha256:hash(data)}]
 if(fault.startsWith('guide')){
  const index=structuredClone(examples['content-index.json'].good[0])
  index.version=manifest.version
  const item=index.items[0],doc=examples['guide-document.json'].good[0]
  const text=Buffer.from(JSON.stringify(doc))
  const file={path:'guide.json',size:text.length,sha256:hash(text)}
  files[file.path]=text
  delete item.map
  Object.assign(item,{id:'sample',kind:'guide',section:'water',languages:['en'],files:{en:{...file}},expires:'2027-01-01'})
  if(fault==='guide mismatch')item.files.en.size++
  if(fault==='guide stale')index.version='0.0.1'
  if(fault==='guide duplicate')index.items.push(item)
  data=Buffer.from(JSON.stringify(index))
  manifest.files=[{path:'index.json',size:data.length,sha256:hash(data)},file]
 }
 const raw=JSON.stringify(manifest)
 const sig=crypto.sign('sha256',Buffer.from(raw),publisher.privateKey)
 if(fault==='bad file')data[0]^=1
 if(fault==='bad signature')sig[5]^=1
 let payload=pack(raw,{'index.json':data,...files},fault==='unsigned'?null:sig)
 if(fault==='extra')payload=Buffer.concat([payload,Buffer.from('x')])
 if(fault==='header')payload[0]=0
 if(fault==='mismatch')manifest.version='2.0.0'
 const entry={manifest,category:'safety',priority:0,license:'CC0-1.0',rights:'redistributable',source:'Example publisher',
  download_bytes:payload.length,installed_bytes:manifest.files.reduce((sum,f)=>sum+f.size,0),media_hash:hash(payload),storage:'disk',languages:['en'],region:'Example'}
 const catalogBytes=Buffer.from(JSON.stringify({schema:'liferaft.depot-catalog/1',revision:n,created:'2026-12-26',entries:[entry]}))
 const request={catalogBytes,signature:crypto.sign(null,catalogBytes,authority.privateKey),trustedKey:authority.publicKey,
  publishers:new Map([[manifest.publisher,publisher.publicKey]]),device:{product:'mini',storage:'disk',version:'0.1.3',freeBytes:1024},
  id:manifest.id,approvedIds:[manifest.id],availableBytes:1000000,profile:examples['content-profile.json'].good[0]}
 if(fault.startsWith('guide'))request.device.freeBytes=50000
 const transfer=session(root,request)
 transfer.append(0,payload)
 await transfer.finish()
 return request
}
test('read only approved guide bytes within review dates, including after rollback',async t=>{
 const {readGuide}=require('./review')
 const root=temp(t),a=await stage(root,1,'guide')
 const get=(r,options)=>readGuide(root,r,{packageId:r.id,itemId:'sample',language:'en',today:'2027-01-01',...options})
 assert.throws(()=>get(a),/inactive/)
 const first=review(root,a).approval
 commit(root,a,{approval:first,expected:null})
 assert.equal(get(a).guide.guides[0].id,'example-guide')
 assert.equal(get(a,{today:'2027-01-02'}).status,'expired')
 for(const today of ['2027-01-02','2026-12-01','2026-02-30',undefined])assert.equal(get(a,{today}).guide,undefined)
 assert.throws(()=>get(a,{language:'es'}),/unsupported/)
 assert.throws(()=>get({...a,approvedIds:[]}))
 assert.throws(()=>get(a,{packageId:'other'}),/unapproved/)
 const b=await stage(root,2,'guide'),second=review(root,b).approval
 commit(root,b,{approval:second,expected:first})
 assert.throws(()=>get(a),/inactive/)
 assert.equal(get(b).version,'1.0.2')
 commit(root,a,{approval:first,expected:second,rollback:true})
 assert.equal(get(a).version,'1.0.1')
 const file=path.join(root,review(root,a).packages[0].archive+'.lrpack')
 const buf=fs.readFileSync(file);buf[buf.length-1]^=1;fs.writeFileSync(file,buf)
 assert.throws(()=>get(a),/integrity/)
})
for(const fault of ['guide mismatch','guide duplicate','guide stale'])test(fault,async t=>{
 const root=temp(t),a=await stage(root,1,fault)
 commit(root,a,{approval:review(root,a).approval,expected:null})
 assert.throws(()=>require('./review').readGuide(root,a,{packageId:a.id,itemId:'sample',language:'en',today:'2027-01-01'}),/mismatch/)
})
test('packer to store to approved review, interruption, rollback and revision floor',async t=>{
 const dir=temp(t),a=await stage(dir,1)
 const first=review(dir,a).approval
 assert.equal(current(dir),null)
 assert.throws(()=>commit(dir,a,{expected:null,approval:'wrong'}),/approval/)
 commit(dir,a,{expected:null,approval:first})
 const b=await stage(dir,2)
 const second=review(dir,b).approval
 fs.writeFileSync(path.join(dir,'interrupted.pending'),'{')
 assert.equal(current(dir).active,first)
 assert.throws(()=>commit(dir,b,{approval:second,expected:null}),/changed/)
 const saved=commit(dir,b,{approval:second,expected:first})
 assert.deepEqual(commit(dir,b,{approval:second,expected:second}),saved)
 assert.throws(()=>commit(dir,a,{approval:first,expected:second}),/revision/)
 assert.throws(()=>commit(dir,{...a,minimumRevision:2},{approval:first,expected:second,rollback:true}),/catalog/)
 assert.equal(commit(dir,a,{approval:first,expected:second,rollback:true}).high,2)
 assert.equal(current(dir).active,first)
 assert.equal(commit(dir,b,{approval:second,expected:first}).active,second)
})
test('independent inner file checks, signature and manifest before changing selection',async t=>{
 const dir=temp(t),a=await stage(dir,1)
 const first=review(dir,a).approval
 commit(dir,a,{expected:null,approval:first})
 let revision=1
 for(const [fault,error] of [['bad file',/file integrity/],['bad signature',/publisher/],['unsigned',/publisher/],['extra',/archive integrity/],['header',/header/],['mismatch',/manifest/]]){
  const b=await stage(dir,++revision,fault)
  assert.throws(()=>review(dir,b),error)
  assert.equal(current(dir).active,first)
 }
})
test('reverify local bytes and permissions even after approval',async t=>{
 const dir=temp(t),a=await stage(dir,1),result=review(dir,a)
 assert.throws(()=>review(dir,{...a,approvedIds:[]}))
 assert.throws(()=>review(dir,{...a,publishers:new Map()}),/publisher/)
 assert.throws(()=>review(dir,{...a,device:{...a.device,version:'0.0.1'}}))
 assert.throws(()=>review(dir,{...a,device:{...a.device,freeBytes:0}}))
 const file=path.join(dir,result.packages[0].archive+'.lrpack')
 const buf=fs.readFileSync(file);buf[buf.length-1]^=1;fs.writeFileSync(file,buf)
 assert.throws(()=>commit(dir,a,{approval:result.approval,expected:null}),/integrity/)
 assert.equal(current(dir),null)
})
