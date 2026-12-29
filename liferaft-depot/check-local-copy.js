'use strict';

// Read the owner's redirected bytes only. Never infer a path from catalog data.
const { createHash } = require('node:crypto');

function stop(reason) {
  console.error(reason);
  process.exitCode = 1;
}

// Follow the initial checks in liferaft-pi/crates/core/src/{own,tiles}.rs.
// Do not parse the index, decompress tiles or claim reader compatibility.
function headerMatches(kind, header, size) {
  if (kind === 'zim') {
    return size >= 96 && header.toString('latin1', 0, 4) === 'ZIM\x04' &&
      header.readBigUInt64LE(72) === BigInt(size - 16);
  }
  return size >= 127 && header.toString('latin1', 0, 8) === 'PMTiles\x03' &&
    header[97] === 2 && header[98] === 2 && header[99] === 1 &&
    header[100] <= header[101] && header[101] <= 24;
}

async function main(args) {
  const [kind, count, expected] = args;
  if (args.length !== 3 || !['zim', 'pmtiles'].includes(kind) ||
      !/^[1-9][0-9]{0,15}$/.test(count) || !Number.isSafeInteger(Number(count)) ||
      !/^[a-f0-9]{64}$/i.test(expected) || process.stdin.isTTY) {
    return stop('Usage: node liferaft-depot/check-local-copy.js zim|pmtiles BYTES SHA256 < FILE');
  }
  const size = Number(count);
  const hash = createHash('sha256');
  const header = Buffer.alloc(127);
  let read = 0;
  for await (const chunk of process.stdin) {
    if (chunk.length > size - read) return stop('Copy is too long. Check the edition and size.');
    if (read < header.length) chunk.copy(header, read, 0, header.length - read);
    hash.update(chunk);
    read += chunk.length;
  }
  if (read !== size) return stop('Copy is too short. Check that the transfer finished.');
  if (hash.digest('hex') !== expected.toLowerCase()) return stop('SHA-256 mismatch. Keep this copy out of the library.');
  if (!headerMatches(kind, header, size)) return stop('Unexpected archive header. Check the format and encoding.');

  console.log(read + ' bytes and SHA-256 match the supplied values. Only the basic header was checked.');
  console.log('Confirm the source and permission to share. Nothing was copied or published.');
  if (kind === 'zim') {
    console.log('Follow liferaft-docs/OFFLINE_LEARNING.md. Test an article and a second link offline.');
  } else {
    console.log('Run pmtiles verify on the extract. Check coverage, search and credits offline.');
    console.log('Follow liferaft-docs/OFFLINE_STREET_MAPS.md for the Full Hub preview.');
  }
}

main(process.argv.slice(2)).catch(() => stop('Could not read the complete copy. Retry from the beginning.'));
