'use strict';

// Rejection-only envelope checks for bounded, already-local fixture bytes.
// Never extract, open a reader, infer DRM status or approve any file.
const MAX_BYTES = 16 * 1024 * 1024;
function check(condition) {
  if (!condition) throw Error('unsupported book envelope');
}

function epub(b) {
  // Strict ZIP subset: no comments, extra fields, encryption, data
  // descriptors, multipart archives, ZIP64, or inflated data processing.
  check(b.length >= 80);
  const end = b.length - 22;
  check(b.readUInt32LE(end) === 0x06054b50 && b.readUInt16LE(end + 20) === 0 &&
    b.readUInt32LE(end + 4) === 0);
  const count = b.readUInt16LE(end + 10);
  const start = b.readUInt32LE(end + 16);
  check(count >= 2 && count <= 1024 && b.readUInt16LE(end + 8) === count &&
    start + b.readUInt32LE(end + 12) === end);
  let local = 0, central = start, total = 0;
  const names = new Set();
  for (let i = 0; i < count; i++) {
    check(central + 46 <= end && b.readUInt32LE(central) === 0x02014b50 &&
      local + 30 <= start && b.readUInt32LE(local) === 0x04034b50 &&
      b.readUInt32LE(central + 42) === local);
    const flags = b.readUInt16LE(central + 8);
    const method = b.readUInt16LE(central + 10);
    const packed = b.readUInt32LE(central + 20);
    const size = b.readUInt32LE(central + 24);
    const n = b.readUInt16LE(central + 28);
    total += size;
    check((flags === 0 || flags === 2048) && (method === 0 || method === 8) &&
      (method !== 0 || packed === size) && size <= packed * 100 && total <= 64 * 1024 * 1024 &&
      b.readUInt32LE(central + 30) === 0 && b.readUInt16LE(central + 34) === 0 &&
      b.readUInt16LE(local + 28) === 0 && n > 0 && n <= 240 &&
      central + 46 + n <= end && local + 30 + n + packed <= start);
    check(b.subarray(central + 8, central + 30).equals(b.subarray(local + 6, local + 28)));
    const raw = b.subarray(central + 46, central + 46 + n);
    check(raw.equals(b.subarray(local + 30, local + 30 + n)));
    const name = raw.toString('latin1');
    check(/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(name) &&
      name.split('/').every(part => part !== '.' && part !== '..') &&
      !names.has(name) && name.toLowerCase() !== 'meta-inf/encryption.xml');
    names.add(name);
    const body = local + 30 + n;
    if (i === 0) {
      check(name === 'mimetype' && method === 0 &&
        b.toString('latin1', body, body + packed) === 'application/epub+zip');
    }
    central += 46 + n;
    local = body + packed;
  }
  check(local === start && central === end && names.has('META-INF/container.xml'));
}

function pdf(b) {
  // Only recognize classic xref envelopes. No object or stream decoding.
  check(/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(b.toString('latin1', 0, 10)));
  const tail = b.toString('latin1', Math.max(0, b.length - 1024));
  const match = /startxref\s+([0-9]{1,8})\s+%%EOF\s*$/.exec(tail);
  check(match);
  const offset = Number(match[1]);
  check(offset >= 9 && offset + 4 < b.length - tail.length + match.index &&
    /^xref[\r\n]/.test(b.toString('latin1', offset, offset + 5)));
  check(!b.includes('/Encrypt'));
}

function preflight(format, bytes) {
  check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= MAX_BYTES);
  if (format === 'epub') epub(bytes);
  else if (format === 'pdf') pdf(bytes);
  else check(false);
  return Object.freeze({ format, check: 'envelope-only', drm: 'unknown', eligible: false });
}

module.exports = { preflight };
