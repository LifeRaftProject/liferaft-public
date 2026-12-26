'use strict';
const {verify,createPublicKey,createHash}=require('node:crypto');
const {create}=require('../liferaft-shared/js/schema');
const {readAll}=require('../liferaft-shared/js/load-schemas');
const {plan}=require('../liferaft-shared/js/selection');
const checker=create(readAll());
function readCatalog(bytes,signature,trustedKey,{minimumRevision=0}={}){
 if(!Buffer.isBuffer(bytes)||bytes.length>4*1024*1024||!Buffer.isBuffer(signature)||signature.length!==64)throw Error('catalog-size');
 const key=trustedKey?.type==='public'?trustedKey:createPublicKey(trustedKey);
 if(key.asymmetricKeyType!=='ed25519'||!verify(null,bytes,key,signature))throw Error('signature');
 const result=JSON.parse(bytes.toString('utf8'));
 if(checker.validate('depot-catalog.json',result).length||result.revision<minimumRevision)throw Error('catalog');
 const ids=new Set();
 for(const e of result.entries){
  if(ids.has(e.manifest.id)||e.manifest.visibility!=='public')throw Error('entry');
  ids.add(e.manifest.id);
  if(e.installed_bytes!==e.manifest.files.reduce((n,f)=>n+f.size,0))throw Error('size');
 }
 return result;
}
function select(catalog,profile,device,{approvedIds=[]}={}){
 const approved=new Set(approvedIds);
 const permitted=catalog.entries.filter(e=>approved.has(e.manifest.id)&&e.rights==='redistributable'&&(e.storage==='embedded'||e.storage===device.storage));
 const filtered={...profile,packages:[...profile.packages].sort((a,b)=>Number(b.required)-Number(a.required)||(catalog.entries.find(e=>e.manifest.id===a.id)?.priority??4)-(catalog.entries.find(e=>e.manifest.id===b.id)?.priority??4))};
 const result=plan(filtered,permitted.map(e=>e.manifest),device);
 const downloadBytes=result.ids.reduce((n,id)=>n+permitted.find(e=>e.manifest.id===id).download_bytes,0);
 if(!Number.isSafeInteger(downloadBytes))throw Error('size');
 return {...result,downloadBytes};
}
function verifyPayload(bytes,entry){
 if(!Buffer.isBuffer(bytes)||bytes.length!==entry.download_bytes||createHash('sha256').update(bytes).digest('hex')!==entry.media_hash)throw Error('integrity');
 return true;
}
module.exports={readCatalog,select,verifyPayload};
