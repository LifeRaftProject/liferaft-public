import assert from 'node:assert/strict'
import fs from 'node:fs'
import {webcrypto} from 'node:crypto'
const root=new URL('./site/flash/',import.meta.url)
const mod=name=>'data:text/javascript;base64,'+Buffer.from(name).toString('base64')
const source=n=>fs.readFileSync(new URL(n,root),'utf8')
const {prepare}=await import(mod(source('installer.js').replace('./radio-check.js',mod(source('radio-check.js')))))
const board='heltec-v3-us915-8mb',version='0.1.5'
const files={},rows=[]
for(const [name,address,size] of [['bootloader.bin',0,48],['partition-table.bin',32768,64],['ota_data_initial.bin',61440,128],['liferaft-mini.bin',131072,131088]]){
 const a=new Uint8Array(size)
 a[0]=233;a[12]=9
 if(address===131072)for(const [off,str] of [[48,version],[288,'LRB1'],[292,board]])a.set(new TextEncoder().encode(str),off)
 files[name]=a
 rows.push({name,address,size,sha256:Buffer.from(await webcrypto.subtle.digest('SHA-256',a)).toString('hex')})
}
const raw=Buffer.from(JSON.stringify({board,version,flash:8388608,files:rows}))
const key=await webcrypto.subtle.generateKey('Ed25519',false,['sign','verify'])
const sig=await webcrypto.subtle.sign('Ed25519',key.privateKey,raw)
for(const mode of ['disconnect','occupied','readback','writeFailure','good']){
 const flash=new Uint8Array(8388608).fill(255),events=[],writes=[]
 if(mode==='occupied')flash[8388607]=0
 const loader={chip:{CHIP_NAME:'ESP32-S3'},secureDownloadMode:false,detectChip(){},getSecurityInfo(){return {chipId:9,flashCryptCnt:0,flags:0,parsedFlags:{SECURE_BOOT_EN:false,SECURE_DOWNLOAD_ENABLE:false}}},checkCommand(){},detectFlashSize(){return '8MB'},runStub(){this.IS_STUB=true},changeBaud(){},
 readFlash(a,l){if(mode==='disconnect'&&a>=5242880)throw Error('USB lost');const out=flash.slice(a,a+l);if(mode==='readback'&&writes.length)out[0]^=1;return out},
 writeFlash({fileArray:[{address,data}]}){writes.push(address);if(mode==='writeFailure')throw Error('write stopped');flash.set(data,address)}}
 const run=await prepare(key.publicKey,raw,sig,files)
 const attempt=()=>run(loader,'INSTALL '+board,(...e)=>events.push(e))
 if(mode==='good'){
  await attempt()
  assert.deepEqual(writes,[131072,32768,61440,0])
  for(const a of writes)assert(events.some(([step,n,pct])=>step==='verify'&&n===a&&pct===100))
  assert.deepEqual(events.at(-1),['verified',0])
 }else{
  await assert.rejects(attempt,new RegExp(({occupied:'Existing data',disconnect:'USB lost',readback:'Readback mismatch',writeFailure:'write stopped'})[mode]))
  const count=['disconnect','occupied'].includes(mode)?0:1
  assert.equal(writes.length,count)
  assert.equal(events.filter(e=>e[0]==='write').length,count)
  assert(!events.some(e=>e[0]==='verified'))
 }
 await assert.rejects(attempt,/Confirmation/)
 console.log('PASS',mode)
}
