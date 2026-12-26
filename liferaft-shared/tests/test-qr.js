#!/usr/bin/env node
/* Tests of the QR code generator: known values from the standard, and a separate
   reader (read-qr.js) that takes the finished picture apart again.
     node liferaft-shared/tests/test-qr.js                                        */
'use strict';
const qr = require('../js/qr.js');
const { read } = require('./read-qr.js');

let passed = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) { passed += 1; return; }
  failures.push(detail ? `${name}: ${detail}` : name);
}
const hex = (list) => list.map((n) => n.toString(16).padStart(2, '0')).join(' ');

/* ---- Known values from ISO/IEC 18004 ---- */
check('error correction of the standard\'s example (01234567, version 1-M)',
  hex(qr.errorCorrection([0x10, 0x20, 0x0C, 0x56, 0x61, 0x80, 0xEC, 0x11, 0xEC, 0x11, 0xEC, 0x11, 0xEC, 0x11, 0xEC, 0x11], 10)) === 'a5 24 d4 c1 ed 36 c7 87 2c 55',
  hex(qr.errorCorrection([0x10, 0x20, 0x0C, 0x56, 0x61, 0x80, 0xEC, 0x11, 0xEC, 0x11, 0xEC, 0x11, 0xEC, 0x11, 0xEC, 0x11], 10)));
check('format information M with mask 5 is 100000011001110', qr.formatBits('M', 5).toString(2).padStart(15, '0') === '100000011001110', qr.formatBits('M', 5).toString(2));
check('format information L with mask 4 is 110011000101111', qr.formatBits('L', 4).toString(2).padStart(15, '0') === '110011000101111', qr.formatBits('L', 4).toString(2));
check('format information H with mask 7 is 000100000111011', qr.formatBits('H', 7).toString(2).padStart(15, '0') === '000100000111011', qr.formatBits('H', 7).toString(2));
check('version information 7 is 000111110010010100', qr.versionBits(7).toString(2).padStart(18, '0') === '000111110010010100', qr.versionBits(7).toString(2));
[['L', 1, 19], ['M', 1, 16], ['Q', 1, 13], ['H', 1, 9], ['M', 5, 86], ['M', 10, 216], ['L', 20, 861], ['H', 20, 385]].forEach(([level, version, count]) =>
  check(`capacity of version ${version}-${level} is ${count} codewords`, qr.dataCodewords(version, level) === count, String(qr.dataCodewords(version, level))));

/* ---- Round trips through the separate reader ---- */
const wifi = qr.wifi({ access: 'password', ssid: 'Life Raft Guest', password: 'example;only:1' });
check('special characters in a password are escaped', wifi === 'WIFI:T:WPA;S:Life Raft Guest;P:example\\;only\\:1;;', wifi);
check('an open network has no password field', qr.wifi({ access: 'open', ssid: 'A"B' }) === 'WIFI:T:nopass;S:A\\"B;;');
const samples = [
  ['http://liferaft/', {}], ['http://192.168.219.1/', {}], [wifi, {}], ['Zona segura: ñ, é, 水', {}], ['A', { level: 'H' }], ['A', { level: 'L' }], ['A', { level: 'Q' }],
  ['x'.repeat(14), {}], ['x'.repeat(26), {}], ['x'.repeat(42), {}], ['x'.repeat(62), {}], ['x'.repeat(84), {}], ['x'.repeat(106), {}], ['x'.repeat(122), {}],
  ['x'.repeat(152), {}], ['x'.repeat(180), {}], ['x'.repeat(213), {}], ['y'.repeat(60), { level: 'Q' }], ['y'.repeat(44), { level: 'H' }],
  ['z'.repeat(858), { level: 'L' }], ['z'.repeat(382), { level: 'H' }], ['x'.repeat(360), { minVersion: 14 }]
];
samples.forEach(([text, options]) => {
  const name = `${text.length > 24 ? `${text.slice(0, 12)}… (${text.length} characters)` : text} ${options.level || 'M'}`;
  try {
    const code = qr.encode(text, options);
    const back = read(code.modules);
    check(`${name} comes back unchanged`, back.text === text && back.version === code.version && back.level === (options.level || 'M') && back.mask === code.mask, JSON.stringify(back).slice(0, 120));
  } catch (error) { check(`${name} comes back unchanged`, false, error.message); }
});
for (let mask = 0; mask < 8; mask += 1) {
  try { check(`mask ${mask} can be read`, read(qr.encode('http://liferaft/', { mask }).modules).text === 'http://liferaft/'); } catch (error) { check(`mask ${mask} can be read`, false, error.message); }
}
check('one wrong module breaks the reader, so the reader really checks', (() => {
  const code = qr.encode('http://liferaft/');
  const copy = code.modules.map((row) => row.slice());
  copy[12][12] = !copy[12][12];
  try { read(copy); return false; } catch { return true; }
})());

/* ---- Limits and the picture ---- */
const throws = (action) => { try { action(); return false; } catch { return true; } };
check('refuses an empty text', throws(() => qr.encode('')));
check('refuses a text that is too long', throws(() => qr.encode('x'.repeat(2000))));
check('refuses an unknown level', throws(() => qr.encode('x', { level: 'toString' })));
const picture = qr.svg('http://liferaft/');
check('the picture has a quiet zone of four modules', picture.includes(`viewBox="0 0 ${qr.encode('http://liferaft/').size + 8} `));
check('the picture holds nothing but two paths', /^<svg [^<>]*><path [^<>]*\/><path [^<>]*\/><\/svg>$/.test(picture));
check('the picture names no other address than its format', (picture.match(/https?:\/\/[^"]+/g) || []).join() === 'http://www.w3.org/2000/svg');

console.log(`QR codes: ${passed} passed, ${failures.length} failed`);
failures.forEach((failure) => console.log(`  - ${failure}`));
process.exit(failures.length ? 1 : 0);
