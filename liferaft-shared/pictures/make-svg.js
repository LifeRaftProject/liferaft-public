#!/usr/bin/env node
/* Writes each step drawing as a file of its own, for a product that keeps them as files and puts them
   straight into its pages: the Raspberry Pi. So the files carry no XML namespace of their own.
     node liferaft-shared/pictures/make-svg.js FOLDER */
'use strict';
const fs = require('fs');
const path = require('path');
const { PICTURES, size } = require('./draw.js');

const out = process.argv[2];
if (!out) { console.error('usage: node make-svg.js FOLDER'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
const [width, height] = size;
for (const [id, { body }] of Object.entries(PICTURES)) {
  fs.writeFileSync(path.join(out, `${id}.svg`), `<svg viewBox="0 0 ${width} ${height}" class="pic" aria-hidden="true" focusable="false"><rect class="bg" width="${width}" height="${height}" rx="12"/>${body}</svg>\n`);
}
console.log(`${Object.keys(PICTURES).length} drawings written to ${out}`);
