import {prepare,digest} from './installer.mjs'
import assert from 'node:assert/strict'
const board='heltec-v3-us915-8mb'
const phrase='INSTALL '+board
const files={},meta={board,version:'0.1.4',flash:8388608,files:[]}
for(const [name,address] of [['bootloader.bin',0],['partition-table.bin',32768],['ota_data_initial.bin',61440],['liferaft-mini.bin',131072]]){
 const data=files[name]=new Uint8Array(4096)
 if(address===0||address===131072){data[0]=233;data[12]=9}
 if(address===131072){data.set(new TextEncoder().encode('0.1.4'),48);data.set(new TextEncoder().encode('LRB1'+board),288)}
 meta.files.push({name,address,size:data.length,sha256:await digest(data)})
}
const keys=await crypto.subtle.generateKey('Ed25519',false,['sign','verify'])
async function build(m=meta){
 const bytes=new TextEncoder().encode(JSON.stringify(m))
 const sig=await crypto.subtle.sign('Ed25519',keys.privateKey,bytes)
 return prepare(keys.publicKey,bytes,sig,files)
}
function mock(){
 const flash=new Uint8Array(meta.flash).fill(255)
 const writes=[]
 return {flash,writes,chip:{CHIP_NAME:'ESP32-S3'},secureDownloadMode:false,
   detectChip:async()=>{},getSecurityInfo:async()=>({chipId:9,flags:0,flashCryptCnt:0,parsedFlags:{SECURE_BOOT_EN:false,SECURE_DOWNLOAD_ENABLE:false}}),
   checkCommand:async()=>{},detectFlashSize:async()=>'8MB',async runStub(){this.IS_STUB=true},changeBaud:async()=>{},
   readFlash:async(o,n)=>flash.slice(o,o+n),
   writeFlash:async options=>{assert.equal(options.eraseAll,false);const f=options.fileArray[0];writes.push(f.address);flash.set(f.data,f.address)}
 }
}
await assert.rejects(build({...meta,version:'0.1.3'}))
const test=await build(),ok=mock()
await assert.rejects(test(ok,'INSTALL esp32-classic-4mb'))
await test(ok,phrase)
assert.deepEqual(ok.writes,[131072,32768,61440,0])
await assert.rejects(test(ok,phrase))
const used=mock()
used.flash[8388607]=1
await assert.rejects((await build())(used,phrase),/Existing/)
assert.equal(used.writes.length,0)
const short=mock()
short.readFlash=async()=>new Uint8Array(4).fill(255)
await assert.rejects((await build())(short,phrase))
assert.equal(short.writes.length,0)
const cut=mock()
await assert.rejects((await build())(cut,phrase,s=>{if(s==='verified')throw Error('Disconnected')}))
assert.deepEqual(cut.writes,[131072])
assert.equal(cut.flash[0],255)
cut.IS_STUB=false
await assert.rejects((await build())(cut,phrase),/Existing/)
const corrupt=mock(),write=corrupt.writeFlash
corrupt.writeFlash=async o=>{await write(o);corrupt.flash[131072]^=1}
await assert.rejects((await build())(corrupt,phrase),/Readback/)
assert.equal(corrupt.flash[0],255)
console.log('PASS board phrase, version, single use, full blank check, short read, interrupted install, fail closed retry, corrupt readback and bootloader last')
