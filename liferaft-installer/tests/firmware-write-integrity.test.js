'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const firmware = require('../lib/firmware');
const { mini } = require('../lib/mini');
const { board, descriptor, table } = require('./pretend-board');
const { sha } = require('../lib/tools');

const ID = 'esp32-classic-4mb', VERSION = '0.1.0-alpha.7', step = () => {};
async function fixture(t, keep) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-write-integrity-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, ID);
  fs.mkdirSync(dir);
  const app = Buffer.alloc(0x100000, 0x5a);
  descriptor('liferaft-mini', VERSION).copy(app);
  app.write('LRB1', 288);
  app.fill(0, 292, 332);
  app.write(ID, 292);
  const files = [
    ['partition-table', 'partition-table.bin', 0x8000, table(0x20000)],
    ['app', 'liferaft-mini.bin', 0x20000, app]
  ].map(([role, file, offset, bytes]) => {
    fs.writeFileSync(path.join(dir, file), bytes);
    return { role, file, offset, size: bytes.length, sha256: sha(bytes) };
  });
  const text = Buffer.from(JSON.stringify({
    schema: 'liferaft.firmware-package/1', channel: 'development', version: VERSION,
    boards: [{ id: ID, chip: 'esp32', flash_bytes: 0x400000, revision_min: 3, settings: { offset: 0x3c0000, size: 0x20000 }, files }]
  }));
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(path.join(root, 'manifest.json'), text);
  fs.writeFileSync(path.join(root, 'manifest.sig'), crypto.sign(null, text, privateKey).toString('base64'));
  const pack = firmware.load(root, { development: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex') });
  const b = board({ network: 'guest' });
  if (keep) {
    firmware.whole(pack.boards[0]).copy(b.flash);
    b.flash.fill(7, b.settings, b.log);
  }
  const api = mini({ tools: b.tools, pack, backups: path.join(root, 'backups'), wait: 1 });
  const device = await api.look(b.port, step);
  const backup = await api.save(b.port, device, step);
  return { api, b, device, backup, pack, file: role => pack.boards[0].files.find(f => f.role === role).path };
}

function changed(file) {
  const data = fs.readFileSync(file);
  data[data.length - 1] ^= 1;
  fs.writeFileSync(file, data);
}
const incomplete = e => /incomplete/.test(e.message) && /fresh copy/.test(e.help) && e.board === 'same';

for (const keep of [false, true]) test(`changed program after package load: ${keep ? 'keep settings' : 'fresh install'} refuses before any write`, async t => {
  const f = await fixture(t, keep);
  changed(f.file('app'));
  const before = Buffer.from(f.b.flash), count = f.b.writes;
  await assert.rejects(f.api.install(f.b.port, f.device, ID, keep, f.backup.name, step), incomplete);
  assert.equal(f.b.writes, count);
  before[f.b.log] = f.b.flash[f.b.log];
  assert.ok(f.b.flash.equals(before));
  assert.equal(f.api.unfinished(), null);
});

test('an unavailable file and a changed partition table are not trusted after load', async t => {
  const f = await fixture(t, true);
  assert.equal(f.api.canKeep(f.device, f.backup.name), true);
  const original = fs.readFileSync(f.file('partition-table'));
  changed(f.file('partition-table'));
  assert.throws(() => f.api.canKeep(f.device, f.backup.name), /incomplete/);
  fs.writeFileSync(f.file('partition-table'), original);
  fs.rmSync(f.file('app'));
  assert.throws(() => firmware.whole(f.pack.boards[0]), /incomplete/);
  assert.equal(f.b.writes, 0);
});

test('a keep-settings install uses the verified staged bytes even if the package changes during copying', async t => {
  const f = await fixture(t, true), before = fs.readFileSync(f.file('app'));
  const esptool = f.b.tools.esptool;
  let altered = false;
  f.b.tools.esptool = async (...args) => {
    if (!altered && args[0].includes('write-flash')) {
      changed(f.file('app'));
      altered = true;
    }
    return esptool(...args);
  };
  const installed = await f.api.install(f.b.port, f.device, ID, true, f.backup.name, step);
  assert.equal(installed.version, VERSION);
  assert.ok(altered, 'the original file changed during the synthetic flash');
  assert.ok(f.b.flash.subarray(0x20000, 0x20000 + before.length).equals(before));
  assert.ok(f.b.flash.subarray(f.b.settings, f.b.log).every(x => x === 7));
  assert.equal(f.api.unfinished(), null);
});
