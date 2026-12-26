'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {candidate,prepare,verifyBackup,install,checkSecurity}=require('./classic');
const {withTool}=require('./usb');
const security=()=>Object.fromEntries(['ABS_DONE_0','ABS_DONE_1','FLASH_CRYPT_CNT'].map(k=>[k,{value:0,raw_value:'0x0',readable:true}]));
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lr-board-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const f={writes:0,checks:0,chip:'ESP32',rev:'3.1',mb:4,mac:'02:01:02:03:04:05',data:Buffer.alloc(4194304,23)};
  f.run=a=>{
    if(a.includes('flash-id'))return 'Chip type: '+f.chip+' (revision v'+f.rev+')\nMAC: '+f.mac+'\nDetected flash size: '+f.mb+'MB\n';
    assert(a.includes('esp32')&&a.includes('COM4'));
    if(a.includes('read-flash'))fs.writeFileSync(a.at(-1),f.data);
    else if(a.includes('write-flash')){f.writes++;f.data=fs.readFileSync(a.at(-1));}
    else if(a.includes('verify-flash')){f.checks++;assert(f.data.equals(fs.readFileSync(a.at(-1))),'mismatch');}
    else assert.fail('Unexpected command');
  };
  f.start=()=>prepare('COM4',root,f.run,security);
  f.go=(state,answer='REPLACE COM4',summary=security)=>install(state,Buffer.alloc(4194304,42),answer,f.run,summary);
  return f;
}
test('backup matches board before replacement and image is verified afterwards',t=>{
  const f=fixture(t),s=f.start();verifyBackup(s,f.run);f.go(s);
  assert.equal(f.writes,1);assert.equal(f.checks,3);assert.equal(fs.readFileSync(s.file)[0],23);
});
test('cancellation, wrong port, different board, altered flash and damaged backup prevent writes',t=>{
  const f=fixture(t),s=f.start();
  for(const a of ['','REPLACE COM5','yes'])assert.throws(()=>f.go(s,a),/Cancelled/);
  f.mac='02:01:02:03:04:06';assert.throws(()=>f.go(s),/changed/);
  f.mac='02:01:02:03:04:05';f.data[99]=0;assert.throws(()=>f.go(s),/mismatch/);
  fs.writeFileSync(s.file,'bad');assert.throws(()=>f.go(s),/Backup changed/);
  assert.equal(f.writes,0);
});
test('invalid board, revision, capacity, missing identifier and partial read rejected',t=>{
  for(const patch of [{chip:'ESP32-S3'},{rev:'2.0'},{mb:8},{mac:''},{data:Buffer.alloc(9)}]){
    const f=Object.assign(fixture(t),patch);assert.throws(f.start);assert.equal(f.writes,0);
  }
});
test('unknown and protected configurations stop installation',t=>{
  const f=fixture(t),s=f.start();
  for(const k of Object.keys(security()))for(const v of [{value:true},{raw_value:'0x1'},{readable:false}]){
    const a=security();Object.assign(a[k],v);assert.throws(()=>f.go(s,'REPLACE COM4',()=>a),/Protected/);
  }
  assert.throws(()=>checkSecurity({}));assert.equal(f.writes,0);
});
test('cached Espressif virtual eFuse output is understood',{skip:!process.env.LR_CLASSIC_BUILD},()=>{
  withTool((_,summary)=>checkSecurity(summary(null)),true);
});
test('assembled image matches all four build files and blanks settings',{skip:!process.env.LR_CLASSIC_BUILD},()=>{
  const dir=process.env.LR_CLASSIC_BUILD,b=candidate(dir);
  assert.equal(b.length,4194304);
  for(const [pos,name] of [[4096,'bootloader.bin'],[32768,'partition-table.bin'],[61440,'ota_data_initial.bin'],[131072,'liferaft-mini.bin']]){
    const src=fs.readFileSync(path.join(dir,name));assert(src.equals(b.subarray(pos,pos+src.length)));
  }
  assert(b.subarray(0x3c0000).every(x=>x===255));
});
