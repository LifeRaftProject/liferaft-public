import assert from 'node:assert/strict'
import {checkBlank} from './site/flash/installer.js'
for(const mode of ['blank','short','last','protected','small']){
 let reads=0
 const loader={chip:{CHIP_NAME:'ESP32-S3'},secureDownloadMode:false,async detectChip(){},
 async getSecurityInfo(){return {chipId:9,flashCryptCnt:0,flags:mode==='protected'?1:0,parsedFlags:{SECURE_BOOT_EN:false,SECURE_DOWNLOAD_ENABLE:false}}},
 async checkCommand(){},async detectFlashSize(){return mode==='small'?'4MB':'8MB'},async runStub(){this.IS_STUB=true},async changeBaud(){},
 async readFlash(off,n){assert.equal(off,reads++*131072);const b=new Uint8Array(mode==='short'?n-1:n).fill(255);if(mode==='last'&&reads===64)b[n-1]=0;return b}}
 if(mode==='blank')await checkBlank(loader)
 else await assert.rejects(checkBlank(loader),{message:{short:'Short read',last:'Existing data',protected:'Protected or unknown settings',small:'Unexpected capacity'}[mode]})
 assert.equal(reads,({blank:64,last:64,short:1,protected:0,small:0})[mode])
 console.log('PASS',mode)
}
