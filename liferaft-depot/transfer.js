'use strict';
// Owner-process only. Store immutable verified payloads, never serve staging.
// The caller must supply a trusted local directory and authenticated owner approval.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {readCatalog}=require('./catalog');
const MAX_CHUNK=256*1024;
// Sessions share an owner-process lock per staged hash during asynchronous verification.
const finishing=new Set();
// Explicit entry point for callers that cannot accept legacy fallback.
function guardedSession(root,options){
 if(!Object.hasOwn(options,'finishGuard'))throw Error('finish-guard');
 return session(root,options);
}
function session(root,options){
 const {catalogBytes,signature,trustedKey,minimumRevision=0,id,approvedIds,availableBytes}=options;
 const catalog=readCatalog(catalogBytes,signature,trustedKey,{minimumRevision});
 const e=catalog.entries.find(x=>x.manifest.id===id);
 if(!e||!Array.isArray(approvedIds)||!approvedIds.includes(id)||e.rights!=='redistributable')throw Error('approval');
 if(!Number.isSafeInteger(availableBytes)||availableBytes<0)throw Error('budget');
 // A guarded session cannot revert to the original one-time approval.
 // The owner host supplies a synchronous, side-effect-free decision and
 // permanently aborts this signal on cancellation or authority loss.
 let checkFinish=()=>{};
 if('finishGuard' in options){
  const {signal,authorize}=options.finishGuard??{};
  if(!(signal instanceof AbortSignal)||typeof authorize!=='function')throw Error('finish-guard');
  const scope=Object.freeze({id,revision:catalog.revision,version:e.manifest.version,
   catalog:crypto.createHash('sha256').update(catalogBytes).digest('hex'),
   digest:e.media_hash,bytes:e.download_bytes});
  let denied=false;
  checkFinish=()=>{
   if(signal.aborted)throw Error('cancelled');
   if(denied)throw Error('approval');
   let decision;
   try{decision=authorize(scope);if(decision instanceof Promise)decision.catch(()=>{})}
   catch{decision=false}
   if(signal.aborted)throw Error('cancelled');
   if(decision!==true){denied=true;throw Error('approval')}
  };
 }
 const dir=path.resolve(root);
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 if(fs.realpathSync(dir)!==dir)throw Error('directory');
 const part=path.join(dir,e.media_hash+'.part'),done=path.join(dir,e.media_hash+'.lrpack');
 function size(file){try{const s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1)throw Error('unsafe-file');return s.size}catch(err){if(err.code==='ENOENT')return null;throw err}}
 function status(){const complete=size(done);if(complete!==null){if(complete!==e.download_bytes)throw Error('integrity');return {state:'verified-store',received:complete,total:e.download_bytes}}const n=size(part)??0;if(n>e.download_bytes)throw Error('integrity');return {state:'staging',received:n,total:e.download_bytes}}
 function append(offset,bytes){if(finishing.has(part))throw Error('busy');const s=status();if(s.state!=='staging'||offset!==s.received||!Buffer.isBuffer(bytes)||bytes.length<1||bytes.length>MAX_CHUNK||offset+bytes.length>e.download_bytes)throw Error('chunk');
 if(e.download_bytes-s.received>availableBytes)throw Error('budget');
 const fd=fs.openSync(part,offset===0&&size(part)===null?'wx':'r+');
 // Short writes may succeed, but a stalled write must return control to the caller.
 // On failure, status() reports the actual staged prefix for an exact-offset retry.
 try{if(fs.fstatSync(fd).size!==offset)throw Error('offset');let n=0;while(n<bytes.length){const written=fs.writeSync(fd,bytes,n,bytes.length-n,offset+n);if(written<=0)throw Error('write-no-progress');n+=written}fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
 return status()}
 async function verify(file){const hash=crypto.createHash('sha256');let length=0;for await(const b of fs.createReadStream(file,{highWaterMark:MAX_CHUNK})){length+=b.length;if(length>e.download_bytes)throw Error('integrity');hash.update(b)}if(length!==e.download_bytes||hash.digest('hex')!==e.media_hash)throw Error('integrity')}
 async function finish(){if(finishing.has(part))throw Error('busy');finishing.add(part);try{checkFinish();const s=status();if(s.received!==e.download_bytes)throw Error('incomplete');
 if(s.state==='verified-store'){await verify(done);checkFinish();return {state:'verified',hash:e.media_hash}}
 if(size(part)===null){fs.closeSync(fs.openSync(part,'wx'))}
 await verify(part);
 // Atomic in the same directory, no activation or extraction. Serialize sessions per hash.
 if(size(done)!==null)throw Error('already-exists');
 checkFinish();fs.renameSync(part,done);
 return {state:'verified',hash:e.media_hash}}finally{finishing.delete(part)}}
 // Restart only with fresh owner approval, and never remove a verified payload.
 function discard(approved=false){if(approved!==true)throw Error('approval');if(finishing.has(part))throw Error('busy');if(size(done)!==null)throw Error('verified-store');if(size(part)!==null)fs.unlinkSync(part);return status()}
 return {status,append,finish,discard}
}
module.exports={session,guardedSession,MAX_CHUNK};
