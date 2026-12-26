/* Browser-only deployment coordinator. No USB library is loaded here.
 * The adapter must provide audited security-state probes and raw readback.
 * It is intentionally not exposed as a public flasher until verified on hardware.
 */
'use strict';
(function(root,factory){
 const api=factory(typeof module==='object'&&module.exports?require('../../liferaft-shared/js/deployment'):root.LRDeploy,typeof module==='object'&&module.exports?require('../../liferaft-shared/js/deployment-packages'):root.LRPackages);
 if(typeof module==='object'&&module.exports)module.exports=api;else root.LRBrowserFlash=api;
})(globalThis,function(deploy,packages){
 const layouts={
 'esp32-classic-4mb':{chip:'esp32',bytes:4194304,revision:3,settings:0x3c0000,boot:0x1000,app:0x1d0000},
 'xiao-esp32s3-sense':{chip:'esp32s3',bytes:8388608,revision:null,settings:0x620000,boot:0,app:0x300000}
 };
 const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
 const digest=async b=>hex(await crypto.subtle.digest('SHA-256',b));
 const equal=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
 const requireThat=(cond,msg)=>{if(!cond)throw Error(msg)};
 const decode=b=>new TextDecoder('utf-8',{fatal:true}).decode(b);
 const hash=/^[a-f0-9]{64}$/;
 const safeName=/^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/;
 function validateManifest(m,version){
  requireThat(m&&m.schema==='liferaft.firmware-package/1'&&m.channel==='release'&&m.version===version&&Array.isArray(m.boards)&&m.boards.length>=1&&m.boards.length<=2,'Invalid release manifest');
  const seen=new Set();
  for(const b of m.boards){
   const k=Object.hasOwn(layouts,b.id)?layouts[b.id]:null;
   requireThat(k&&!seen.has(b.id)&&b.chip===k.chip&&b.flash_bytes===k.bytes&&b.revision_min===k.revision&&b.settings?.offset===k.settings&&b.settings.size===0x20000&&Array.isArray(b.files)&&b.files.length===4,'Invalid board layout');
   seen.add(b.id);
   const roles=new Set(),names=new Set(),l={bootloader:[k.boot,0x8000-k.boot],'partition-table':[0x8000,0x1000],otadata:[0xf000,0x2000],app:[0x20000,k.app]};
   let end=0;
   for(const f of [...b.files].sort((a,b)=>a.offset-b.offset)){
    requireThat(Object.hasOwn(l,f.role)&&!roles.has(f.role)&&typeof f.file==='string'&&safeName.test(f.file)&&!names.has(f.file.toLowerCase())&&f.offset===l[f.role][0]&&f.offset>=end&&Number.isSafeInteger(f.size)&&f.size>0&&f.size<=l[f.role][1]&&hash.test(f.sha256),'Invalid firmware segment');
    end=f.offset+Math.ceil(f.size/4096)*4096;
    requireThat(end<=b.flash_bytes&&(end<=k.settings||f.offset>=k.settings+0x20000),'Sector overlaps owner settings');
    roles.add(f.role);names.add(f.file.toLowerCase());
   }
  }
  return m;
 }
 async function signed(data,sig,key){
  const text=decode(sig).trim();
  requireThat(/^[A-Za-z0-9+/]{86}==$/.test(text),'Invalid signature format');
  const valid=await crypto.subtle.verify('Ed25519',key,Uint8Array.from(atob(text),c=>c.charCodeAt(0)),data);
  requireThat(valid,'Invalid release signature');
  return JSON.parse(decode(data));
 }
 async function bounded(url,max){
  const r=await fetch(url,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(120000)});
  requireThat(r.ok&&r.body,'Release unavailable');
  const reader=r.body.getReader(),chunks=[];let len=0;
  try{for(;;){const {value,done}=await reader.read();if(done)break;len+=value.length;requireThat(len<=max,'Release exceeds limit');chunks.push(value)}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
  const out=new Uint8Array(len);let p=0;for(const c of chunks){out.set(c,p);p+=c.length}return out;
 }
 // Data is held in private closure, never returned as mutable firmware buffers.
 function session({profile,releaseKey,transport,get=bounded,minimumRevision=0}){
  const p=packages.parse(profile);let state='new',version,revision,board,identity,backup,backupHash,segments;
  let busy=false;
  const atomic=fn=>async(...args)=>{requireThat(!busy,'Operation in progress');busy=true;try{return await fn(...args)}catch(e){state='failed';throw e}finally{busy=false}};
  const load=async (url,max)=>{const b=await get(url,max);requireThat(b instanceof Uint8Array&&b.length<=max,'Invalid download');return Uint8Array.from(b)};
  function inspect(id){
   requireThat(id&&typeof id.id==='string'&&id.id.length>0&&id.secureBoot===false&&id.flashEncryption===false&&id.downloadDisabled===false&&id.rawReadback===true&&id.sectorPreservation===true,'Unknown or protected hardware; use the local installer');
   const matched=Object.keys(layouts).filter(n=>{const k=layouts[n];return k.chip===id.chip&&k.bytes===id.flashBytes&&Number.isInteger(id.revision)&&id.revision>=0&&(k.revision===null||id.revision>=k.revision)});
   requireThat(matched.length===1&&(p.hardware==='auto'||p.hardware===matched[0]),'Wrong chip or flash size');
   // Chip and flash capacity alone cannot prove a Sense carrier or pin layout.
   requireThat(id.board===matched[0],'Confirm exact board model in the audited adapter');
   return matched[0];
  }
  return {
   status:()=>({state,version,revision,board:board?.id,backupHash}),
   prepare:atomic(async()=>{
    requireThat(state==='new','Invalid state');
    requireThat(typeof releaseKey==='string'&&hash.test(releaseKey),'No production release key configured');
    const k=await crypto.subtle.importKey('raw',Uint8Array.from(releaseKey.match(/../g),x=>parseInt(x,16)),{name:'Ed25519'},false,['verify']),base=deploy.base(p.source);
    await packages.verify(p,load);
    const [ib,is]=await Promise.all([load(base+'index.json',131072),load(base+'index.sig',256)]);
    const idx=deploy.validateIndex(await signed(ib,is,k));
    requireThat(idx.revision>=minimumRevision,'Outdated release index');revision=idx.revision;
    const row=deploy.select(idx,p.version);version=row.version;
    const prefix=base+version+'/';const [mb,ms]=await Promise.all([load(prefix+'manifest.json',131072),load(prefix+'manifest.sig',256)]);
    requireThat(await digest(mb)===row.manifest_sha256,'Manifest hash mismatch');
    const manifest=validateManifest(await signed(mb,ms,k),version);
    requireThat(p.hardware==='auto'||manifest.boards.some(b=>b.id===p.hardware),'Board not offered');
    // No port access before signed metadata is verified.
    segments={manifest,prefix};state='prepared';
   }),
   identify:atomic(async()=>{
    requireThat(state==='prepared','Prepare a signed release first');
    const id=await transport.identify(),match=inspect(id);identity={...id};board=segments.manifest.boards.find(b=>b.id===match);
    requireThat(board,'No firmware for detected board');const files=[];
    for(const f of board.files){const bytes=await load(segments.prefix+board.id+'/'+f.file,f.size);requireThat(bytes.length===f.size&&await digest(bytes)===f.sha256,'Firmware hash mismatch');files.push({offset:f.offset,bytes,sha:f.sha256})}
    segments=files;state='identified';
   }),
   backup:atomic(async()=>{
    requireThat(state==='identified','Identify device first');
    const same=await transport.identify();requireThat(inspect(same)===board.id&&same.id===identity.id,'Device changed');
    const a=Uint8Array.from(await transport.read(0,board.flash_bytes)),b=Uint8Array.from(await transport.read(0,board.flash_bytes));
    requireThat(a.length===board.flash_bytes&&equal(a,b),'Backup readback mismatch');
    backup=a;backupHash=await digest(a);state='backup-ready';return {bytes:Uint8Array.from(a),sha256:backupHash};
   }),
   confirmBackup:atomic(async bytes=>{
    requireThat(state==='backup-ready','Backup first');requireThat(bytes instanceof Uint8Array&&bytes.length===board.flash_bytes&&await digest(bytes)===backupHash,'Saved backup verification failed');state='backup-confirmed';
   }),
   install:atomic(async phrase=>{
    requireThat(state==='backup-confirmed'&&phrase==='INSTALL '+board.id,'Explicit install confirmation required');
    const same=await transport.identify();requireThat(inspect(same)===board.id&&same.id===identity.id,'Device changed');
    const current=Uint8Array.from(await transport.read(0,board.flash_bytes));requireThat(equal(current,backup),'Device contents changed since backup');
    state='writing';
    for(const s of segments){requireThat(await digest(s.bytes)===s.sha,'Firmware changed');await transport.writeSegment(s.offset,Uint8Array.from(s.bytes));const read=await transport.read(s.offset,s.bytes.length);requireThat(equal(s.bytes,read),'Flash verify failed')}
    const final=await transport.read(0,board.flash_bytes);
    requireThat(final.length===backup.length,'Final readback incomplete');
    // Compare each untouched sector, not just the owner partition.
    for(let off=0;off<backup.length;off+=4096){if(!segments.some(s=>off>=s.offset&&off<s.offset+Math.ceil(s.bytes.length/4096)*4096)){requireThat(equal(backup.subarray(off,off+4096),final.subarray(off,off+4096)),'Unrelated sector changed')}}
    for(const s of segments)requireThat(equal(s.bytes,final.subarray(s.offset,s.offset+s.bytes.length)),'Final firmware mismatch');
    state='verified';backup=null;segments=null;return {setupYaml:p.setupYaml,version,board:board.id};
   })
  };
 }
 return {validateManifest,session,digest};
});
