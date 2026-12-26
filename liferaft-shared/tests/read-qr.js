'use strict';
/* Reads QR codes for tests, from the modules or from a picture of the screen. */
const zlib = require('zlib');

/* ---- A reader of its own. It shares no code and no table with the generator. ---- */
const EC_TOTALS = { // [error correction codewords per block, blocks] for the versions used here, from the standard's table 9
  'L1': [7, 1], 'M1': [10, 1], 'Q1': [13, 1], 'H1': [17, 1], 'M2': [16, 1], 'L2': [10, 1], 'Q2': [22, 1], 'H2': [28, 1], 'L3': [15, 1], 'Q3': [18, 2], 'H3': [22, 2], 'L4': [20, 1], 'Q4': [26, 2], 'H4': [16, 4], 'M3': [26, 1], 'M4': [18, 2], 'M5': [24, 2], 'M6': [16, 4],
  'M11': [30, 5], 'M12': [22, 8], 'M13': [22, 9], 'M7': [18, 4], 'M8': [22, 4], 'M9': [22, 5], 'M10': [26, 5], 'M14': [24, 9], 'Q5': [18, 4], 'H5': [22, 4], 'L20': [28, 8], 'H20': [28, 25]
};
const TOTAL_CODEWORDS = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466, 532, 581, 655, 733, 815, 901, 991, 1085];
const ALIGN = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58],
  [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90]];

function gfMultiply(a, b) { // Slow on purpose: shift and add, no tables.
  let result = 0;
  for (; b; b >>= 1) { if (b & 1) result ^= a; a <<= 1; if (a & 256) a ^= 0x11D; }
  return result;
}
const gfPower = (n) => { let x = 1; for (let i = 0; i < n; i += 1) x = gfMultiply(x, 2); return x; };

function read(modules) {
  const size = modules.length;
  const version = (size - 17) / 4;
  const at = (x, y) => (modules[y][x] ? 1 : 0);
  // Format information, both copies.
  let first = 0;
  for (let i = 0; i <= 5; i += 1) first |= at(8, i) << i;
  first |= at(8, 7) << 6; first |= at(8, 8) << 7; first |= at(7, 8) << 8;
  for (let i = 9; i < 15; i += 1) first |= at(14 - i, 8) << i;
  let second = 0;
  for (let i = 0; i < 8; i += 1) second |= at(size - 1 - i, 8) << i;
  for (let i = 8; i < 15; i += 1) second |= at(8, size - 15 + i) << i;
  if (first !== second) throw new Error('the two format copies differ');
  if (!at(8, size - 8)) throw new Error('dark module missing');
  const format = (first ^ 0b101010000010010) >> 10;
  const level = ['M', 'L', 'H', 'Q'][format >> 3];
  const maskKind = format & 7;
  // Everything that isn't data.
  const reserved = Array.from({ length: size }, () => new Array(size).fill(false));
  const block = (x0, y0, w, h) => { for (let y = y0; y < y0 + h; y += 1) for (let x = x0; x < x0 + w; x += 1) if (x >= 0 && y >= 0 && x < size && y < size) reserved[y][x] = true; };
  block(0, 0, 9, 9); block(size - 8, 0, 8, 9); block(0, size - 8, 9, 8); block(6, 0, 1, size); block(0, 6, size, 1);
  const centers = ALIGN[version];
  centers.forEach((cx) => centers.forEach((cy) => {
    const corner = (cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6);
    if (!corner) block(cx - 2, cy - 2, 5, 5);
  }));
  if (version >= 7) { block(size - 11, 0, 3, 6); block(0, size - 11, 6, 3); }
  const masks = [(i, j) => (i + j) % 2, (i) => i % 2, (i, j) => j % 3, (i, j) => (i + j) % 3, (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2,
    (i, j) => ((i * j) % 2) + ((i * j) % 3), (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2, (i, j) => (((i + j) % 2) + ((i * j) % 3)) % 2];
  const bits = [];
  let upward = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right -= 1;
    for (let n = 0; n < size; n += 1) {
      const row = upward ? size - 1 - n : n;
      for (const column of [right, right - 1]) {
        if (reserved[row][column]) continue;
        bits.push(at(column, row) ^ (masks[maskKind](row, column) === 0 ? 1 : 0));
      }
    }
    upward = !upward;
  }
  const words = [];
  for (let i = 0; i + 8 <= bits.length && words.length < TOTAL_CODEWORDS[version]; i += 8) words.push(bits.slice(i, i + 8).reduce((a, b) => a << 1 | b, 0));
  if (words.length !== TOTAL_CODEWORDS[version]) throw new Error(`expected ${TOTAL_CODEWORDS[version]} codewords, read ${words.length}`);
  const [ec, blocks] = EC_TOTALS[level + version] || (() => { throw new Error(`the reader has no table entry for ${level}${version}`); })();
  const dataTotal = TOTAL_CODEWORDS[version] - ec * blocks;
  const shortLength = Math.floor(dataTotal / blocks);
  const longBlocks = dataTotal % blocks;
  const parts = Array.from({ length: blocks }, (_, b) => ({ need: shortLength + (b >= blocks - longBlocks ? 1 : 0), words: [] }));
  let next = 0;
  for (let i = 0; i <= shortLength; i += 1) for (const part of parts) if (part.words.length < part.need && i < part.need) part.words.push(words[next++]);
  for (let e = 0; e < ec; e += 1) for (const part of parts) part.words.push(words[next++]);
  // Every block must be a true codeword: all syndromes are zero.
  parts.forEach((part, b) => {
    for (let s = 0; s < ec; s += 1) {
      const x = gfPower(s);
      let sum = 0;
      for (const word of part.words) sum = gfMultiply(sum, x) ^ word;
      if (sum) throw new Error(`block ${b + 1}: error correction doesn't fit`);
    }
  });
  const data = parts.flatMap((part) => part.words.slice(0, part.need));
  const stream = data.flatMap((word) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (word >> i) & 1));
  const take = (count) => stream.splice(0, count).reduce((a, b) => a * 2 + b, 0);
  const mode = take(4);
  if (mode !== 4) throw new Error(`mode ${mode} instead of bytes`);
  const length = take(version < 10 ? 8 : 16);
  const bytes = Array.from({ length }, () => take(8));
  return { version, level, mask: maskKind, text: Buffer.from(bytes).toString('utf8') };
}

