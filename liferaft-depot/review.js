'use strict'
// Owner process, one serialized writer per private publisher directory.
// Review immutable archives in place. No extraction, web routes or device writes.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {isDeepStrictEqual}=require('node:util')
const {readCatalog,select}=require('./catalog')
const hash=data=>crypto.createHash('sha256').update(data).digest('hex')
const rootOf=root=>{
 const dir=path.resolve(root)
 if(fs.realpathSync(dir)!==dir)throw Error('directory')
 return dir
}
function regular(file){
 const st=fs.lstatSync(file)
 if(!st.isFile()||st.nlink!==1||st.isSymbolicLink())throw Error('unsafe file')
 return st.size
}
function inspect(dir,e,key,capture){
 const source=path.join(dir,e.media_hash+'.lrpack')
 if(regular(source)!==e.download_bytes)throw Error('size')
 const fd=fs.openSync(source,'r')
 try{
  const outer=crypto.createHash('sha256')
  let offset=0
  function read(n){
   const buf=Buffer.alloc(n)
   let used=0
   while(used<n){
    const got=fs.readSync(fd,buf,used,n-used,offset)
    if(!got)throw Error('incomplete')
    used+=got;offset+=got
   }
   outer.update(buf)
   return buf
  }
  const header=read(16),length=header.readUInt32LE(8),signed=header.readUInt32LE(12)
  if(!header.subarray(0,8).equals(Buffer.from('LRPACK01'))||!length||length>98304||signed>80)throw Error('header')
  const raw=read(length),sig=read(signed)
  if(!signed||key?.type!=='public'||key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails.namedCurve!=='prime256v1'||
     !crypto.verify('sha256',raw,key,sig))throw Error('publisher')
  const m=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw))
  if(!isDeepStrictEqual(m,e.manifest))throw Error('manifest')
  const paths=new Set()
  for(const item of m.files){
   if(paths.has(item.path))throw Error('duplicate file')
   paths.add(item.path)
   const fileHash=crypto.createHash('sha256')
   for(let left=item.size;left;){
    const n=Math.min(left,65536)
    const chunk=read(n)
    fileHash.update(chunk);left-=n
    if(capture)capture(item,chunk)
   }
   if(fileHash.digest('hex')!==item.sha256)throw Error('file integrity')
  }
  if(offset!==e.download_bytes||outer.digest('hex')!==e.media_hash)throw Error('archive integrity')
 }finally{fs.closeSync(fd)}
}
function review(root,request){
 const dir=rootOf(root)
 const {catalogBytes,signature,trustedKey,minimumRevision=0,approvedIds,profile,device,publishers}=request
 const catalog=readCatalog(catalogBytes,signature,trustedKey,{minimumRevision})
 const selection=select(catalog,profile,device,{approvedIds})
 if(!selection.ids.length||selection.skipped.length)throw Error('incomplete selection')
 const packages=selection.ids.map(id=>{
  const e=catalog.entries.find(entry=>entry.manifest.id===id)
  const m=e.manifest
  inspect(dir,e,publishers.get(m.publisher))
  return {id,version:m.version,created:m.created,origin:e.source,publisher:m.publisher,region:e.region,
   languages:e.languages,license:e.license,bytes:e.installed_bytes,archive:e.media_hash,files:m.files.length}
 })
 const result={catalog:hash(catalogBytes),revision:catalog.revision,product:device.product,packages}
 return {...result,approval:hash(JSON.stringify(result))}
}
function current(root){
 const file=path.join(rootOf(root),'reviewed.json')
 try{
  if(regular(file)>1024)throw Error('record')
  const entry=JSON.parse(fs.readFileSync(file,'utf8'))
  if(!/^[0-9a-f]{64}$/.test(entry.active)||!(entry.previous===null||/^[0-9a-f]{64}$/.test(entry.previous))||
     !Number.isSafeInteger(entry.high)||entry.high<0||!/^[0-9a-f]{64}$/.test(entry.catalog))throw Error('record')
  return entry
 }catch(e){if(e.code==='ENOENT')return null;throw e}
}
function commit(root,request,{approval,expected,rollback=false}){
 const dir=rootOf(root),before=current(dir)
 if((before?.active??null)!==expected)throw Error('changed')
 const next=review(dir,request)
 if(next.approval!==approval)throw Error('approval')
 if(before?.active===approval)return before
 if(rollback){
  if(before?.previous!==approval)throw Error('rollback')
 }else{
  const fence=path.join(dir,'catalog-revision.json')
  if(regular(fence)>512)throw Error('revision')
  const checkpoint=JSON.parse(fs.readFileSync(fence,'utf8'))
  if(next.revision!==checkpoint.revision||next.catalog!==checkpoint.fingerprint||
     next.revision<before?.high||(next.revision===before?.high&&next.catalog!==before.catalog))throw Error('revision')
 }
 const record={active:approval,previous:expected,high:rollback?before.high:next.revision,catalog:rollback?before.catalog:next.catalog}
 const tmp=path.join(dir,crypto.randomUUID()+'.pending')
 fs.writeFileSync(tmp,JSON.stringify(record),{flag:'wx',mode:0o600,flush:true})
 fs.renameSync(tmp,path.join(dir,'reviewed.json'))
 return record
}
// Private owner process only. Read the same bytes we verify and never extract paths.
function readGuide(root,request,{packageId,itemId,language,today}){
 const before=current(root)
 if(!before)throw Error('inactive')
 const active=review(root,request)
 if(active.approval!==before.active)throw Error('inactive')
 const catalog=readCatalog(request.catalogBytes,request.signature,request.trustedKey)
 const e=catalog.entries.find(entry=>entry.manifest.id===packageId)
 if(!e||!active.packages.some(p=>p.id===packageId))throw Error('unapproved')
 const m=e.manifest
 const checker=require('../liferaft-shared/js/schema').create(require('../liferaft-shared/js/load-schemas').readAll())
 function document(name,schema){
  const chunks=[]
  inspect(rootOf(root),e,request.publishers.get(m.publisher),(file,chunk)=>{
   if(file.path!==name)return
   if(file.size>512*1024)throw Error('document too large')
   chunks.push(chunk)
  })
  if(!chunks.length)throw Error('missing document')
  const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))
  if(checker.validate(schema+'.json',data).length)throw Error(schema)
  return data
 }
 const index=document(m.index,'content-index')
 const entries=index.items.filter(i=>i.id===itemId)
 if(index.package!==m.id||index.version!==m.version||entries.length!==1)throw Error('index mismatch')
 const item=entries[0]
 if(item.kind!=='guide'||!item.languages.includes(language)||!e.languages.includes(language)||
    !Object.hasOwn(item.files,language)||item.license!==e.license)throw Error('unsupported guide')
 const ref=item.files[language],file=m.files.find(f=>f.path===ref.path)
 if(!file||file.size!==ref.size||file.sha256!==ref.sha256)throw Error('reference mismatch')
 const guide=document(ref.path,'guide-document')
 if(guide.language!==language||guide.verified!==item.verified)throw Error('guide mismatch')
 const valid=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d
 if(!valid(item.verified)||item.expires!==undefined&&(!valid(item.expires)||item.expires<item.verified))throw Error('review dates')
 if(current(root)?.active!==before.active)throw Error('changed')
 const status=!valid(today)||today<item.verified?'clock unknown':!item.expires?'expiry unknown':today>item.expires?'expired':'within review period'
 const metadata={packageId,itemId,language,region:e.region,version:m.version,source:item.source,
  license:item.license,verified:item.verified,expires:item.expires,bytes:file.size,status}
 return status==='within review period'?{...metadata,guide}:metadata
}
module.exports={review,current,commit,readGuide}
