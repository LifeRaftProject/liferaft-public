'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { mini } = require('../lib/mini');
const { sha } = require('../lib/tools');
const { board } = require('./pretend-board');

const noStep = () => {};
async function fixture(t) {
  const backups = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-restore-integrity-'));
  t.after(() => fs.rmSync(backups, { recursive: true, force: true }));
  const b = board();
  const pack = { boards: [{ id: 'esp32-classic-4mb', chip: 'esp32', revision_min: 3, flash_bytes: 0x400000 }] };
  const api = mini({ tools: b.tools, pack, backups, wait: 1 });
  // Both flash images are made-up byte patterns; there is no real backup in this test.
  b.flash.fill(17);
  const oldBytes = Buffer.from(b.flash);
  const device = await api.look(b.port, noStep);
  const old = await api.save(b.port, device, noStep);
  b.flash.fill(39);
  const current = Buffer.from(b.flash);
  const safety = await api.save(b.port, device, noStep);
  const file = path.join(backups, old.name, 'private.bin');
  return {
    b, api, device, old, oldBytes, safety, current, file,
    record: path.join(backups, old.name, 'record.json'),
    restore: (step = noStep) => api.restore(b.port, device, old.name, safety.name, step)
  };
}
function alter(file) {
  const data = fs.readFileSync(file);
  data[data.length - 1] ^= 1;
  fs.writeFileSync(file, data);
}
function refused(f) {
  assert.equal(f.b.writes, 0);
  assert.ok(f.b.flash.equals(f.current));
  assert.equal(f.api.unfinished(), null);
}
function complete(f) {
  assert.ok(f.b.flash.equals(f.oldBytes));
  assert.ok(f.api.saved(f.safety.name).data.equals(f.current), 'safety backup remains intact');
  const verified = f.b.calls.filter(c => c.includes('verify-flash')).at(-1).at(-1);
  assert.notEqual(verified, f.file, 'read-back verifies the staged copy');
  assert.equal(fs.existsSync(verified), false, 'temporary restore image is removed after success');
  assert.equal(f.api.unfinished(), null);
}

test('restore uses the verified bytes if the source changes during device checks', async t => {
  const f = await fixture(t);
  let changed = false;
  await f.restore(text => {
    if (text === 'Checking that nothing changed...') {
      alter(f.file);
      changed = true;
    }
  });
  assert.ok(changed);
  complete(f);
  assert.throws(() => f.api.saved(f.old.name), /damaged/);
});

test('write and read-back use the same checked copy if the source changes during copying', async t => {
  const f = await fixture(t);
  const esptool = f.b.tools.esptool;
  let changed = false;
  f.b.tools.esptool = async (...args) => {
    if (!changed && args[0].includes('write-flash')) {
      alter(f.file);
      changed = true;
    }
    return esptool(...args);
  };
  await f.restore();
  assert.ok(changed);
  complete(f);
});

test('an incomplete backup is refused even when the recorded digest matches its empty contents', async t => {
  const f = await fixture(t);
  fs.writeFileSync(f.file, Buffer.alloc(0));
  const record = JSON.parse(fs.readFileSync(f.record, 'utf8'));
  record.sha256 = sha(Buffer.alloc(0));
  fs.writeFileSync(f.record, JSON.stringify(record));
  await assert.rejects(f.restore(), e => /damaged/.test(e.message) && e.board === 'same');
  refused(f);
});

test('a same-length changed or missing backup stops before writing', async t => {
  const f = await fixture(t);
  alter(f.file);
  await assert.rejects(f.restore(), e => /damaged/.test(e.message) && e.board === 'same');
  refused(f);
  fs.rmSync(f.file);
  await assert.rejects(f.restore(), e => /not found/.test(e.message) && e.board === 'same');
  refused(f);
});

test('an interrupted restore keeps its recovery journal and both backups', async t => {
  const f = await fixture(t);
  f.b.cut = true;
  await assert.rejects(f.restore(), e => e.board === 'partly');
  const note = f.api.unfinished();
  assert.equal(note.what, 'restore');
  assert.equal(note.from, f.old.name);
  assert.equal(note.copy, f.safety.name);
  assert.ok(f.api.saved(f.old.name).data.equals(f.oldBytes));
  assert.ok(f.api.saved(f.safety.name).data.equals(f.current));
  const write = f.b.calls.find(c => c.includes('write-flash'));
  assert.ok(write);
  assert.equal(fs.existsSync(write.at(-1)), false, 'temporary copy piece is removed after failure');
});
