'use strict';
// Synthetic package for local installer tests. Never used in a release or hardware run.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {descriptor,table}=require('./pretend-board');
function factory(){
 const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
 const trust={development:publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex'),release:null};
 function make(dir,version){
  fs.mkdirSync(dir,{recursive:true});
  const boards=[];
  for(const [id,chip,flash,settings,revision] of [['esp32-classic-4mb','esp32',4194304,0x3c0000,3],['xiao-esp32s3-sense','esp32s3',8388608,0x7c0000,null]]){
   const bd=path.join(dir,id);fs.mkdirSync(bd);
   const app=Buffer.alloc(1024*1024,0x5a);descriptor('liferaft-mini',version).copy(app);app.write('LRB1',288);app.fill(0,292,332);app.write(id,292);
   const files=[['partition-table','partition-table.bin',0x8000,table(0x20000)],['app','liferaft-mini.bin',0x20000,app]].map(([role,file,offset,b])=>{fs.writeFileSync(path.join(bd,file),b);return {role,file,offset,size:b.length,sha256:crypto.createHash('sha256').update(b).digest('hex')}});
   boards.push({id,chip,flash_bytes:flash,revision_min:revision,settings:{offset:settings,size:0x20000},card:chip==='esp32s3',files,tested:[]});
  }
  const data=Buffer.from(JSON.stringify({schema:'liferaft.firmware-package/1',channel:'development',version,boards},null,2)+'\n');
  fs.writeFileSync(path.join(dir,'manifest.json'),data);fs.writeFileSync(path.join(dir,'manifest.sig'),crypto.sign(null,data,privateKey).toString('base64'));
  return dir;
 }
 return {make,trust};
}
module.exports={factory};
