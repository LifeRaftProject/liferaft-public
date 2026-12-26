#!/usr/bin/env node
/* Turns a verified frontend build into firmware sources.
     node prepare.js --frontend FOLDER --out FOLDER --board ID --publisher-key FILE(65 bytes, hex)
   Writes lr_assets.bin, lr_assets_table.c and lr_board.h. Refuses a demonstration build. */
'use strict';
const fs = require('fs'); const path = require('path'); const zlib = require('zlib'); const crypto = require('crypto');
const { verify } = require('../../frontend/tests/verify-build.js');
const { checker } = require('../../../liferaft-shared/js/load-schemas.js');
const arg = (n) => { const i = process.argv.indexOf(n); if (i < 0) throw new Error(`${n} is missing`); return process.argv[i + 1]; };
const front = path.resolve(arg('--frontend')); const out = path.resolve(arg('--out')); const id = arg('--board');
const report = verify(front); if (report.problems.length) throw new Error(`The frontend build isn't fit for the firmware: ${report.problems[0]}`);
const table = JSON.parse(fs.readFileSync(path.join(front, 'assets.json'), 'utf8')); if (table.kind !== 'production') throw new Error(`Not a production build: ${table.kind}`);
const version = fs.readFileSync(path.join(__dirname, '..', '..', 'VERSION'), 'utf8').trim(); if (table.version !== version) throw new Error(`The frontend is ${table.version}, the firmware ${version}`);
if (require('../../profiles/network.js').read() !== table.address) throw new Error('The frontend was built for another address');
const key = fs.readFileSync(arg('--publisher-key'), 'utf8').trim(); if (!/^04[0-9a-f]{128}$/.test(key)) throw new Error('The publisher key must be 65 bytes in hex');
const hexList = (h) => h.match(/../g).map((x) => `0x${x}`).join(',');
const bits = { guest: 1, setup: 2, admin: 4 }; const parts = []; let offset = 0; const rows = [];
for (const f of table.files) {
  const raw = fs.readFileSync(path.join(front, 'www', f.path)); const packed = f.packed_size !== null; const data = packed ? zlib.gzipSync(raw, { level: 9 }) : raw;
  const sha = crypto.createHash('sha256').update(data).digest('hex'); const mask = f.surfaces.reduce((m, s) => m | bits[s], 0);
  for (const url of f.served_at) rows.push(`    { ${JSON.stringify(url)}, ${JSON.stringify(f.type)}, ${f.csp ? JSON.stringify(f.csp) : 'NULL'}, "\\"${f.sha256.slice(0, 16)}\\"", ${mask}, ${f.cache === 'forever'}, ${packed}, ${offset}, ${data.length}, { ${hexList(sha)} } },`);
  parts.push(data); offset += data.length;
}
const verified = require('../../content/tools/build-guides.js'); const date = verified.build().documents[0].verified;
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'lr_assets.bin'), Buffer.concat(parts));
fs.writeFileSync(path.join(out, 'lr_assets_table.c'), `/* Made by tools/prepare.js. */\n#include "lr_assets.h"\n__asm__(".section .rodata\\n.global lr_asset_bytes\\n.balign 4\\nlr_asset_bytes:\\n.incbin \\"" LR_ASSET_FILE "\\"\\n.balign 4\\n.previous\\n");\nconst lr_asset LR_ASSETS[] = {\n${rows.join('\n')}\n};\nconst int LR_ASSET_COUNT = ${rows.length};\nconst char LR_CONTENT_VERSION[] = "${table.content}", LR_CONTENT_DATE[] = "${date}";\nconst uint8_t LR_PUBLISHER_KEY[65] = { ${hexList(key)} };\n`);
const lines = ['/* Made by tools/prepare.js from the board profile. */', '#pragma once', `#define LR_VERSION "${version}"`, `#define LR_BOARD_ID "${id}"`, `#define LR_ADDRESS "${table.address}"`, `#define LR_ADDRESS_BYTES ${table.address.split('.').join(', ')}`];
if (id !== 'pretend-mini') {
  const b = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'profiles', 'boards', `${id}.json`), 'utf8')); const bad = checker().validate('board-profile.json', b); if (bad.length || b.id !== id) throw new Error(`Board profile: ${JSON.stringify(bad[0])}`);
  if (b.pins.card) for (const p of ['cs', 'sck', 'miso', 'mosi']) lines.push(`#define LR_PIN_CARD_${p.toUpperCase()} ${b.pins.card[p]}`);
  if (b.pins.button !== null) lines.push(`#define LR_PIN_BUTTON ${b.pins.button}`);
}
fs.writeFileSync(path.join(out, 'lr_board.h'), lines.join('\n') + '\n');
console.log(`${rows.length} addresses, ${(offset / 1024).toFixed(1)} KB for the firmware, version ${version}, board ${id}`);
