'use strict';
// Read-only. Never open a port, sign an image, or produce a flash command.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const s3 = require('../liferaft-mini/profiles/boards/xiao-esp32s3-sense.json');
const firmware = path.resolve(__dirname, '../liferaft-mini/firmware');
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const classic = require('../liferaft-mini/profiles/boards/esp32-classic-4mb.json');
function inspect(dir, board=s3.id) {
  const profile = [classic,s3].find(p=>p.id===board);
  assert(profile,'Unknown board profile');
  const original = profile===classic;
  const boot = original ? 0x1000 : 0;
  const read = name => {
    const p = path.join(dir, name);
    assert(fs.lstatSync(p).isFile(), 'Expected regular file ' + name);
    return fs.readFileSync(p);
  };
  const args = JSON.parse(read('flasher_args.json'));
  const config = read('sdkconfig').toString().split(/\r?\n/);
  assert.equal(args.extra_esptool_args.chip, profile.chip);
  for (const setting of ['CONFIG_IDF_TARGET="'+profile.chip+'"', 'CONFIG_ESPTOOLPY_FLASHSIZE="'+profile.flash_bytes/1048576+'MB"', '# CONFIG_LR_EMULATOR is not set']) {
    assert(config.includes(setting), 'Expected physical board configuration: ' + setting);
  }
  const required = fs.readFileSync(path.join(firmware, 'sdkconfig.defaults'), 'utf8').match(/^CONFIG_LWIP_TCP_ACCEPTMBOX_SIZE=\d+/m)[0];
  const problems = [];
  if (!config.includes(required)) problems.push('Rebuild required: expected ' + required);
  if(original) for(const setting of ['CONFIG_ESP32_REV_MIN_3=y','CONFIG_SECURE_SIGNED_ON_UPDATE_NO_SECURE_BOOT=y','CONFIG_SECURE_SIGNED_APPS_RSA_SCHEME=y','CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE=y'])
    assert(config.includes(setting),'Missing '+setting);
  const table = read('partition-table.bin');
  const partitions = new Map();
  for (let i = 0; i + 32 <= table.length && table.readUInt16LE(i) === 0x50aa; i += 32) {
    const name = table.subarray(i+12, i+28).toString().split('\0')[0];
    assert(!partitions.has(name));
    partitions.set(name, [table.readUInt32LE(i+4),table.readUInt32LE(i+8)]);
  }
  const rows = fs.readFileSync(path.join(firmware, original?'partitions-classic.csv':'partitions.csv'), 'utf8').split(/\r?\n/).filter(s => s.trim() && !s.startsWith('#'));
  assert.equal(rows.length, partitions.size);
  for (const row of rows) {
    const [name,,,offset,size] = row.split(',').map(s => s.trim());
    assert.deepEqual(partitions.get(name), [Number(offset),Number(size)], 'Unexpected partition ' + name);
  }
  const layout = [
    ['bootloader','bootloader/bootloader.bin',[boot,0x8000-boot]],
    ['partition-table','partition_table/partition-table.bin',[0x8000,0x1000]],
    ['otadata','ota_data_initial.bin',partitions.get('otadata')],
    ['app','liferaft-mini.bin',partitions.get('ota_0')]
  ];
  assert.equal(Object.keys(args.flash_files).length,layout.length);
  const version = fs.readFileSync(path.join(firmware,'../VERSION'),'utf8').trim();
  const files = layout.map(([role,source,[base,capacity]]) => {
    const entry = args[role];
    assert.match(entry.offset,/^0x[0-9a-f]+$/i);
    const offset = Number(entry.offset);
    assert.equal(offset,base,role + ' offset');
    assert.equal(entry.file,source);
    assert.equal(args.flash_files[entry.offset],source);
    const file = path.posix.basename(source);
    const bytes = file === 'partition-table.bin' ? table : read(file);
    assert(bytes.length && bytes.length <= capacity && offset + bytes.length <= profile.flash_bytes, file + ' length');
    if (role === 'app' || role === 'bootloader') {
      assert.equal(bytes[0],0xe9);
      assert.equal(bytes.readUInt16LE(12),original?0:9,'Wrong chip ID');
    }
    if(role==='app') {
      assert.equal(bytes.subarray(288,292).toString(),'LRB1');
      assert.equal(bytes.subarray(292,332).toString().split('\0')[0],profile.id,'Wrong board mark');
      assert.equal(bytes[332],0,'Emulator image rejected');
    }
    if (role === 'app') assert.equal(bytes.subarray(48,80).toString().split('\0')[0],version);
    return { role,file,offset,size:bytes.length,sha256:hash(bytes) };
  });
  return {kind:'development-inspection',board:profile.id,version,files,problems,approvedForFlash:false};
}
if (require.main === module) {
  try {
    const result = inspect(process.argv[2],process.argv[3]);
    console.log(JSON.stringify(result,null,2));
    if (result.problems.length) process.exitCode = 2;
  } catch (error) { console.error('Rejected:',error.message); process.exitCode = 1; }
}
module.exports = {inspect};
