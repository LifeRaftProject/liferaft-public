'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const deploy=require('../../liferaft-shared/js/deployment'),packages=require('../../liferaft-shared/js/deployment-packages'),firmware=require('./firmware');
const LIMIT=25*1024*1024,MANIFEST=128*1024;
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
function key(raw){if(typeof raw!=='string'||!/^[a-f0-9]{64}$/.test(raw))throw Error('No production release key is configured.');return crypto.createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),Buffer.from(raw,'hex')]),format:'der',type:'spki'})}
function signed(data,sig,k){if(!Buffer.isBuffer(data)||!Buffer.isBuffer(sig)||sig.length>256||!/^([A-Za-z0-9+/]{86}==)\s*$/.test(sig.toString('ascii'))||!crypto.verify(null,data,k,Buffer.from(sig.toString('ascii').trim(),'base64')))throw Error('Release signature invalid.');return JSON.parse(data.toString('utf8'))}
async function fetchBytes(url,max){
 const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(120000),headers:{Accept:'application/octet-stream, application/json, text/plain'}});
 if(!r.ok||!r.body)throw Error('Release file unavailable.');
 const length=r.headers.get('content-length');if(length&&(!/^\d+$/.test(length)||Number(length)>max))throw Error('Release file too large.');
 const out=[];let size=0;for await(const b of r.body){size+=b.length;if(size>max)throw Error('Release file too large.');out.push(Buffer.from(b))}return Buffer.concat(out,size);
}
function verifyManifest(m,version){
 const ids=new Set(),name=/^[a-z0-9][a-z0-9._-]{0,60}$/i;
 const known={'esp32-classic-4mb':{chip:'esp32',bytes:4194304,settings:0x3c0000,revision:3,boot:0x1000,app:0x1d0000},'xiao-esp32s3-sense':{chip:'esp32s3',bytes:8388608,settings:0x620000,revision:null,boot:0,app:0x300000}};
 if(!m||m.schema!=='liferaft.firmware-package/1'||m.channel!=='release'||m.version!==version||!Array.isArray(m.boards)||m.boards.length<1||m.boards.length>2)throw Error('Firmware manifest does not match release.');
 for(const b of m.boards){const k=known[b.id];if(!k||ids.has(b.id)||b.chip!==k.chip||b.flash_bytes!==k.bytes||!Array.isArray(b.files)||b.files.length!==4||b.revision_min!==k.revision||!b.settings||!Number.isSafeInteger(b.settings.offset)||!Number.isSafeInteger(b.settings.size)||b.settings.offset!==k.settings||b.settings.size!==0x20000||b.settings.offset%4096||b.settings.size%4096||b.settings.offset+b.settings.size>b.flash_bytes)throw Error('Unsupported board manifest.');
  ids.add(b.id);const files=new Set(),roles=new Set(),layout={bootloader:[k.boot,0x8000-k.boot],'partition-table':[0x8000,0x1000],otadata:[0xf000,0x2000],app:[0x20000,k.app]};let end=0;
  for(const f of [...b.files].sort((a,b)=>a.offset-b.offset)){if(!Object.hasOwn(layout,f.role)||roles.has(f.role)||f.offset!==layout[f.role][0]||f.size>layout[f.role][1]||typeof f.file!=='string'||!name.test(f.file)||files.has(f.file.toLowerCase())||!Number.isSafeInteger(f.offset)||f.offset<end||f.offset%4096||!Number.isSafeInteger(f.size)||f.size<1||f.size>LIMIT||f.offset+f.size>b.flash_bytes||! /^[a-f0-9]{64}$/.test(f.sha256)|| (f.offset<b.settings.offset+b.settings.size&&f.offset+f.size>b.settings.offset))throw Error('Unsafe firmware segment.');roles.add(f.role);files.add(f.file.toLowerCase());end=f.offset+f.size}
 }
 return m;
}
async function prepare({profile,releaseKey,root,get=fetchBytes,minimumRevision=0}){
 const k=key(releaseKey),p=packages.parse(profile),base=deploy.base(p.source);
 const load=(name,max)=>get(base+name,max).then(b=>{if(!Buffer.isBuffer(b)||b.length>max)throw Error('Release file too large.');return b});
 await packages.verify(p,get);
 const [idx,sig]=await Promise.all([load('index.json',MANIFEST),load('index.sig',256)]);
 const index=deploy.validateIndex(signed(idx,sig,k));
 if(index.revision<minimumRevision)throw Error('Outdated release index.');
 const chosen=deploy.select(index,p.version),prefix=chosen.version+'/';
 const [data,signature]=await Promise.all([load(prefix+'manifest.json',MANIFEST),load(prefix+'manifest.sig',256)]);
 if(digest(data)!==chosen.manifest_sha256)throw Error('Firmware manifest digest mismatch.');
 const m=verifyManifest(signed(data,signature,k),chosen.version);
 if(p.hardware!=='auto'&&!m.boards.some(b=>b.id===p.hardware))throw Error('No compatible firmware in release.');
 // All boards are validated by existing installer, so fetch all signed boards.
 const dest=path.resolve(root);fs.mkdirSync(dest,{recursive:true,mode:0o700});
 if(fs.realpathSync(dest)!==dest)throw Error('Unsafe destination.');
 const tmp=fs.mkdtempSync(path.join(dest,'incoming-'));
 try{
  fs.writeFileSync(path.join(tmp,'manifest.json'),data,{flag:'wx'});fs.writeFileSync(path.join(tmp,'manifest.sig'),signature,{flag:'wx'});
  for(const b of m.boards){const dir=path.join(tmp,b.id);fs.mkdirSync(dir);for(const f of b.files){const bytes=await load(prefix+b.id+'/'+f.file,f.size);if(bytes.length!==f.size||digest(bytes)!==f.sha256)throw Error('Firmware digest mismatch.');fs.writeFileSync(path.join(dir,f.file),bytes,{flag:'wx'})}}
  firmware.load(tmp,{release:releaseKey});
  const target=path.join(dest,'firmware-'+chosen.version+'-'+digest(data).slice(0,12));
  if(fs.existsSync(target)){const existing=firmware.load(target,{release:releaseKey});if(existing.version!==chosen.version||digest(fs.readFileSync(path.join(target,'manifest.json')))!==digest(data))throw Error('Existing package differs.');fs.rmSync(tmp,{recursive:true,force:true})}else fs.renameSync(tmp,target);
  return {directory:target,version:chosen.version,revision:index.revision,setupYaml:p.setupYaml,installer:chosen.installer,content:p.content};
 }catch(e){fs.rmSync(tmp,{recursive:true,force:true});throw e}
}
module.exports={prepare,verifyManifest,signed,key,fetchBytes};
