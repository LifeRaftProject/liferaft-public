'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { preflight } = require('./book-preflight');

// Synthetic shells. Deliberately no real package, book text, PDF objects or reader.
function zip(second = 'META-INF/container.xml') {
  const parts = [], directory = [];
  let offset = 0;
  for (const [name, value] of [['mimetype', 'application/epub+zip'], [second, '']]) {
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt32LE(value.length, 18);
    local.writeUInt32LE(value.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    local.copy(central, 8, 6, 28);
    central.writeUInt32LE(offset, 42);
    parts.push(local, Buffer.from(name + value));
    directory.push(central, Buffer.from(name));
    offset += local.length + name.length + value.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(2, 8);
  end.writeUInt16LE(2, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...directory, end]);
}

test('neither envelope confers eligibility', () => {
  const pdf = Buffer.from('%PDF-1.7\nxref\nstartxref\n9\n%%EOF');
  for (const [format, data] of [['epub', zip()], ['pdf', pdf]]) {
    assert.deepEqual(preflight(format, data), { format, check: 'envelope-only', drm: 'unknown', eligible: false });
    for (let i = 0; i < data.length; i++) assert.throws(() => preflight(format, data.subarray(0, i)));
  }
});

test('reject inconsistent ZIP entries, unknown paths and declared encryption', () => {
  const changed = zip();
  changed.writeUInt16LE(1, 6);
  const excessive = zip();
  excessive.writeUInt16LE(5000, excessive.length - 12);
  for (const b of [changed, excessive, zip('../other'), zip('META-INF/encryption.xml'), zip('mimetype')]) {
    assert.throws(() => preflight('epub', b));
  }
});

test('reject unsafe or unsupported PDF envelopes and oversize inputs', () => {
  for (const s of ['%PDF-1.7\nxref\n/Encrypt\nstartxref\n9\n%%EOF', '%PDF-1.7\nxref\nstartxref\n55\n%%EOF',
    '%PDF-1.7\nxref\nstartxref\n9\n%%EOFx']) assert.throws(() => preflight('pdf', Buffer.from(s)));
  assert.throws(() => preflight('pdf', Buffer.alloc(16 * 1024 * 1024 + 1)));
  assert.throws(() => preflight('txt', zip()));
});
