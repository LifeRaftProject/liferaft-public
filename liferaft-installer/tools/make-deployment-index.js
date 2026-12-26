'use strict';
// Create a candidate release index. Sign exact index.json bytes offline after review.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {key,signed,verifyManifest}=require('../lib/remote-release'),d=require('../../liferaft-shared/js/deployment'),firmware=require('../lib/firmware');
function sha(bytes){return crypto.createHash('sha256').update(bytes).digest('hex')}
function row(dir,releaseKey,installer=null){
 const k=key(releaseKey),data=fs.readFileSync(path.join(dir,'manifest.json')),sig=fs.readFileSync(path.join(dir,'manifest.sig'));
 if(data.length>131072)throw Error('Manifest too large.');
 const m=signed(data,sig,k);verifyManifest(m,m.version);firmware.load(dir,{release:releaseKey});
 let a=null;if(installer){const info=fs.statSync(installer);if(!info.isFile()||info.size>150*1024*1024)throw Error('Installer size.');a={file:path.basename(installer),size:info.size,sha256:sha(fs.readFileSync(installer))}}
 const r={version:m.version,manifest_sha256:sha(data),installer:a};d.validateIndex({schema:'liferaft.deployment-index/1',revision:1,releases:[r]});return r;
}
function main(){
 const [, ,revision,out,...packages]=process.argv;
 if(!revision||!out||!packages.length)throw Error('Usage: node make-deployment-index.js REVISION NEW_INDEX.json FIRMWARE_DIR[=INSTALLER_ZIP] ...');
 const {release}=JSON.parse(fs.readFileSync(path.join(__dirname,'../trust.json'),'utf8'));
 const releases=packages.map(x=>{const [dir,installer,...extra]=x.split('=');if(extra.length)throw Error('Invalid package argument.');return row(dir,release,installer||null)});
 const index=d.validateIndex({schema:'liferaft.deployment-index/1',revision:Number(revision),releases});
 fs.writeFileSync(out,JSON.stringify(index,null,2)+'\n',{flag:'wx'});console.log('Candidate index created. It is unsigned; review, sign offline, and verify before publication.');
}
if(require.main===module){try{main()}catch(e){console.error(e.message);process.exitCode=1}}
module.exports={row};
