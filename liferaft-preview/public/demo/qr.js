/* Life Raft: QR codes without any outside library or network.
   Byte mode, versions 1 to 20, error correction L, M, Q or H, as in ISO/IEC 18004.
   The same file runs in the pages, in the installer and in the build tools.
   Created by Robel. */
(function (root, factory) {
  'use strict';
  var made = factory();
  if (typeof module === 'object' && module.exports) { module.exports = made; } else { root.LRQr = made; }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MAX_VERSION = 20;
  // Error correction codewords in each block, and number of blocks, by level and version 1 to 20.
  var EC_PER_BLOCK = {
    L: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28],
    M: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26],
    Q: [13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30],
    H: [17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28]
  };
  var BLOCKS = {
    L: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8],
    M: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16],
    Q: [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20],
    H: [1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25]
  };
  var LEVEL_BITS = { L: 1, M: 0, Q: 3, H: 2 };

  // Numbers of the finite field with 256 elements that QR codes use.
  var EXP = [];
  var LOG = [];
  (function () {
    var x = 1;
    for (var i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) { x ^= 285; } }
    for (var j = 255; j < 512; j++) { EXP[j] = EXP[j - 255]; }
  })();
  function multiply(a, b) { return a && b ? EXP[LOG[a] + LOG[b]] : 0; }

  // How many modules carry data in a symbol of this version, before error correction.
  function rawModules(version) {
    var size = version * 4 + 17;
    var total = size * size - 3 * 64 - 2 * 15 - 1 - 2 * (size - 16);
    if (version >= 2) {
      var align = Math.floor(version / 7) + 2;
      total -= (align * align - 3) * 25;
      total += 2 * (align - 2) * 5; // Alignment patterns on the timing lines overlap them.
      if (version >= 7) { total -= 36; }
    }
    return total;
  }
  function dataCodewords(version, level) {
    return Math.floor(rawModules(version) / 8) - EC_PER_BLOCK[level][version - 1] * BLOCKS[level][version - 1];
  }

  function alignmentPositions(version) {
    if (version === 1) { return []; }
    var count = Math.floor(version / 7) + 2;
    var last = version * 4 + 10;
    var step = version === 32 ? 26 : Math.ceil((last - 6) / (count * 2 - 2)) * 2;
    var out = [6];
    for (var pos = last; out.length < count; pos -= step) { out.splice(1, 0, pos); }
    return out;
  }

  function utf8(text) {
    var out = [];
    var bytes = unescape(encodeURIComponent(text));
    for (var i = 0; i < bytes.length; i++) { out.push(bytes.charCodeAt(i)); }
    return out;
  }

  function errorCorrection(data, count) {
    var generator = [1];
    for (var i = 0; i < count; i++) {
      var next = generator.concat([0]);
      for (var j = 0; j < generator.length; j++) { next[j + 1] ^= multiply(generator[j], EXP[i]); }
      generator = next;
    }
    var rest = data.concat(new Array(count).fill(0));
    for (var k = 0; k < data.length; k++) {
      var factor = rest[k];
      if (!factor) { continue; }
      for (var m = 0; m < generator.length; m++) { rest[k + m] ^= multiply(generator[m], factor); }
    }
    return rest.slice(data.length);
  }

  /* Splits the data into blocks, adds error correction and mixes the blocks. */
  function codewords(data, version, level) {
    var blocks = BLOCKS[level][version - 1];
    var ec = EC_PER_BLOCK[level][version - 1];
    var total = Math.floor(rawModules(version) / 8);
    var shortBlocks = blocks - total % blocks;
    var shortLength = Math.floor(total / blocks) - ec;
    var parts = [];
    var offset = 0;
    for (var b = 0; b < blocks; b++) {
      var length = shortLength + (b < shortBlocks ? 0 : 1);
      var part = data.slice(offset, offset + length);
      offset += length;
      parts.push({ data: part, ec: errorCorrection(part, ec) });
    }
    var out = [];
    for (var i = 0; i <= shortLength; i++) {
      parts.forEach(function (part) { if (i < part.data.length) { out.push(part.data[i]); } });
    }
    for (var e = 0; e < ec; e++) { parts.forEach(function (part) { out.push(part.ec[e]); }); }
    return out;
  }

  function mask(kind, x, y) {
    switch (kind) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
      case 5: return (x * y) % 2 + (x * y) % 3 === 0;
      case 6: return ((x * y) % 2 + (x * y) % 3) % 2 === 0;
      default: return ((x + y) % 2 + (x * y) % 3) % 2 === 0;
    }
  }

  function bchRemainder(value, generator, bits) {
    var top = Math.floor(Math.log(generator) / Math.LN2 + 1e-9);
    var rest = value << bits;
    for (var i = Math.floor(Math.log(rest || 1) / Math.LN2 + 1e-9); i >= top; i--) {
      if (rest & (1 << i)) { rest ^= generator << (i - top); }
    }
    return rest;
  }
  function formatBits(level, kind) {
    var data = LEVEL_BITS[level] << 3 | kind;
    return (data << 10 | bchRemainder(data, 0x537, 10)) ^ 0x5412;
  }
  function versionBits(version) { return version << 12 | bchRemainder(version, 0x1F25, 12); }

  function build(words, version, level, forcedMask) {
    var size = version * 4 + 17;
    var dark = [];
    var fixed = [];
    for (var r = 0; r < size; r++) { dark.push(new Array(size).fill(false)); fixed.push(new Array(size).fill(false)); }
    function set(x, y, on) { dark[y][x] = on; fixed[y][x] = true; }

    for (var i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (center) {
      for (var dy = -4; dy <= 4; dy++) {
        for (var dx = -4; dx <= 4; dx++) {
          var x = center[0] + dx;
          var y = center[1] + dy;
          var ring = Math.max(Math.abs(dx), Math.abs(dy));
          if (x >= 0 && x < size && y >= 0 && y < size) { set(x, y, ring !== 2 && ring !== 4); }
        }
      }
    });
    var align = alignmentPositions(version);
    align.forEach(function (ax, a) {
      align.forEach(function (ay, b) {
        var last = align.length - 1;
        if ((a === 0 && b === 0) || (a === 0 && b === last) || (a === last && b === 0)) { return; }
        for (var dy = -2; dy <= 2; dy++) {
          for (var dx = -2; dx <= 2; dx++) { set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }
        }
      });
    });
    function drawFormat(kind) {
      var bits = formatBits(level, kind);
      function bit(n) { return ((bits >>> n) & 1) === 1; }
      for (var a = 0; a <= 5; a++) { set(8, a, bit(a)); }
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (var c = 9; c < 15; c++) { set(14 - c, 8, bit(c)); }
      for (var d = 0; d < 8; d++) { set(size - 1 - d, 8, bit(d)); }
      for (var e = 8; e < 15; e++) { set(8, size - 15 + e, bit(e)); }
      set(8, size - 8, true);
    }
    drawFormat(0);
    if (version >= 7) {
      var info = versionBits(version);
      for (var v = 0; v < 18; v++) {
        var on = ((info >>> v) & 1) === 1;
        var p = size - 11 + v % 3;
        var q = Math.floor(v / 3);
        set(p, q, on); set(q, p, on);
      }
    }

    // Data runs up and down in columns of two, from the right, around everything fixed.
    var index = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) { right = 5; }
      for (var vert = 0; vert < size; vert++) {
        for (var side = 0; side < 2; side++) {
          var cx = right - side;
          var up = ((right + 1) & 2) === 0;
          var cy = up ? size - 1 - vert : vert;
          if (!fixed[cy][cx] && index < words.length * 8) {
            dark[cy][cx] = ((words[index >>> 3] >>> (7 - (index & 7))) & 1) === 1;
            index++;
          }
        }
      }
    }

    function applyMask(kind) {
      for (var y = 0; y < size; y++) { for (var x = 0; x < size; x++) { if (!fixed[y][x] && mask(kind, x, y)) { dark[y][x] = !dark[y][x]; } } }
    }
    var best = forcedMask;
    if (best === undefined) {
      var lowest = Infinity;
      for (var kind = 0; kind < 8; kind++) {
        applyMask(kind); drawFormat(kind);
        var score = penalty(dark, size);
        if (score < lowest) { lowest = score; best = kind; }
        applyMask(kind);
      }
    }
    applyMask(best); drawFormat(best);
    return { size: size, version: version, level: level, mask: best, modules: dark, get: function (x, y) { return x >= 0 && y >= 0 && x < size && y < size && dark[y][x]; } };
  }

  function penalty(dark, size) {
    var score = 0;
    var total = 0;
    function line(read) {
      for (var a = 0; a < size; a++) {
        var run = 0;
        var color = false;
        var bits = '';
        for (var b = 0; b < size; b++) {
          var on = read(a, b);
          bits += on ? '1' : '0';
          if (b > 0 && on === color) { run++; if (run === 5) { score += 3; } else if (run > 5) { score++; } } else { run = 1; color = on; }
        }
        var padded = '0000' + bits + '0000';
        for (var at = padded.indexOf('1011101'); at !== -1; at = padded.indexOf('1011101', at + 1)) {
          if (padded.substr(at - 4, 4) === '0000' || padded.substr(at + 7, 4) === '0000') { score += 40; }
        }
      }
    }
    line(function (y, x) { return dark[y][x]; });
    line(function (x, y) { return dark[y][x]; });
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        if (dark[y][x]) { total++; }
        if (x + 1 < size && y + 1 < size && dark[y][x] === dark[y][x + 1] && dark[y][x] === dark[y + 1][x] && dark[y][x] === dark[y + 1][x + 1]) { score += 3; }
      }
    }
    var percent = total * 100 / (size * size);
    return score + Math.floor(Math.abs(percent - 50) / 5) * 10;
  }

  /* options: level (default M), minVersion, mask */
  function encode(text, options) {
    var settings = options || {};
    var level = settings.level || 'M';
    if (!LEVEL_BITS.hasOwnProperty(level)) { throw new Error('Unknown error correction level'); }
    var bytes = utf8(String(text));
    if (!bytes.length) { throw new Error('Nothing to encode'); }
    for (var version = settings.minVersion || 1; version <= MAX_VERSION; version++) {
      var countBits = version < 10 ? 8 : 16;
      var capacity = dataCodewords(version, level) * 8;
      var needed = 4 + countBits + bytes.length * 8;
      if (needed > capacity) { continue; }
      var bits = [];
      var push = function (value, length) { for (var i = length - 1; i >= 0; i--) { bits.push((value >>> i) & 1); } };
      push(4, 4);
      push(bytes.length, countBits);
      bytes.forEach(function (byte) { push(byte, 8); });
      push(0, Math.min(4, capacity - bits.length));
      while (bits.length % 8) { bits.push(0); }
      var data = [];
      for (var b = 0; b < bits.length; b += 8) { data.push(parseInt(bits.slice(b, b + 8).join(''), 2)); }
      for (var pad = 0xEC; data.length < capacity / 8; pad ^= 0xEC ^ 0x11) { data.push(pad); }
      return build(codewords(data, version, level), version, level, settings.mask);
    }
    throw new Error('Too long for a QR code');
  }

  /* The dark modules as one path, for a picture with (size + 2 * quiet) units on each side. */
  function path(code, quiet) {
    var out = '';
    for (var y = 0; y < code.size; y++) {
      for (var x = 0; x < code.size; x++) {
        if (!code.modules[y][x]) { continue; }
        var start = x;
        while (x < code.size && code.modules[y][x]) { x++; }
        out += 'M' + (start + quiet) + ' ' + (y + quiet) + 'h' + (x - start) + 'v1h-' + (x - start) + 'z';
      }
    }
    return out;
  }

  function svg(text, options) {
    var settings = options || {};
    var quiet = settings.quiet === undefined ? 4 : settings.quiet;
    var code = encode(text, settings);
    var side = code.size + quiet * 2;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + side + ' ' + side + '" shape-rendering="crispEdges">' +
      '<path fill="#fff" d="M0 0h' + side + 'v' + side + 'H0z"/><path fill="#000" d="' + path(code, quiet) + '"/></svg>';
  }

  /* The text of a "join this Wi-Fi" code. */
  function wifi(network) {
    var escape = function (text) { return String(text).replace(/([\\;,:"])/g, '\\$1'); };
    if (network.access === 'open') { return 'WIFI:T:nopass;S:' + escape(network.ssid) + ';;'; }
    return 'WIFI:T:WPA;S:' + escape(network.ssid) + ';P:' + escape(network.password) + ';;';
  }

  return { encode: encode, path: path, svg: svg, wifi: wifi, errorCorrection: errorCorrection, formatBits: formatBits, versionBits: versionBits, dataCodewords: dataCodewords };
});
