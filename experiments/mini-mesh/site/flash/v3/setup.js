import {ESPLoader,Transport} from '../loader.js'
import {prepare} from '../installer.js'
const $=id=>document.getElementById(id),say=s=>$('state').textContent=s
const board='heltec-v3-us915-8mb'
const guard=(ok,why)=>{if(!ok)throw Error(why)}
let pending,port
function lock(){
 pending=null
 $('ready').hidden=$('install').disabled=true
 $('board').checked=false
 $('phrase').value=''
}
function check(){
 $('install').disabled=!pending || !$('board').checked || $('phrase').value!=='INSTALL '+board
}
$('board').onchange=$('phrase').oninput=check
$('files').onchange=async()=>{
 lock()
 $('files').disabled=true
 try{
  const chosen=Array.from($('files').files)
  const sizes={'manifest.json':8192,'manifest.sig':100,'bootloader.bin':32768,'partition-table.bin':4096,'ota_data_initial.bin':8192,'liferaft-mini.bin':3145728}
  guard(chosen.length===6 && new Set(chosen.map(f=>f.name)).size===6 && chosen.every(f=>Object.hasOwn(sizes,f.name)&&f.size<=sizes[f.name]),'Files')
  const payload=Object.create(null)
  for(const file of chosen)payload[file.name]=new Uint8Array(await file.arrayBuffer())
  const key=await crypto.subtle.importKey('raw',Uint8Array.from(LR_RELEASE_KEY.match(/../g),s=>parseInt(s,16)),'Ed25519',false,['verify'])
  const sig=new TextDecoder().decode(payload['manifest.sig']).trim()
  guard(/^[A-Za-z0-9+/]{86}==$/.test(sig),'Signature')
  pending=await prepare(key,payload['manifest.json'],Uint8Array.from(atob(sig),s=>s.charCodeAt(0)),payload)
  guard(navigator.serial,'Browser')
  say('Verified V3 package 0.1.4. Check the board before continuing.')
  $('ready').hidden=false
 }catch{lock();say('Package unavailable or invalid. Use a signed V3 release in desktop Chrome or Edge. USB writing is locked.')}
 finally{$('files').disabled=false}
}
$('install').onclick=async()=>{
 check()
 if($('install').disabled)return
 const install=pending,phrase=$('phrase').value
 lock()
 $('files').disabled=true
 let tr,loader
 try{
  port=await navigator.serial.requestPort({filters:[{usbVendorId:0x10c4,usbProductId:0xea60}]})
  tr=new Transport(port,false)
  loader=new ESPLoader({transport:tr,baudrate:460800,romBaudrate:115200,terminal:{clean(){},write(){},writeLine(){}},debugLogging:false})
  say('Checking chip and protection settings…')
  await install(loader,phrase,(step,n)=>say(step==='blank'&&n<8388608?'Checking blank flash · '+Math.floor(100*n/8388608)+'%':'Writing and verifying. Keep the cable connected.'))
  await loader.after('hard_reset',false)
  await tr.disconnect()
  tr=null
  say('Checking startup…')
  await boot()
  say('Mini 0.1.4 started. Use the USB setup helper to continue.')
 }catch(e){
  say(e.name==='NotFoundError'?'Cancelled. Reload to try again.':e.message==='Existing data or short read'?'Existing data or incomplete read. Nothing written.':'Installation or startup unconfirmed. Keep the board connected and check recovery before retrying.')
 }finally{
  if(tr){if(loader?.chip)await loader.after('hard_reset',false).catch(()=>{});await tr.disconnect().catch(()=>{})}
 }
}
async function boot(){
 await port.open({baudRate:115200});
 let reader,writer,timer;
 try{
 await port.setSignals({dataTerminalReady:false,requestToSend:false});
 reader=port.readable.getReader();writer=port.writable.getWriter();
 const decoder=new TextDecoder();let line='',attempt=0;
 timer=setInterval(()=>{if(++attempt>15)reader.cancel().catch(()=>{});else writer.write(new TextEncoder().encode('LIFERAFT? hello\n')).catch(()=>reader.cancel().catch(()=>{}))},1200);
 for(;;){
 const r=await reader.read();guard(!r.done,'Boot timeout');
 for(const ch of decoder.decode(r.value,{stream:true})){
 if(ch!=='\n'){if(line.length<2049)line+=ch;continue}
 const s=line.trim();line='';if(!s.startsWith('LIFERAFT {')||s.length>2048)continue;
 const v=JSON.parse(s.slice(9));if(v.type!=='hello')continue;
 guard(v.board===board&&v.product==='Life Raft Mini'&&v.firmware==='0.1.4'&&v.provisioned===false,'Unexpected Mini');
 if(v.network==='owner')return
 }
 }
 }finally{clearInterval(timer);reader?.releaseLock();writer?.releaseLock();await port.close()}
}
