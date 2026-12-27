// V3 candidate only. The caller supplies a trusted key, never one from the package.
import {inspectRadio} from './radio-check.js'
const requireOk=(ok,why)=>{if(!ok)throw Error(why)}
const board='heltec-v3-us915-8mb'
const geometry=[['bootloader.bin',0,32768],['partition-table.bin',32768,4096],['ota_data_initial.bin',61440,8192],['liferaft-mini.bin',131072,3145728]]
export const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')
export async function prepare(key,manifest,signature,files){
 const raw=new Uint8Array(manifest)
 requireOk(raw.length<=8192 && await crypto.subtle.verify('Ed25519',key,signature,raw),'Signature')
 const decode=new TextDecoder('utf-8',{fatal:true})
 const m=JSON.parse(decode.decode(raw))
 requireOk(m.board===board && m.version==='0.1.4' && m.flash===8388608 && m.files.length===4,'Profile')
 const segments=[]
 for(const [i,[name,address,limit]] of geometry.entries()){
   const f=m.files[i], data=new Uint8Array(files[name])
   requireOk(f.name===name && f.address===address && f.size===data.length && data.length>0 && data.length<=limit && data.length%4===0 && await digest(data)===f.sha256,'Segment')
   if(i===0||i===3)requireOk(data[0]===233 && data[12]===9 && data[13]===0,'Chip')
   if(i===3){
     const field=(offset,len)=>decode.decode(data.slice(offset,offset+len)).split('\0')[0]
     requireOk(field(48,32)===m.version && field(288,4)==='LRB1' && field(292,40)===board && data[332]===0,'App mark')
   }
   segments.push({address,data})
 }
 let used=false
 return async function install(loader,confirmation,progress=()=>{}){
   requireOk(!used && confirmation==='INSTALL '+board,'Confirmation')
   used=true
   await inspectRadio(loader)
   await loader.runStub()
   requireOk(loader.IS_STUB===true && await loader.detectFlashSize()==='8MB','Capacity')
   await loader.changeBaud()
   for(let off=0;off<m.flash;off+=131072){
     const part=await loader.readFlash(off,131072)
     requireOk(part instanceof Uint8Array && part.length===131072 && part.every(x=>x===255),'Existing data or short read')
     progress('blank',off+part.length)
   }
   // Write bootloader last. An interrupted board stays ineligible until manually recovered.
   for(const i of [3,1,2,0]){
     const {address,data}=segments[i]
     await loader.writeFlash({fileArray:[{address,data:data.slice()}],flashMode:'keep',flashFreq:'keep',flashSize:'keep',compress:true,eraseAll:false,reportProgress:()=>{}})
     for(let off=0;off<data.length;off+=65536){
       const expected=data.subarray(off,off+65536)
       const got=await loader.readFlash(address+off,expected.length)
       requireOk(got.length===expected.length && expected.every((v,j)=>got[j]===v),'Readback mismatch')
     }
     progress('verified',address)
   }
 }
}
