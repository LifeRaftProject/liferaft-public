'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {inspect} = require('./inspect');
const {label,guest,owner} = require('./cards');
const open = {schema:'liferaft.guest-access/1',ssid:'Example',access:'open',password:null,name_url:'http://liferaft/',number_url:'http://192.168.50.1/'};
test('label is sized and restricted',()=>{
  assert.match(label('Station 3'),/90mm 40mm/);
  assert.throws(()=>label('<script>'));
  assert.throws(()=>label(' '));
});
test('open card has two codes, protected card never embeds the password',()=>{
  assert.equal(guest(open).match(/<svg/g).length,2);
  const card=guest({...open,access:'password',password:'private123'});
  assert.equal(card.match(/<svg/g).length,1);
  assert.equal(card,guest({...open,access:'password',password:'other-code'}));
  assert.doesNotMatch(card,/private123|192\.168\.51|Private &middot;/);
  assert.match(owner(),/Private &middot;/);
});
test('reject wrong URLs and inconsistent access',()=>{
  for(const change of [{name_url:'http://invalid/'},{number_url:'https://192.168.51.1/'},{access:'password'},{password:'private123'}])
    assert.throws(()=>guest({...open,...change}));
});
const from=process.env.LR_DEVICE_BUILD;
test('physical build inspection with temporary copies only',{skip:!from},async t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'lr-inspect-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const report=inspect(from);
  assert.equal(report.approvedForFlash,false);
  assert.equal(report.files.length,4);
  for(const file of ['sdkconfig','flasher_args.json',...report.files.map(f=>f.file)])
    fs.copyFileSync(path.join(from,file),path.join(dir,file));
  const config=path.join(dir,'sdkconfig');
  const original=fs.readFileSync(config,'utf8');
  const current=original.replace(/CONFIG_LWIP_TCP_ACCEPTMBOX_SIZE=\d+/,'CONFIG_LWIP_TCP_ACCEPTMBOX_SIZE=16');
  fs.writeFileSync(config,current);
  assert.deepEqual(inspect(dir).problems,[]);
  fs.writeFileSync(config,current.replace('ACCEPTMBOX_SIZE=16','ACCEPTMBOX_SIZE=6'));
  assert.equal(inspect(dir).problems.length,1);
  fs.writeFileSync(config,current.replace('# CONFIG_LR_EMULATOR is not set','CONFIG_LR_EMULATOR=y'));
  assert.throws(()=>inspect(dir));
  fs.writeFileSync(config,current);
  for(const file of report.files) {
    const p=path.join(dir,file.file);
    fs.truncateSync(p,0);
    assert.throws(()=>inspect(dir));
    fs.copyFileSync(path.join(from,file.file),p);
  }
  const args=path.join(dir,'flasher_args.json');
  const data=JSON.parse(fs.readFileSync(args));
  data.app.offset='0x620000';
  fs.writeFileSync(args,JSON.stringify(data));
  assert.throws(()=>inspect(dir));
});
const usb=require('./usb');
test('USB identification rejects invalid ports and incomplete readings',()=>{
  assert.throws(()=>usb.identify('COM0',()=>assert.fail()));
  assert.throws(()=>usb.identify('COM4',()=> 'Chip type: ESP32-S3'));
  assert.deepEqual(usb.identify('COM4',()=> 'Chip type: ESP32-S3 (QFN56)\nDetected flash size: 8MB'),{chip:'ESP32-S3',bytes:8388608});
});
test('synthetic backup verifies size and keeps partial reads separate',t=>{
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'lr-backup-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  function fake(n) {
    return args=>{
      assert.deepEqual(args.slice(0,2),['--port','COM4']);
      if(args[2]==='flash-id')return 'Chip type: ESP32\nDetected flash size: 1MB';
      assert.deepEqual(args.slice(2,5),['read-flash','0','1048576']);
      fs.writeFileSync(args[5],Buffer.alloc(n,42));
    };
  }
  assert.throws(()=>usb.backup('COM4',fake(5),root),/Incomplete/);
  assert.equal(fs.readdirSync(root,{recursive:true}).filter(f=>f.endsWith('.bin')).length,0);
  assert.equal(usb.backup('COM4',fake(1048576),root).sha256.length,64);
  assert.equal(fs.readdirSync(root,{recursive:true}).filter(f=>f.endsWith('record.json')).length,1);
});
test('classic ESP32 identification preserves revision and rejects invented capacity',()=>{
  assert.deepEqual(usb.identify('COM4',()=> 'Chip type: ESP32-D0WD-V3 (revision v3.1)\nDetected flash size: 4MB'),{chip:'ESP32-D0WD-V3',revision:'3.1',bytes:4194304});
  assert.throws(()=>usb.identify('COM4',()=> 'Chip type: ESP32\nDetected flash size: unknown'));
});
test('synthetic classic metadata separates both hardware targets and rejects oversize and foreign apps',t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'lr-layout-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const board='esp32-classic-4mb';
  const profile=require('../liferaft-mini/profiles/boards/esp32-classic-4mb.json');
  assert(require('../liferaft-shared/js/load-schemas').checker().isValid('board-profile.json',profile));
  const save=(p,v)=>fs.writeFileSync(path.join(dir,p),v);
  const args={extra_esptool_args:{chip:'esp32'},flash_files:{}};
  for(const [role,file,offset] of [['bootloader','bootloader/bootloader.bin','0x1000'],['partition-table','partition_table/partition-table.bin','0x8000'],['otadata','ota_data_initial.bin','0xf000'],['app','liferaft-mini.bin','0x20000']]){
    args[role]={file,offset};args.flash_files[offset]=file;
  }
  save('flasher_args.json',JSON.stringify(args));
  save('sdkconfig',['CONFIG_IDF_TARGET="esp32"','CONFIG_ESPTOOLPY_FLASHSIZE="4MB"','# CONFIG_LR_EMULATOR is not set','CONFIG_LWIP_TCP_ACCEPTMBOX_SIZE=16','CONFIG_ESP32_REV_MIN_3=y','CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE=y','CONFIG_SECURE_SIGNED_APPS_RSA_SCHEME=y','CONFIG_SECURE_SIGNED_ON_UPDATE_NO_SECURE_BOOT=y'].join('\n'));
  const table=Buffer.alloc(3072);
  let end=0x9000;
  fs.readFileSync(path.join(__dirname,'../liferaft-mini/firmware/partitions-classic.csv'),'utf8').split(/\r?\n/).filter(s=>s&&!s.startsWith('#')).forEach((row,i)=>{
    const [name,,,start,size]=row.split(',').map(s=>s.trim());
    assert(Number(start)>=end);
    end=Number(start)+Number(size);
    assert(end<=profile.flash_bytes);
    const n=32*i;
    table.writeUInt16LE(0x50aa,n);table.writeUInt32LE(Number(start),n+4);table.writeUInt32LE(Number(size),n+8);table.write(name,n+12);
  });
  save('partition-table.bin',table);save('ota_data_initial.bin',Buffer.alloc(8192));
  const app=Buffer.alloc(1024);app[0]=0xe9;
  save('bootloader.bin',app);
  app.write(fs.readFileSync(path.join(__dirname,'../liferaft-mini/VERSION'),'utf8').trim(),48);
  app.write('LRB1'+board,288);
  const check=()=>{save('liferaft-mini.bin',app);return inspect(dir,board);};
  assert.equal(check().approvedForFlash,false);
  assert.throws(()=>inspect(dir));
  app[332]=1;assert.throws(check,/Emulator/);app[332]=0;
  app[12]=9;assert.throws(check,/chip ID/);app[12]=0;
  app[292]=0;assert.throws(check,/board mark/);
  save('liferaft-mini.bin',Buffer.alloc(0x1d0001));
  assert.throws(()=>inspect(dir,board),/length/);
});
const classicDir=process.env.LR_CLASSIC_BUILD;
test('compiled classic application fits both OTA slots and rejects cross-target inspection',{skip:!classicDir},()=>{
  const {files,problems,approvedForFlash}=inspect(classicDir,'esp32-classic-4mb');
  assert.deepEqual(problems,[]);
  assert.equal(approvedForFlash,false);
  const app=files.find(f=>f.role==='app');
  assert.equal(app.offset,0x20000);
  assert(app.size<=0x1d0000);
  assert.equal(files.find(f=>f.role==='bootloader').offset,0x1000);
  assert.throws(()=>inspect(classicDir));
  if(from)assert.throws(()=>inspect(from,'esp32-classic-4mb'));
});
