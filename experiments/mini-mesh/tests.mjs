import assert from 'node:assert/strict'
import {inspectRadio} from './site/flash/radio-check.js'
const normal={chipId:9,flags:0,flashCryptCnt:0,parsedFlags:{SECURE_BOOT_EN:false,SECURE_DOWNLOAD_ENABLE:false}}
function mock(info=normal,size='8MB'){
  return {chip:{CHIP_NAME:'ESP32-S3'},secureDownloadMode:false,detectChip:async()=>{},ESP_SPI_ATTACH:13,
    getSecurityInfo:async()=>info,checkCommand:async(_,op,data)=>{assert.equal(op,13);assert.deepEqual(data,new Uint8Array(8))},
    detectFlashSize:async()=>size}
}
assert.match(await inspectRadio(mock()),/8 MB detected/)
for(const x of [mock(normal,'16MB'),mock(normal,'4MB'),mock(normal,null),mock({...normal,flags:1}),mock({...normal,flashCryptCnt:1}),mock({...normal,parsedFlags:{}}),mock({...normal,chipId:0}),{...mock(),secureDownloadMode:true},{...mock(),IS_STUB:true},{...mock(),chip:{CHIP_NAME:'ESP32'}}])await assert.rejects(inspectRadio(x))
console.log('USB inspection passed candidate and 10 refusal cases')
