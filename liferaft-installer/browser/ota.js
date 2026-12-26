'use strict';
// Host/phone relay for an existing Mini. The public download origin never
// receives owner credentials, device identity, current version or state.
(function(root,factory){
 const api=factory(typeof module==='object'&&module.exports?require('../../liferaft-shared/js/deployment'):root.LRDeploy,typeof module==='object'&&module.exports?require('../../liferaft-shared/js/deployment-packages'):root.LRPackages,typeof module==='object'&&module.exports?require('./coordinator'):root.LRBrowserFlash);
 if(typeof module==='object'&&module.exports)module.exports=api;else root.LROta=api;
})(globalThis,function(d,packages,flash){
 const check=(x,m)=>{if(!x)throw Error(m)};
 const decode=x=>new TextDecoder('utf-8',{fatal:true}).decode(x);
 const hash=/^[a-f0-9]{64}$/;
 class OwnerUnavailable extends Error { constructor(reason){super('Owner dashboard unavailable: '+reason);this.reason=reason} }
 const version=/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-([a-z]+)\.(\d{1,6}))?$/;
 function newer(next,current){
  const a=version.exec(next),b=version.exec(current);
  if(!a||!b||a[4])return false;
  for(let n=1;n<=3;n++){const diff=Number(a[n])-Number(b[n]);if(diff)return diff>0}
  return !!b[4];
 }
 async function bounded(url,max){
  const r=await fetch(url,{redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(120000)});
  check(r.ok&&r.body,'Release unavailable');
  const reader=r.body.getReader();let n=0;const chunks=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;check(n<=max,'Release exceeds limit');chunks.push(value)}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
  const out=new Uint8Array(n);let off=0;for(const b of chunks){out.set(b,off);off+=b.length}return out;
 }
 async function prepare({profile,releaseKey,board,minimumRevision=0,get=bounded}){
  check(typeof releaseKey==='string'&&hash.test(releaseKey),'No production release key configured');
  const p=packages.parse(profile);
  check(Object.values(packages.boards).includes(board)&&board!=='auto'&&(p.hardware==='auto'||p.hardware===board),'Board mismatch');
  const key=await crypto.subtle.importKey('raw',Uint8Array.from(releaseKey.match(/../g),x=>parseInt(x,16)),{name:'Ed25519'},false,['verify']);
  const load=async(url,max)=>{const b=await get(url,max);check(b instanceof Uint8Array&&b.length<=max,'Invalid release data');return Uint8Array.from(b)};
  const signed=async(b,s)=>{const sig=decode(s).trim();check(/^[A-Za-z0-9+/]{86}==$/.test(sig)&&await crypto.subtle.verify('Ed25519',key,Uint8Array.from(atob(sig),x=>x.charCodeAt(0)),b),'Invalid release signature');return JSON.parse(decode(b))};
  await packages.verify(p,load);
  const base=d.base(p.source),[ib,is]=await Promise.all([load(base+'index.json',131072),load(base+'index.sig',256)]);
  const idx=d.validateIndex(await signed(ib,is));check(idx.revision>=minimumRevision,'Outdated release index');
  const row=d.select(idx,p.version),prefix=base+row.version+'/';
  const [mb,ms]=await Promise.all([load(prefix+'manifest.json',131072),load(prefix+'manifest.sig',256)]);
  check(await flash.digest(mb)===row.manifest_sha256,'Manifest digest mismatch');
  const m=flash.validateManifest(await signed(mb,ms),row.version),b=m.boards.find(x=>x.id===board);
  check(b,'Board not offered');
  const f=b.files.find(x=>x.role==='app');check(f&&f.size<=0x300000,'No compatible OTA application');
  const app=await load(prefix+board+'/'+f.file,f.size);check(app.length===f.size&&await flash.digest(app)===f.sha256,'OTA digest mismatch');
  // Only the application image is sent to the existing device OTA endpoint.
  // Never send bootloader, partition table, settings or otadata.
  const metadata=Object.freeze({version:row.version,board,revision:idx.revision,sha256:f.sha256,size:f.size,filename:'liferaft-mini-'+board+'-'+row.version+'.bin'});
  return Object.freeze({metadata,copy:()=>Uint8Array.from(app)});
 }
 function sameDevice(s,previous){
  check(s?.schema==='liferaft.admin-state/1'&&s.device?.product==='Life Raft Mini'&&s.device.device_id&&s.device.device_id===previous.device.device_id&&s.device.board===previous.device.board,'Device changed');
 }
 function maintenance(s){
  check(['DOCKED','BALANCED','TRAVEL','CONSERVATION','SCHEDULED'].includes(s.power?.mode),'Updates paused in emergency, sleep or unknown power mode');
  check(s.content?.incoming==null,'Another content transfer is active');
 }
 function transfer(verified,owner){
  let state='ready',before,locked=false;
  const m=verified.metadata;
  let activeOwner=owner;
  // A reboot invalidates the session. Only observation may use a fresh adapter.
  const resume=next=>{check(!locked&&state==='awaiting-reboot'&&next&&typeof next.state==='function','No update waiting for reconnection');activeOwner=next};
  const run=fn=>async(...args)=>{check(!locked,'An update operation is already running');locked=true;try{return await fn(...args)}catch(e){state='stopped';throw e}finally{locked=false}};
  return {
   status:()=>state,resume,
   stage:run(async(phrase,powerConfirmed)=>{
    check(state==='ready'&&phrase==='STAGE '+m.version&&powerConfirmed===true,'Confirm stable power and staging');
    before=await owner.state();sameDevice(before,before);maintenance(before);
    check(before.device.board===m.board&&newer(m.version,before.device.firmware)&&before.update?.state==='none','Wrong board, downgrade or active update');
    const bytes=verified.copy();check(bytes.length===m.size&&await flash.digest(bytes)===m.sha256,'OTA image changed');
    const result=await owner.upload(bytes);sameDevice(result,before);
    check(result.update?.state==='ready'&&result.update.version===m.version&&result.device.firmware===before.device.firmware,'Device did not stage the exact release');
    state='staged';return {version:m.version,staged:true};
   }),
   activate:run(async(phrase,passphrase,powerConfirmed)=>{
    check(state==='staged'&&phrase==='RESTART '+m.version&&powerConfirmed===true&&typeof passphrase==='string'&&passphrase.length>=12&&passphrase.length<=128,'Confirm restart and re-enter passphrase');
    const current=await owner.state();sameDevice(current,before);maintenance(current);
    check(current.update?.state==='ready'&&current.update.version===m.version&&current.device.firmware===before.device.firmware,'Staged image changed');
    // This is the only reboot request. Never retry it automatically.
    let accepted;
    try{accepted=await owner.activate({version:m.version,passphrase})}catch(e){
     if(!(e instanceof OwnerUnavailable)||e.reason!=='transport')throw e;
     // A lost response may mean the reboot was accepted. Never resend it.
     state='awaiting-reboot';return {accepted:false,ambiguous:true};
    }
    check(accepted?.schema==='liferaft.accepted/1'&&accepted.action==='activate_update','Activation unconfirmed');
    state='awaiting-reboot';return {accepted:true};
   }),
   observe:run(async()=>{
    check(state==='awaiting-reboot','No activation to observe');
    let s;try{s=await activeOwner.state()}catch(e){
     if(e instanceof OwnerUnavailable)return e.reason==='authentication'?'reauthentication-required':'unconfirmed';
     throw e;
    }sameDevice(s,before);
    if(s.device.firmware===before.device.firmware&&s.status?.start_reason==='rollback'){state='rolled-back';return state}
    if(s.device.firmware===m.version&&s.update?.state==='none'&&s.selftest?.passed===true){state='boot-verified';return state}
    return 'unconfirmed'; // waiting is not failure or success
   })
  };
 }
 // Same-origin device UI only. Never pass an internet URL, arbitrary host,
 // or token to the public download page; its origin cannot call Mini APIs.
 function localOwner({token,fetcher=fetch,origin=globalThis.location?.origin}){
  check(typeof token==='string'&&hash.test(token),'Owner authentication required');
  check(origin&&origin===globalThis.location?.origin&&/^https?:\/\/(liferaft|192\.168\.219\.1)(?::\d+)?$/.test(origin),'Use the local owner dashboard');
  async function call(method,path,body,type){
   const headers={Accept:'application/json','X-Life-Raft-Token':token};
   if(method!=='GET'){headers['X-Life-Raft']='1';headers['Content-Type']=type}
   let r;try{r=await fetcher('/api/v1/admin/'+path,{method,headers,body,credentials:'same-origin',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(300000)})}catch{throw new OwnerUnavailable('transport')}
   if(method==='GET'&&[401,403].includes(r.status))throw new OwnerUnavailable('authentication');
   if(method==='GET'&&[502,503,504].includes(r.status))throw new OwnerUnavailable('transport');
   check(r.ok,'Device request refused');return r.json();
  }
  return {state:()=>call('GET','state'),upload:b=>call('POST','firmware',b,'application/octet-stream'),activate:b=>call('POST','firmware/activate',JSON.stringify(b),'application/json')};
 }
 return {prepare,transfer,newer,localOwner,OwnerUnavailable};
});