/* ---- From a picture ---- */

/** The brightness of each point of a PNG, as a browser makes it: 8 bits, no interlacing. */
function points(png) {
  let at = 8, wide, high, channels; const parts = [];
  while (at < png.length) {
    const length = png.readUInt32BE(at), kind = png.toString('latin1', at + 4, at + 8), data = png.subarray(at + 8, at + 8 + length); at += 12 + length;
    if (kind === 'IHDR') { wide = data.readUInt32BE(0); high = data.readUInt32BE(4); channels = { 2: 3, 6: 4 }[data[9]]; if (data[8] !== 8 || !channels || data[12]) throw new Error('not a picture of the browser'); }
    if (kind === 'IDAT') parts.push(data);
  }
  const raw = zlib.inflateSync(Buffer.concat(parts)), line = wide * channels, rows = []; let before = Buffer.alloc(line);
  for (let y = 0; y < high; y += 1) {
    const filter = raw[y * (line + 1)], now = Buffer.from(raw.subarray(y * (line + 1) + 1, (y + 1) * (line + 1)));
    for (let x = 0; x < line; x += 1) {
      const a = x >= channels ? now[x - channels] : 0, b = before[x], c = x >= channels ? before[x - channels] : 0, p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      now[x] += [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
    }
    rows.push(Array.from({ length: wide }, (_, x) => (now[x * channels] * 3 + now[x * channels + 1] * 6 + now[x * channels + 2]) / 10)); before = now;
  }
  return rows;
}

/** Reads the one code in a picture, which has nothing else that is dark. */
function readPicture(png) {
  const rows = points(png), dark = (x, y) => rows[y][x] < 128, high = rows.length, wide = rows[0].length;
  let left = wide, right = -1, top = high, bottom = -1;
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) if (dark(x, y)) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
  if (right < 0) throw new Error('nothing in the picture');
  // The top left mark is seven modules wide.
  let run = 0; while (dark(left + run, top + 1)) run += 1;
  const width = right - left + 1, size = Math.round((width / run * 7 - 17) / 4) * 4 + 17, step = width / size;
  if (Math.abs(bottom - top + 1 - width) > 2) throw new Error('the code is not square');
  return read(Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => dark(Math.floor(left + (x + 0.5) * step), Math.floor(top + (y + 0.5) * step)))));
}

module.exports = { read, readPicture };
