'use strict';
// Owner-process only. Store immutable verified payloads, never serve staging.
// The caller must supply a trusted local directory and authenticated owner approval.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {readCatalog}=require('./catalog');
const MAX_CHUNK=256*1024;
function session(root,{catalogBytes,signature,trustedKey,minimumRevision=0,id,approvedIds,availableBytes,reserveBytes=0}){
 const catalog=readCatalog(catalogBytes,signature,trustedKey,{minimumRevision});
 const e=catalog.entries.find(x=>x.manifest.id===id);
 if(!e||!Array.isArray(approvedIds)||!approvedIds.includes(id)||e.rights!=='redistributable')throw Error('approval');
 if(!Number.isSafeInteger(availableBytes)||availableBytes<0)throw Error('budget');
 const dir=path.resolve(root);
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 if(fs.realpathSync(dir)!==dir)throw Error('directory');
 if(!Number.isSafeInteger(reserveBytes)||reserveBytes<0)throw Error('budget');
 // One private root per publisher. Serialize catalog changes in the owner process.
 const pointer=path.join(dir,'catalog-revision.json');
 const fingerprint=crypto.createHash('sha256').update(catalogBytes).digest('hex');
 function revision(advance=false){
  const length=size(pointer);
  if(length!==null){
   if(length>512)throw Error('revision');
   const saved=JSON.parse(fs.readFileSync(pointer,'utf8'));
   if(!Number.isSafeInteger(saved?.revision)||saved.revision<0||!/^[a-f0-9]{64}$/.test(saved.fingerprint))throw Error('revision');
   if(saved.revision>catalog.revision)throw Error('superseded');
   if(saved.revision===catalog.revision){
    if(saved.fingerprint!==fingerprint)throw Error('conflict');
    return;
   }
  }
  if(!advance)throw Error('revision');
  const tmp=pointer+'.'+crypto.randomUUID();
  fs.writeFileSync(tmp,JSON.stringify({revision:catalog.revision,fingerprint}),{flag:'wx',mode:0o600,flush:true});
  fs.renameSync(tmp,pointer);
 }
 function room(bytes){
  const disk=fs.statfsSync(dir,{bigint:true});
  if(disk.bavail*disk.bsize<BigInt(reserveBytes)+BigInt(bytes))throw Error('budget');
 }
 room(4096);
 revision(true);
 let used=0;
 const part=path.join(dir,e.media_hash+'.part'),done=path.join(dir,e.media_hash+'.lrpack');
 function size(file){try{const s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1)throw Error('unsafe-file');return s.size}catch(err){if(err.code==='ENOENT')return null;throw err}}
 function status(){const complete=size(done);if(complete!==null){if(complete!==e.download_bytes)throw Error('integrity');return {state:'verified-store',received:complete,total:e.download_bytes}}const n=size(part)??0;if(n>e.download_bytes)throw Error('integrity');return {state:'staging',received:n,total:e.download_bytes}}
 function append(offset,bytes){const s=status();if(s.state!=='staging'||offset!==s.received||!Buffer.isBuffer(bytes)||bytes.length<1||bytes.length>MAX_CHUNK||offset+bytes.length>e.download_bytes)throw Error('chunk');
 revision();
 if(e.download_bytes-s.received>availableBytes-used-reserveBytes)throw Error('budget');
 room(e.download_bytes-s.received);
 used+=bytes.length;
 const fd=fs.openSync(part,offset===0&&size(part)===null?'wx':'r+');
 try{if(fs.fstatSync(fd).size!==offset)throw Error('offset');let n=0;while(n<bytes.length)n+=fs.writeSync(fd,bytes,n,bytes.length-n,offset+n);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
 return status()}
 async function verify(file){const hash=crypto.createHash('sha256');let length=0;for await(const b of fs.createReadStream(file,{highWaterMark:MAX_CHUNK})){length+=b.length;if(length>e.download_bytes)throw Error('integrity');hash.update(b)}if(length!==e.download_bytes||hash.digest('hex')!==e.media_hash)throw Error('integrity')}
 async function finish(){revision();const s=status();if(s.received!==e.download_bytes)throw Error('incomplete');
 if(s.state==='verified-store'){await verify(done);revision();return {state:'verified',hash:e.media_hash}}
 if(size(part)===null){fs.closeSync(fs.openSync(part,'wx'))}
 await verify(part);
 revision();room(0);
 // Atomic in the same directory, no activation or extraction. Serialize sessions per hash.
 if(size(done)!==null)throw Error('already-exists');fs.renameSync(part,done);
 return {state:'verified',hash:e.media_hash}}
 return {status,append,finish}
}
module.exports={session,MAX_CHUNK};
