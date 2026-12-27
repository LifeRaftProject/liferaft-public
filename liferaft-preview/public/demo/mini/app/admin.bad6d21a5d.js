(function (root, factory) {
'use strict';
var made = factory();
if (typeof module === 'object' && module.exports) { module.exports = made; } else { root.LRSchema = made; }
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';
var IGNORED = { $schema: 1, $id: 1, $comment: 1, $defs: 1, title: 1, description: 1 };
var KNOWN = {
$ref: 1, type: 1, 'const': 1, 'enum': 1, properties: 1, required: 1, additionalProperties: 1, propertyNames: 1,
items: 1, minItems: 1, maxItems: 1, uniqueItems: 1, minLength: 1, maxLength: 1, pattern: 1,
minimum: 1, maximum: 1, anyOf: 1
};
var MAX_DEPTH = 40;
function has(object, key) { return Object.prototype.hasOwnProperty.call(object, key); }
function typeOf(value) {
if (value === null) { return 'null'; }
if (Array.isArray(value)) { return 'array'; }
if (typeof value === 'number') { return isFinite(value) ? (Math.floor(value) === value ? 'integer' : 'number') : 'invalid'; }
return typeof value;
}
function matchesType(value, wanted) {
var actual = typeOf(value);
return actual === wanted || (wanted === 'number' && actual === 'integer');
}
function lengthOf(text) {
var count = 0;
for (var i = 0; i < text.length; i++) {
var code = text.charCodeAt(i);
if (code >= 0xD800 && code <= 0xDBFF && i + 1 < text.length) { i++; }
count++;
}
return count;
}
function create(schemas) {
Object.keys(schemas).forEach(function (name) { inspect(schemas[name], name, 0); });
function inspect(schema, where, depth) {
if (depth > MAX_DEPTH) { throw new Error('Schema too deep: ' + where); }
if (typeof schema === 'boolean') { return; }
if (typeOf(schema) !== 'object') { throw new Error('Not a schema: ' + where); }
Object.keys(schema).forEach(function (key) {
if (!has(IGNORED, key) && !has(KNOWN, key)) { throw new Error('Unknown schema keyword "' + key + '" in ' + where); }
});
if (schema.$ref) { resolve(schema.$ref, where.split('#')[0]); }
['properties', '$defs'].forEach(function (group) {
if (schema[group]) {
Object.keys(schema[group]).forEach(function (key) { inspect(schema[group][key], where + '#' + group + '/' + key, depth + 1); });
}
});
['additionalProperties', 'propertyNames', 'items'].forEach(function (key) {
if (schema[key] !== undefined) { inspect(schema[key], where + '#' + key, depth + 1); }
});
(schema.anyOf || []).forEach(function (option, i) { inspect(option, where + '#anyOf/' + i, depth + 1); });
}
function resolve(ref, currentFile) {
var parts = ref.split('#');
var file = parts[0] || currentFile;
if (!has(schemas, file)) { throw new Error('Unknown schema file in $ref: ' + ref); }
var node = schemas[file];
if (parts[1]) {
parts[1].split('/').slice(1).forEach(function (step) {
if (!node || !has(node, step)) { throw new Error('Unknown target in $ref: ' + ref); }
node = node[step];
});
}
return { schema: node, file: file };
}
function check(value, schema, file, path, errors, depth) {
if (errors.length >= 20) { return; }
if (depth > MAX_DEPTH) { errors.push({ path: path, rule: 'depth' }); return; }
if (schema === true) { return; }
if (schema === false) { errors.push({ path: path, rule: 'not allowed' }); return; }
if (schema.$ref) {
var target = resolve(schema.$ref, file);
check(value, target.schema, target.file, path, errors, depth + 1);
}
if (schema.type !== undefined) {
var types = Array.isArray(schema.type) ? schema.type : [schema.type];
if (!types.some(function (type) { return matchesType(value, type); })) {
errors.push({ path: path, rule: 'type ' + types.join('|') });
return;
}
}
if (has(schema, 'const') && value !== schema['const']) { errors.push({ path: path, rule: 'const' }); }
if (schema['enum'] && schema['enum'].indexOf(value) === -1) { errors.push({ path: path, rule: 'enum' }); }
if (typeof value === 'string') {
if (schema.minLength !== undefined && lengthOf(value) < schema.minLength) { errors.push({ path: path, rule: 'minLength' }); }
if (schema.maxLength !== undefined && lengthOf(value) > schema.maxLength) { errors.push({ path: path, rule: 'maxLength' }); }
if (schema.pattern !== undefined && !(new RegExp(schema.pattern)).test(value)) { errors.push({ path: path, rule: 'pattern' }); }
}
if (typeof value === 'number') {
if (schema.minimum !== undefined && value < schema.minimum) { errors.push({ path: path, rule: 'minimum' }); }
if (schema.maximum !== undefined && value > schema.maximum) { errors.push({ path: path, rule: 'maximum' }); }
}
if (Array.isArray(value)) {
if (schema.minItems !== undefined && value.length < schema.minItems) { errors.push({ path: path, rule: 'minItems' }); }
if (schema.maxItems !== undefined && value.length > schema.maxItems) { errors.push({ path: path, rule: 'maxItems' }); return; }
if (schema.uniqueItems) {
var seen = {};
value.forEach(function (item) {
var key = JSON.stringify(item);
if (has(seen, key)) { errors.push({ path: path, rule: 'uniqueItems' }); }
seen[key] = 1;
});
}
if (schema.items !== undefined) {
value.forEach(function (item, i) { check(item, schema.items, file, path + '/' + i, errors, depth + 1); });
}
}
if (typeOf(value) === 'object') {
(schema.required || []).forEach(function (key) {
if (!has(value, key)) { errors.push({ path: path + '/' + key, rule: 'required' }); }
});
Object.keys(value).forEach(function (key) {
if (schema.propertyNames !== undefined) { check(key, schema.propertyNames, file, path + '/' + key, errors, depth + 1); }
if (schema.properties && has(schema.properties, key)) {
check(value[key], schema.properties[key], file, path + '/' + key, errors, depth + 1);
} else if (schema.additionalProperties !== undefined) {
check(value[key], schema.additionalProperties, file, path + '/' + key, errors, depth + 1);
}
});
}
if (schema.anyOf) {
var fits = schema.anyOf.some(function (option) {
var own = [];
check(value, option, file, path, own, depth + 1);
return own.length === 0;
});
if (!fits) { errors.push({ path: path, rule: 'anyOf' }); }
}
}
return {
validate: function (name, value) {
var target = resolve(name, '');
var errors = [];
check(value, target.schema, target.file, '', errors, 0);
return errors;
},
isValid: function (name, value) { return this.validate(name, value).length === 0; }
};
}
return { create: create };
});
(function (root, factory) {
'use strict';
var made = factory();
if (typeof module === 'object' && module.exports) { module.exports = made; } else { root.LRQr = made; }
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';
var MAX_VERSION = 20;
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
var EXP = [];
var LOG = [];
(function () {
var x = 1;
for (var i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) { x ^= 285; } }
for (var j = 255; j < 512; j++) { EXP[j] = EXP[j - 255]; }
})();
function multiply(a, b) { return a && b ? EXP[LOG[a] + LOG[b]] : 0; }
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
function wifi(network) {
var escape = function (text) { return String(text).replace(/([\\;,:"])/g, '\\$1'); };
if (network.access === 'open') { return 'WIFI:T:nopass;S:' + escape(network.ssid) + ';;'; }
return 'WIFI:T:WPA;S:' + escape(network.ssid) + ';P:' + escape(network.password) + ';;';
}
return { encode: encode, path: path, svg: svg, wifi: wifi, errorCorrection: errorCorrection, formatBits: formatBits, versionBits: versionBits, dataCodewords: dataCodewords };
});
(function (root, factory) {
var api = factory();
if (typeof module === 'object' && module.exports) module.exports = api;
else root.LRSetupConfig = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
'use strict';
var VERSION = 2;
var BOARDS = {
'xiao-esp32s3-sense': { name: 'Seeed Studio XIAO ESP32S3 Sense', card: true, button: true },
'esp32-classic-4mb': { name: 'Classic ESP32, 4 MB (experimental)', card: false, button: false }
};
var POWER = ['EMERGENCY', 'CONSERVATION', 'TRAVEL'];
var NAME = /^[a-z][a-z0-9_]{0,39}$/;
var FIELDS = {
1: { '': ['schema_version', 'owner', 'guest', 'region', 'power_mode'], owner: ['password_mode', 'secret_ref'], guest: ['ssid', 'access', 'password_mode', 'secret_ref', 'session_minutes', 'max_guests'], region: ['country', 'emergency_number'] },
2: { '': ['schema_version', 'device', 'owner', 'guest', 'region', 'power_mode'], device: ['hardware'], owner: ['password_mode', 'password'], guest: ['ssid', 'access', 'password_mode', 'password', 'session_minutes', 'max_guests'], region: ['country', 'emergency_number'] }
};
var INSTEAD = { wifi: 'guest', location: 'region', security: 'owner', power: 'power_mode', 'device.name': 'guest.ssid', 'device.type': 'device.hardware', 'owner.secret_ref': 'owner.password', 'guest.secret_ref': 'guest.password' };
var SAY = {
too_large: 'The profile is too large. It can have 8192 characters.',
syntax: 'This is not "name: value". Use two spaces for each level, and quotes around text with special characters.',
duplicate: '{path} appears twice.',
version: 'schema_version must be 1 or 2.',
section: '{path} is a group of settings. Put its settings on the lines below it.',
unknown: '{path} is not a setting of the first setup.',
instead: '{path} is not a setting of the first setup. Use {hint} instead.',
choice: '{path} must be one of: {choices}.',
range: '{path} must be a whole number from {min} to {max}.',
ssid: 'guest.ssid must be a name of 1 to 32 bytes.',
country: 'region.country must be a two-letter country code in capitals, or null.',
number: 'region.emergency_number must be 2 to 6 digits, or null.',
plain_password: '{path} has a password written into it. A profile never does. Write !secret and a name, and give the password separately.',
secret_name: '{path} must name a secret: small letters, digits and _.',
mode: '{path}: password_mode does not agree with the password setting next to it.',
open_password: 'An open guest network has no password. Remove the guest password settings.',
hardware: 'device.hardware must be auto, xiao-esp32s3-sense or esp32-classic-4mb.',
wrong_board: 'This profile is for {value}. This Mini is {board}.',
secrets_syntax: 'In the secrets, this is not name: "value".',
secret_missing: 'The secret "{name}" was not given.',
secret_owner: 'The secret "{name}" must be 12 to 128 characters.',
secret_guest: 'The secret "{name}" must be 8 to 63 plain keyboard characters.',
same_password: 'The guest Wi-Fi password must differ from the owner passphrase.'
};
function Secret(name) { this.name = name; }
function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
function isGroup(v) { return !!v && typeof v === 'object' && !(v instanceof Secret) && !Array.isArray(v); }
function issue(code, more) { var p = { code: code }; for (var k in more) if (more[k] !== undefined) p[k] = more[k]; return p; }
function explain(problem) {
var text = (SAY[problem.code] || problem.code).replace(/\{([a-z]+)\}/g, function (all, k) { return problem[k] === undefined ? all : String(problem[k]); });
return problem.line ? 'Line ' + problem.line + ': ' + text : text;
}
function refuse(problems) {
var error = Error('Invalid or unsupported setup profile. ' + problems.map(explain).join(' '));
error.problems = problems;
throw error;
}
function value(raw, secrets) {
var m;
if ((m = /^"((?:[^"\\]|\\.)*)"(?:\s+#.*)?$/.exec(raw))) { try { return { v: JSON.parse('"' + m[1] + '"') }; } catch (_) { return null; } }
if ((m = /^!secret +([a-z][a-z0-9_]{0,39})(?:\s+#.*)?$/.exec(raw))) return secrets ? { v: new Secret(m[1]) } : null;
raw = raw.replace(/\s+#.*$/, '');
if (raw === 'true' || raw === 'false' || raw === 'null') return { v: JSON.parse(raw) };
if (/^(0|[1-9][0-9]{0,8})$/.test(raw)) return { v: Number(raw) };
if (/^0[0-9]{1,8}$/.test(raw)) return { v: raw };   /* "000" and "0800" keep their zeros */
if (/^[A-Za-z][A-Za-z0-9 _.-]{0,79}$/.test(raw)) return { v: raw };
return null;
}
function read(text, secrets) {
var data = Object.create(null), lines = Object.create(null), problems = [], stack = [{ at: data, path: '' }];
if (typeof text !== 'string') return { data: data, lines: lines, problems: [issue('syntax', { line: 1 })] };
if (text.length > 8192) return { data: data, lines: lines, problems: [issue('too_large')] };
(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split(/\r?\n/).forEach(function (line, index) {
var n = index + 1;
if (/^\s*(?:#.*)?$/.test(line)) return;
var m = !/[\r\t\0]/.test(line) && /^( *)([a-z][a-z0-9_]{0,39}):(?: *(.*))?$/.exec(line);
var level = m ? m[1].length / 2 : 0;
if (!m || m[1].length % 2 || level >= stack.length || level > 3 || ['constructor', 'prototype', '__proto__'].indexOf(m[2]) >= 0) { problems.push(issue('syntax', { line: n })); return; }
stack.length = level + 1;
var at = stack[level].at, path = stack[level].path + m[2], raw = (m[3] || '').trim().replace(/^#.*$/, '');
if (has(at, m[2])) { problems.push(issue('duplicate', { line: n, path: path })); return; }
lines[path] = n;
if (!raw) { var next = Object.create(null); at[m[2]] = next; stack.push({ at: next, path: path + '.' }); return; }
var found = value(raw, secrets);
if (!found) { problems.push(issue('syntax', { line: n })); return; }
at[m[2]] = found.v;
});
return { data: data, lines: lines, problems: problems };
}
function parse(text) {
var r = read(text, true);
if (r.problems.length) refuse(r.problems);
return r.data;
}
function check(text, secretsText, options) {
options = options || {};
var main = read(text, true), problems = main.problems, p = main.data, settings = {}, needs = [], values = Object.create(null);
var done = function (version) { problems.sort(function (a, b) { return (a.line || 0) - (b.line || 0); }); return { ok: !problems.length, version: version, problems: problems, settings: settings, needs: needs, values: values }; };
if (problems.length) return done(null);
var version = p.schema_version;
if (version !== 1 && version !== 2) { problems.push(issue('version', { path: 'schema_version', line: main.lines.schema_version })); return done(null); }
var bad = function (code, path, more) { var o = more || {}; o.path = path; o.line = main.lines[path]; problems.push(issue(code, o)); };
var fields = FIELDS[version], sections = {};
var unknown = function (path) { var hint = INSTEAD[path]; bad(hint && version === 2 ? 'instead' : 'unknown', path, { hint: version === 2 ? hint : undefined }); };
Object.keys(p).forEach(function (key) { if (fields[''].indexOf(key) < 0) unknown(key); });
Object.keys(fields).forEach(function (name) {
if (!name) return;
var section = p[name] === undefined ? Object.create(null) : p[name];
if (!isGroup(section)) { bad('section', name); section = Object.create(null); }
Object.keys(section).forEach(function (key) { if (fields[name].indexOf(key) < 0) unknown(name + '.' + key); });
sections[name] = section;
});
var owner = sections.owner || {}, guest = sections.guest || {}, region = sections.region || {}, device = sections.device || {};
var choice = function (v, list, path) { if (v !== undefined && list.indexOf(v) < 0) bad('choice', path, { choices: list.join(', ') }); };
var whole = function (v, min, max, path) { if (v !== undefined && !(Number.isInteger(v) && v >= min && v <= max)) bad('range', path, { min: min, max: max }); };
var secretOf = function (section, name) {
var mode = section.password_mode, key = version === 1 ? 'secret_ref' : 'password', given = section[key], path = name + '.' + key;
choice(mode, ['generate', 'custom'], name + '.password_mode');
if (given === undefined) { if (mode === 'custom') bad('mode', name + '.password_mode'); return null; }
if (version === 1) {
if (typeof given !== 'string' || !NAME.test(given)) { bad('secret_name', path); return null; }
if (mode !== 'custom') bad('mode', path);
return given;
}
if (!(given instanceof Secret)) { bad('plain_password', path); return null; }
if (mode === 'generate') bad('mode', path);
return given.name;
};
settings.hardware = device.hardware === undefined ? 'auto' : device.hardware;
if (settings.hardware !== 'auto' && !has(BOARDS, settings.hardware)) bad('hardware', 'device.hardware');
else if (settings.hardware !== 'auto' && options.board && options.board !== settings.hardware) bad('wrong_board', 'device.hardware', { value: settings.hardware, board: options.board });
settings.owner_secret = secretOf(owner, 'owner');
settings.access = guest.access === undefined ? 'password' : guest.access;
choice(guest.access, ['password', 'open'], 'guest.access');
if (settings.access === 'open' && (guest.password_mode !== undefined || guest.password !== undefined || guest.secret_ref !== undefined)) { bad('open_password', 'guest.access'); settings.guest_secret = null; }
else settings.guest_secret = secretOf(guest, 'guest');
if (guest.ssid !== undefined) {
if (typeof guest.ssid !== 'string' || !guest.ssid.trim() || new TextEncoder().encode(guest.ssid).length > 32 || /[\x00-\x1f\x7f]/.test(guest.ssid)) bad('ssid', 'guest.ssid');
else settings.ssid = guest.ssid;
}
whole(guest.session_minutes, 0, 1440, 'guest.session_minutes');
whole(guest.max_guests, 1, 10, 'guest.max_guests');
if (guest.session_minutes !== undefined) settings.session_minutes = guest.session_minutes;
if (guest.max_guests !== undefined) settings.max_guests = guest.max_guests;
if (region.country !== undefined) {
if (region.country !== null && !(typeof region.country === 'string' && /^[A-Z]{2}$/.test(region.country))) bad('country', 'region.country');
else settings.country = region.country;
}
if (region.emergency_number !== undefined) {
var number = typeof region.emergency_number === 'number' ? String(region.emergency_number) : region.emergency_number;
if (number !== null && !(typeof number === 'string' && /^[0-9]{2,6}$/.test(number))) bad('number', 'region.emergency_number');
else settings.emergency_number = number;
}
choice(p.power_mode, POWER, 'power_mode');
if (p.power_mode !== undefined) settings.power_mode = p.power_mode;
[settings.owner_secret, settings.guest_secret].forEach(function (name) { if (name) needs.push(name); });
if (needs.length && !options.without_secrets) {
var secrets = read(secretsText || '', false);
secrets.problems.forEach(function (one) { problems.push(issue('secrets_syntax', { line: one.line })); });
if (!secrets.problems.length) {
[['owner', settings.owner_secret, /^[^\x00-\x1f\x7f]{12,128}$/], ['guest', settings.guest_secret, /^[ -~]{8,63}$/]].forEach(function (one) {
var name = one[1];
if (!name) return;
if (!has(secrets.data, name)) { problems.push(issue('secret_missing', { name: name })); return; }
var found = secrets.data[name];
if (typeof found === 'number') found = String(found);
if (typeof found !== 'string' || !one[2].test(found)) { problems.push(issue('secret_' + one[0], { name: name })); return; }
values[name] = found;
});
if (settings.owner_secret && settings.guest_secret && values[settings.owner_secret] !== undefined && values[settings.owner_secret] === values[settings.guest_secret]) problems.push(issue('same_password'));
}
}
return done(version);
}
function generate(random) {
var bytes = new Uint8Array(16);
random(bytes);
return Array.from(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('').match(/.{1,8}/g).join('-');
}
function resolveProfile(text, secretsText, current, random, options) {
var c = check(text, secretsText, options);
if (!c.ok) refuse(c.problems);
var s = c.settings, result = Object.assign({}, current);
result.passphrase = s.owner_secret ? c.values[s.owner_secret] : generate(random);
result.repeat = result.passphrase;
result.access = s.access;
result.password = s.access === 'open' ? '' : s.guest_secret ? c.values[s.guest_secret] : generate(random);
['ssid', 'session_minutes', 'max_guests', 'power_mode'].forEach(function (key) { if (s[key] !== undefined) result[key] = s[key]; });
result.region = Object.assign({}, current.region);
['country', 'emergency_number'].forEach(function (key) { if (s[key] !== undefined) result.region[key] = s[key]; });
return result;
}
function createProfile(options) {
var allowed = ['hardware', 'ssid', 'access', 'session_minutes', 'max_guests', 'country', 'emergency_number', 'power_mode', 'custom_owner', 'custom_guest', 'owner_secret', 'guest_secret'];
if (!isGroup(options)) refuse([issue('syntax')]);
Object.keys(options).forEach(function (k) { if (allowed.indexOf(k) < 0) refuse([issue('unknown', { path: k })]); });
['custom_owner', 'custom_guest'].forEach(function (k) { if (options[k] !== undefined && typeof options[k] !== 'boolean') refuse([issue('choice', { path: k, choices: 'true, false' })]); });
var access = options.access === undefined ? 'password' : options.access;
var ownerSecret = options.owner_secret || (options.custom_owner ? 'owner_passphrase' : null);
var guestSecret = access === 'open' ? null : options.guest_secret || (options.custom_guest ? 'guest_password' : null);
var text = function (v) { return v === undefined || v === null ? 'null' : JSON.stringify(v); };
var lines = ['# Life Raft Mini setup profile. No password belongs in this file.', 'schema_version: ' + VERSION,
'device:', '  hardware: ' + (options.hardware === undefined ? 'auto' : options.hardware),
'owner:', ownerSecret ? '  password: !secret ' + ownerSecret : '  password_mode: generate',
'guest:', '  access: ' + text(access)];
if (access !== 'open') lines.push(guestSecret ? '  password: !secret ' + guestSecret : '  password_mode: generate');
['ssid', 'session_minutes', 'max_guests'].forEach(function (key) { if (options[key] !== undefined) lines.push('  ' + key + ': ' + text(options[key])); });
lines.push('region:', '  country: ' + text(options.country), '  emergency_number: ' + text(options.emergency_number));
lines.push('power_mode: ' + text(options.power_mode === undefined ? 'EMERGENCY' : options.power_mode));
var out = lines.join('\n') + '\n';
var c = check(out, '', { without_secrets: true });
if (!c.ok) refuse(c.problems);
return out;
}
function fromState(state) {
return createProfile({
ssid: state.hotspot.ssid, access: state.hotspot.access, session_minutes: state.hotspot.session_minutes, max_guests: state.hotspot.max_guests,
country: state.region.country, emergency_number: state.region.emergency_number, power_mode: state.power.mode
});
}
function secretsTemplate(names) {
return ['# Private. Passwords for a Life Raft Mini profile. Never share this file.',
'# Owner passphrase: at least 12 characters. Guest Wi-Fi password: 8 to 63.']
.concat(names.map(function (name) { if (!NAME.test(name)) refuse([issue('secret_name', { path: 'secrets' })]); return name + ': ""'; })).join('\n') + '\n';
}
return { VERSION: VERSION, BOARDS: BOARDS, parse: parse, check: check, explain: explain, generate: generate, resolveProfile: resolveProfile, createProfile: createProfile, fromState: fromState, secretsTemplate: secretsTemplate };
});
(function () {
'use strict';
var CONFIG = {"version":"0.1.3","content":"2026.12.26","pages":{"guest":"index.html","setup":"setup.html","admin":"admin.html"},"guides":{"en":"guides-en.726bcf2060.json","es":"guides-es.7857b9054a.json"}};
var TEXT = {"en":{"skip":"Skip to the content","lang.change":"Change language","display":"Display","theme.auto":"Automatic","theme.light":"Light","theme.dark":"Dark","text.large":"Large text","contrast.high":"High contrast","loading":"Loading…","again":"Try again","reload":"Reload","hours.one":"1 hour","hours.many":"{n} hours","minutes.one":"1 minute","minutes.many":"{n} minutes","seconds.one":"1 second","seconds.many":"{n} seconds","problem.offline":"The Mini isn't answering. Check that your phone is on its Wi-Fi.","problem.timeout":"The Mini took too long to answer.","problem.invalid":"The Mini's answer can't be read by this page.","problem.internal":"Something went wrong. Nothing was changed.","problem.wait":"Try again in {time}.","error.not_found":"The Mini doesn't have this.","error.busy":"The Mini is busy.","error.storage":"The memory card can't be read.","error.too_many_tries":"Too many tries.","board.category.general":"General","board.category.information":"Information","board.category.supplies":"Supplies","board.category.looking_for":"Looking for someone","board.category.help":"Help requested","board.category.safety":"Safety update","board.category.community":"Community coordination","notice.urgent":"Urgent notice","notice.info":"Notice","notice.important":"Important notice","notice.from":"From: {name}","notice.posted":"Posted {time}","notice.until":"Until {time}","notice.read":"Read all","foot.changes":"What’s new","foot.project":"Project website (needs internet):","topic.first_aid":"First aid","topic.checklists":"Checklists","topic.water":"Water","topic.food":"Food","topic.power":"Power","topic.shelter":"Shelter and hazards","topic.comms":"Reach others","topic.maps":"Maps","topic.guides":"Be prepared","topic.calculators":"Calculators","topic.reference":"Reference","topic.downloads":"Keep a copy","topic.games":"Games","topic.meet":"Find each other","topic.safety":"Are you OK?","back":"Back","next":"Next","cancel":"Cancel","secret.show":"Show","secret.hide":"Hide","passphrase":"Passphrase","passphrase.new":"New passphrase","passphrase.repeat":"The same passphrase again","passphrase.hint":"At least 12 characters. Four or five random words work well.","hotspot.name":"Wi-Fi name for guests","hotspot.name.hint":"Everybody nearby can see this name. Don't use your own name or address.","hotspot.access":"Who can join","access.password":"With a password","access.password.about":"You give the guest card to the people you choose.","access.open":"Open for everybody nearby","access.open.about":"Nobody needs a password. Others nearby could read along.","hotspot.session":"Length of a visit","hotspot.session.none":"No limit","hotspot.guests":"Phones at the same time","power.mode":"Power mode","mode.EMERGENCY":"Always on","mode.EMERGENCY.about":"The guest Wi-Fi stays on as long as there is power.","mode.CONSERVATION":"Save power","mode.CONSERVATION.about":"The guest Wi-Fi is on for part of each hour.","mode.TRAVEL":"On request","mode.TRAVEL.about":"The guest Wi-Fi starts for 30 minutes when you press the button. On a Mini without a button, when you plug it in.","region.country":"Country","region.none":"Not set","region.other":"Another country","region.number":"Emergency number","region.number.hint":"Guests see this number on every page. Check that it is right where you are.","region.unset":"Not set","recovery.title":"Write down your recovery code","recovery.text":"If you forget the passphrase, only this code lets you back in. It is shown this one time.","recovery.lost":"Without the passphrase and without this code nobody can open the settings, not even the maker. You would have to erase the Mini with the installer and set it up again.","guest_mode.start":"Start the guest Wi-Fi now","guest_mode.started":"The guest Wi-Fi is starting. This owner network closes now, so your phone loses the connection. To open it again, hold the Mini's button for 10 seconds. On a Mini without a button, plug it in three times in a row and unplug it after about 3 seconds each time; the third time, leave it in.","card.join":"Join the Wi-Fi","card.open":"Open the page","card.password":"Password","card.none":"None","card.address":"Address","card.text":"Emergency guides without internet. Scan code 1, then code 2.","card.print":"Print this card","fact.mini":"This Mini","fact.version":"Version","fact.card":"Memory card","check.passphrase.short":"Use at least 12 characters.","check.passphrase.long":"Use at most 128 characters.","check.passphrase.simple":"Too simple. Use more different characters.","check.repeat":"The two entries are different.","check.name.empty":"Enter a name.","check.name.long":"Too long for a Wi-Fi name.","check.wifi_password":"Use 8 to 63 letters without accents, numbers or signs.","check.number":"Enter 2 to 6 digits, or choose \"Not set\".","error.bad_value":"The Mini doesn't accept this value.","error.bad_request":"The Mini couldn't read the request.","error.forbidden":"The Mini refused this request. Open the page at http://192.168.219.1/ and try again.","error.not_stored":"The Mini couldn't store this. The old settings are still in place.","page.admin":"Owner page","signout":"Sign out","admin.sections":"Sections","admin.no_owner":"This Mini has no owner yet","admin.no_owner.text":"Set it up first.","admin.to_setup":"Set up the Mini","admin.unreachable":"The Mini isn't answering","signin.title":"Owner of this Mini","signin.button":"Sign in","signin.forgot":"I forgot the passphrase","session.ended":"You were signed out because the page wasn't used, or the Mini restarted.","session.out":"You are signed out.","recover.title":"Use the recovery code","recover.text":"The code works once. After that you get a new one.","recover.code":"Recovery code","recover.button":"Set the new passphrase","recovery.written":"I have written it down","recovery.new":"Make a new recovery code","recovery.new.text":"The old code stops working at once.","recovery.old_ended":"New code made. The old one no longer works.","tab.overview":"Overview","tab.hotspot":"Wi-Fi and power","tab.notices":"Notices","tab.content":"Content","tab.update":"Update","tab.security":"Security","tab.diagnostics":"Checks","save":"Save","saved":"Saved on the Mini.","undo":"Undo changes","working":"One moment…","saved.hotspot":"Saved. It takes effect when the guest Wi-Fi starts the next time.","fact.battery":"Battery","fact.time":"Time","fact.packages":"Published packages","fact.board":"Board","time.unknown":"Unknown","quality.MEASURED":"measured","quality.ESTIMATED":"estimated","quality.MANUALLY_ENTERED":"entered by hand","quality.UNAVAILABLE":"This Mini can't measure it","quality.STALE":"old value","storage.ok":"Memory card works","storage.none":"No memory card","storage.error":"The memory card can't be read. The Mini never formats it.","guest_mode.title":"Open the Mini for guests","guest_mode.text":"You are on the owner network. It closes by itself after {time} without a signed-in owner.","guest_mode.ask":"Your phone loses this connection. Start the guest Wi-Fi?","guest_page":"See the guest page","restart":"Restart","restart.ask":"Restart the Mini? You need to sign in again.","restart.waiting":"Waiting for the Mini. If your phone has left its Wi-Fi, connect to the owner network again.","restart.back":"The Mini is back. It runs version {version}.","restart.gave_up":"The Mini hasn't answered for 3 minutes. Check its power, connect to the owner network again and reload this page.","card.title":"Card for your guests","card.about":"With the Wi-Fi name, its password and two codes to scan.","card.show":"Show the card","hotspot.title":"Guest Wi-Fi","hotspot.channel":"Channel","hotspot.password.new":"New password for guests","hotspot.password.keep":"Leave this empty to keep the password.","region.title":"Emergency number","setup.place.text":"The guides and the emergency button use this number.","power.title":"Power","power.on":"Save power: minutes on","power.period":"Save power: out of how many minutes","power.from":"Daily hours: from","power.to":"Daily hours: until","power.maintenance":"Open the owner Wi-Fi every day at","power.maintenance.hint":"Leave it empty for never. Guests lose their connection then. It closes after 15 minutes without use.","power.sleep":"While the Mini sleeps, guests can't find its Wi-Fi and you can't reach it.","power.clock":"Times are those of your phone. The Mini has no clock of its own: after a loss of power it stays on until you sign in again. When the clocks change, save once more.","mode.BALANCED":"Balanced","mode.BALANCED.about":"The guest Wi-Fi stays on with less radio power. It doesn't reach as far. How much energy this saves hasn't been measured yet.","mode.SCHEDULED":"Daily hours","mode.SCHEDULED.about":"The guest Wi-Fi is on at the hours you set below. Between them the Mini sleeps.","check.time":"Enter a time. The two times must be at least 5 minutes apart.","mode.STANDBY":"Standby","mode.STANDBY.about":"The guest Wi-Fi is off. The button starts it, or plugging in a Mini that has no button.","mode.STORAGE":"Storage","mode.STORAGE.about":"Deep sleep for the shelf. The Mini can't be reached until you press the button, or plug it in again if it has none.","mode.DOCKED":"At its place","mode.DOCKED.about":"For a Mini on steady power that you manage. The guest Wi-Fi is off.","mode.CRITICAL":"Last reserve","mode.CRITICAL.about":"Only the built-in guides, and only for a while after you press the button, or plug in a Mini that has none.","check.power_on":"Enter 5 to 720 minutes.","check.power_period":"Enter more minutes than above, 10 to 1440.","check.empty":"Fill in this field.","check.code":"The code has 24 characters in six groups.","check.file":"Choose the update file first.","check.backup":"Choose a settings file that a Life Raft Mini made.","check.erase":"Type ERASE in capital letters.","notice.new":"New notice","notice.edit":"Change","notice.level":"How important","level.info":"Notice","level.info.about":"Shown below the guides on the home page.","level.urgent":"Urgent","level.urgent.about":"Shown above every page. Only for danger to people.","level.important":"Important","level.important.about":"Shown on the home page, under the first-help buttons.","notice.category":"About","notice.category.none":"No topic","notice.starts":"Start showing it","notice.starts.now":"Now","notice.starts.in":"In {time}","notice.starts.keep":"At {time}","notice.pinned":"Keep it on the home page","notice.preview":"Preview","notice.preview.title":"How guests see it","notice.scheduled":"Guests see it from {time}","notice.unknown_time":"The Mini doesn't know the time, so a scheduled notice stays hidden until it does.","notice.title.en":"Title in English","notice.title.es":"Title in Spanish","notice.message.en":"Text in English","notice.message.es":"Text in Spanish","notice.english":"Needed. Guests see it when their language is missing.","notice.source.en":"Who says so, in English","notice.source.es":"Who says so, in Spanish","notice.expires":"Show it for","notice.forever":"Until I remove it","notice.over":"Expired, guests don't see it","notice.publish":"Publish for guests","notice.published":"Published.","notice.remove":"Remove","notice.remove.ask":"Remove this notice for good?","notice.removed":"Removed.","notice.none":"There are no notices.","content.core":"Built-in guides","content.checked":"Checked","content.card":"Packages on the memory card","content.storage":"Space on the card","content.free":"Free","content.space":"{free} of {total}","content.used":"Used by packages","content.bar":"Space used on the card","content.all_languages":"Languages","content.all_maps":"Maps","content.unreadable.one":"One folder on the card can't be read as a package. Its files stay where they are.","content.unreadable.many":"{n} folders on the card can't be read as packages. Their files stay where they are.","content.publisher":"From {publisher}, made {date}","content.languages":"Languages: {list}","content.maps":"Maps: {list}","content.kinds":"Contains: {list}","content.licences":"Licences: {list}","content.no_list":"The list of contents can't be read.","content.delete":"Delete from the card","content.delete_ask":"Delete {title} ({size}) from the memory card? This can't be undone. Guests lose it, and packages that need it stop working. To get it back, copy it to the card again.","content.delete_yes":"Delete","content.deleted":"Deleted from the card.","upload.title":"Add a package from this phone","upload.text":"Choose a Life Raft package file (it ends in .lrpack). It goes to the memory card over the Mini's Wi-Fi, and nobody else sees it until you publish it.","upload.choose":"Package file","upload.send":"Send to the Mini","upload.go_on":"Continue sending","upload.updates":"Updates version {version} on the card","upload.replaces":"Replaces the unfinished upload of {title}","upload.not_pack":"That isn't a package file the Mini can use.","upload.other_product":"That package isn't made for the Life Raft Mini.","upload.incomplete":"That file is incomplete. Get it again.","upload.full":"There isn't room on the card for this package. Delete a package first.","upload.same":"This exact package is already on the card.","upload.progress":"{done} of {total} sent ({speed} a second)","upload.left":"Time left: about {time}.","upload.bar":"Sending progress","upload.keep_open":"Keep this page open and the screen on until it's done.","upload.pause":"Pause","upload.paused":"Paused. What was sent stays on the card.","upload.added":"{title} is on the card. Publish it below to share it.","upload.checking":"Checking {title}: {n} of {total} files","upload.bad":"{title} arrived damaged, so it wasn't added. Nothing else on the card changed. Send it again.","upload.partial":"{title} isn't finished: {done} of {total} arrived. Choose the same file to continue, or discard it.","upload.discard":"Discard it","kind.guide.one":"{n} guide","kind.guide.many":"{n} guides","kind.article.one":"{n} article","kind.article.many":"{n} articles","kind.map.one":"{n} map","kind.map.many":"{n} maps","kind.document.one":"{n} document","kind.document.many":"{n} documents","kind.download.one":"{n} download","kind.download.many":"{n} downloads","content.text":"Everything on the card stays private until you publish it. The Mini checks every file first.","content.scan":"Look at the card again","content.scanned":"Done.","content.empty":"No packages found.","content.files":"{n} files","content.publish":"Publish","content.withdraw":"Take back","state.private":"Private","state.checking":"Checking the files","state.public":"Published","state.damaged":"Damaged","state.changed":"Changed since you approved it","state.incompatible":"Not for this Mini","state.private_only":"Its publisher marked it as private","signature.valid":"signature is valid","signature.none":"not signed","signature.invalid":"signature doesn't match","update.now":"Installed now","update.text":"Select the signed Mini update (.bin) for this board, never a full USB image. The Mini checks the signature before installation.","update.file":"Send an update file","update.choose":"File that ends in update.bin","update.progress":"Progress","update.send":"Send and check","update.ready":"Version {version} is ready","update.ready.text":"The Mini restarts. If the new version doesn't start properly, the old one comes back by itself.","update.start":"Start the new version","update.started":"The Mini is changing to the new version.","passphrase.current":"Current passphrase","passphrase.change":"Change the passphrase","passphrase.changed":"Changed. Other phones are signed out.","backup.title":"Save the settings","backup.text":"The file is encrypted with your passphrase. It holds the Wi-Fi settings, the emergency number, the power mode and the notices. It doesn't hold the passphrase or the recovery code.","backup.save":"Save the file","backup.saved":"The file was given to your browser.","restore.title":"Bring settings back","restore.text":"This replaces the current Wi-Fi settings, emergency number, power mode and notices.","restore.choose":"Settings file","restore.passphrase":"Passphrase at the time of saving","restore.button":"Bring them back","restore.done":"The settings are back.","reset.title":"Erase the owner","reset.text":"For giving the Mini away. Erases the passphrase, settings, notices and approvals. The memory card stays as it is.","reset.word":"Type ERASE","reset.button":"Erase","reset.ask":"This can't be undone. Erase the owner of this Mini?","reset.done":"The Mini has no owner now","reset.next":"The next owner needs this network and password for the setup. Write them down.","diag.state":"State","diag.running":"Running for","diag.reason":"Last start","diag.volts":"Battery voltage","diag.memory":"Free memory","diag.lowest":"Lowest free memory","diag.card_free":"Free on the card","diag.parts":"What this Mini can do","diag.test":"Self-test","diag.test.text":"The Mini checks its own parts now.","diag.run":"Run the self-test","diag.passed":"No check failed.","diag.failed":"At least one check failed.","diag.report":"Save a report","diag.report.saved":"The report was given to your browser.","diag.report.text":"The report has no names, passwords, notices or device identity.","diag.log":"Show the log","log.event":"What happened","reason.power":"Power was connected","reason.button":"Button","reason.timer":"Timer","reason.restart":"Restart by the owner","reason.update":"Update","reason.rollback":"Return to the old version","reason.crash":"Software error","reason.watchdog":"It had stopped responding","reason.brownout":"Too little power","reason.unknown":"Unknown","part.card":"Memory card","part.battery_reading":"Measure the battery","part.display":"Display","part.status_light":"Status light","part.radio":"Long-range radio","part.enrollment":"Join a Life Raft Command","part.synchronization":"Synchronize","part.guest_isolation":"Keep guests apart","can.yes":"Yes","can.no":"No","can.unverified":"Not proven on a real board","result.pass":"Good","result.fail":"Failed","result.warn":"Needs a look","result.none":"Not in this Mini","check_name.builtin_files":"Built-in files","check_name.settings":"Settings storage","check_name.memory":"Memory","check_name.random":"Random numbers","check_name.time":"Time","check_name.hotspot":"Wi-Fi","check_name.name_service":"Address http://liferaft/","check_name.card":"Memory card","check_name.packages":"Packages","check_name.update_slot":"Place for updates","check_name.battery":"Battery","event.started":"Started","event.setup_done":"Setup finished","event.signed_in":"Owner signed in","event.sign_in_failed":"Wrong passphrase","event.signed_out":"Owner signed out","event.recovered":"Recovery code used","event.recovery_failed":"Wrong recovery code","event.passphrase_changed":"Passphrase changed","event.recovery_code_changed":"New recovery code","event.hotspot_changed":"Guest settings changed","event.power_changed":"Power mode changed","event.notice_added":"Notice added","event.notice_changed":"Notice changed","event.notice_removed":"Notice removed","event.package_published":"Package published","event.package_withdrawn":"Package taken back","event.package_damaged":"Package damaged","event.package_received":"Package received from a phone","event.package_deleted":"Package deleted","event.update_stored":"Update received","event.update_refused":"Update refused","event.update_started":"Update started","event.update_confirmed":"Update works","event.update_returned":"Returned to the old version","event.backup_made":"Settings saved to a file","event.backup_restored":"Settings brought back","event.owner_network_opened":"Owner network opened","event.owner_wifi_changed":"Owner Wi-Fi password changed","ownerwifi.new":"New owner Wi-Fi password","ownerwifi.new.text":"For when somebody has seen the password of the owner Wi-Fi. The Mini makes a new one and shows it once. The guest Wi-Fi stays as it is.","ownerwifi.done":"New owner Wi-Fi password","ownerwifi.next":"Write this down now. The Mini restarts and opens the owner Wi-Fi with this password. The old one no longer works.","ownerwifi.lost":"If you lose it, connect the Mini to a computer with a USB cable. The Life Raft installer can show it there.","event.log_full":"Older entries were dropped","error.too_large":"Too large.","error.wrong_type":"Wrong kind of file.","error.wrong_passphrase":"The passphrase is wrong.","error.wrong_code":"The recovery code is wrong.","error.conflict":"The Mini's state has changed. Reload the page.","error.full":"There is room for 8 notices. Remove one first.","error.not_available":"This Mini can't do that.","error.bad_signature":"The signature isn't valid. Nothing was changed.","error.wrong_board":"This file isn't for this Mini.","error.old_version":"This version isn't newer than the installed one.","error.damaged":"The file is damaged. Nothing was changed.","error.changed":"The package has changed. Look at the card again.","error.private_package":"Its publisher marked this package as private.","setupfile.title":"Setup file for another Mini","setupfile.text":"Save these settings to set up another Mini the same way. The file holds no password and nothing about the owner Wi-Fi. Check the network name before you share it.","setupfile.save":"Save setup file","tab.messages":"Messages","messages.rules":"Message board","messages.about":"A board on the guest page where people leave short messages. It starts off. Anyone on the guest Wi-Fi can read it, and names are what people type, unchecked. It doesn't reach emergency services.","messages.mesh":"The Mini has no mesh radio, so messages never leave this Wi-Fi.","messages.mode":"The board","messages.off":"Off","messages.off.about":"Guests don't see it.","messages.read_only":"Read only","messages.read_only.about":"Guests can read but not post.","messages.on":"On","messages.on.about":"Guests can read, post, reply and report.","messages.approve":"New messages","messages.approve.no":"Show at once","messages.approve.no.about":"You can still hide or delete them.","messages.approve.yes":"Wait for you","messages.approve.yes.about":"Nothing shows until you allow it. At most 16 can wait.","messages.hours":"Messages are removed after","messages.days.one":"1 day","messages.days.many":"{n} days","messages.letters":"Longest message","messages.letters.n":"{n} characters","messages.list":"What people wrote","messages.refresh":"Check for new messages","messages.export":"Save a copy","messages.exported":"Saved. The copy holds what people wrote, so keep it private.","messages.clear":"Empty the board","messages.clear.ask":"Delete every message? This can't be undone.","messages.cleared":"The board is empty.","messages.none":"No messages.","messages.state.visible":"Shown","messages.state.waiting":"Waiting for you","messages.state.hidden":"Hidden","messages.reports.one":"1 report","messages.reports.many":"{n} reports","messages.reply_to":"Reply to {name}","messages.reply":"A reply","messages.show":"Show","messages.shown":"Guests can see it now.","messages.keep":"Keep it","messages.kept":"Kept. The reports are cleared.","messages.hide":"Hide","messages.hidden":"Hidden from guests.","messages.delete":"Delete","messages.delete.ask":"Delete this message and its replies? This can't be undone.","messages.deleted":"Deleted.","messages.stop":"Stop this phone","messages.stop.ask":"Stop this phone from posting until the Mini restarts? Its messages stay, so delete them if you like.","messages.stopped":"That phone can't post until the Mini restarts.","messages.is_stopped":"This phone is stopped until the Mini restarts.","messages.waiting.one":"1 message is waiting for you","messages.waiting.many":"{n} messages are waiting for you","messages.reported.one":"1 message was reported","messages.reported.many":"{n} messages were reported","event.board_changed":"Message board rules changed","event.board_cleared":"Message board emptied","tab.home":"Home page","home.title.admin":"What guests see first","home.name":"Name of this place","home.name.hint":"Shown at the top of the guest home page, for example a hall or a street.","home.welcome.en":"Welcome words in English","home.welcome.es":"Welcome words in Spanish","home.welcome.hint":"Plain text, up to 280 characters. English is needed when you write Spanish.","home.theme":"Colors","home.theme.harbor":"Sea green","home.theme.forest":"Forest green","home.theme.indigo":"Indigo blue","home.topics":"Topics on the home page","home.topics.hint":"Unchecked topics are hidden there. Search still finds their guides.","home.featured":"Shown first","home.featured.hint":"Up to four guides or packages from the card. Guests see only published packages.","home.featured.slot":"Item {n}","home.featured.none":"Nothing","home.featured.guide":"Guide: {title}","home.featured.package":"Package: {title}","home.saved":"Saved. Guests see it the next time their page updates.","home.see":"See the guest page","event.home_changed":"Home page changed","safety.about":"Guests on this Wi-Fi can tell you that they’re OK or need help. Only you see it. Answers are forgotten after 7 days.","safety.switch":"Ask guests whether they’re OK","safety.switch.on":"On","safety.switch.off":"Off","safety.status.ok":"OK","safety.status.help":"Needs help","safety.none":"Nobody has answered yet.","safety.refresh":"Look for new answers","safety.remove":"Remove","safety.removed":"Removed.","safety.clear":"Remove all answers","safety.clear.ask":"Remove every answer?","safety.cleared":"All answers removed.","safety.need_help.one":"{n} person says they need help","safety.need_help.many":"{n} people say they need help","event.safety_changed":"“Are you OK?” turned on or off","event.safety_cleared":"“Are you OK?” answers removed","tab.plan":"Supplies","plan.supplies":"Supplies","plan.supplies.about":"Count what you have and how much is used in a day, to see how long it lasts. Only you see this.","plan.none":"Nothing counted yet.","plan.add.title":"Add something to count","plan.add":"Add","plan.name":"What it is","plan.unit":"Unit","plan.have":"Amount you have","plan.use":"Used in a day","plan.use.hint":"Leave empty if you don’t know.","plan.per_day":"{n} a day","plan.lasts_days":"Lasts about {n} days.","plan.lasts_hours":"Lasts about {n} hours.","plan.no_use":"Add how much is used in a day to see how long it lasts.","plan.counted":"Counted {time}.","plan.low":"Running low","plan.almost_out":"Almost gone","plan.less":"One less: {name}","plan.more":"One more: {name}","plan.change":"Change","plan.remove":"Remove","plan.remove.ask":"Remove {name}?","plan.added":"Added.","plan.removed":"Removed.","plan.idea.water":"Water","plan.idea.food":"Food","plan.idea.medicine":"Medicine","plan.idea.batteries":"Batteries","plan.unit.liters":"liters","plan.unit.gallons":"gallons","plan.unit.meals":"meals","plan.unit.doses":"doses","plan.unit.pieces":"pieces","plan.notes":"Notes","plan.notes.about":"Write down what happens. Notes are kept on the Mini without encryption, so don’t write passwords or private details.","plan.note":"New note","plan.note.add":"Add note","plan.note.added":"Note added.","plan.note.remove":"Delete","plan.note.remove.ask":"Delete this note?","plan.note.removed":"Note deleted.","plan.notes.none":"No notes yet.","plan.notes.kept":"The Mini keeps the 24 newest notes.","plan.save":"Save a copy","plan.saved":"Copy saved.","plan.clear":"Delete all notes","plan.clear.ask":"Delete every note?","plan.cleared":"All notes deleted.","layout.title":"Start with a guest layout","layout.help":"Replaces featured guides and topic choices only. Review before saving. Information only does not disable posts or check-ins. Set those separately in Messages.","layout.ready":"Layout applied. Review the choices below and save.","layout.household":"Household","layout.community":"Community","layout.shelter":"Shelter","layout.travel":"Travel","layout.info":"Information only"},"es":{"skip":"Ir al contenido","lang.change":"Cambiar idioma","display":"Pantalla","theme.auto":"Automático","theme.light":"Claro","theme.dark":"Oscuro","text.large":"Texto grande","contrast.high":"Alto contraste","loading":"Cargando…","again":"Intentar de nuevo","reload":"Volver a cargar","hours.one":"1 hora","hours.many":"{n} horas","minutes.one":"1 minuto","minutes.many":"{n} minutos","seconds.one":"1 segundo","seconds.many":"{n} segundos","problem.offline":"La Mini no responde. Compruebe que su teléfono está en su Wi-Fi.","problem.timeout":"La Mini tardó demasiado en responder.","problem.invalid":"Esta página no puede leer la respuesta de la Mini.","problem.internal":"Algo salió mal. No se cambió nada.","problem.wait":"Intente de nuevo en {time}.","error.not_found":"La Mini no tiene esto.","error.busy":"La Mini está ocupada.","error.storage":"No se puede leer la tarjeta de memoria.","error.too_many_tries":"Demasiados intentos.","board.category.general":"General","board.category.information":"Información","board.category.supplies":"Provisiones","board.category.looking_for":"Busco a alguien","board.category.help":"Se pide ayuda","board.category.safety":"Aviso de seguridad","board.category.community":"Coordinación vecinal","notice.urgent":"Aviso urgente","notice.info":"Aviso","notice.important":"Aviso importante","notice.from":"De: {name}","notice.posted":"Publicado el {time}","notice.until":"Hasta el {time}","notice.read":"Leer todo","foot.changes":"Novedades","foot.project":"Sitio del proyecto (necesita internet):","topic.first_aid":"Primeros auxilios","topic.checklists":"Listas de verificación","topic.water":"Agua","topic.food":"Comida","topic.power":"Electricidad","topic.shelter":"Refugio y peligros","topic.comms":"Comunicarse","topic.maps":"Mapas","topic.guides":"Prepararse","topic.calculators":"Calculadoras","topic.reference":"Consulta","topic.downloads":"Guardar una copia","topic.games":"Juegos","topic.meet":"Punto de encuentro","topic.safety":"¿Está bien?","back":"Volver","next":"Siguiente","cancel":"Cancelar","secret.show":"Mostrar","secret.hide":"Ocultar","passphrase":"Frase de acceso","passphrase.new":"Nueva frase de acceso","passphrase.repeat":"La misma frase otra vez","passphrase.hint":"Al menos 12 caracteres. Cuatro o cinco palabras al azar funcionan bien.","hotspot.name":"Nombre del Wi-Fi para visitantes","hotspot.name.hint":"Todos los que estén cerca ven este nombre. No use su nombre ni su dirección.","hotspot.access":"Quién puede entrar","access.password":"Con contraseña","access.password.about":"Usted da la tarjeta a las personas que elija.","access.open":"Abierto para todos los que estén cerca","access.open.about":"Nadie necesita contraseña. Otras personas cercanas podrían leer lo que se envía.","hotspot.session":"Duración de una visita","hotspot.session.none":"Sin límite","hotspot.guests":"Teléfonos a la vez","power.mode":"Modo de energía","mode.EMERGENCY":"Siempre encendida","mode.EMERGENCY.about":"El Wi-Fi para visitantes sigue encendido mientras haya energía.","mode.CONSERVATION":"Ahorrar energía","mode.CONSERVATION.about":"El Wi-Fi para visitantes se enciende una parte de cada hora.","mode.TRAVEL":"A petición","mode.TRAVEL.about":"El Wi-Fi para visitantes empieza por 30 minutos cuando usted pulsa el botón. En una Mini sin botón, cuando la conecta a la corriente.","region.country":"País","region.none":"Sin definir","region.other":"Otro país","region.number":"Número de emergencia","region.number.hint":"Los visitantes ven este número en todas las páginas. Compruebe que sea correcto donde usted está.","region.unset":"Sin definir","recovery.title":"Anote su código de recuperación","recovery.text":"Si olvida la frase de acceso, solo este código le permite volver a entrar. Se muestra solo esta vez.","recovery.lost":"Sin la frase y sin este código nadie puede abrir los ajustes, ni siquiera el fabricante. Tendría que borrar la Mini con el instalador y configurarla de nuevo.","guest_mode.start":"Iniciar ahora el Wi-Fi para visitantes","guest_mode.started":"El Wi-Fi para visitantes está empezando. Esta red del dueño se cierra ahora, así que su teléfono pierde la conexión. Para abrirla otra vez, mantenga pulsado el botón de la Mini 10 segundos. En una Mini sin botón, conéctela a la corriente tres veces seguidas y desconéctela cada vez a los 3 segundos más o menos; la tercera vez, déjela conectada.","card.join":"Conectarse al Wi-Fi","card.open":"Abrir la página","card.password":"Contraseña","card.none":"Ninguna","card.address":"Dirección","card.text":"Guías de emergencia sin internet. Escanee el código 1 y después el código 2.","card.print":"Imprimir esta tarjeta","fact.mini":"Esta Mini","fact.version":"Versión","fact.card":"Tarjeta de memoria","check.passphrase.short":"Use al menos 12 caracteres.","check.passphrase.long":"Use como máximo 128 caracteres.","check.passphrase.simple":"Demasiado simple. Use más caracteres distintos.","check.repeat":"Las dos entradas son diferentes.","check.name.empty":"Escriba un nombre.","check.name.long":"Demasiado largo para un nombre de Wi-Fi.","check.wifi_password":"Use de 8 a 63 letras sin acento, números o signos.","check.number":"Escriba de 2 a 6 cifras, o elija \"Sin definir\".","error.bad_value":"La Mini no acepta este valor.","error.bad_request":"La Mini no pudo leer la solicitud.","error.forbidden":"La Mini rechazó esta solicitud. Abra la página en http://192.168.219.1/ e intente de nuevo.","error.not_stored":"La Mini no pudo guardarlo. Los ajustes anteriores siguen vigentes.","page.admin":"Página del dueño","signout":"Cerrar sesión","admin.sections":"Secciones","admin.no_owner":"Esta Mini todavía no tiene dueño","admin.no_owner.text":"Configúrela primero.","admin.to_setup":"Configurar la Mini","admin.unreachable":"La Mini no responde","signin.title":"Dueño de esta Mini","signin.button":"Entrar","signin.forgot":"Olvidé la frase de acceso","session.ended":"La sesión se cerró porque la página no se usó o la Mini se reinició.","session.out":"La sesión está cerrada.","recover.title":"Usar el código de recuperación","recover.text":"El código funciona una vez. Después recibe uno nuevo.","recover.code":"Código de recuperación","recover.button":"Guardar la nueva frase","recovery.written":"Ya lo anoté","recovery.new":"Crear un nuevo código de recuperación","recovery.new.text":"El código anterior deja de funcionar de inmediato.","recovery.old_ended":"Código nuevo creado. El anterior ya no funciona.","tab.overview":"Resumen","tab.hotspot":"Wi-Fi y energía","tab.notices":"Avisos","tab.content":"Contenido","tab.update":"Actualización","tab.security":"Seguridad","tab.diagnostics":"Comprobaciones","save":"Guardar","saved":"Guardado en la Mini.","undo":"Deshacer cambios","working":"Un momento…","saved.hotspot":"Guardado. Se aplica cuando el Wi-Fi para visitantes vuelva a empezar.","fact.battery":"Batería","fact.time":"Hora","fact.packages":"Paquetes publicados","fact.board":"Placa","time.unknown":"Desconocida","quality.MEASURED":"medido","quality.ESTIMATED":"estimado","quality.MANUALLY_ENTERED":"escrito a mano","quality.UNAVAILABLE":"Esta Mini no puede medirlo","quality.STALE":"valor antiguo","storage.ok":"La tarjeta de memoria funciona","storage.none":"Sin tarjeta de memoria","storage.error":"No se puede leer la tarjeta de memoria. La Mini nunca la formatea.","guest_mode.title":"Abrir la Mini para visitantes","guest_mode.text":"Usted está en la red del dueño. Se cierra sola tras {time} sin un dueño conectado.","guest_mode.ask":"Su teléfono pierde esta conexión. ¿Iniciar el Wi-Fi para visitantes?","guest_page":"Ver la página para visitantes","restart":"Reiniciar","restart.ask":"¿Reiniciar la Mini? Tendrá que entrar de nuevo.","restart.waiting":"Esperando a la Mini. Si su teléfono salió de su Wi-Fi, conéctese otra vez a la red del dueño.","restart.back":"La Mini ha vuelto. Usa la versión {version}.","restart.gave_up":"La Mini no ha respondido en 3 minutos. Compruebe su energía, conéctese otra vez a la red del dueño y vuelva a cargar esta página.","card.title":"Tarjeta para sus visitantes","card.about":"Con el nombre del Wi-Fi, su contraseña y dos códigos para escanear.","card.show":"Mostrar la tarjeta","hotspot.title":"Wi-Fi para visitantes","hotspot.channel":"Canal","hotspot.password.new":"Nueva contraseña para visitantes","hotspot.password.keep":"Déjelo vacío para conservar la contraseña.","region.title":"Número de emergencia","setup.place.text":"Las guías y el botón de emergencia usan este número.","power.title":"Energía","power.on":"Ahorrar energía: minutos encendida","power.period":"Ahorrar energía: de cuántos minutos","power.from":"Horario diario: desde","power.to":"Horario diario: hasta","power.maintenance":"Abrir el Wi-Fi del propietario cada día a las","power.maintenance.hint":"Déjelo vacío para nunca. Los visitantes pierden entonces la conexión. Se cierra tras 15 minutos sin uso.","power.sleep":"Mientras la Mini duerme, los visitantes no encuentran su Wi-Fi y usted no puede acceder a ella.","power.clock":"Las horas son las de su teléfono. La Mini no tiene reloj propio: tras un corte de energía sigue encendida hasta que usted vuelva a entrar. Cuando cambie la hora oficial, guarde otra vez.","mode.BALANCED":"Equilibrada","mode.BALANCED.about":"El Wi-Fi para visitantes sigue encendido con menos potencia de radio. No llega tan lejos. Todavía no se ha medido cuánta energía ahorra.","mode.SCHEDULED":"Horario diario","mode.SCHEDULED.about":"El Wi-Fi para visitantes está encendido en las horas que usted indica abajo. Entre ellas la Mini duerme.","check.time":"Escriba una hora. Debe haber al menos 5 minutos entre las dos horas.","mode.STANDBY":"En espera","mode.STANDBY.about":"El Wi-Fi para visitantes está apagado. Se inicia con el botón, o al conectar a la corriente una Mini sin botón.","mode.STORAGE":"Almacenada","mode.STORAGE.about":"Sueño profundo para guardarla. No se puede acceder a la Mini hasta que pulse el botón o, si no tiene, la conecte de nuevo a la corriente.","mode.DOCKED":"En su sitio","mode.DOCKED.about":"Para una Mini con energía constante que usted administra. El Wi-Fi para visitantes está apagado.","mode.CRITICAL":"Última reserva","mode.CRITICAL.about":"Solo las guías incluidas, y solo por un tiempo después de pulsar el botón o de conectar a la corriente una Mini sin botón.","check.power_on":"Escriba de 5 a 720 minutos.","check.power_period":"Escriba más minutos que arriba, de 10 a 1440.","check.empty":"Rellene este campo.","check.code":"El código tiene 24 caracteres en seis grupos.","check.file":"Elija primero el archivo de actualización.","check.backup":"Elija un archivo de ajustes creado por una Life Raft Mini.","check.erase":"Escriba ERASE en mayúsculas.","notice.new":"Aviso nuevo","notice.edit":"Cambiar","notice.level":"Importancia","level.info":"Aviso","level.info.about":"Se muestra debajo de las guías en la página de inicio.","level.urgent":"Urgente","level.urgent.about":"Aparece arriba en todas las páginas. Solo para peligro para las personas.","level.important":"Importante","level.important.about":"Se muestra en la página de inicio, debajo de los botones de primeros auxilios.","notice.category":"Sobre","notice.category.none":"Sin tema","notice.starts":"Empezar a mostrarlo","notice.starts.now":"Ahora","notice.starts.in":"En {time}","notice.starts.keep":"A las {time}","notice.pinned":"Mantenerlo en la página de inicio","notice.preview":"Vista previa","notice.preview.title":"Así lo ven los invitados","notice.scheduled":"Los invitados lo ven desde {time}","notice.unknown_time":"El Mini no sabe la hora, así que un aviso programado queda oculto hasta que la sepa.","notice.title.en":"Título en inglés","notice.title.es":"Título en español","notice.message.en":"Texto en inglés","notice.message.es":"Texto en español","notice.english":"Necesario. Los visitantes lo ven cuando falta su idioma.","notice.source.en":"Quién lo dice, en inglés","notice.source.es":"Quién lo dice, en español","notice.expires":"Mostrarlo durante","notice.forever":"Hasta que lo quite","notice.over":"Caducado, los visitantes no lo ven","notice.publish":"Publicar para visitantes","notice.published":"Publicado.","notice.remove":"Quitar","notice.remove.ask":"¿Quitar este aviso definitivamente?","notice.removed":"Quitado.","notice.none":"No hay avisos.","content.core":"Guías incluidas","content.checked":"Comprobadas","content.storage":"Espacio en la tarjeta","content.free":"Libre","content.space":"{free} de {total}","content.used":"Usado por los paquetes","content.bar":"Espacio usado en la tarjeta","content.all_languages":"Idiomas","content.all_maps":"Mapas","content.unreadable.one":"Una carpeta de la tarjeta no se puede leer como paquete. Sus archivos siguen donde están.","content.unreadable.many":"{n} carpetas de la tarjeta no se pueden leer como paquetes. Sus archivos siguen donde están.","content.publisher":"De {publisher}, creado el {date}","content.languages":"Idiomas: {list}","content.maps":"Mapas: {list}","content.kinds":"Contiene: {list}","content.licences":"Licencias: {list}","content.no_list":"No se puede leer la lista de contenidos.","content.delete":"Borrar de la tarjeta","content.delete_ask":"¿Borrar {title} ({size}) de la tarjeta de memoria? No se puede deshacer. Los visitantes lo pierden y los paquetes que lo necesitan dejan de funcionar. Para recuperarlo, cópielo de nuevo en la tarjeta.","content.delete_yes":"Borrar","content.deleted":"Borrado de la tarjeta.","upload.title":"Añadir un paquete desde este teléfono","upload.text":"Elija un archivo de paquete de Life Raft (termina en .lrpack). Va a la tarjeta de memoria por el Wi-Fi de la Mini, y nadie más lo ve hasta que usted lo publique.","upload.choose":"Archivo del paquete","upload.send":"Enviar a la Mini","upload.go_on":"Seguir enviando","upload.updates":"Actualiza la versión {version} de la tarjeta","upload.replaces":"Reemplaza el envío sin terminar de {title}","upload.not_pack":"Ese no es un archivo de paquete que la Mini pueda usar.","upload.other_product":"Ese paquete no es para la Life Raft Mini.","upload.incomplete":"El archivo está incompleto. Consígalo otra vez.","upload.full":"No hay espacio en la tarjeta para este paquete. Borre un paquete primero.","upload.same":"Este mismo paquete ya está en la tarjeta.","upload.progress":"{done} de {total} enviados ({speed} por segundo)","upload.left":"Tiempo restante: {time} aproximadamente.","upload.bar":"Progreso del envío","upload.keep_open":"Mantenga esta página abierta y la pantalla encendida hasta que termine.","upload.pause":"Pausar","upload.paused":"En pausa. Lo enviado queda en la tarjeta.","upload.added":"{title} está en la tarjeta. Publíquelo abajo para compartirlo.","upload.checking":"Comprobando {title}: {n} de {total} archivos","upload.bad":"{title} llegó dañado, así que no se añadió. Lo demás de la tarjeta no cambió. Envíelo otra vez.","upload.partial":"{title} está sin terminar: llegaron {done} de {total}. Elija el mismo archivo para seguir, o descártelo.","upload.discard":"Descartarlo","kind.guide.one":"{n} guía","kind.guide.many":"{n} guías","kind.article.one":"{n} artículo","kind.article.many":"{n} artículos","kind.map.one":"{n} mapa","kind.map.many":"{n} mapas","kind.document.one":"{n} documento","kind.document.many":"{n} documentos","kind.download.one":"{n} descarga","kind.download.many":"{n} descargas","content.card":"Paquetes en la tarjeta de memoria","content.text":"Todo lo que hay en la tarjeta es privado hasta que usted lo publique. La Mini comprueba antes cada archivo.","content.scan":"Mirar la tarjeta otra vez","content.scanned":"Listo.","content.empty":"No se encontraron paquetes.","content.files":"{n} archivos","content.publish":"Publicar","content.withdraw":"Retirar","state.private":"Privado","state.checking":"Comprobando los archivos","state.public":"Publicado","state.damaged":"Dañado","state.changed":"Cambió desde que usted lo aprobó","state.incompatible":"No es para esta Mini","state.private_only":"Su editor lo marcó como privado","signature.valid":"firma válida","signature.none":"sin firma","signature.invalid":"la firma no coincide","update.now":"Instalada ahora","update.text":"Elija la actualización Mini firmada (.bin) para esta placa, nunca la imagen USB completa. La Mini verifica la firma antes de instalar.","update.file":"Enviar un archivo de actualización","update.choose":"Archivo que termina en update.bin","update.progress":"Progreso","update.send":"Enviar y comprobar","update.ready":"La versión {version} está lista","update.ready.text":"La Mini se reinicia. Si la versión nueva no arranca bien, la anterior vuelve sola.","update.start":"Iniciar la versión nueva","update.started":"La Mini está cambiando a la versión nueva.","passphrase.current":"Frase de acceso actual","passphrase.change":"Cambiar la frase de acceso","passphrase.changed":"Cambiada. Los otros teléfonos quedan desconectados.","backup.title":"Guardar los ajustes","backup.text":"El archivo está cifrado con su frase de acceso. Contiene los ajustes del Wi-Fi, el número de emergencia, el modo de energía y los avisos. No contiene la frase ni el código de recuperación.","backup.save":"Guardar el archivo","backup.saved":"El archivo se entregó a su navegador.","restore.title":"Recuperar ajustes","restore.text":"Esto reemplaza los ajustes actuales del Wi-Fi, el número de emergencia, el modo de energía y los avisos.","restore.choose":"Archivo de ajustes","restore.passphrase":"Frase de acceso del momento en que se guardó","restore.button":"Recuperarlos","restore.done":"Los ajustes se recuperaron.","reset.title":"Borrar al dueño","reset.text":"Para regalar la Mini. Borra la frase de acceso, los ajustes, los avisos y las aprobaciones. La tarjeta de memoria queda como está.","reset.word":"Escriba ERASE","reset.button":"Borrar","reset.ask":"Esto no se puede deshacer. ¿Borrar al dueño de esta Mini?","reset.done":"La Mini ya no tiene dueño","reset.next":"El próximo dueño necesita esta red y contraseña para la configuración. Anótelas.","diag.state":"Estado","diag.running":"Encendida desde hace","diag.reason":"Último arranque","diag.volts":"Voltaje de la batería","diag.memory":"Memoria libre","diag.lowest":"Mínimo de memoria libre","diag.card_free":"Libre en la tarjeta","diag.parts":"Lo que esta Mini puede hacer","diag.test":"Autocomprobación","diag.test.text":"La Mini comprueba ahora sus propias partes.","diag.run":"Iniciar la comprobación","diag.passed":"Ninguna comprobación falló.","diag.failed":"Al menos una comprobación falló.","diag.report":"Guardar un informe","diag.report.saved":"El informe se entregó a su navegador.","diag.report.text":"El informe no contiene nombres, contraseñas, avisos ni identidad del aparato.","diag.log":"Mostrar el registro","log.event":"Qué pasó","reason.power":"Se conectó la energía","reason.button":"Botón","reason.timer":"Temporizador","reason.restart":"Reinicio por el dueño","reason.update":"Actualización","reason.rollback":"Regreso a la versión anterior","reason.crash":"Error del software","reason.watchdog":"Había dejado de responder","reason.brownout":"Poca energía","reason.unknown":"Desconocido","part.card":"Tarjeta de memoria","part.battery_reading":"Medir la batería","part.display":"Pantalla","part.status_light":"Luz de estado","part.radio":"Radio de largo alcance","part.enrollment":"Unirse a un Life Raft Command","part.synchronization":"Sincronizar","part.guest_isolation":"Separar a los visitantes","can.yes":"Sí","can.no":"No","can.unverified":"No comprobado en una placa real","result.pass":"Bien","result.fail":"Falló","result.warn":"Conviene revisarlo","result.none":"No está en esta Mini","check_name.builtin_files":"Archivos incluidos","check_name.settings":"Memoria de ajustes","check_name.memory":"Memoria","check_name.random":"Números aleatorios","check_name.time":"Hora","check_name.hotspot":"Wi-Fi","check_name.name_service":"Dirección http://liferaft/","check_name.card":"Tarjeta de memoria","check_name.packages":"Paquetes","check_name.update_slot":"Espacio para actualizaciones","check_name.battery":"Batería","event.started":"Arranque","event.setup_done":"Configuración terminada","event.signed_in":"Entró el dueño","event.sign_in_failed":"Frase incorrecta","event.signed_out":"Salió el dueño","event.recovered":"Código de recuperación usado","event.recovery_failed":"Código de recuperación incorrecto","event.passphrase_changed":"Frase cambiada","event.recovery_code_changed":"Nuevo código de recuperación","event.hotspot_changed":"Ajustes para visitantes cambiados","event.power_changed":"Modo de energía cambiado","event.notice_added":"Aviso añadido","event.notice_changed":"Aviso cambiado","event.notice_removed":"Aviso quitado","event.package_published":"Paquete publicado","event.package_withdrawn":"Paquete retirado","event.package_deleted":"Paquete borrado","event.package_damaged":"Paquete dañado","event.package_received":"Paquete recibido desde un teléfono","event.update_stored":"Actualización recibida","event.update_refused":"Actualización rechazada","event.update_started":"Actualización iniciada","event.update_confirmed":"La actualización funciona","event.update_returned":"Regreso a la versión anterior","event.backup_made":"Ajustes guardados en un archivo","event.backup_restored":"Ajustes recuperados","event.owner_network_opened":"Red del dueño abierta","event.owner_wifi_changed":"Contraseña del Wi-Fi del dueño cambiada","ownerwifi.new":"Nueva contraseña del Wi-Fi del dueño","ownerwifi.new.text":"Por si alguien ha visto la contraseña del Wi-Fi del dueño. El Mini crea una nueva y la muestra una sola vez. El Wi-Fi de invitados no cambia.","ownerwifi.done":"Nueva contraseña del Wi-Fi del dueño","ownerwifi.next":"Anótela ahora. El Mini se reinicia y abre el Wi-Fi del dueño con esta contraseña. La anterior ya no sirve.","ownerwifi.lost":"Si la pierde, conecte el Mini a una computadora con un cable USB. El instalador de Life Raft puede mostrarla allí.","event.log_full":"Se quitaron entradas antiguas","error.too_large":"Demasiado grande.","error.wrong_type":"Tipo de archivo incorrecto.","error.wrong_passphrase":"La frase de acceso es incorrecta.","error.wrong_code":"El código de recuperación es incorrecto.","error.conflict":"El estado de la Mini cambió. Vuelva a cargar la página.","error.full":"Hay espacio para 8 avisos. Quite uno primero.","error.not_available":"Esta Mini no puede hacer eso.","error.bad_signature":"La firma no es válida. No se cambió nada.","error.wrong_board":"Este archivo no es para esta Mini.","error.old_version":"Esta versión no es más nueva que la instalada.","error.damaged":"El archivo está dañado. No se cambió nada.","error.changed":"El paquete cambió. Mire la tarjeta otra vez.","error.private_package":"Su editor marcó este paquete como privado.","setupfile.title":"Archivo de configuración para otro Mini","setupfile.text":"Guarde estos ajustes para configurar otro Mini igual. El archivo no tiene contraseñas ni nada de la Wi-Fi del dueño. Revise el nombre de la red antes de compartirlo.","setupfile.save":"Guardar archivo de configuración","tab.messages":"Mensajes","messages.rules":"Tablón de mensajes","messages.about":"Un tablón en la página de invitados donde la gente deja mensajes cortos. Empieza desactivado. Cualquiera en el Wi-Fi de invitados puede leerlo, y los nombres son los que cada uno escribe, sin comprobar. No llega a los servicios de emergencia.","messages.mesh":"El Mini no tiene radio de malla, así que los mensajes nunca salen de este Wi-Fi.","messages.mode":"El tablón","messages.off":"Desactivado","messages.off.about":"Los invitados no lo ven.","messages.read_only":"Solo lectura","messages.read_only.about":"Los invitados pueden leer, pero no publicar.","messages.on":"Activado","messages.on.about":"Los invitados pueden leer, publicar, responder y denunciar.","messages.approve":"Mensajes nuevos","messages.approve.no":"Mostrar de inmediato","messages.approve.no.about":"Aún puede ocultarlos o borrarlos.","messages.approve.yes":"Esperar su revisión","messages.approve.yes.about":"No se muestra nada hasta que usted lo permita. Como máximo 16 pueden esperar.","messages.hours":"Los mensajes se borran después de","messages.days.one":"1 día","messages.days.many":"{n} días","messages.letters":"Mensaje más largo","messages.letters.n":"{n} caracteres","messages.list":"Lo que escribió la gente","messages.refresh":"Buscar mensajes nuevos","messages.export":"Guardar una copia","messages.exported":"Guardada. La copia tiene lo que la gente escribió, así que manténgala privada.","messages.clear":"Vaciar el tablón","messages.clear.ask":"¿Borrar todos los mensajes? No se puede deshacer.","messages.cleared":"El tablón está vacío.","messages.none":"No hay mensajes.","messages.state.visible":"Visible","messages.state.waiting":"Esperando su revisión","messages.state.hidden":"Oculto","messages.reports.one":"1 denuncia","messages.reports.many":"{n} denuncias","messages.reply_to":"Respuesta a {name}","messages.reply":"Una respuesta","messages.show":"Mostrar","messages.shown":"Los invitados ya pueden verlo.","messages.keep":"Conservar","messages.kept":"Conservado. Las denuncias se borraron.","messages.hide":"Ocultar","messages.hidden":"Oculto para los invitados.","messages.delete":"Borrar","messages.delete.ask":"¿Borrar este mensaje y sus respuestas? No se puede deshacer.","messages.deleted":"Borrado.","messages.stop":"Bloquear este teléfono","messages.stop.ask":"¿Impedir que este teléfono publique hasta que el Mini se reinicie? Sus mensajes quedan, así que bórrelos si quiere.","messages.stopped":"Ese teléfono no puede publicar hasta que el Mini se reinicie.","messages.is_stopped":"Este teléfono está bloqueado hasta que el Mini se reinicie.","messages.waiting.one":"1 mensaje espera su revisión","messages.waiting.many":"{n} mensajes esperan su revisión","messages.reported.one":"1 mensaje fue denunciado","messages.reported.many":"{n} mensajes fueron denunciados","event.board_changed":"Cambiaron las reglas del tablón","event.board_cleared":"Se vació el tablón","tab.home":"Página de inicio","home.title.admin":"Lo primero que ven los invitados","home.name":"Nombre de este lugar","home.name.hint":"Aparece arriba en la página de inicio de los invitados, por ejemplo un salón o una calle.","home.welcome.en":"Palabras de bienvenida en inglés","home.welcome.es":"Palabras de bienvenida en español","home.welcome.hint":"Texto simple, hasta 280 caracteres. Se necesita el inglés cuando escriba en español.","home.theme":"Colores","home.theme.harbor":"Verde mar","home.theme.forest":"Verde bosque","home.theme.indigo":"Azul índigo","home.topics":"Temas en la página de inicio","home.topics.hint":"Los temas sin marcar no aparecen allí. La búsqueda sigue encontrando sus guías.","home.featured":"Lo primero","home.featured.hint":"Hasta cuatro guías o paquetes de la tarjeta. Los invitados solo ven los paquetes publicados.","home.featured.slot":"Elemento {n}","home.featured.none":"Nada","home.featured.guide":"Guía: {title}","home.featured.package":"Paquete: {title}","home.saved":"Guardado. Los invitados lo ven la próxima vez que su página se actualice.","home.see":"Ver la página de invitados","event.home_changed":"Se cambió la página de inicio","safety.about":"Los invitados de este Wi-Fi pueden avisarle que están bien o que necesitan ayuda. Solo usted lo ve. Las respuestas se borran después de 7 días.","safety.switch":"Preguntar a los invitados si están bien","safety.switch.on":"Activado","safety.switch.off":"Desactivado","safety.status.ok":"Bien","safety.status.help":"Necesita ayuda","safety.none":"Nadie ha respondido todavía.","safety.refresh":"Buscar respuestas nuevas","safety.remove":"Quitar","safety.removed":"Quitada.","safety.clear":"Quitar todas las respuestas","safety.clear.ask":"¿Quitar todas las respuestas?","safety.cleared":"Se quitaron todas las respuestas.","safety.need_help.one":"{n} persona dice que necesita ayuda","safety.need_help.many":"{n} personas dicen que necesitan ayuda","event.safety_changed":"«¿Está bien?» activado o desactivado","event.safety_cleared":"Se quitaron las respuestas de «¿Está bien?»","tab.plan":"Suministros","plan.supplies":"Suministros","plan.supplies.about":"Cuente lo que tiene y cuánto se usa al día para ver cuánto durará. Solo usted lo ve.","plan.none":"Todavía no hay nada contado.","plan.add.title":"Añadir algo que contar","plan.add":"Añadir","plan.name":"Qué es","plan.unit":"Unidad","plan.have":"Cantidad que tiene","plan.use":"Se usa al día","plan.use.hint":"Déjelo vacío si no lo sabe.","plan.per_day":"{n} al día","plan.lasts_days":"Dura unos {n} días.","plan.lasts_hours":"Dura unas {n} horas.","plan.no_use":"Indique cuánto se usa al día para ver cuánto dura.","plan.counted":"Contado: {time}.","plan.low":"Queda poco","plan.almost_out":"Casi se acabó","plan.less":"Uno menos: {name}","plan.more":"Uno más: {name}","plan.change":"Cambiar","plan.remove":"Quitar","plan.remove.ask":"¿Quitar {name}?","plan.added":"Añadido.","plan.removed":"Quitado.","plan.idea.water":"Agua","plan.idea.food":"Comida","plan.idea.medicine":"Medicamentos","plan.idea.batteries":"Pilas","plan.unit.liters":"litros","plan.unit.gallons":"galones","plan.unit.meals":"comidas","plan.unit.doses":"dosis","plan.unit.pieces":"unidades","plan.notes":"Notas","plan.notes.about":"Anote lo que pasa. Las notas se guardan en la Mini sin cifrado: no escriba contraseñas ni datos privados.","plan.note":"Nota nueva","plan.note.add":"Añadir nota","plan.note.added":"Nota añadida.","plan.note.remove":"Borrar","plan.note.remove.ask":"¿Borrar esta nota?","plan.note.removed":"Nota borrada.","plan.notes.none":"Todavía no hay notas.","plan.notes.kept":"La Mini guarda las 24 notas más nuevas.","plan.save":"Guardar una copia","plan.saved":"Copia guardada.","plan.clear":"Borrar todas las notas","plan.clear.ask":"¿Borrar todas las notas?","plan.cleared":"Se borraron todas las notas.","layout.title":"Elige un diseño para visitantes","layout.help":"Cambia solo las guías destacadas y los temas. Revisa antes de guardar. Solo información no desactiva mensajes ni avisos personales. Configúralos en Mensajes.","layout.ready":"Diseño aplicado. Revisa las opciones y guarda.","layout.household":"Hogar","layout.community":"Comunidad","layout.shelter":"Refugio","layout.travel":"Viaje","layout.info":"Solo información"}};
var SCHEMAS = {"accepted.json":{"type":"object","required":["schema","action","in_seconds","next_owner_network"],"properties":{"schema":{"const":"liferaft.accepted/1"},"action":{"enum":["restart","guest_mode","activate_update","owner_wifi","reset"]},"in_seconds":{"type":"integer","minimum":0,"maximum":60},"next_owner_network":{"type":["object","null"],"required":["ssid","password"],"properties":{"ssid":{"$ref":"common.json#/$defs/wifiName"},"password":{"$ref":"common.json#/$defs/wifiPassword"}}}}},"admin-messages.json":{"type":"object","required":["schema","mode","approve","letters","messages","older"],"properties":{"schema":{"const":"liferaft.admin-messages/1"},"mode":{"enum":["off","read_only","on"]},"approve":{"type":"boolean"},"letters":{"type":"integer","minimum":80,"maximum":400},"messages":{"type":"array","maxItems":10,"items":{"type":"object","required":["id","posted","name","text","category","reply_to","state","reports","sender"],"properties":{"id":{"type":"string","pattern":"^m-[0-9]{1,9}$"},"posted":{"$ref":"common.json#/$defs/unixTimeOrNull"},"name":{"type":"string","minLength":1,"maxLength":24},"text":{"type":"string","minLength":1,"maxLength":400},"category":{"enum":["general","information","supplies","looking_for","help","safety","community"]},"reply_to":{"type":["string","null"],"pattern":"^m-[0-9]{1,9}$"},"state":{"enum":["visible","waiting","hidden"]},"reports":{"type":"integer","minimum":0,"maximum":255},"sender":{"enum":["known","stopped","unknown"]}}}},"older":{"type":["integer","null"],"minimum":1}}},"admin-notes.json":{"type":"object","additionalProperties":false,"required":["schema","notes","older"],"properties":{"schema":{"const":"liferaft.admin-notes/1"},"notes":{"type":"array","maxItems":10,"items":{"type":"object","additionalProperties":false,"required":["id","time","text"],"properties":{"id":{"type":"string","pattern":"^n-[0-9]{1,9}$"},"time":{"$ref":"common.json#/$defs/unixTimeOrNull"},"text":{"type":"string","minLength":1,"maxLength":160}}}},"older":{"type":["integer","null"],"minimum":1}}},"admin-safety.json":{"type":"object","additionalProperties":false,"required":["schema","on","answers"],"properties":{"schema":{"const":"liferaft.admin-safety/1"},"on":{"type":"boolean"},"answers":{"type":"array","maxItems":32,"items":{"type":"object","additionalProperties":false,"required":["id","time","status","name","note"],"properties":{"id":{"type":"string","pattern":"^s-[0-9]{1,9}$"},"time":{"$ref":"common.json#/$defs/unixTimeOrNull"},"status":{"enum":["ok","help"]},"name":{"type":"string","minLength":1,"maxLength":24},"note":{"type":"string","maxLength":120}}}}}},"admin-state.json":{"type":"object","required":["schema","device","status","owner_network","hotspot","region","power","content","announcements","board","safety","home","update","selftest"],"properties":{"schema":{"const":"liferaft.admin-state/1"},"device":{"$ref":"device.json"},"status":{"$ref":"device-status.json"},"owner_network":{"type":"object","required":["ssid","closes_in_seconds"],"properties":{"ssid":{"$ref":"common.json#/$defs/wifiName"},"closes_in_seconds":{"type":"integer","minimum":0,"maximum":86400}}},"hotspot":{"type":"object","required":["ssid","access","session_minutes","max_guests","channel"],"properties":{"ssid":{"$ref":"common.json#/$defs/wifiName"},"access":{"enum":["password","open"]},"session_minutes":{"type":"integer","minimum":0,"maximum":1440},"max_guests":{"type":"integer","minimum":1,"maximum":10},"channel":{"enum":[1,6,11]}}},"region":{"type":"object","required":["country","emergency_number"],"properties":{"country":{"type":["string","null"],"pattern":"^[A-Z]{2}$"},"emergency_number":{"type":["string","null"],"pattern":"^[0-9]{2,6}$"}}},"power":{"$ref":"power-profile.json"},"content":{"type":"object","required":["core_version","core_verified","packages","unreadable","incoming"],"properties":{"core_version":{"$ref":"common.json#/$defs/version"},"core_verified":{"$ref":"common.json#/$defs/date"},"packages":{"type":"array","maxItems":32,"items":{"type":"object","required":["id","version","title","publisher","created","state","signature","manifest_sha256","files","size_bytes","checked_files"],"properties":{"id":{"$ref":"common.json#/$defs/packageId"},"version":{"$ref":"common.json#/$defs/version"},"title":{"$ref":"common.json#/$defs/shortText"},"state":{"enum":["private","checking","public","damaged","changed","incompatible","private_only"]},"signature":{"enum":["valid","none","invalid"]},"manifest_sha256":{"$ref":"common.json#/$defs/sha256"},"files":{"type":"integer","minimum":1,"maximum":256},"size_bytes":{"type":"integer","minimum":0},"checked_files":{"type":"integer","minimum":0,"maximum":256},"publisher":{"type":"string","minLength":1,"maxLength":80},"created":{"$ref":"common.json#/$defs/date"}}}},"incoming":{"type":["object","null"],"required":["state","id","version","title","received","total","files","checked_files"],"additionalProperties":false,"properties":{"state":{"enum":["partial","checking","damaged"]},"id":{"$ref":"common.json#/$defs/packageId"},"version":{"$ref":"common.json#/$defs/version"},"title":{"$ref":"common.json#/$defs/shortText"},"received":{"type":"integer","minimum":0},"total":{"type":"integer","minimum":16},"files":{"type":"integer","minimum":1,"maximum":256},"checked_files":{"type":"integer","minimum":0,"maximum":256}}}}},"announcements":{"type":"array","maxItems":8,"items":{"$ref":"announcement.json"}},"home":{"$ref":"common.json#/$defs/homeSettings"},"board":{"type":"object","required":["mode","approve","hours","letters","waiting","reported"],"properties":{"mode":{"enum":["off","read_only","on"]},"approve":{"type":"boolean"},"hours":{"type":"integer","minimum":1,"maximum":720},"letters":{"type":"integer","minimum":80,"maximum":400},"waiting":{"type":"integer","minimum":0,"maximum":48},"reported":{"type":"integer","minimum":0,"maximum":48}}},"safety":{"type":"object","required":["on","ok","help"],"properties":{"on":{"type":"boolean"},"ok":{"type":"integer","minimum":0,"maximum":32},"help":{"type":"integer","minimum":0,"maximum":32}}},"update":{"type":"object","required":["state","version"],"properties":{"state":{"enum":["none","receiving","ready","trial"]},"version":{"type":["string","null"]}}},"selftest":{"type":["object","null"],"required":["passed","at"],"properties":{"passed":{"type":"boolean"},"at":{"$ref":"common.json#/$defs/unixTimeOrNull"}}}}},"admin-supplies.json":{"type":"object","additionalProperties":false,"required":["schema","supplies"],"properties":{"schema":{"const":"liferaft.admin-supplies/1"},"supplies":{"type":"array","maxItems":16,"items":{"type":"object","additionalProperties":false,"required":["id","name","unit","have","use","counted"],"properties":{"id":{"type":"string","pattern":"^u-[0-9]{1,9}$"},"name":{"type":"string","minLength":1,"maxLength":40},"unit":{"type":"string","maxLength":12},"have":{"type":"integer","minimum":0,"maximum":9999999},"use":{"type":"integer","minimum":0,"maximum":9999999},"counted":{"$ref":"common.json#/$defs/unixTimeOrNull"}}}}}},"announcement.json":{"type":"object","required":["id","level","title","message","posted","expires"],"properties":{"id":{"type":"string","pattern":"^n-[0-9a-f]{8}$"},"level":{"enum":["urgent","important","info"]},"title":{"$ref":"common.json#/$defs/shortText"},"message":{"$ref":"common.json#/$defs/longText"},"source":{"$ref":"common.json#/$defs/shortText"},"posted":{"$ref":"common.json#/$defs/unixTimeOrNull"},"starts":{"$ref":"common.json#/$defs/unixTime"},"pinned":{"type":"boolean"},"category":{"$ref":"common.json#/$defs/category"},"expires":{"$ref":"common.json#/$defs/unixTimeOrNull"}}},"common.json":{"$defs":{"packageId":{"type":"string","pattern":"^[a-z0-9][a-z0-9-]{0,39}$"},"itemId":{"type":"string","pattern":"^[a-z0-9][a-z0-9._-]{0,63}$"},"filePath":{"type":"string","maxLength":96,"pattern":"^[A-Za-z0-9_-]([A-Za-z0-9._-]*[A-Za-z0-9_-])?(/[A-Za-z0-9_-]([A-Za-z0-9._-]*[A-Za-z0-9_-])?)*$"},"sha256":{"type":"string","pattern":"^[0-9a-f]{64}$"},"version":{"type":"string","pattern":"^[0-9]{1,5}\\.[0-9]{1,5}\\.[0-9]{1,5}(-[0-9A-Za-z.-]{1,24})?$"},"date":{"type":"string","pattern":"^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$"},"unixTime":{"type":"integer","minimum":1700000000,"maximum":4102444800},"unixTimeOrNull":{"type":["integer","null"],"minimum":1700000000,"maximum":4102444800},"language":{"type":"string","pattern":"^[a-z]{2,3}(-[A-Z]{2})?$"},"category":{"enum":["general","information","supplies","looking_for","help","safety","community"]},"topic":{"enum":["first_aid","checklists","water","food","power","shelter","comms","maps","guides","calculators","reference","downloads","games","meet"]},"homeSettings":{"type":"object","additionalProperties":false,"required":["theme","hidden","featured"],"properties":{"theme":{"enum":["harbor","forest","indigo"]},"name":{"type":"string","minLength":1,"maxLength":40},"welcome":{"type":"object","required":["en"],"propertyNames":{"$ref":"#/$defs/language"},"additionalProperties":{"type":"string","minLength":1,"maxLength":280}},"hidden":{"type":"array","maxItems":14,"uniqueItems":true,"items":{"$ref":"#/$defs/topic"}},"featured":{"type":"array","maxItems":4,"uniqueItems":true,"items":{"type":"string","pattern":"^(guide:[a-z0-9][a-z0-9._-]{0,63}|package:[a-z0-9][a-z0-9-]{0,39})$"}}}},"shortText":{"type":"object","required":["en"],"propertyNames":{"$ref":"#/$defs/language"},"additionalProperties":{"type":"string","minLength":1,"maxLength":80}},"longText":{"type":"object","required":["en"],"propertyNames":{"$ref":"#/$defs/language"},"additionalProperties":{"type":"string","minLength":1,"maxLength":500}},"source":{"type":"object","required":["name"],"properties":{"name":{"type":"string","minLength":1,"maxLength":160},"url":{"type":"string","pattern":"^https?://[^\\s<>\"]+$","maxLength":300},"date":{"$ref":"#/$defs/date"}}},"section":{"enum":["first_aid","checklists","water","food","shelter","power","comms","guides","maps","reference","downloads"]},"powerMode":{"enum":["DOCKED","STANDBY","STORAGE","EMERGENCY","CONSERVATION","CRITICAL","TRAVEL","BALANCED","SCHEDULED"]},"deploymentMode":{"enum":["STANDALONE","MANAGED","COMMUNITY","GIFT","DEMONSTRATION","PRIVATE_RECOVERY"]},"reading":{"type":"object","required":["quality","value"],"properties":{"quality":{"enum":["MEASURED","ESTIMATED","MANUALLY_ENTERED","UNAVAILABLE","STALE"]},"value":{"type":["number","null"]},"at":{"$ref":"#/$defs/unixTimeOrNull"}}},"wifiName":{"type":"string","minLength":1,"maxLength":32},"wifiPassword":{"type":"string","pattern":"^[ -~]{8,63}$"}}},"content-index.json":{"type":"object","required":["schema","package","version","items"],"properties":{"schema":{"const":"liferaft.content-index/1"},"package":{"$ref":"common.json#/$defs/packageId"},"version":{"$ref":"common.json#/$defs/version"},"items":{"type":"array","minItems":1,"maxItems":200,"items":{"type":"object","required":["id","version","section","kind","title","languages","source","license","verified","files"],"properties":{"id":{"$ref":"common.json#/$defs/itemId"},"version":{"$ref":"common.json#/$defs/version"},"section":{"$ref":"common.json#/$defs/section"},"kind":{"enum":["guide","article","map","document","download"]},"title":{"$ref":"common.json#/$defs/shortText"},"summary":{"$ref":"common.json#/$defs/longText"},"keywords":{"type":"array","maxItems":20,"items":{"type":"string","minLength":1,"maxLength":40}},"tags":{"type":"array","maxItems":10,"items":{"type":"string","pattern":"^[a-z0-9-]{1,30}$"}},"languages":{"type":"array","minItems":1,"maxItems":10,"uniqueItems":true,"items":{"$ref":"common.json#/$defs/language"}},"source":{"$ref":"common.json#/$defs/source"},"license":{"type":"string","minLength":1,"maxLength":120},"verified":{"$ref":"common.json#/$defs/date"},"expires":{"$ref":"common.json#/$defs/date"},"map":{"type":"object","required":["area","north","drawn"],"properties":{"area":{"$ref":"common.json#/$defs/shortText"},"north":{"enum":["up","marked"]},"scale":{"type":"string","minLength":1,"maxLength":60},"drawn":{"$ref":"common.json#/$defs/date"},"places":{"type":"array","maxItems":60,"items":{"type":"object","required":["name","x","y"],"properties":{"name":{"$ref":"common.json#/$defs/shortText"},"detail":{"$ref":"common.json#/$defs/longText"},"x":{"type":"number","minimum":0,"maximum":100},"y":{"type":"number","minimum":0,"maximum":100}}}}}},"files":{"type":"object","propertyNames":{"type":"string","pattern":"^(any|[a-z]{2,3}(-[A-Z]{2})?)$"},"additionalProperties":{"type":"object","required":["path","size","sha256"],"properties":{"path":{"$ref":"common.json#/$defs/filePath"},"size":{"type":"integer","minimum":1,"maximum":2147483647},"sha256":{"$ref":"common.json#/$defs/sha256"}}}}}}}}},"device-status.json":{"type":"object","required":["uptime_seconds","start_reason","time","power","storage","memory"],"properties":{"uptime_seconds":{"type":"integer","minimum":0},"start_reason":{"enum":["power","button","timer","restart","update","rollback","crash","watchdog","brownout","unknown"]},"time":{"type":"object","required":["unix","quality"],"properties":{"unix":{"$ref":"common.json#/$defs/unixTimeOrNull"},"quality":{"enum":["set","estimated","unknown"]}}},"power":{"type":"object","required":["battery_percent","battery_volts","external"],"properties":{"battery_percent":{"$ref":"common.json#/$defs/reading"},"battery_volts":{"$ref":"common.json#/$defs/reading"},"external":{"enum":["yes","no","unknown"]}}},"storage":{"type":"object","required":["state","total_bytes","free_bytes"],"properties":{"state":{"enum":["ok","none","error"]},"total_bytes":{"type":["integer","null"],"minimum":0},"free_bytes":{"type":["integer","null"],"minimum":0}}},"memory":{"type":"object","required":["free_bytes","lowest_free_bytes","psram_free_bytes"],"properties":{"free_bytes":{"type":["integer","null"],"minimum":0},"lowest_free_bytes":{"type":["integer","null"],"minimum":0},"psram_free_bytes":{"type":["integer","null"],"minimum":0}}}}},"device.json":{"type":"object","required":["device_id","product","label","board","firmware","capabilities"],"properties":{"device_id":{"type":"string","pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"},"product":{"enum":["Life Raft","Life Raft Mini","Life Raft Command","Life Raft Relay"]},"label":{"type":"string","pattern":"^[0-9A-F]{4}$"},"board":{"type":"string","pattern":"^[a-z0-9-]{1,40}$"},"firmware":{"$ref":"common.json#/$defs/version"},"capabilities":{"type":"object","required":["card","battery_reading","display","status_light","radio","enrollment","synchronization","guest_isolation"],"additionalProperties":{"enum":["yes","no","unverified"]}}}},"diagnostic-report.json":{"type":"object","additionalProperties":false,"required":["schema","product","firmware","board","capabilities","status","power_mode","counts","selftest"],"properties":{"schema":{"const":"liferaft.diagnostic-report/1"},"product":{"const":"Life Raft Mini"},"firmware":{"$ref":"common.json#/$defs/version"},"board":{"type":"string","pattern":"^[a-z0-9-]{1,40}$"},"capabilities":{"type":"object","additionalProperties":{"enum":["yes","no","unverified"]}},"status":{"$ref":"device-status.json"},"power_mode":{"$ref":"common.json#/$defs/powerMode"},"counts":{"type":"object","additionalProperties":false,"required":["announcements","packages","packages_public","packages_damaged"],"properties":{"announcements":{"type":"integer","minimum":0,"maximum":8},"packages":{"type":"integer","minimum":0,"maximum":32},"packages_public":{"type":"integer","minimum":0,"maximum":32},"packages_damaged":{"type":"integer","minimum":0,"maximum":32}}},"selftest":{"$ref":"selftest.json"}}},"error.json":{"type":"object","required":["schema","error"],"properties":{"schema":{"const":"liferaft.error/1"},"error":{"enum":["bad_request","bad_value","too_large","wrong_type","not_found","method","forbidden","not_signed_in","wrong_passphrase","wrong_code","too_many_tries","busy","conflict","storage","not_stored","full","not_available","bad_signature","wrong_board","old_version","damaged","changed","private_package","internal"]},"field":{"type":["string","null"],"maxLength":40},"retry_after":{"type":["integer","null"],"minimum":0,"maximum":3600}}},"event-log.json":{"type":"object","required":["schema","entries"],"properties":{"schema":{"const":"liferaft.event-log/1"},"entries":{"type":"array","maxItems":64,"items":{"type":"object","required":["seq","time","event"],"properties":{"seq":{"type":"integer","minimum":1},"time":{"$ref":"common.json#/$defs/unixTimeOrNull"},"event":{"enum":["started","setup_done","signed_in","sign_in_failed","signed_out","recovered","recovery_failed","passphrase_changed","recovery_code_changed","hotspot_changed","power_changed","notice_added","notice_changed","notice_removed","package_published","package_withdrawn","package_damaged","update_stored","update_refused","update_started","update_confirmed","update_returned","backup_made","backup_restored","owner_network_opened","owner_wifi_changed","board_changed","board_cleared","home_changed","package_deleted","package_received","safety_changed","safety_cleared","log_full"]}}}}}},"guest-access.json":{"type":"object","required":["schema","ssid","access","password","name_url","number_url"],"properties":{"schema":{"const":"liferaft.guest-access/1"},"ssid":{"$ref":"common.json#/$defs/wifiName"},"access":{"enum":["password","open"]},"password":{"type":["string","null"],"minLength":8,"maxLength":63},"name_url":{"const":"http://liferaft/"},"number_url":{"type":"string","pattern":"^http://(10|172|192)(\\.[0-9]{1,3}){3}/$"}}},"guide-document.json":{"type":"object","required":["schema","language","version","verified","guides"],"properties":{"schema":{"const":"liferaft.guide-document/1"},"language":{"$ref":"common.json#/$defs/language"},"version":{"$ref":"common.json#/$defs/version"},"verified":{"$ref":"common.json#/$defs/date"},"guides":{"type":"array","minItems":1,"maxItems":200,"items":{"type":"object","required":["id","section","title","summary","blocks","sources"],"properties":{"id":{"$ref":"common.json#/$defs/itemId"},"section":{"$ref":"common.json#/$defs/section"},"title":{"type":"string","minLength":1,"maxLength":80},"summary":{"type":"string","minLength":1,"maxLength":200},"keywords":{"type":"array","maxItems":20,"items":{"type":"string","minLength":1,"maxLength":40}},"blocks":{"type":"array","minItems":1,"maxItems":40,"items":{"anyOf":[{"type":"object","additionalProperties":false,"required":["type","text"],"properties":{"type":{"enum":["heading","text","warning","note"]},"text":{"type":"string","minLength":1,"maxLength":700}}},{"type":"object","additionalProperties":false,"required":["type","items"],"properties":{"type":{"enum":["steps","list"]},"items":{"type":"array","minItems":1,"maxItems":30,"items":{"type":"string","minLength":1,"maxLength":700}},"pictures":{"type":"object","propertyNames":{"type":"string","pattern":"^[0-9]{1,2}$"},"additionalProperties":{"type":"object","additionalProperties":false,"required":["id","alt"],"properties":{"id":{"type":"string","pattern":"^[a-z0-9-]{1,40}$"},"alt":{"type":"string","minLength":1,"maxLength":300}}}}}},{"type":"object","additionalProperties":false,"required":["type","items"],"properties":{"type":{"const":"checks"},"items":{"type":"array","minItems":1,"maxItems":30,"items":{"type":"object","additionalProperties":false,"required":["id","text"],"properties":{"id":{"$ref":"common.json#/$defs/itemId"},"text":{"type":"string","minLength":1,"maxLength":700}}}}}},{"type":"object","additionalProperties":false,"required":["type","columns","rows"],"properties":{"type":{"const":"table"},"columns":{"type":"array","minItems":2,"maxItems":5,"items":{"type":"string","minLength":1,"maxLength":60}},"rows":{"type":"array","minItems":1,"maxItems":60,"items":{"type":"array","minItems":2,"maxItems":5,"items":{"type":"string","maxLength":160}}}}}]}},"shortcut":{"type":"string","minLength":1,"maxLength":24},"verified":{"$ref":"common.json#/$defs/date"},"related":{"type":"array","maxItems":6,"items":{"$ref":"common.json#/$defs/itemId"}},"sources":{"type":"array","minItems":1,"maxItems":16,"items":{"$ref":"common.json#/$defs/source"}}}}}}},"power-profile.json":{"type":"object","additionalProperties":false,"required":["mode","conservation_on_minutes","conservation_period_minutes","standby_checkin_minutes","storage_checkin_hours"],"properties":{"mode":{"$ref":"common.json#/$defs/powerMode"},"conservation_on_minutes":{"type":"integer","minimum":5,"maximum":720},"conservation_period_minutes":{"type":"integer","minimum":10,"maximum":1440},"standby_checkin_minutes":{"type":"integer","minimum":5,"maximum":1440},"storage_checkin_hours":{"type":"integer","minimum":1,"maximum":168},"schedule_start_minute":{"type":"integer","minimum":0,"maximum":1439},"schedule_minutes":{"type":"integer","minimum":5,"maximum":1440},"maintenance_start_minute":{"type":"integer","minimum":0,"maximum":1439}}},"public-catalog.json":{"type":"object","required":["schema","product","firmware","boot","time","region","hotspot","content","announcements","board","safety","home","packages"],"properties":{"schema":{"const":"liferaft.public-catalog/1"},"product":{"const":"Life Raft Mini"},"firmware":{"$ref":"common.json#/$defs/version"},"boot":{"type":"string","pattern":"^[0-9a-f]{8}$"},"time":{"type":"object","required":["unix","quality"],"properties":{"unix":{"$ref":"common.json#/$defs/unixTimeOrNull"},"quality":{"enum":["set","estimated","unknown"]}}},"region":{"type":"object","required":["country","emergency_number"],"properties":{"country":{"type":["string","null"],"pattern":"^[A-Z]{2}$"},"emergency_number":{"type":["string","null"],"pattern":"^[0-9]{2,6}$"}}},"hotspot":{"type":"object","required":["password_required","session_minutes","schedule"],"properties":{"password_required":{"type":"boolean"},"session_minutes":{"type":"integer","minimum":0,"maximum":1440},"hours":{"type":"object","required":["start_minute","minutes"],"properties":{"start_minute":{"type":"integer","minimum":0,"maximum":1439},"minutes":{"type":"integer","minimum":5,"maximum":1440}}},"schedule":{"type":["object","null"],"required":["on_minutes","period_minutes"],"properties":{"on_minutes":{"type":"integer","minimum":1,"maximum":1440},"period_minutes":{"type":"integer","minimum":1,"maximum":1440}}}}},"content":{"type":"object","required":["core_version","core_verified","storage"],"properties":{"core_version":{"$ref":"common.json#/$defs/version"},"core_verified":{"$ref":"common.json#/$defs/date"},"storage":{"enum":["ok","none","error"]}}},"board":{"type":"object","required":["mode"],"properties":{"mode":{"enum":["off","read_only","on"]}}},"safety":{"type":"object","required":["on"],"properties":{"on":{"type":"boolean"}}},"home":{"$ref":"common.json#/$defs/homeSettings"},"announcements":{"type":"array","maxItems":8,"items":{"$ref":"announcement.json"}},"packages":{"type":"array","maxItems":32,"items":{"type":"object","required":["id","version","title","index","signed"],"properties":{"id":{"$ref":"common.json#/$defs/packageId"},"version":{"$ref":"common.json#/$defs/version"},"title":{"$ref":"common.json#/$defs/shortText"},"index":{"$ref":"common.json#/$defs/filePath"},"signed":{"type":"boolean"}}}}}},"recovery-code.json":{"type":"object","required":["schema","recovery_code"],"properties":{"schema":{"const":"liferaft.recovery-code/1"},"recovery_code":{"type":"string","pattern":"^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$"}}},"selftest.json":{"type":"object","required":["schema","at","passed","checks"],"properties":{"schema":{"const":"liferaft.selftest/1"},"at":{"$ref":"common.json#/$defs/unixTimeOrNull"},"passed":{"type":"boolean"},"checks":{"type":"array","minItems":1,"maxItems":20,"items":{"type":"object","required":["id","result"],"properties":{"id":{"enum":["builtin_files","settings","memory","random","time","hotspot","name_service","card","packages","update_slot","battery"]},"result":{"enum":["pass","fail","warn","none"]},"detail":{"type":"string","maxLength":80}}}}}},"session.json":{"type":"object","required":["schema","signed_in","token","idle_seconds"],"properties":{"schema":{"const":"liferaft.session/1"},"signed_in":{"type":"boolean"},"token":{"type":["string","null"],"pattern":"^[0-9a-f]{64}$"},"idle_seconds":{"type":"integer","minimum":0,"maximum":86400},"recovery_code":{"type":"string","pattern":"^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$"}}},"settings-backup.json":{"type":"object","additionalProperties":false,"required":["schema","firmware","created","kdf","rounds","salt","nonce","data"],"properties":{"schema":{"const":"liferaft.settings-backup/1"},"firmware":{"$ref":"common.json#/$defs/version"},"created":{"$ref":"common.json#/$defs/unixTimeOrNull"},"kdf":{"const":"pbkdf2-sha256"},"rounds":{"type":"integer","minimum":60000,"maximum":2000000},"salt":{"type":"string","pattern":"^[0-9a-f]{32}$"},"nonce":{"type":"string","pattern":"^[0-9a-f]{24}$"},"data":{"type":"string","pattern":"^[0-9a-f]+$","minLength":34,"maxLength":60000}}}};
function el(tag, attrs, children) {
var node = document.createElement(tag);
var value = null;
Object.keys(attrs || {}).forEach(function (name) {
var given = attrs[name];
if (given === null || given === undefined || given === false) { return; }
if (name === 'text') { node.textContent = given; }
else if (name === 'value') { value = given; }
else if (name === 'on') { Object.keys(given).forEach(function (type) { node.addEventListener(type, given[type]); }); }
else if (name === 'checked') { node.checked = true; }
else { node.setAttribute(name, given === true ? '' : String(given)); }
});
add(node, children);
if (value !== null) { node.value = value; }
return node;
}
function add(node, children) {
(Array.isArray(children) ? children : [children]).forEach(function (child) {
if (child === null || child === undefined || child === false) { return; }
node.appendChild(typeof child === 'object' ? child : document.createTextNode(String(child)));
});
return node;
}
function clear(node) {
while (node.firstChild) { node.removeChild(node.firstChild); }
return node;
}
function byId(id) { return document.getElementById(id); }
var ICONS = {
medical: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6V3Z',
water: 'M12 2.5C9 7.4 5.5 10.8 5.5 15a6.5 6.5 0 0 0 13 0c0-4.2-3.5-7.6-6.5-12.5Z',
food: 'M4 11h16a7 7 0 0 1-14 0H4Zm2 8h12M9 4v3m3-3v3m3-3v3',
shelter: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6h-5v6H4a1 1 0 0 1-1-1v-9.5Z',
power: 'M13 2 4.5 13.5h6.3L9.5 22 19.5 10.5h-6.3L13 2Z',
map: 'M3 6 9 3l6 3 6-3v15l-6 3-6-3-6 3V6ZM9 3v15M15 6v15',
radio: 'M7 8h10a2 2 0 0 1 2 2v9.5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2ZM16.5 2v6M9 11h6v4H9zM8.5 18h2M13.5 18h2',
guide: 'M14 2.5H6a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-11l-6-6ZM14 2.5v6h6M8 13h8M8 17h5.5',
checklist: 'M9 4H5.5A1.5 1.5 0 0 0 4 5.5v15A1.5 1.5 0 0 0 5.5 22h13a1.5 1.5 0 0 0 1.5-1.5v-15A1.5 1.5 0 0 0 18.5 4H15M9 2.5h6v3.5H9zM8 13.5l2.5 2.5L16 10.5',
calc: 'M6.5 2.5h11A2.5 2.5 0 0 1 20 5v14a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 19V5a2.5 2.5 0 0 1 2.5-2.5ZM8 6.5h8M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16.5h.01M12 16.5h.01M15.5 16.5h.01',
book: 'M2 4.5A2.5 2.5 0 0 1 4.5 2H12v18H4.5A2.5 2.5 0 0 0 2 20.5v-16ZM22 4.5A2.5 2.5 0 0 0 19.5 2H12v18h7.5a2.5 2.5 0 0 1 2.5.5v-16Z',
download: 'M12 3v11M7.5 9.5 12 14l4.5-4.5M4 17.5V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1.5',
game: 'M6.5 6.5h11a4 4 0 0 1 4 4v3a4 4 0 0 1-4 4h-11a4 4 0 0 1-4-4v-3a4 4 0 0 1 4-4ZM7.5 10v4M5.5 12h4M15 11h.01M17.5 13h.01',
bookmark: 'M6 3.5h12A1.5 1.5 0 0 1 19.5 5v16L12 16.5 4.5 21V5A1.5 1.5 0 0 1 6 3.5Z',
notice: 'M4 9.5v5h3l7 4.5V5L7 9.5H4ZM17.5 9a4 4 0 0 1 0 6',
phone: 'M6.5 3h3l1.5 5-2 1.5a12 12 0 0 0 5.5 5.5l1.5-2 5 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.5 5.2A2 2 0 0 1 6.5 3Z',
back: 'M14.5 5 7.5 12l7 7',
heart: 'M12 20.5 4.2 12.7a4.8 4.8 0 0 1 6.8-6.8l1 1 1-1a4.8 4.8 0 0 1 6.8 6.8L12 20.5Z',
flame: 'M12 2.5c1 4 5.5 5.8 5.5 11a5.5 5.5 0 0 1-11 0c0-2.2 1-3.7 2.2-5 .3 1.7 1 2.5 1.8 3 .2-3.5-.5-6 1.5-9Z',
drop: 'M12 3.5C9.5 7.5 7 10.5 7 14a5 5 0 0 0 10 0c0-3.5-2.5-6.5-5-10.5ZM3 21h18',
meet: 'M9 4.5a3 3 0 1 0 0 6a3 3 0 1 0 0-6ZM16.5 6a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5ZM3 19.5v-1.8A4.7 4.7 0 0 1 7.7 13h2.6a4.7 4.7 0 0 1 4.7 4.7v1.8M15.5 13.3a4.2 4.2 0 0 1 5.5 4v2.2',
chat: 'M4 4.5h16a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 4v-4H4A1.5 1.5 0 0 1 2.5 15V6A1.5 1.5 0 0 1 4 4.5ZM7 9h10M7 12.5h6'
};
function icon(name) {
var space = 'http://www.w3.org/2000/svg';
var svg = document.createElementNS(space, 'svg');
svg.setAttribute('viewBox', '0 0 24 24');
svg.setAttribute('class', 'icon');
svg.setAttribute('aria-hidden', 'true');
svg.setAttribute('focusable', 'false');
var path = document.createElementNS(space, 'path');
path.setAttribute('d', ICONS[name] || ICONS.guide);
svg.appendChild(path);
return svg;
}
var keep = {
get: function (key) {
try { var text = localStorage.getItem('lrm_' + key); return text === null ? null : JSON.parse(text); } catch (e) { return null; }
},
set: function (key, value) {
try { localStorage.setItem('lrm_' + key, JSON.stringify(value)); return true; } catch (e) { return false; }
},
remove: function (key) { try { localStorage.removeItem('lrm_' + key); } catch (e) { return; } }
};
var LANGUAGES = [{ id: 'en', name: 'English' }, { id: 'es', name: 'Español' }];
var language = 'en';
var languageListeners = [];
function hasLanguage(id) { return LANGUAGES.some(function (one) { return one.id === id; }); }
function t(key, values) {
var text = (TEXT[language] || {})[key];
if (text === undefined) { text = TEXT.en[key]; }
if (text === undefined) { return key; }
return text.replace(/\{([a-z_]+)\}/g, function (all, name) { return values && values[name] !== undefined ? values[name] : all; });
}
function t2(key, count) { return t(key + (count === 1 ? '.one' : '.many'), { n: formatNumber(count) }); }
function pick(text) { return text ? (text[language] || text.en || '') : ''; }
function pickLanguage(text) { return text && text[language] ? language : 'en'; }
function translatePage(root) {
document.documentElement.lang = language;
var scope = root || document;
Array.prototype.forEach.call(scope.querySelectorAll('[data-i18n]'), function (node) { node.textContent = t(node.getAttribute('data-i18n')); });
Array.prototype.forEach.call(scope.querySelectorAll('[data-i18n-label]'), function (node) { node.setAttribute('aria-label', t(node.getAttribute('data-i18n-label'))); });
Array.prototype.forEach.call(scope.querySelectorAll('[data-i18n-placeholder]'), function (node) { node.setAttribute('placeholder', t(node.getAttribute('data-i18n-placeholder'))); });
var title = document.documentElement.getAttribute('data-title');
if (title) { document.title = t(title) + ' · Life Raft Mini'; }
}
function setLanguage(id) {
if (!hasLanguage(id)) { return; }
language = id;
savePreference('lang', id);
translatePage();
languageListeners.forEach(function (listener) { listener(id); });
}
function nextLanguage() {
var at = LANGUAGES.map(function (one) { return one.id; }).indexOf(language);
return LANGUAGES[(at + 1) % LANGUAGES.length];
}
var preferences = { theme: 'auto', text: 'normal', contrast: 'auto', lang: null };
function media(query) {
return window.matchMedia ? window.matchMedia(query) : { matches: false };
}
var darkQuery = media('(prefers-color-scheme: dark)');
var contrastQuery = media('(prefers-contrast: more)');
function applyPreferences() {
var root = document.documentElement;
var dark = preferences.theme === 'dark' || (preferences.theme === 'auto' && darkQuery.matches);
var high = preferences.contrast === 'high' || (preferences.contrast === 'auto' && contrastQuery.matches);
root.setAttribute('data-scheme', dark ? 'dark' : 'light');
root.setAttribute('data-contrast', high ? 'high' : 'normal');
root.setAttribute('data-text', preferences.text === 'large' ? 'large' : 'normal');
}
function savePreference(name, value) {
preferences[name] = value;
keep.set('prefs', preferences);
applyPreferences();
}
function loadPreferences() {
var saved = keep.get('prefs') || {};
if (['auto', 'light', 'dark'].indexOf(saved.theme) !== -1) { preferences.theme = saved.theme; }
if (['normal', 'large'].indexOf(saved.text) !== -1) { preferences.text = saved.text; }
if (['auto', 'normal', 'high'].indexOf(saved.contrast) !== -1) { preferences.contrast = saved.contrast; }
var wanted = hasLanguage(saved.lang) ? saved.lang : null;
if (!wanted) {
(navigator.languages || [navigator.language || 'en']).some(function (one) {
var short = String(one).slice(0, 2).toLowerCase();
if (hasLanguage(short)) { wanted = short; }
return Boolean(wanted);
});
}
preferences.lang = wanted;
language = wanted || 'en';
applyPreferences();
[darkQuery, contrastQuery].forEach(function (query) {
if (query.addEventListener) { query.addEventListener('change', applyPreferences); } else if (query.addListener) { query.addListener(applyPreferences); }
});
}
function setUpDisplayControls() {
var toggle = byId('display-toggle');
var panel = byId('display-panel');
var languageButton = byId('lang-toggle');
function show() {
var next = nextLanguage();
languageButton.textContent = next.name;
languageButton.lang = next.id;
Array.prototype.forEach.call(panel.querySelectorAll('[data-pref]'), function (button) {
var parts = button.getAttribute('data-pref').split('=');
var high = document.documentElement.getAttribute('data-contrast') === 'high';
var on = parts[0] === 'contrast' ? high : parts[0] === 'text' ? preferences.text === 'large' : preferences[parts[0]] === parts[1];
button.setAttribute('aria-pressed', on ? 'true' : 'false');
});
}
toggle.addEventListener('click', function () {
panel.hidden = !panel.hidden;
toggle.setAttribute('aria-expanded', panel.hidden ? 'false' : 'true');
});
panel.addEventListener('keydown', function (event) {
if (event.key === 'Escape') { panel.hidden = true; toggle.setAttribute('aria-expanded', 'false'); toggle.focus(); }
});
panel.addEventListener('click', function (event) {
var button = event.target.closest('[data-pref]');
if (!button) { return; }
var parts = button.getAttribute('data-pref').split('=');
var on = button.getAttribute('aria-pressed') === 'true';
if (parts[0] === 'contrast') { savePreference('contrast', on ? 'normal' : 'high'); }
else if (parts[0] === 'text') { savePreference('text', on ? 'normal' : 'large'); }
else { savePreference(parts[0], parts[1]); }
show();
});
languageButton.addEventListener('click', function () { setLanguage(nextLanguage().id); show(); });
show();
}
function formatNumber(value, digits) {
var places = digits === undefined ? 0 : digits;
try { return Number(value).toLocaleString(language, { maximumFractionDigits: places }); } catch (e) { return String(Math.round(value * 10) / 10); }
}
function formatTime(unix) {
try { return new Date(unix * 1000).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }); } catch (e) { return new Date(unix * 1000).toString().slice(0, 21); }
}
function formatDay(day) {
var parts = day.split('-').map(Number);
try { return new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString(language, { dateStyle: 'medium' }); } catch (e) { return day; }
}
function formatBytes(bytes) {
if (bytes < 1000) { return formatNumber(bytes) + ' B'; }
if (bytes < 1000000) { return formatNumber(bytes / 1000) + ' KB'; }
if (bytes < 1000000000) { return formatNumber(bytes / 1000000, 1) + ' MB'; }
return formatNumber(bytes / 1000000000, 1) + ' GB';
}
function formatMinutes(minutes) {
if (minutes >= 60 && minutes % 60 === 0) { return t2('hours', minutes / 60); }
if (minutes > 60) { return t2('hours', Math.floor(minutes / 60)) + ' ' + t2('minutes', minutes % 60); }
return t2('minutes', minutes);
}
function twoDigits(n) { return (n < 10 ? '0' : '') + n; }
function clockOfMinute(minute) { var m = (minute - new Date().getTimezoneOffset() + 2880) % 1440; return twoDigits(Math.floor(m / 60)) + ':' + twoDigits(m % 60); }
function minuteOfClock(text) { var parts = /^([0-9]{1,2}):([0-9]{2})/.exec(text); if (!parts || Number(parts[1]) > 23 || Number(parts[2]) > 59) { return null; } return (Number(parts[1]) * 60 + Number(parts[2]) + new Date().getTimezoneOffset() + 2880) % 1440; }
function saveFile(name, text, type) {
var address = URL.createObjectURL(new Blob([text], { type: type || 'application/json' }));
var link = el('a', { href: address, download: name, hidden: true });
document.body.appendChild(link);
link.click();
setTimeout(function () { URL.revokeObjectURL(address); link.remove(); }, 2000);
}
var checker = LRSchema.create(SCHEMAS);
function Problem(kind, status, body) {
this.kind = kind;
this.status = status || 0;
this.code = body && body.error ? body.error : null;
this.field = body && body.field ? body.field : null;
this.retryAfter = body && typeof body.retry_after === 'number' ? body.retry_after : null;
}
function call(method, path, options) {
var settings = options || {};
var controller = window.AbortController ? new AbortController() : null;
var timedOut = false;
var timer = setTimeout(function () { timedOut = true; if (controller) { controller.abort(); } }, settings.timeout || 10000);
if (settings.signal && controller) { settings.signal.addEventListener('abort', function () { controller.abort(); }); }
var headers = { Accept: 'application/json' };
if (method !== 'GET') { headers['X-Life-Raft'] = '1'; }
if (settings.body !== undefined) { headers['Content-Type'] = 'application/json'; }
Object.keys(settings.headers || {}).forEach(function (name) { headers[name] = settings.headers[name]; });
return fetch(path, {
method: method, headers: headers, cache: settings.cache || 'no-store', credentials: 'same-origin', redirect: 'error',
body: settings.body === undefined ? undefined : JSON.stringify(settings.body), signal: controller ? controller.signal : undefined
}).then(function (response) {
return response.text().then(function (text) { clearTimeout(timer); return readAnswer(response.status, text, settings.answer); });
}, function () {
clearTimeout(timer);
throw new Problem(timedOut ? 'timeout' : settings.signal && settings.signal.aborted ? 'stopped' : 'offline');
}).then(null, function (error) {
clearTimeout(timer);
throw error instanceof Problem ? error : new Problem(timedOut ? 'timeout' : settings.signal && settings.signal.aborted ? 'stopped' : 'offline');
});
}
function readAnswer(status, text, schema) {
var data;
try { data = JSON.parse(text); } catch (e) { throw new Problem('invalid', status); }
if (status < 200 || status > 299) {
if (checker.isValid('error.json', data)) { throw new Problem('refused', status, data); }
throw new Problem('invalid', status);
}
if (!checker.isValid(schema, data)) { throw new Problem('invalid', status); }
return data;
}
function explain(problem) {
if (!(problem instanceof Problem)) { return t('problem.internal'); }
if (problem.kind !== 'refused') { return t('problem.' + (problem.kind === 'stopped' ? 'offline' : problem.kind)); }
var known = TEXT.en['error.' + problem.code] !== undefined;
var text = known ? t('error.' + problem.code) : t('problem.internal');
if (problem.retryAfter) { text += ' ' + t('problem.wait', { time: problem.retryAfter < 60 ? t2('seconds', problem.retryAfter) : t2('minutes', Math.ceil(problem.retryAfter / 60)) }); }
return text;
}
function field(options) {
var attrs = { id: options.id, 'data-field': options.name || options.id, 'aria-describedby': (options.hint ? options.id + '-hint ' : '') + options.id + '-problem' };
Object.keys(options.attrs || {}).forEach(function (key) { attrs[key] = options.attrs[key]; });
var input;
if (options.choices) {
input = el('select', attrs, options.choices.map(function (choice) { return el('option', { value: choice[0], text: choice[1] }); }));
input.value = String(options.value);
} else {
attrs.type = options.type || 'text';
if (options.type === 'textarea') { delete attrs.type; }
attrs.value = options.value === undefined || options.value === null ? '' : options.value;
input = el(options.type === 'textarea' ? 'textarea' : 'input', attrs);
}
var secret = options.type === 'password';
return el('div', { 'class': 'field' }, [
el('label', { 'for': options.id, text: options.label }),
secret ? el('div', { 'class': 'secret-box' }, [input, showButton(input)]) : input,
options.hint ? el('small', { 'class': 'hint', id: options.id + '-hint', text: options.hint }) : null,
el('small', { 'class': 'problem', id: options.id + '-problem', hidden: true })
]);
}
function showButton(input) {
return el('button', {
type: 'button', 'class': 'btn quiet', 'aria-pressed': 'false', text: t('secret.show'), on: {
click: function (event) {
var show = input.type === 'password';
input.type = show ? 'text' : 'password';
event.currentTarget.textContent = t(show ? 'secret.hide' : 'secret.show');
event.currentTarget.setAttribute('aria-pressed', show ? 'true' : 'false');
}
}
});
}
function choiceCards(name, legend, choices, value) {
return el('fieldset', { 'class': 'choices', 'data-field': name }, [el('legend', { text: legend })].concat(choices.map(function (choice) {
return el('label', { 'class': 'choice' }, [
el('input', { type: 'radio', name: name, value: choice[0], checked: choice[0] === value }),
el('span', {}, [el('strong', { text: choice[1] }), choice[2] ? el('span', { 'class': 'hint', text: choice[2] }) : null])
]);
})));
}
function chosen(root, name) { var input = root.querySelector('input[name="' + name + '"]:checked'); return input ? input.value : null; }
function clearProblems(root) {
Array.prototype.forEach.call(root.querySelectorAll('.problem'), function (one) { one.hidden = true; one.textContent = ''; });
Array.prototype.forEach.call(root.querySelectorAll('[aria-invalid]'), function (one) { one.removeAttribute('aria-invalid'); });
}
function fieldProblem(root, name, text) {
var input = root.querySelector('[data-field="' + name + '"]');
if (!input) { return false; }
input.setAttribute('aria-invalid', 'true');
var note = byId(input.id + '-problem');
if (note) { note.textContent = text; note.hidden = false; }
if (input.focus) { input.focus(); }
return false;
}
function showProblem(root, problem, place) {
var text = explain(problem);
if (problem instanceof Problem && problem.field && root.querySelector('[data-field="' + problem.field + '"]')) { fieldProblem(root, problem.field, t('error.bad_value')); }
say(place, text, 'bad');
}
function say(place, text, kind) {
if (!place) { return; }
clear(place);
place.className = 'message ' + (kind || '');
place.setAttribute('role', kind === 'bad' ? 'alert' : 'status');
place.textContent = text || '';
place.hidden = !text;
}
function byteLength(text) { return unescape(encodeURIComponent(text)).length; }
function passphraseProblem(text) {
if (text.length < 12) { return t('check.passphrase.short'); }
if (text.length > 128) { return t('check.passphrase.long'); }
var letters = {};
text.split('').forEach(function (letter) { letters[letter] = 1; });
return Object.keys(letters).length < 5 ? t('check.passphrase.simple') : null;
}
function wifiNameProblem(text) { return !text ? t('check.name.empty') : byteLength(text) > 32 ? t('check.name.long') : null; }
function wifiPasswordProblem(text) { return /^[ -~]{8,63}$/.test(text) ? null : t('check.wifi_password'); }
function secretValue(text, id) { return el('code', { 'class': 'secret', id: id, tabindex: '0', text: text }); }
var ONE_NUMBER = { 911: 'US CA MX PH', 112: 'AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IN IT LT LU LV MT NL PL PT RO SE SI SK', 999: 'GB', '000': 'AU', 111: 'NZ' };
var COUNTRY_CODES = ('AD AE AF AG AI AL AM AO AR AS AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CU CV CW CY CZ ' +
'DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP ' +
'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NU NZ ' +
'OM PA PE PF PG PH PK PL PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ ' +
'UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW').split(' ');
var COUNTRIES = COUNTRY_CODES.map(function (code) {
return [code, Object.keys(ONE_NUMBER).filter(function (number) { return ONE_NUMBER[number].split(' ').indexOf(code) !== -1; })[0] || ''];
});
function countryName(code) {
try { return new Intl.DisplayNames([language], { type: 'region' }).of(code); } catch (e) { return code; }
}
function byCountryName(a, b) { return a[1].localeCompare(b[1], language); }
function regionFields(region, prefix) {
var listed = COUNTRIES.map(function (one) { return one[0]; });
var value = region.country && listed.indexOf(region.country) !== -1 ? region.country : region.emergency_number ? 'other' : 'none';
var fields = el('div', { 'class': 'fields' }, [
field({ id: prefix + '-country', name: 'country', label: t('region.country'), value: value, choices: [['none', t('region.none')]].concat(COUNTRIES.map(function (one) { return [one[0], countryName(one[0])]; }).sort(byCountryName), [['other', t('region.other')]]) }),
field({ id: prefix + '-number', name: 'emergency_number', label: t('region.number'), value: region.emergency_number, hint: t('region.number.hint'), attrs: { inputmode: 'numeric', maxlength: '6', autocomplete: 'off' } })
]);
fields.querySelector('select').addEventListener('change', function (event) {
var found = COUNTRIES.filter(function (one) { return one[0] === event.target.value; })[0];
fields.querySelector('input').value = found ? found[1] : '';
});
return fields;
}
function readRegion(root, prefix) {
var country = byId(prefix + '-country').value;
var number = byId(prefix + '-number').value.trim();
if (country === 'none' && !number) { return { country: null, emergency_number: null }; }
if (!/^[0-9]{2,6}$/.test(number)) { fieldProblem(root, 'emergency_number', t('check.number')); return null; }
return { country: /^[A-Z]{2}$/.test(country) ? country : null, emergency_number: number };
}
function codePicture(text, label) {
var code = LRQr.encode(text, { level: 'M' });
var side = code.size + 8;
var space = 'http://www.w3.org/2000/svg';
var svg = document.createElementNS(space, 'svg');
svg.setAttribute('viewBox', '0 0 ' + side + ' ' + side);
svg.setAttribute('class', 'code');
svg.setAttribute('role', 'img');
svg.setAttribute('aria-label', label);
svg.setAttribute('shape-rendering', 'crispEdges');
[['#FFFFFF', 'M0 0h' + side + 'v' + side + 'H0z'], ['#000000', LRQr.path(code, 4)]].forEach(function (part) {
var path = document.createElementNS(space, 'path');
path.setAttribute('fill', part[0]);
path.setAttribute('d', part[1]);
svg.appendChild(path);
});
return svg;
}
function guestCard(access) {
var open = access.access === 'open';
return el('div', { 'class': 'guest-card', 'data-testid': 'guest-card' }, [
el('img', { src: 'assets/mini-print.svg', alt: 'Life Raft Mini', width: '218', height: '44' }),
el('div', { 'class': 'codes' }, [
el('figure', {}, [codePicture(LRQr.wifi({ access: access.access, ssid: access.ssid, password: access.password }), t('card.join')), el('figcaption', { text: '1. ' + t('card.join') })]),
el('figure', {}, [codePicture('http://192.168.219.1/', t('card.open')), el('figcaption', { text: '2. ' + t('card.open') })])
]),
el('dl', { 'class': 'facts' }, [
el('dt', { text: 'Wi-Fi' }), el('dd', { text: access.ssid }),
el('dt', { text: t('card.password') }), el('dd', { text: open ? t('card.none') : access.password }),
el('dt', { text: t('card.address') }), el('dd', { text: 'http://liferaft/  http://192.168.219.1/' })
]),
el('p', { text: t('card.text') }),
el('p', { 'class': 'hint', text: 'Created by Robel' })
]);
}
function printGuestCard() { document.body.classList.add('print-card'); window.print(); setTimeout(function () { document.body.classList.remove('print-card'); }, 500); }
function askFirst(place, text, yes, action) {
add(clear(place), el('div', { 'class': 'callout caution', role: 'alertdialog', 'aria-label': text }, [
el('p', { text: text }),
el('p', { 'class': 'row' }, [
el('button', { type: 'button', 'class': 'btn danger', 'data-testid': 'confirm-yes', text: yes, on: { click: function () { clear(place); action(); } } }),
el('button', { type: 'button', 'class': 'btn quiet', 'data-testid': 'confirm-no', text: t('cancel'), on: { click: function () { clear(place); } } })
])
]));
place.querySelector('[data-testid="confirm-no"]').focus();
}
function waitForMini(seconds, answered, gaveUp) {
var end = Date.now() + seconds * 1000;
function ask() {
call('GET', '/api/v1/public/bootstrap', { answer: 'public-catalog.json', timeout: 4000 }).then(answered, function () {
if (Date.now() < end) { setTimeout(ask, 3000); } else { gaveUp(); }
});
}
setTimeout(ask, 3000);
}
function sessionChoices(current) {
var list = [30, 60, 120, 240, 480, 1440, 0];
if (list.indexOf(current) === -1) { list.unshift(current); }
return list.map(function (minutes) { return [String(minutes), sessionText(minutes)]; });
}
function sessionText(minutes) { return minutes ? formatMinutes(minutes) : t('hotspot.session.none'); }
function guestChoices() { return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(function (n) { return [String(n), String(n)]; }); }
function orderNotices(list) {
function rank(notice) { return notice.level === 'urgent' ? 0 : notice.pinned ? 1 : notice.level === 'important' ? 2 : 3; }
return list.slice().sort(function (a, b) { return rank(a) - rank(b) || (b.starts || b.posted || 0) - (a.starts || a.posted || 0); });
}
function noticeCard(notice, short) {
var meta = [];
var from = notice.starts || notice.posted;
if (notice.source) { meta.push(t('notice.from', { name: pick(notice.source) })); }
if (from) { meta.push(t('notice.posted', { time: formatTime(from) })); }
if (notice.expires && !short) { meta.push(t('notice.until', { time: formatTime(notice.expires) })); }
var kind = t('notice.' + notice.level) + (notice.category ? ' · ' + t('board.category.' + notice.category) : '');
return el('article', { 'class': 'notice ' + notice.level + (short ? ' short' : ''), 'data-notice': notice.id }, [
el('p', { 'class': 'notice-kind', text: kind }),
el(short ? 'h2' : 'h3', { text: pick(notice.title), lang: pickLanguage(notice.title) }),
el('p', { 'class': 'notice-text', text: pick(notice.message), lang: pickLanguage(notice.message) }),
meta.length ? el('p', { 'class': 'hint', text: meta.join(' · ') }) : null,
short ? el('a', { href: '#view=notices', text: t('notice.read') }) : null
]);
}
function facts(rows) {
var list = el('dl', { 'class': 'facts' });
rows.forEach(function (row) { if (row) { add(list, [el('dt', { text: row[0] }), el('dd', { text: row[1] })]); } });
return list;
}
function card(title, parts, id) { return el('section', { 'class': 'card', id: id }, [title ? el('h2', { text: title }) : null].concat(parts)); }
function undo() { return el('button', { type: 'button', 'class': 'btn quiet', 'data-undo': true, text: t('undo'), on: { click: function () { showTab(owner.tab, true); } } }); }
function savedText() { return t('saved'); }
function reading(one, unit) {
if (one.value === null || one.quality === 'UNAVAILABLE') { return t('quality.UNAVAILABLE'); }
return formatNumber(one.value, 2) + ' ' + unit + ' (' + t('quality.' + one.quality) + ')';
}
function clockText(time) { return time.unix === null ? t('time.unknown') : formatTime(time.unix) + (time.quality === 'estimated' ? ' (' + t('quality.ESTIMATED') + ')' : ''); }
function press(place, work, good) {
say(place, t('working'), 'busy');
return work.then(function (data) { if (good) { say(place, good, 'good'); } return data; }, function (problem) { say(place, explain(problem), 'bad'); throw problem; });
}
function quietly() { return; }
var PANELS = {
overview: function () {
var state = owner.state;
var place = el('p', { 'class': 'message', hidden: true });
var ask = el('div', {});
function end(path, title, parts) { return function () { press(place, send('POST', path, undefined, 'accepted.json')).then(function (result) { goodbye(result, title, parts()); }, quietly); }; }
var waiting = [state.board.waiting ? t2('messages.waiting', state.board.waiting) : null, state.board.reported ? t2('messages.reported', state.board.reported) : null].filter(Boolean);
return [
state.safety.help ? el('p', { 'class': 'callout warning' }, el('a', { href: '#messages', text: t2('safety.need_help', state.safety.help) })) : null,
waiting.length ? el('p', { 'class': 'callout caution' }, el('a', { href: '#messages', text: waiting.join(' · ') })) : null,
card(null, [facts([
[t('fact.mini'), state.device.label], [t('fact.version'), state.device.firmware], [t('hotspot.name'), state.hotspot.ssid + ' (' + t('access.' + state.hotspot.access) + ')'],
[t('power.mode'), t('mode.' + state.power.mode)], [t('fact.battery'), reading(state.status.power.battery_percent, '%')], [t('fact.card'), t('storage.' + state.status.storage.state)],
[t('fact.time'), clockText(state.status.time)], [t('region.number'), state.region.emergency_number || t('region.unset')],
[t('tab.notices'), formatNumber(state.announcements.length)], [t('fact.packages'), formatNumber(state.content.packages.filter(function (one) { return one.state === 'public'; }).length) + ' / ' + formatNumber(state.content.packages.length)]
])]),
card(t('guest_mode.title'), [
el('p', { text: t('guest_mode.text', { time: formatMinutes(Math.max(1, Math.round(state.owner_network.closes_in_seconds / 60))) }) }),
el('p', { 'class': 'row' }, [
el('button', { type: 'button', 'class': 'btn', id: 'start-guests', text: t('guest_mode.start'), on: { click: function () { askFirst(ask, t('guest_mode.ask'), t('guest_mode.start'), end('guest-mode', t('guest_mode.title'), function () { return [el('p', { text: t('guest_mode.started') })]; })); } } }),
el('button', { type: 'button', 'class': 'btn quiet', id: 'restart', text: t('restart'), on: { click: function () { askFirst(ask, t('restart.ask'), t('restart'), end('restart', t('restart'), function () { return []; })); } } }),
el('a', { 'class': 'btn quiet', href: CONFIG.pages.guest, text: t('guest_page') })
]), ask, place
]),
cardForGuests()
];
},
hotspot: function () {
var state = owner.state;
var password = field({ id: 'hotspot-password', name: 'password', label: t('hotspot.password.new'), hint: t('hotspot.password.keep'), attrs: { autocomplete: 'off', maxlength: '63' } });
var access = choiceCards('access', t('hotspot.access'), [['password', t('access.password'), t('access.password.about')], ['open', t('access.open'), t('access.open.about')]], state.hotspot.access);
function toggle() { password.hidden = chosen(access, 'access') === 'open'; }
access.addEventListener('change', toggle);
toggle();
var power = state.power;
return [
card(t('hotspot.title'), [sendForm('hotspot-form', [
field({ id: 'hotspot-ssid', name: 'ssid', label: t('hotspot.name'), value: state.hotspot.ssid, hint: t('hotspot.name.hint'), attrs: { autocomplete: 'off', maxlength: '32' } }), access, password,
el('div', { 'class': 'fields' }, [
field({ id: 'hotspot-session', name: 'session_minutes', label: t('hotspot.session'), value: state.hotspot.session_minutes, choices: sessionChoices(state.hotspot.session_minutes) }),
field({ id: 'hotspot-guests', name: 'max_guests', label: t('hotspot.guests'), value: state.hotspot.max_guests, choices: guestChoices() }),
field({ id: 'hotspot-channel', name: 'channel', label: t('hotspot.channel'), value: state.hotspot.channel, choices: [['1', '1'], ['6', '6'], ['11', '11']] })
])
], t('save'), function (form) {
var wish = { ssid: byId('hotspot-ssid').value.trim(), access: chosen(form, 'access'), session_minutes: Number(byId('hotspot-session').value), max_guests: Number(byId('hotspot-guests').value), channel: Number(byId('hotspot-channel').value) };
var problem = wifiNameProblem(wish.ssid);
if (problem) { return fieldProblem(form, 'ssid', problem) || null; }
var typed = byId('hotspot-password').value;
if (wish.access === 'password' && typed) {
problem = wifiPasswordProblem(typed);
if (problem) { return fieldProblem(form, 'password', problem) || null; }
wish.password = typed;
}
return send('PUT', 'hotspot', wish).then(function () { byId('hotspot-password').value = ''; return t('saved.hotspot'); });
}, undo())]),
card(t('region.title'), [el('p', { text: t('setup.place.text') }), sendForm('region-form', [regionFields(state.region, 'admin')], t('save'), function (form) {
var region = readRegion(form, 'admin');
return region ? send('PUT', 'region', region).then(savedText) : null;
}, undo())]),
card(t('power.title'), [sendForm('power-form', [
choiceCards('power', t('power.mode'), ['EMERGENCY', 'BALANCED', 'CONSERVATION', 'SCHEDULED', 'TRAVEL', 'STANDBY', 'STORAGE', 'DOCKED', 'CRITICAL'].map(function (mode) { return [mode, t('mode.' + mode), t('mode.' + mode + '.about')]; }), power.mode),
el('div', { 'class': 'fields' }, [
field({ id: 'power-on', name: 'conservation_on_minutes', label: t('power.on'), type: 'number', value: power.conservation_on_minutes, attrs: { min: '5', max: '720', inputmode: 'numeric' } }),
field({ id: 'power-period', name: 'conservation_period_minutes', label: t('power.period'), type: 'number', value: power.conservation_period_minutes, attrs: { min: '10', max: '1440', inputmode: 'numeric' } }),
field({ id: 'power-from', name: 'schedule_start_minute', label: t('power.from'), type: 'time', value: clockOfMinute(power.schedule_start_minute) }),
field({ id: 'power-to', name: 'schedule_minutes', label: t('power.to'), type: 'time', value: clockOfMinute(power.schedule_start_minute + power.schedule_minutes) }),
field({ id: 'power-maintenance', name: 'maintenance_start_minute', label: t('power.maintenance'), hint: t('power.maintenance.hint'), type: 'time', value: power.maintenance_start_minute === undefined ? '' : clockOfMinute(power.maintenance_start_minute) })
]),
el('p', { 'class': 'hint', text: t('power.sleep') }), el('p', { 'class': 'hint', text: t('power.clock') })
], t('save'), function (form) {
var on = Number(byId('power-on').value);
var period = Number(byId('power-period').value);
if (!(on >= 5 && on <= 720 && on % 1 === 0)) { return fieldProblem(form, 'conservation_on_minutes', t('check.power_on')) || null; }
if (!(period > on && period >= 10 && period <= 1440 && period % 1 === 0)) { return fieldProblem(form, 'conservation_period_minutes', t('check.power_period')) || null; }
var from = minuteOfClock(byId('power-from').value);
var to = minuteOfClock(byId('power-to').value);
var length = from === null || to === null ? null : (to - from + 1440) % 1440 || 1440;
if (from === null) { return fieldProblem(form, 'schedule_start_minute', t('check.time')) || null; }
if (length === null || length < 5) { return fieldProblem(form, 'schedule_minutes', t('check.time')) || null; }
var wish = { mode: chosen(form, 'power'), conservation_on_minutes: on, conservation_period_minutes: period, standby_checkin_minutes: power.standby_checkin_minutes, storage_checkin_hours: power.storage_checkin_hours, schedule_start_minute: from, schedule_minutes: length };
var open = byId('power-maintenance').value;
if (open) { wish.maintenance_start_minute = minuteOfClock(open); if (wish.maintenance_start_minute === null) { return fieldProblem(form, 'maintenance_start_minute', t('check.time')) || null; } }
return send('PUT', 'power', wish).then(savedText);
}, undo())])
];
},
notices: function () { return [el('div', { id: 'notice-editor' }, noticeForm(null)), el('div', { id: 'notice-list' }, noticeList())]; },
update: function () {
var state = owner.state;
var bar = el('progress', { max: '100', value: 0, hidden: true, 'aria-label': t('update.progress') });
var parts = [card(t('update.now'), [facts([[t('fact.version'), state.device.firmware], [t('fact.board'), state.device.board]]), el('p', { text: t('update.text') })])];
parts.push(card(t('update.file'), [sendForm('update-form', [
el('div', { 'class': 'field' }, [el('label', { 'for': 'update-file', text: t('update.choose') }), el('input', { id: 'update-file', 'data-field': 'file', type: 'file', accept: '.bin' }), el('small', { 'class': 'problem', id: 'update-file-problem', hidden: true })]), bar
], t('update.send'), function (form) {
var file = new File(['Invalid training sample'], 'practice-update.bin');
if (!file) { return fieldProblem(form, 'file', t('check.file')) || null; }
bar.hidden = false;
return sendFirmware(file, function (percent) { bar.value = percent; }).then(function () { showTab('update', true); }, function (problem) { bar.hidden = true; throw problem; });
})]));
if (state.update.state === 'ready') {
parts.push(card(t('update.ready', { version: state.update.version }), [el('p', { text: t('update.ready.text') }), sendForm('activate-form', [passphraseField('activate-pass')], t('update.start'), function () {
return send('POST', 'firmware/activate', { version: state.update.version, passphrase: byId('activate-pass').value }, 'accepted.json').then(function (result) { goodbye(result, t('update.start'), [el('p', { text: t('update.started') })]); });
})], 'update-ready'));
}
return parts;
},
security: function () {
var state = owner.state;
var codePlace = el('div', { id: 'code-place' });
var ask = el('div', {});
return [
card(t('passphrase.change'), [sendForm('passphrase-form', [
passphraseField('old-pass'),
field({ id: 'new-pass', name: 'new_passphrase', label: t('passphrase.new'), type: 'password', hint: t('passphrase.hint'), attrs: { autocomplete: 'new-password', maxlength: '128' } }),
field({ id: 'new-pass2', label: t('passphrase.repeat'), type: 'password', attrs: { autocomplete: 'new-password', maxlength: '128' } })
], t('save'), function (form) {
var wish = byId('new-pass').value;
var problem = passphraseProblem(wish);
if (problem) { return fieldProblem(form, 'new_passphrase', problem) || null; }
if (wish !== byId('new-pass2').value) { return fieldProblem(form, 'new-pass2', t('check.repeat')) || null; }
return send('PUT', 'passphrase', { passphrase: byId('old-pass').value, new_passphrase: wish }).then(function () { form.reset(); return t('passphrase.changed'); });
})]),
card(t('ownerwifi.new'), [el('p', { text: t('ownerwifi.new.text') }), sendForm('owner-wifi-form', [passphraseField('owner-wifi-pass')], t('ownerwifi.new'), function (form) {
return send('POST', 'owner-wifi', { passphrase: byId('owner-wifi-pass').value }, 'accepted.json').then(function (result) {
form.reset();
goodbye(result, t('ownerwifi.done'), [el('p', { text: t('ownerwifi.next') }), facts([['Wi-Fi', result.next_owner_network.ssid]]), secretValue(result.next_owner_network.password, 'new-owner-key'), el('p', { 'class': 'hint', text: t('ownerwifi.lost') })]);
return '';
});
})]),
card(t('recovery.new'), [el('p', { text: t('recovery.new.text') }), sendForm('code-form', [passphraseField('code-pass')], t('recovery.new'), function (form) {
return send('POST', 'recovery-code', { passphrase: byId('code-pass').value }, 'recovery-code.json').then(function (result) { form.reset(); add(clear(codePlace), [el('p', { text: t('recovery.text') }), secretValue(result.recovery_code, 'new-recovery-code')]); return t('recovery.old_ended'); });
}), codePlace]),
card(t('backup.title'), [el('p', { text: t('backup.text') }), sendForm('backup-form', [passphraseField('backup-pass')], t('backup.save'), function (form) {
return send('POST', 'backup', { passphrase: byId('backup-pass').value }, 'settings-backup.json').then(function (backup) { form.reset(); localStorage.setItem('practice-backup', JSON.stringify(backup)); return document.documentElement.lang==='es'?'Copia de práctica guardada solo en esta demo.':'Practice copy saved only in this demo.'; });
})]),
card(t('restore.title'), [el('p', { text: t('restore.text') }), sendForm('restore-form', [
el('div', { 'class': 'field' }, [el('label', { 'for': 'restore-file', text: t('restore.choose') }), el('input', { id: 'restore-file', 'data-field': 'backup', type: 'file', accept: '.json' }), el('small', { 'class': 'problem', id: 'restore-file-problem', hidden: true })]),
field({ id: 'restore-pass', name: 'passphrase', label: t('restore.passphrase'), type: 'password', attrs: { autocomplete: 'off', maxlength: '128' } })
], t('restore.button'), function (form) {
var textCopy = localStorage.getItem('practice-backup'); var file = textCopy ? new Blob([textCopy]) : null;
if (!file || file.size > 65000) { return fieldProblem(form, 'backup', t('check.backup')) || null; }
return file.text().then(function (text) {
var backup = null;
try { backup = JSON.parse(text); } catch (e) { backup = null; }
if (!checker.isValid('settings-backup.json', backup)) { fieldProblem(form, 'backup', t('check.backup')); throw new Problem('refused', 400, { error: 'bad_value' }); }
return send('POST', 'restore', { passphrase: byId('restore-pass').value, backup: backup });
}).then(function () { form.reset(); return t('restore.done'); });
})]),
card(t('setupfile.title'), [el('p', { text: t('setupfile.text') }), el('button', { type: 'button', 'class': 'btn quiet', id: 'save-setup-file', text: t('setupfile.save'), on: { click: function () {
saveFile('liferaft-mini.yaml', LRSetupConfig.fromState(state), 'text/yaml');
} } })]),
el('section', { 'class': 'card danger-card' }, [el('h2', { text: t('reset.title') }), el('p', { text: t('reset.text') }), sendForm('reset-form', [
field({ id: 'reset-word', name: 'confirm', label: t('reset.word'), attrs: { autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: '10' } }), passphraseField('reset-pass')
], t('reset.button'), function (form) {
if (byId('reset-word').value !== 'ERASE') { return fieldProblem(form, 'confirm', t('check.erase')) || null; }
var typed = byId('reset-pass').value;
askFirst(ask, t('reset.ask'), t('reset.button'), function () {
send('POST', 'reset', { confirm: 'ERASE', passphrase: typed }, 'accepted.json').then(function (result) {
goodbye(result, t('reset.done'), [el('p', { text: t('reset.next') }), facts([['Wi-Fi', result.next_owner_network.ssid]]), secretValue(result.next_owner_network.password, 'next-owner-key')]);
}, function (problem) { add(clear(ask), el('p', { 'class': 'message bad', role: 'alert', text: explain(problem) })); });
});
return null;
}), ask])
];
},
diagnostics: function () {
var state = owner.state;
var status = state.status;
var place = el('p', { 'class': 'message', hidden: true });
var results = el('div', { id: 'selftest-results' });
var log = el('div', { id: 'log' });
function bytes(value) { return value === null ? t('quality.UNAVAILABLE') : formatBytes(value); }
return [
card(t('diag.state'), [facts([
[t('diag.running'), formatMinutes(Math.max(1, Math.floor(status.uptime_seconds / 60)))], [t('diag.reason'), t('reason.' + status.start_reason)], [t('fact.time'), clockText(status.time)],
[t('fact.battery'), reading(status.power.battery_percent, '%')], [t('diag.volts'), reading(status.power.battery_volts, 'V')], [t('diag.memory'), bytes(status.memory.free_bytes)], [t('diag.lowest'), bytes(status.memory.lowest_free_bytes)],
[t('diag.card_free'), bytes(status.storage.free_bytes)], [t('fact.board'), state.device.board]
])]),
card(t('diag.parts'), [facts(Object.keys(state.device.capabilities).map(function (name) { return [t('part.' + name), t('can.' + state.device.capabilities[name])]; }))]),
card(t('diag.test'), [el('p', { text: t('diag.test.text') }), results, place, el('p', { 'class': 'row' }, [
el('button', { type: 'button', 'class': 'btn', id: 'run-selftest', text: t('diag.run'), on: { click: function () {
press(place, send('POST', 'selftest', undefined, 'selftest.json')).then(function (test) {
say(place, t(test.passed ? 'diag.passed' : 'diag.failed'), test.passed ? 'good' : 'bad');
add(clear(results), facts(test.checks.map(function (one) { return [t('check_name.' + one.id), t('result.' + one.result) + (one.detail ? ' (' + one.detail + ')' : '')]; })));
}, quietly);
} } }),
el('button', { type: 'button', 'class': 'btn quiet', id: 'save-report', text: t('diag.report'), on: { click: function () { press(place, send('GET', 'report', undefined, 'diagnostic-report.json'), t('diag.report.saved')).then(function (report) { saveFile('life-raft-mini-report.json', JSON.stringify(report, null, 2)); }, quietly); } } }),
el('button', { type: 'button', 'class': 'btn quiet', id: 'show-log', text: t('diag.log'), on: { click: function () { press(place, send('GET', 'log', undefined, 'event-log.json')).then(function (data) { say(place, ''); add(clear(log), logTable(data.entries)); }, quietly); } } })
]), el('p', { 'class': 'hint', text: t('diag.report.text') }), log])
];
}
};
function passphraseField(id) { return field({ id: id, name: 'passphrase', label: t('passphrase.current'), type: 'password', attrs: { autocomplete: 'current-password', maxlength: '128' } }); }
function logTable(entries) {
return el('div', { 'class': 'table-box', tabindex: '0', role: 'region', 'aria-label': t('diag.log') }, el('table', {}, [
el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: t('fact.time') }), el('th', { scope: 'col', text: t('log.event') })])),
el('tbody', {}, entries.map(function (one) { return el('tr', {}, [el('td', { text: one.time === null ? t('time.unknown') : formatTime(one.time) }), el('td', { text: t('event.' + one.event) })]); }))
]));
}
function cardForGuests() {
var shown = el('div', { id: 'guest-card-place' });
var place = el('p', { 'class': 'message', hidden: true });
return card(t('card.title'), [el('p', { text: t('card.about') }), shown, place, el('button', { type: 'button', 'class': 'btn quiet', id: 'show-card', text: t('card.show'), on: { click: function () {
press(place, send('GET', 'guest-access', undefined, 'guest-access.json')).then(function (access) {
say(place, '');
add(clear(shown), [guestCard(access), el('button', { type: 'button', 'class': 'btn', id: 'print-card', text: t('card.print'), on: { click: printGuestCard } })]);
}, quietly);
} } })]);
}
var DURATIONS = [['0', 'notice.forever'], ['3600', null], ['21600', null], ['86400', null], ['259200', null], ['604800', null]];
var STARTS = [3600, 21600, 86400, 259200, 604800];
var NOTICE_CATEGORIES = ['general', 'information', 'supplies', 'looking_for', 'help', 'safety', 'community'];
function noticeForm(notice) {
var expiry = DURATIONS.map(function (one) { return [one[0], one[1] ? t(one[1]) : formatMinutes(Number(one[0]) / 60)]; });
if (notice && notice.expires) { expiry.unshift(['keep', t('notice.until', { time: formatTime(notice.expires) })]); }
var later = Boolean(notice && notice.starts && notice.starts > (owner.state.status.time.unix || phoneTime()));
var starts = [['0', t('notice.starts.now')]].concat(STARTS.map(function (seconds) { return [String(seconds), t('notice.starts.in', { time: formatMinutes(seconds / 60) })]; }));
if (later) { starts.unshift(['keep', t('notice.starts.keep', { time: formatTime(notice.starts) })]); }
var categories = [['', t('notice.category.none')]].concat(NOTICE_CATEGORIES.map(function (one) { return [one, t('board.category.' + one)]; }));
var given = notice || { level: 'info', title: {}, message: {}, source: {} };
var source = given.source || {};
var preview = el('div', { id: 'notice-preview', hidden: true });
function read(name) {
var out = {};
var en = byId('notice-' + name + '-en').value.trim();
var es = byId('notice-' + name + '-es').value.trim();
if (en) { out.en = en; }
if (es) { out.es = es; }
return out;
}
function compose(form) {
var body = { level: chosen(form, 'level'), title: read('title'), message: read('message') };
if (!body.title.en) { return fieldProblem(form, 'title', t('check.empty')) || null; }
if (!body.message.en) { return fieldProblem(form, 'message', t('check.empty')) || null; }
var from = read('source');
if (from.en) { body.source = from; } else if (from.es) { return fieldProblem(form, 'source', t('check.empty')) || null; }
if (byId('notice-category').value) { body.category = byId('notice-category').value; }
if (byId('notice-pinned').checked) { body.pinned = true; }
var miniTime = owner.state.status.time.unix;
var now = Math.max(miniTime || 0, phoneTime());
var start = byId('notice-starts').value;
var begins = start === 'keep' ? notice.starts : start === '0' ? null : now + Number(start);
if (begins) { body.starts = begins; }
var duration = byId('notice-expires').value;
body.expires = duration === 'keep' ? notice.expires : duration === '0' ? null : (begins || now) + Number(duration);
return body;
}
function showPreview(event) {
var form = event.currentTarget.form;
clearProblems(form);
var body = compose(form);
preview.hidden = !body;
if (!body) { return; }
var shown = { id: 'preview', level: body.level, title: body.title, message: body.message, source: body.source, category: body.category, posted: body.starts || Math.max(owner.state.status.time.unix || 0, phoneTime()), expires: body.expires };
add(clear(preview), [el('h3', { text: t('notice.preview.title') }), noticeCard(shown, false)]);
}
return card(t(notice ? 'notice.edit' : 'notice.new'), [sendForm('notice-form', [
choiceCards('level', t('notice.level'), [['info', t('level.info'), t('level.info.about')], ['important', t('level.important'), t('level.important.about')], ['urgent', t('level.urgent'), t('level.urgent.about')]], given.level),
field({ id: 'notice-title-en', name: 'title', label: t('notice.title.en'), value: given.title.en, hint: t('notice.english'), attrs: { maxlength: '80' } }),
field({ id: 'notice-title-es', label: t('notice.title.es'), value: given.title.es, attrs: { maxlength: '80', lang: 'es' } }),
field({ id: 'notice-message-en', name: 'message', label: t('notice.message.en'), type: 'textarea', value: given.message.en, attrs: { maxlength: '500' } }),
field({ id: 'notice-message-es', label: t('notice.message.es'), type: 'textarea', value: given.message.es, attrs: { maxlength: '500', lang: 'es' } }),
el('div', { 'class': 'fields' }, [
field({ id: 'notice-source-en', name: 'source', label: t('notice.source.en'), value: source.en, attrs: { maxlength: '80' } }), field({ id: 'notice-source-es', label: t('notice.source.es'), value: source.es, attrs: { maxlength: '80', lang: 'es' } }),
field({ id: 'notice-category', name: 'category', label: t('notice.category'), value: given.category || '', choices: categories }),
field({ id: 'notice-starts', name: 'starts', label: t('notice.starts'), value: later ? 'keep' : '0', choices: starts, hint: owner.state.status.time.quality === 'unknown' ? t('notice.unknown_time') : null }),
field({ id: 'notice-expires', name: 'expires', label: t('notice.expires'), value: notice && notice.expires ? 'keep' : '0', choices: expiry })
]),
el('label', { 'class': 'check' }, [el('input', { type: 'checkbox', id: 'notice-pinned', checked: given.pinned === true }), el('span', { text: t('notice.pinned') })]),
preview
], t(notice ? 'save' : 'notice.publish'), function (form) {
var body = compose(form);
if (!body) { return null; }
return send(notice ? 'PUT' : 'POST', 'announcements' + (notice ? '/' + notice.id : ''), body).then(function () { showTab('notices', true); say(byId('notice-message'), t(notice ? 'saved' : 'notice.published'), 'good'); });
}, [el('button', { type: 'button', 'class': 'btn quiet', id: 'notice-show-preview', text: t('notice.preview'), on: { click: showPreview } }),
notice ? el('button', { type: 'button', 'class': 'btn quiet', text: t('cancel'), on: { click: function () { showTab('notices', true); } } }) : null])]);
}
function noticeList() {
var place = el('p', { 'class': 'message', id: 'notice-message', hidden: true });
var now = owner.state.status.time.unix || phoneTime();
return [place].concat(owner.state.announcements.length ? orderNotices(owner.state.announcements).map(function (notice) {
var ask = el('div', {});
var over = notice.expires !== null && notice.expires <= now;
var tags = [t('level.' + notice.level), notice.category ? t('board.category.' + notice.category) : null, notice.pinned ? t('notice.pinned') : null, over ? t('notice.over') : null];
return el('article', { 'class': 'card', 'data-notice': notice.id }, [
el('p', { 'class': 'tag' + (notice.level === 'urgent' ? ' urgent' : ''), text: tags.filter(Boolean).join(' · ') }), el('h2', { text: pick(notice.title) }), el('p', { 'class': 'notice-text', text: pick(notice.message) }),
notice.starts && notice.starts > now ? el('p', { 'class': 'hint', text: t('notice.scheduled', { time: formatTime(notice.starts) }) }) : null,
el('p', { 'class': 'hint', text: notice.expires ? t('notice.until', { time: formatTime(notice.expires) }) : t('notice.forever') }),
el('p', { 'class': 'row' }, [
el('button', { type: 'button', 'class': 'btn quiet', 'data-edit': notice.id, text: t('notice.edit'), on: { click: function () { add(clear(byId('notice-editor')), noticeForm(notice)); byId('notice-title-en').focus(); } } }),
el('button', { type: 'button', 'class': 'btn quiet', 'data-remove': notice.id, text: t('notice.remove'), on: { click: function () { askFirst(ask, t('notice.remove.ask'), t('notice.remove'), function () {
press(place, send('DELETE', 'announcements/' + notice.id)).then(function () { showTab('notices', true); say(byId('notice-message'), t('notice.removed'), 'good'); }, quietly);
}); } } })
]), ask
]);
}) : [el('p', { 'class': 'card', text: t('notice.none') })]);
}
function sendFirmware(file, progress) {
return new Promise(function (resolve, reject) {
var request = new XMLHttpRequest();
request.open('POST', '/api/v1/admin/firmware');
request.setRequestHeader('Content-Type', 'application/octet-stream');
request.setRequestHeader('X-Life-Raft', '1');
request.setRequestHeader('X-Life-Raft-Token', owner.token);
request.timeout = 300000;
request.upload.onprogress = function (event) { if (event.lengthComputable) { progress(Math.round(event.loaded * 100 / event.total)); } };
request.onerror = function () { reject(new Problem('offline')); };
request.ontimeout = function () { reject(new Problem('timeout')); };
request.onload = function () {
try { owner.state = readAnswer(request.status, request.responseText, 'admin-state.json'); resolve(); } catch (problem) { if (problem.code === 'not_signed_in') { signedOut(t('session.ended')); } reject(problem); }
};
request.send(file);
});
}
var BOARD_HOURS = [1, 6, 24, 48, 72, 168, 720];
var BOARD_LETTERS = [80, 140, 200, 280, 400];
var boardRound = 0;
function choicesWith(list, current, label) {
var values = list.indexOf(current) === -1 ? list.concat([current]).sort(function (a, b) { return a - b; }) : list;
return values.map(function (n) { return [String(n), label(n)]; });
}
function allMessages() {
var all = [];
function page(before) {
return send('GET', before ? 'messages-before/' + before : 'messages', undefined, 'admin-messages.json').then(function (data) {
all = all.concat(data.messages);
return data.older === null ? all : page(data.older);
});
}
return page(null);
}
function loadBoardItems() {
boardRound += 1;
var mine = boardRound;
return allMessages().then(function (list) {
if (mine !== boardRound || !byId('board-items')) { return; }
countOnTab(list);
add(clear(byId('board-items')), boardRows(list));
}, function (problem) {
if (mine === boardRound && byId('board-message')) { say(byId('board-message'), explain(problem), 'bad'); }
});
}
function countOnTab(list) {
owner.state.board.waiting = list.filter(function (one) { return one.state === 'waiting'; }).length;
owner.state.board.reported = list.filter(function (one) { return one.reports > 0; }).length;
paintTabs();
}
function boardAction(method, path, body, done) {
var place = byId('board-message');
press(place, send(method, path, body, 'admin-messages.json')).then(function () {
say(place, done, 'good');
loadBoardItems();
}, function () { loadBoardItems(); });
}
function boardRow(one, names) {
var ask = el('div', {});
var marks = [t('messages.state.' + one.state)];
if (one.reports) { marks.push(t2('messages.reports', one.reports)); }
var about = [t('board.category.' + one.category), one.posted === null ? t('time.unknown') : formatTime(one.posted)];
if (one.reply_to) { about.push(names[one.reply_to] === undefined ? t('messages.reply') : t('messages.reply_to', { name: names[one.reply_to] })); }
function button(name, label, style, action) { return el('button', { type: 'button', 'class': 'btn ' + style, 'data-action': name, text: label, on: { click: action } }); }
function set(state, done) { return function () { boardAction('PUT', 'messages/' + one.id, { state: state }, done); }; }
return el('article', { 'class': 'package', 'data-message': one.id, 'data-state': one.state }, [
el('p', {}, el('span', { 'class': 'tag' + (one.state === 'waiting' || one.reports ? ' urgent' : ''), text: marks.join(' · ') })),
el('h3', { dir: 'auto', text: one.name }),
el('p', { 'class': 'notice-text', dir: 'auto', text: one.text }),
el('p', { 'class': 'hint', text: about.join(' · ') }),
one.sender === 'stopped' ? el('p', { 'class': 'hint', text: t('messages.is_stopped') }) : null,
el('p', { 'class': 'row' }, [
one.state !== 'visible' ? button('show', t('messages.show'), '', set('visible', t('messages.shown'))) : null,
one.state === 'visible' && one.reports ? button('keep', t('messages.keep'), 'quiet', set('visible', t('messages.kept'))) : null,
one.state !== 'hidden' ? button('hide', t('messages.hide'), 'quiet', set('hidden', t('messages.hidden'))) : null,
button('delete', t('messages.delete'), 'quiet', function () {
askFirst(ask, t('messages.delete.ask'), t('messages.delete'), function () { boardAction('DELETE', 'messages/' + one.id, undefined, t('messages.deleted')); });
}),
one.sender === 'known' ? button('stop', t('messages.stop'), 'quiet', function () {
askFirst(ask, t('messages.stop.ask'), t('messages.stop'), function () { boardAction('POST', 'stop-sender/' + one.id, undefined, t('messages.stopped')); });
}) : null
]),
ask
]);
}
function boardRows(list) {
if (!list.length) { return [el('p', { text: t('messages.none') })]; }
var names = {};
list.forEach(function (one) { names[one.id] = one.name; });
function rank(one) { return one.state === 'waiting' ? 0 : one.reports ? 1 : 2; }
return list.map(function (one, at) { return { one: one, at: at }; })
.sort(function (a, b) { return rank(a.one) - rank(b.one) || a.at - b.at; })
.map(function (entry) { return boardRow(entry.one, names); });
}
function exportBoard() {
var place = byId('board-message');
press(place, allMessages()).then(function (list) {
saveFile('life-raft-mini-messages.json', JSON.stringify({ messages: list }, null, 2));
say(place, t('messages.exported'), 'good');
}, quietly);
}
function boardRulesForm(rules) {
return sendForm('board-form', [
choiceCards('mode', t('messages.mode'), ['off', 'read_only', 'on'].map(function (mode) { return [mode, t('messages.' + mode), t('messages.' + mode + '.about')]; }), rules.mode),
choiceCards('approve', t('messages.approve'), [['no', t('messages.approve.no'), t('messages.approve.no.about')], ['yes', t('messages.approve.yes'), t('messages.approve.yes.about')]], rules.approve ? 'yes' : 'no'),
el('div', { 'class': 'fields' }, [
field({ id: 'board-hours', name: 'hours', label: t('messages.hours'), value: rules.hours, choices: choicesWith(BOARD_HOURS, rules.hours, function (hours) { return hours >= 48 && hours % 24 === 0 ? t2('messages.days', hours / 24) : formatMinutes(hours * 60); }) }),
field({ id: 'board-letters', name: 'letters', label: t('messages.letters'), value: rules.letters, choices: choicesWith(BOARD_LETTERS, rules.letters, function (n) { return t('messages.letters.n', { n: formatNumber(n) }); }) })
])
], t('save'), function (form) {
var body = { mode: chosen(form, 'mode'), approve: chosen(form, 'approve') === 'yes', hours: Number(byId('board-hours').value), letters: Number(byId('board-letters').value) };
return send('PUT', 'board', body).then(function () { showTab('messages', true); say(byId('board-message'), t('saved'), 'good'); });
});
}
PANELS.messages = function () {
var ask = el('div', { id: 'board-ask' });
setTimeout(loadBoardItems, 0);
return [
safetyCard(),
card(t('messages.rules'), [el('p', { text: t('messages.about') }), el('p', { 'class': 'hint', text: t('messages.mesh') }), boardRulesForm(owner.state.board)]),
card(t('messages.list'), [
el('p', { 'class': 'message', id: 'board-message', hidden: true }),
el('p', { 'class': 'row' }, [
el('button', { type: 'button', 'class': 'btn quiet', id: 'board-refresh', text: t('messages.refresh'), on: { click: loadBoardItems } }),
el('button', { type: 'button', 'class': 'btn quiet', id: 'board-export', text: t('messages.export'), on: { click: exportBoard } }),
el('button', { type: 'button', 'class': 'btn danger', id: 'board-clear', text: t('messages.clear'), on: { click: function () {
askFirst(ask, t('messages.clear.ask'), t('messages.clear'), function () { boardAction('DELETE', 'messages', undefined, t('messages.cleared')); });
} } })
]),
ask,
el('div', { 'class': 'rows', id: 'board-items' }, el('p', { text: t('loading') }))
])
];
};
var safetyRound = 0;
function loadSafety() {
safetyRound += 1;
var mine = safetyRound;
return send('GET', 'safety', undefined, 'admin-safety.json').then(function (data) {
if (mine === safetyRound && byId('safety-items')) { paintSafety(data.answers); }
}, function (problem) {
if (mine === safetyRound && byId('safety-message')) { say(byId('safety-message'), explain(problem), 'bad'); }
});
}
function paintSafety(answers) {
owner.state.safety.help = answers.filter(function (one) { return one.status === 'help'; }).length;
owner.state.safety.ok = answers.length - owner.state.safety.help;
paintTabs();
var rank = function (one) { return one.status === 'help' ? 0 : 1; };
add(clear(byId('safety-items')), answers.length ? answers.map(function (one, at) { return { one: one, at: at }; })
.sort(function (a, b) { return rank(a.one) - rank(b.one) || a.at - b.at; })
.map(function (entry) { return safetyRow(entry.one); }) : [el('p', { text: t('safety.none') })]);
}
function safetyAction(path, done) {
var place = byId('safety-message');
press(place, send('DELETE', path, undefined, 'admin-safety.json')).then(function (data) {
say(place, done, 'good');
paintSafety(data.answers);
}, function () { loadSafety(); });
}
function safetyRow(one) {
return el('article', { 'class': 'package', 'data-answer': one.id, 'data-status': one.status }, [
el('p', {}, el('span', { 'class': 'tag' + (one.status === 'help' ? ' urgent' : ''), text: t('safety.status.' + one.status) })),
el('h3', { dir: 'auto', text: one.name }),
one.note ? el('p', { 'class': 'notice-text', dir: 'auto', text: one.note }) : null,
el('p', { 'class': 'hint', text: one.time === null ? t('time.unknown') : formatTime(one.time) }),
el('p', { 'class': 'row' }, el('button', { type: 'button', 'class': 'btn quiet', 'data-action': 'remove', text: t('safety.remove'), on: { click: function () { safetyAction('safety/' + one.id, t('safety.removed')); } } }))
]);
}
function safetyCard() {
var ask = el('div', {});
setTimeout(loadSafety, 0);
return card(t('topic.safety'), [
el('p', { text: t('safety.about') }),
sendForm('safety-rules', [
choiceCards('on', t('safety.switch'), [['yes', t('safety.switch.on')], ['no', t('safety.switch.off')]], owner.state.safety.on ? 'yes' : 'no')
], t('save'), function (form) {
return send('PUT', 'safety', { on: chosen(form, 'on') === 'yes' }).then(function () { showTab('messages', true); say(byId('safety-message'), t('saved'), 'good'); });
}),
el('p', { 'class': 'message', id: 'safety-message', hidden: true }),
el('p', { 'class': 'row' }, [
el('button', { type: 'button', 'class': 'btn quiet', id: 'safety-refresh', text: t('safety.refresh'), on: { click: loadSafety } }),
el('button', { type: 'button', 'class': 'btn danger', id: 'safety-clear', text: t('safety.clear'), on: { click: function () {
askFirst(ask, t('safety.clear.ask'), t('safety.clear'), function () { safetyAction('safety', t('safety.cleared')); });
} } })
]),
ask,
el('div', { 'class': 'rows', id: 'safety-items' }, el('p', { text: t('loading') }))
]);
}
var planRound = 0;
var SUPPLY_IDEAS = [['plan.idea.water', null], ['plan.idea.food', 'plan.unit.meals'], ['plan.idea.medicine', 'plan.unit.doses'], ['plan.idea.batteries', 'plan.unit.pieces']];
function tenths(text, emptyIsZero) {
var value = String(text).trim().replace(',', '.');
if (!value) { return emptyIsZero ? 0 : null; }
return /^\d{1,6}(\.\d)?$/.test(value) ? Math.round(Number(value) * 10) : null;
}
function amountText(t10) { return formatNumber(t10 / 10, 1); }
function lasts(one) {
if (!one.use) { return t('plan.no_use'); }
var days = one.have / one.use;
return days < 2 ? t('plan.lasts_hours', { n: formatNumber(Math.floor(days * 24)) }) : t('plan.lasts_days', { n: formatNumber(Math.floor(days * 10) / 10, 1) });
}
function loadSupplies() {
planRound += 1;
var mine = planRound;
return send('GET', 'supplies', undefined, 'admin-supplies.json').then(function (data) {
if (mine === planRound && byId('supply-items')) { paintSupplies(data.supplies); }
}, function (problem) { if (byId('supply-message')) { say(byId('supply-message'), explain(problem), 'bad'); } });
}
function paintSupplies(list) {
add(clear(byId('supply-items')), list.length ? list.map(supplyRow) : [el('p', { text: t('plan.none') })]);
}
function changeSupply(method, path, body, done) {
var place = byId('supply-message');
return send(method, path, body, 'admin-supplies.json').then(function (data) {
planRound += 1;
paintSupplies(data.supplies);
say(place, done, 'good');
return '';
});
}
function changeSupplyByButton(method, path, body, done) {
changeSupply(method, path, body, done).then(null, function (problem) { say(byId('supply-message'), explain(problem), 'bad'); loadSupplies(); });
}
function supplyForm(id, one, label, save) {
var number = function (value, blank) { return value || !blank ? String(value / 10) : ''; };
return sendForm(id, [
el('div', { 'class': 'fields' }, [
field({ id: id + '-name', name: 'name', label: t('plan.name'), value: one.name, attrs: { maxlength: '40' } }),
field({ id: id + '-unit', name: 'unit', label: t('plan.unit'), value: one.unit, attrs: { maxlength: '12' } }),
field({ id: id + '-have', name: 'have', label: t('plan.have'), value: one.have === null ? '' : number(one.have, false), attrs: { inputmode: 'decimal' } }),
field({ id: id + '-use', name: 'use', label: t('plan.use'), hint: t('plan.use.hint'), value: number(one.use, true), attrs: { inputmode: 'decimal' } })
])
], label, function () {
var have = tenths(byId(id + '-have').value, false), use = tenths(byId(id + '-use').value, true);
if (have === null || use === null) { return Promise.reject(new Problem('refused', 0, { error: 'bad_value', field: have === null ? 'have' : 'use' })); }
return save({ name: byId(id + '-name').value.trim(), unit: byId(id + '-unit').value.trim(), have: have, use: use });
});
}
function supplyRow(one) {
var ask = el('div', {});
var days = one.use ? one.have / one.use : null;
function step(name, by, label) {
return el('button', { type: 'button', 'class': 'btn quiet', 'data-action': name, text: by < 0 ? '−1' : '+1', 'aria-label': t(label, { name: one.name }), disabled: by < 0 && one.have === 0, on: { click: function () {
changeSupplyByButton('PUT', 'supplies/' + one.id, { name: one.name, unit: one.unit, have: Math.max(0, Math.min(9999999, one.have + by)), use: one.use }, t('saved'));
} } });
}
return el('article', { 'class': 'package', 'data-supply': one.id }, [
days !== null && days < 3 ? el('p', {}, el('span', { 'class': 'tag urgent', text: t(days < 1 ? 'plan.almost_out' : 'plan.low') })) : null,
el('h3', { dir: 'auto', text: one.name }),
el('p', { dir: 'auto', text: [amountText(one.have) + (one.unit ? ' ' + one.unit : ''), one.use ? t('plan.per_day', { n: amountText(one.use) }) : null].filter(Boolean).join(' · ') }),
el('p', { 'class': 'hint', text: lasts(one) + ' ' + t('plan.counted', { time: one.counted === null ? t('time.unknown') : formatTime(one.counted) }) }),
el('p', { 'class': 'row' }, [
step('less', -10, 'plan.less'), step('more', 10, 'plan.more'),
el('button', { type: 'button', 'class': 'btn quiet', 'data-action': 'change', text: t('plan.change'), on: { click: function () {
add(clear(ask), supplyForm('edit-' + one.id, one, t('save'), function (wish) { return changeSupply('PUT', 'supplies/' + one.id, wish, t('saved')); }));
} } }),
el('button', { type: 'button', 'class': 'btn quiet', 'data-action': 'remove', text: t('plan.remove'), on: { click: function () {
askFirst(ask, t('plan.remove.ask', { name: one.name }), t('plan.remove'), function () { changeSupplyByButton('DELETE', 'supplies/' + one.id, undefined, t('plan.removed')); });
} } })
]),
ask
]);
}
function suppliesCard() {
var country = owner.state.region.country;
return card(t('plan.supplies'), [
el('p', { text: t('plan.supplies.about') }),
el('p', { 'class': 'message', id: 'supply-message', hidden: true }),
el('div', { 'class': 'rows', id: 'supply-items' }, el('p', { text: t('loading') })),
el('h3', { text: t('plan.add.title') }),
el('p', { 'class': 'row' }, SUPPLY_IDEAS.map(function (idea) {
return el('button', { type: 'button', 'class': 'btn quiet', 'data-idea': idea[0], text: t(idea[0]), on: { click: function () {
byId('supply-new-name').value = t(idea[0]);
byId('supply-new-unit').value = t(idea[1] || (country === 'US' ? 'plan.unit.gallons' : 'plan.unit.liters'));
byId('supply-new-have').focus();
} } });
})),
supplyForm('supply-new', { name: '', unit: '', have: null, use: 0 }, t('plan.add'), function (wish) {
return changeSupply('POST', 'supplies', wish, t('plan.added')).then(function () { byId('supply-new').reset(); return ''; });
})
]);
}
function allNotes() {
var all = [];
function page(before) {
return send('GET', before ? 'notes-before/' + before : 'notes', undefined, 'admin-notes.json').then(function (data) {
all = all.concat(data.notes);
return data.older === null ? all : page(data.older);
});
}
return page(null);
}
var noteRound = 0;
function loadNotes() {
noteRound += 1;
var mine = noteRound;
return allNotes().then(function (list) {
if (mine !== noteRound || !byId('note-items')) { return; }
add(clear(byId('note-items')), list.length ? list.map(noteRow) : [el('p', { text: t('plan.notes.none') })]);
}, function (problem) { if (mine === noteRound && byId('note-message')) { say(byId('note-message'), explain(problem), 'bad'); } });
}
function changeNotes(method, path, done) {
var place = byId('note-message');
press(place, send(method, path, undefined, 'admin-notes.json')).then(function () { say(place, done, 'good'); loadNotes(); }, function () { loadNotes(); });
}
function noteRow(one) {
var ask = el('div', {});
return el('article', { 'class': 'package', 'data-note': one.id }, [
el('p', { 'class': 'hint', text: one.time === null ? t('time.unknown') : formatTime(one.time) }),
el('p', { 'class': 'notice-text', dir: 'auto', text: one.text }),
el('p', { 'class': 'row' }, el('button', { type: 'button', 'class': 'btn quiet', 'data-action': 'remove', text: t('plan.note.remove'), on: { click: function () {
askFirst(ask, t('plan.note.remove.ask'), t('plan.note.remove'), function () { changeNotes('DELETE', 'notes/' + one.id, t('plan.note.removed')); });
} } })),
ask
]);
}
function savePlanCopy() {
var place = byId('note-message');
press(place, Promise.all([send('GET', 'supplies', undefined, 'admin-supplies.json'), allNotes()])).then(function (both) {
var lines = [t('plan.supplies')].concat(both[0].supplies.map(function (one) {
return '- ' + one.name + ': ' + amountText(one.have) + (one.unit ? ' ' + one.unit : '') + (one.use ? ', ' + t('plan.per_day', { n: amountText(one.use) }) : '');
}));
lines = lines.concat(['', t('plan.notes')], both[1].slice().reverse().map(function (one) { return (one.time === null ? t('time.unknown') : formatTime(one.time)) + '  ' + one.text; }));
saveFile('life-raft-mini-supplies-and-notes.txt', lines.join('\n') + '\n', 'text/plain;charset=utf-8');
say(place, t('plan.saved'), 'good');
}, quietly);
}
function notesCard() {
var ask = el('div', {});
return card(t('plan.notes'), [
el('p', { 'class': 'hint', text: t('plan.notes.about') }),
sendForm('note-form', [field({ id: 'note-text', name: 'text', type: 'textarea', label: t('plan.note'), value: '', attrs: { maxlength: '160', rows: '3' } })], t('plan.note.add'), function () {
var text = byId('note-text').value.trim();
if (!text) { return Promise.reject(new Problem('refused', 0, { error: 'bad_value', field: 'text' })); }
return send('POST', 'notes', { text: text }, 'admin-notes.json').then(function () { byId('note-text').value = ''; loadNotes(); return t('plan.note.added'); });
}),
el('p', { 'class': 'message', id: 'note-message', hidden: true }),
el('p', { 'class': 'row' }, [
el('button', { type: 'button', 'class': 'btn quiet', id: 'plan-save', text: t('plan.save'), on: { click: savePlanCopy } }),
el('button', { type: 'button', 'class': 'btn danger', id: 'notes-clear', text: t('plan.clear'), on: { click: function () {
askFirst(ask, t('plan.clear.ask'), t('plan.clear'), function () { changeNotes('DELETE', 'notes', t('plan.cleared')); });
} } })
]),
ask,
el('p', { 'class': 'hint', text: t('plan.notes.kept') }),
el('div', { 'class': 'rows', id: 'note-items' }, el('p', { text: t('loading') }))
]);
}
PANELS.plan = function () {
setTimeout(function () { loadSupplies(); loadNotes(); }, 0);
return [suppliesCard(), notesCard()];
};
var packageLists = {};   /* what each package holds, by the sha-256 of its manifest */
var listsBusy = false;
function languageName(code) {
try { return new Intl.DisplayNames([language], { type: 'language' }).of(code); } catch (e) { return code; }
}
function unique(list) { return list.filter(function (one, at) { return list.indexOf(one) === at; }); }
function everything(lists) { return lists.reduce(function (all, list) { return all.concat(list); }, []); }
function languagesOf(items) { return unique(everything(items.map(function (item) { return item.languages; }))).map(languageName); }
function mapsOf(items) { return items.filter(function (item) { return item.kind === 'map'; }).map(function (item) { return pick(item.title); }); }
function readLists() {
if (listsBusy || !owner.state || owner.tab !== 'content') { return; }
var next = owner.state.content.packages.filter(function (one) { return one.state !== 'damaged' && !packageLists[one.manifest_sha256]; })[0];
if (!next) { return; }
listsBusy = true;
send('GET', 'package-index/' + next.id, undefined, 'content-index.json').then(function (index) {
if (index.package !== next.id || index.version !== next.version) { throw new Problem('invalid', 200); }
return { items: index.items };
}).then(null, function () { return { problem: true }; }).then(function (known) {
packageLists[next.manifest_sha256] = known;
listsBusy = false;
showList(next);
readLists();
});
}
function showList(one) {
var list = byId('package-list');
if (!list || !owner.state) { return; }
var place = list.querySelector('[data-details="' + one.manifest_sha256 + '"]');
if (place) { add(clear(place), packageDetails(one)); }
add(clear(byId('storage-summary')), storageSummary());
}
function storageSummary() {
var storage = owner.state.status.storage;
var content = owner.state.content;
var parts = [el('p', { text: t('storage.' + storage.state) })];
if (storage.state !== 'ok' || storage.total_bytes === null || storage.free_bytes === null) { return parts; }
var known = content.packages.map(function (one) { return packageLists[one.manifest_sha256]; }).filter(function (list) { return list && !list.problem; });
var items = everything(known.map(function (list) { return list.items; }));
var languages = languagesOf(items);
var maps = mapsOf(items);
parts.push(el('progress', { max: String(storage.total_bytes), value: String(storage.total_bytes - storage.free_bytes), 'aria-label': t('content.bar') }));
parts.push(facts([
[t('content.free'), t('content.space', { free: formatBytes(storage.free_bytes), total: formatBytes(storage.total_bytes) })],
[t('content.used'), formatBytes(content.packages.reduce(function (sum, one) { return sum + one.size_bytes; }, 0))],
languages.length ? [t('content.all_languages'), languages.join(', ')] : null,
maps.length ? [t('content.all_maps'), maps.join(', ')] : null
]));
if (content.unreadable) { parts.push(el('p', { 'class': 'callout caution', text: t2('content.unreadable', content.unreadable) })); }
return parts;
}
function packageDetails(one) {
var parts = [el('p', { 'class': 'hint', text: t('content.publisher', { publisher: one.publisher, date: formatDay(one.created) }) })];
var known = packageLists[one.manifest_sha256];
if (one.state === 'damaged' || !known) { return parts; }
if (known.problem) { return parts.concat(el('p', { 'class': 'hint', text: t('content.no_list') })); }
var languages = languagesOf(known.items);
var maps = mapsOf(known.items);
var kinds = ['guide', 'article', 'document', 'download'].map(function (kind) {
var count = known.items.filter(function (item) { return item.kind === kind; }).length;
return count ? t('kind.' + kind + (count === 1 ? '.one' : '.many'), { n: formatNumber(count) }) : null;
}).filter(Boolean);
var licences = unique(known.items.map(function (item) { return item.license; }));
parts.push(el('p', { 'class': 'hint', text: t('content.languages', { list: languages.join(', ') }) }));
if (maps.length) { parts.push(el('p', { 'class': 'hint', text: t('content.maps', { list: maps.join(', ') }) })); }
if (kinds.length) { parts.push(el('p', { 'class': 'hint', text: t('content.kinds', { list: kinds.join(', ') }) })); }
parts.push(el('p', { 'class': 'hint', text: t('content.licences', { list: licences.join(', ') }) }));
return parts;
}
function fillPackages() {
if (!byId('package-list')) { return; }
add(clear(byId('package-list')), packageRows());
add(clear(byId('storage-summary')), storageSummary());
readLists();
}
function packageRows() {
var list = owner.state.content.packages;
if (!list.length) { return [el('p', { text: t('content.empty') })]; }
return list.map(function (one) {
var place = el('p', { 'class': 'message', hidden: true });
var ask = el('div', {});
function set(visibility) { press(place, send('PUT', 'packages/' + one.id, { visibility: visibility, manifest_sha256: one.manifest_sha256 })).then(fillPackages, quietly); }
function remove() {
press(place, send('DELETE', 'packages/' + one.id, { manifest_sha256: one.manifest_sha256 })).then(function () {
fillPackages();
say(byId('content-message'), t('content.deleted'), 'good');
byId('content-message').focus();
}, quietly);
}
var action = one.state === 'public' || one.state === 'checking' ? el('button', { type: 'button', 'class': 'btn quiet', 'data-withdraw': one.id, text: t('content.withdraw'), on: { click: function () { set('private'); } } })
: (one.state === 'private' || one.state === 'changed') && one.signature !== 'invalid' ? el('button', { type: 'button', 'class': 'btn', 'data-publish': one.id, text: t('content.publish'), on: { click: function () { set('public'); } } }) : null;
var removal = el('button', { type: 'button', 'class': 'btn quiet', 'data-delete': one.id, text: t('content.delete'), on: { click: function () {
askFirst(ask, t('content.delete_ask', { title: pick(one.title), size: formatBytes(one.size_bytes) }), t('content.delete_yes'), remove);
} } });
return el('article', { 'class': 'package', 'data-package': one.id, 'data-state': one.state }, [
el('h3', { text: pick(one.title) + ' ' + one.version }), el('p', {}, el('span', { 'class': 'tag state-' + one.state, text: t('state.' + one.state) + (one.state === 'checking' ? ' (' + one.checked_files + '/' + one.files + ')' : '') })),
el('p', { 'class': 'hint', text: [t('content.files', { n: formatNumber(one.files) }), formatBytes(one.size_bytes), t('signature.' + one.signature)].join(' · ') }),
el('div', { 'data-details': one.manifest_sha256 }, packageDetails(one)), place, el('p', { 'class': 'row' }, [action, removal]), ask
]);
});
}
PANELS.content = function () {
var place = el('p', { 'class': 'message', id: 'content-message', tabindex: '-1', hidden: true });
var state = owner.state;
setTimeout(readLists, 0);   /* after the panel is on the page */
return [
card(t('content.core'), [facts([[t('fact.version'), state.content.core_version], [t('content.checked'), formatDay(state.content.core_verified)]])]),
card(t('content.storage'), [el('div', { id: 'storage-summary' }, storageSummary())]),
card(t('upload.title'), [el('div', { id: 'incoming' }, incomingParts()), el('p', { 'class': 'message', id: 'upload-message', hidden: true })]),
card(t('content.card'), [
el('p', { text: t('content.text') }), el('div', { id: 'package-list', 'class': 'rows' }, packageRows()), place,
el('button', { type: 'button', 'class': 'btn quiet', id: 'scan', text: t('content.scan'), on: { click: function () {
packageLists = {};   /* read every list again */
press(place, send('POST', 'packages/scan'), t('content.scanned')).then(function () { fillPackages(); fillIncoming(); }, quietly);
} } })
])
];
};
var PIECE = 524288;             /* small enough that others don't wait long for their turn */
var toSend = null;              /* the file picked, and what its manifest says */
var sending = null;             /* the upload in progress */
var arriving = null;            /* sent completely, and being checked on the Mini */
function looksLikeManifest(one) {
return Boolean(one && one.schema === 'liferaft.content-manifest/1' && typeof one.id === 'string' && typeof one.version === 'string' && one.title && typeof one.title.en === 'string' &&
one.compatibility && Array.isArray(one.compatibility.products) && Array.isArray(one.files) && one.files.every(function (file) { return file && typeof file.size === 'number'; }));
}
function bytesOf(blob) {
return new Promise(function (resolve, reject) {
var reader = new FileReader();
reader.onload = function () { resolve(reader.result); };
reader.onerror = function () { reject(t('upload.not_pack')); };
reader.readAsArrayBuffer(blob);
});
}
function readPack(file) {
function no(words) { throw words; }
return bytesOf(file.slice(0, 16)).then(function (buffer) {
var head = new DataView(buffer);
if (buffer.byteLength < 16 || new TextDecoder().decode(new Uint8Array(buffer, 0, 8)) !== 'LRPACK01') { no(t('upload.not_pack')); }
var manifestLength = head.getUint32(8, true);
var signatureLength = head.getUint32(12, true);
if (manifestLength > 98304 || signatureLength > 80) { no(t('upload.not_pack')); }
return bytesOf(file.slice(16, 16 + manifestLength)).then(function (bytes) {
var manifest = null;
try { manifest = JSON.parse(new TextDecoder().decode(bytes)); } catch (e) { no(t('upload.not_pack')); }
if (!looksLikeManifest(manifest)) { no(t('upload.not_pack')); }
if (manifest.compatibility.products.indexOf('mini') === -1) { no(t('upload.other_product')); }
if (16 + manifestLength + signatureLength + manifest.files.reduce(function (sum, one) { return sum + one.size; }, 0) !== file.size) { no(t('upload.incomplete')); }
return manifest;
});
});
}
function sendPiece(offset, blob, progress) {
var request = new XMLHttpRequest();
var done = new Promise(function (resolve, reject) {
request.open('POST', '/api/v1/admin/incoming/' + offset);
request.setRequestHeader('Content-Type', 'application/octet-stream');
request.setRequestHeader('X-Life-Raft', '1');
request.setRequestHeader('X-Life-Raft-Token', owner.token);
request.timeout = 120000;
request.upload.onprogress = function (event) { if (event.lengthComputable) { progress(offset + event.loaded); } };
request.onerror = function () { reject(new Problem('offline')); };
request.ontimeout = function () { reject(new Problem('timeout')); };
request.onabort = function () { reject(new Problem('stopped')); };
request.onload = function () {
try { owner.state = readAnswer(request.status, request.responseText, 'admin-state.json'); resolve(); } catch (problem) { if (problem.code === 'not_signed_in') { signedOut(t('session.ended')); } reject(problem); }
};
request.send(blob);
});
return { done: done, stop: function () { request.abort(); } };
}
function uploadProblem(problem) {
var words = { full: t('upload.full'), conflict: t('upload.same'), damaged: t('upload.not_pack') };
return problem.kind === 'refused' && words[problem.code] ? words[problem.code] : explain(problem);
}
function arrivedOf(pack) {
var now = owner.state.content.incoming;
return now && now.state === 'partial' && now.id === pack.manifest.id && now.version === pack.manifest.version && now.total === pack.file.size ? now.received : 0;
}
function startUpload() {
say(byId('upload-message'), '');
arriving = null;
var offset = arrivedOf(toSend);
if (offset >= toSend.file.size) {          /* everything is there already: the Mini checks it again */
press(byId('upload-message'), send('POST', 'packages/scan'), '').then(function () { fillPackages(); fillIncoming(); }, quietly);
return;
}
sending = { pack: toSend, offset: offset, moved: 0, since: Date.now(), tries: 0, stop: null };
fillIncoming();
sendNext();
}
function sendNext() {
var one = sending;
var from = one.offset;
var to = Math.min(one.pack.file.size, from + PIECE);
var piece = sendPiece(from, one.pack.file.slice(from, to), function (at) { showProgress(at, one.moved + at - from); });
one.stop = piece.stop;
piece.done.then(function () {
if (sending !== one) { return; }
var now = owner.state.content.incoming;
one.moved += to - from;
one.tries = 0;
if (now && now.state === 'partial' && now.received < one.pack.file.size) { one.offset = now.received; sendNext(); return; }
sending = null;
toSend = null;
arriving = { id: one.pack.manifest.id, title: pick(one.pack.manifest.title) };
fillPackages();
fillIncoming();
watchChecks();
}, function (problem) {
if (sending !== one) { return; }
if (problem.kind === 'offline' || problem.kind === 'timeout' || problem.code === 'changed' || problem.code === 'busy') {
one.tries += 1;
if (one.tries <= 3) {
setTimeout(function () {
if (sending !== one) { return; }
send('GET', 'state').then(function () { if (sending === one) { one.offset = arrivedOf(one.pack); sendNext(); } }, function (later) { if (sending === one) { stopUpload(uploadProblem(later)); } });
}, 2000 * one.tries);
return;
}
}
stopUpload(uploadProblem(problem));
if (problem.kind === 'refused' && problem.code !== 'not_signed_in') { send('GET', 'state').then(fillIncoming, quietly); }
});
}
function stopUpload(words) {
sending = null;
if (!byId('incoming')) { return; }
fillIncoming();
say(byId('upload-message'), words, 'bad');
}
function stopSending() {
var one = sending;
sending = null;
toSend = null;
arriving = null;
if (one && one.stop) { one.stop(); }
}
function showProgress(at, moved) {
var bar = byId('upload-bar');
if (!bar || !sending) { return; }
var speed = moved / Math.max(1, (Date.now() - sending.since) / 1000);
var left = speed > 0 ? (sending.pack.file.size - at) / speed : 0;
bar.value = at;
byId('upload-progress').textContent = t('upload.progress', { done: formatBytes(at), total: formatBytes(sending.pack.file.size), speed: formatBytes(Math.round(speed)) }) +
(left ? ' ' + t('upload.left', { time: left < 60 ? t2('seconds', Math.max(1, Math.round(left))) : t2('minutes', Math.ceil(left / 60)) }) : '');
}
function pauseUpload() {
var one = sending;
sending = null;
if (one.stop) { one.stop(); }
setTimeout(function () {
send('GET', 'state').then(function () { fillIncoming(); say(byId('upload-message'), t('upload.paused'), 'good'); }, function (problem) { fillIncoming(); say(byId('upload-message'), explain(problem), 'bad'); });
}, 500);
}
function discardIncoming() {
press(byId('upload-message'), send('DELETE', 'incoming'), '').then(function () { arriving = null; fillIncoming(); }, quietly);
}
function sendingParts() {
var pack = sending.pack;
return [
el('p', {}, el('strong', { text: pick(pack.manifest.title) + ' ' + pack.manifest.version })),
el('progress', { id: 'upload-bar', max: String(pack.file.size), value: String(sending.offset), 'aria-label': t('upload.bar') }),
el('p', { id: 'upload-progress', 'class': 'hint', text: t('upload.progress', { done: formatBytes(sending.offset), total: formatBytes(pack.file.size), speed: formatBytes(0) }) }),
el('p', { 'class': 'hint', text: t('upload.keep_open') }),
el('p', { 'class': 'row' }, el('button', { type: 'button', 'class': 'btn quiet', id: 'upload-pause', text: t('upload.pause'), on: { click: pauseUpload } }))
];
}
function incomingParts() {
if (sending) { return sendingParts(); }
var now = owner.state.content.incoming;
var parts = [el('p', { text: t('upload.text') })];
if (arriving && !now && owner.state.content.packages.some(function (one) { return one.id === arriving.id; })) {
parts.push(el('p', { 'class': 'message good', role: 'status', id: 'upload-added', text: t('upload.added', { title: arriving.title }) }));
}
if (now && now.state === 'checking') {
parts.push(el('p', { id: 'upload-checking', role: 'status', text: t('upload.checking', { title: pick(now.title), n: formatNumber(now.checked_files), total: formatNumber(now.files) }) }));
return parts;
}
if (now) {
var words = now.state === 'damaged' ? t('upload.bad', { title: pick(now.title) })
: t('upload.partial', { title: pick(now.title) + ' ' + now.version, done: formatBytes(now.received), total: formatBytes(now.total) });
parts.push(el('p', { id: 'upload-unfinished', 'class': 'callout caution', text: words }));
parts.push(el('p', { 'class': 'row' }, el('button', { type: 'button', 'class': 'btn quiet', id: 'upload-discard', text: t('upload.discard'), on: { click: discardIncoming } })));
}
var picked = el('p', { 'class': 'hint', id: 'upload-chosen' });
var button = el('button', { type: 'button', 'class': 'btn', id: 'upload-send', text: t('upload.send'), disabled: true, on: { click: startUpload } });
function offer() {
if (!toSend) { return; }
var manifest = toSend.manifest;
var other = now && now.state === 'partial' && (now.id !== manifest.id || now.version !== manifest.version || now.total !== toSend.file.size);
var there = owner.state.content.packages.filter(function (one) { return one.id === manifest.id; })[0];
picked.textContent = [pick(manifest.title) + ' ' + manifest.version, formatBytes(toSend.file.size),
there ? t('upload.updates', { version: there.version }) : null, other ? t('upload.replaces', { title: pick(now.title) }) : null].filter(Boolean).join(' · ');
button.textContent = arrivedOf(toSend) ? t('upload.go_on') : t('upload.send');
button.disabled = false;
}
var input = el('input', { id: 'upload-file', type: 'file', on: { change: function () {
var file = input.files[0];
toSend = null;
button.disabled = true;
picked.textContent = '';
say(byId('upload-message'), '');
if (!file) { return; }
readPack(file).then(function (manifest) { if (input.files[0] === file) { toSend = { file: file, manifest: manifest }; offer(); } }, function (words) { if (input.files[0] === file) { say(byId('upload-message'), typeof words === 'string' ? words : t('upload.not_pack'), 'bad'); } });
} } });
offer();                                                     /* a file picked before a pause stays picked */
parts.push(el('div', { 'class': 'field' }, [el('label', { 'for': 'upload-file', text: t('upload.choose') }), input]), picked, el('p', { 'class': 'row' }, button));
return parts;
}
function fillIncoming() { if (byId('incoming')) { add(clear(byId('incoming')), incomingParts()); } }
var HOME_TOPICS = ['first_aid', 'checklists', 'water', 'food', 'power', 'shelter', 'comms', 'meet', 'maps', 'guides', 'calculators', 'reference', 'downloads', 'games'];
var HOME_THEMES = ['harbor', 'forest', 'indigo'];
var HOME_FEATURED = 4;
var guideTitles = {};
function loadGuideTitles() {
var id = CONFIG.guides[language] ? language : 'en';
if (guideTitles[id]) { return Promise.resolve(guideTitles[id]); }
return call('GET', CONFIG.guides[id], { answer: 'guide-document.json', timeout: 30000, cache: 'default' }).then(function (document) {
guideTitles[id] = document.guides.map(function (guide) { return ['guide:' + guide.id, t('home.featured.guide', { title: guide.title })]; });
return guideTitles[id];
});
}
function featuredChoices(guides, chosenNow) {
var packages = owner.state.content.packages.map(function (one) { return ['package:' + one.id, t('home.featured.package', { title: pick(one.title) })]; });
var all = [['', t('home.featured.none')]].concat(guides || [], packages);
chosenNow.forEach(function (ref) { if (!all.some(function (one) { return one[0] === ref; })) { all.push([ref, ref.slice(ref.indexOf(':') + 1)]); } });
return all;
}
function featuredSelects(guides, chosenNow) {
var choices = featuredChoices(guides, chosenNow);
var slots = [];
for (var i = 0; i < HOME_FEATURED; i++) {
slots.push(field({ id: 'home-featured-' + i, name: i ? 'featured-' + i : 'featured', label: t('home.featured.slot', { n: i + 1 }), value: chosenNow[i] || '', choices: choices }));
}
return slots;
}
function fillFeatured(place, guides, stored) {
if (!place.isConnected) { return; }
var picked = stored.slice();
var selects = place.querySelectorAll('select');
if (selects.length) { picked = Array.prototype.map.call(selects, function (one) { return one.value; }); }
add(clear(place), featuredSelects(guides, picked));
}
function homeBody(form) {
var body = { theme: chosen(form, 'theme') || 'harbor' };
var name = byId('home-name').value.trim();
if (name) { body.name = name; }
var en = byId('home-welcome-en').value.trim();
var es = byId('home-welcome-es').value.trim();
if (es && !en) { return fieldProblem(form, 'welcome', t('check.empty')) || null; }
if (en) { body.welcome = es ? { en: en, es: es } : { en: en }; }
body.hidden = HOME_TOPICS.filter(function (topic) { return !form.querySelector('input[name="topic"][value="' + topic + '"]').checked; });
body.featured = [];
for (var i = 0; i < HOME_FEATURED; i++) {
var ref = byId('home-featured-' + i).value;
if (ref && body.featured.indexOf(ref) === -1) { body.featured.push(ref); }
}
return body;
}
PANELS.home = function () {
var home = owner.state.home;
var welcome = home.welcome || {};
var featured = el('div', { 'class': 'fields', id: 'home-featured' }, featuredSelects(null, home.featured));
loadGuideTitles().then(function (guides) { fillFeatured(featured, guides, home.featured); }, function () { return; });
return [el('p', { 'class': 'message', id: 'home-message', role: 'status', hidden: true }), card(t('home.title.admin'), [sendForm('home-form', [
guestLayouts(featured),
field({ id: 'home-name', name: 'name', label: t('home.name'), value: home.name || '', hint: t('home.name.hint'), attrs: { maxlength: '40' } }),
field({ id: 'home-welcome-en', name: 'welcome', label: t('home.welcome.en'), type: 'textarea', value: welcome.en, hint: t('home.welcome.hint'), attrs: { maxlength: '280' } }),
field({ id: 'home-welcome-es', label: t('home.welcome.es'), type: 'textarea', value: welcome.es, attrs: { maxlength: '280', lang: 'es' } }),
choiceCards('theme', t('home.theme'), HOME_THEMES.map(function (theme) { return [theme, t('home.theme.' + theme)]; }), home.theme),
el('fieldset', { 'class': 'choices', 'data-field': 'hidden' }, [
el('legend', { text: t('home.topics') }), el('p', { 'class': 'hint', text: t('home.topics.hint') }),
el('div', { 'class': 'checks' }, HOME_TOPICS.map(function (topic) {
return el('label', { 'class': 'check' }, [el('input', { type: 'checkbox', name: 'topic', value: topic, checked: home.hidden.indexOf(topic) === -1 }), el('span', { text: t('topic.' + topic) })]);
}))
]),
el('fieldset', { 'class': 'choices' }, [el('legend', { text: t('home.featured') }), el('p', { 'class': 'hint', text: t('home.featured.hint') }), featured])
], t('save'), function (form) {
var body = homeBody(form);
if (!body) { return null; }
return send('PUT', 'home', body).then(function () { showTab('home', true); say(byId('home-message'), t('home.saved'), 'good'); });
}, el('a', { 'class': 'btn quiet', href: CONFIG.pages.guest, target: '_blank', rel: 'noopener', id: 'home-see', text: t('home.see') }))])];
};
function guestLayouts(place) {
var presets = [["household",["guide:family-plan","guide:water-store","guide:food-outage"],[""]],["community",["guide:messages","guide:water-safe","guide:weather-radio"],["games"]],["shelter",["guide:shelter-in-place","guide:water-safe","guide:food-store"],["games","reference"]],["travel",["guide:evacuate","guide:phone-battery","guide:messages"],["games","reference","shelter"]],["info",["guide:water-advisory","guide:weather-radio","guide:power-outage"],["games","meet","calculators"]]];
var names = { household: t('layout.household'), community: t('layout.community'), shelter: t('layout.shelter'), travel: t('layout.travel'), info: t('layout.info') };
var status = el('p', { role: 'status' });
return el('fieldset', { 'class': 'choices' }, [
el('legend', { text: t('layout.title') }),
el('p', { 'class': 'hint', text: t('layout.help') }),
el('div', { 'class': 'fields' }, presets.map(function (preset) {
return el('button', { type: 'button', 'class': 'btn quiet', id: 'layout-' + preset[0], text: names[preset[0]], on: { click: function () {
var form = byId('home-form');
Array.prototype.forEach.call(form.querySelectorAll('input[name="topic"]'), function (input) {
if (input.value !== 'maps' && input.value !== 'downloads') { input.checked = preset[2].indexOf(input.value) === -1; }
});
add(clear(place), featuredSelects(guideTitles[CONFIG.guides[language] ? language : 'en'] || [], preset[1]));
status.textContent = t('layout.ready');
} } });
})),
status
]);
}
var owner = { token: null, idle: 900, state: null, tab: 'overview', newCode: null };
var lastTouch = Date.now();
var checkTimer = null;
function send(method, path, body, answer) {
return call(method, '/api/v1/admin/' + path, { answer: answer || 'admin-state.json', body: body, timeout: 30000, headers: owner.token ? { 'X-Life-Raft-Token': owner.token } : {} }).then(function (data) {
if (!answer) { owner.state = data; watchChecks(); }
return data;
}, function (problem) {
if (problem.code === 'not_signed_in') { signedOut(t('session.ended')); }
throw problem;
});
}
function begin() {
call('GET', '/api/v1/admin/session', { answer: 'session.json' }).then(function (session) {
if (session.signed_in) { signedIn(session); } else { showSignIn(); }
}, function (problem) {
var fresh = problem.kind === 'refused' && problem.code === 'not_found';
showOutside([el('h1', { text: t(fresh ? 'admin.no_owner' : 'admin.unreachable') }), el('p', { role: 'status', text: fresh ? t('admin.no_owner.text') : explain(problem) }),
fresh ? el('a', { 'class': 'btn', href: CONFIG.pages.setup, text: t('admin.to_setup') }) : el('button', { type: 'button', 'class': 'btn', text: t('again'), on: { click: begin } })]);
});
}
function showOutside(parts) {
byId('tabs').hidden = true;
byId('sign-out').hidden = true;
add(clear(byId('panel')), el('section', { 'class': 'card narrow' }, parts));
}
function signedIn(session) {
owner.token = session.token;
owner.idle = session.idle_seconds;
lastTouch = Date.now();
return send('GET', 'state').then(function () {
byId('sign-out').hidden = false;
if (session.recovery_code) { showNewCode(session.recovery_code); } else { showTab(readTab()); }
}, function (problem) { if (problem.code !== 'not_signed_in') { showOutside([el('p', { role: 'alert', text: explain(problem) }), el('button', { type: 'button', 'class': 'btn', text: t('again'), on: { click: begin } })]); } });
}
function signedOut(text) {
stopSending();
owner.token = null;
owner.state = null;
clearTimeout(checkTimer);
showSignIn(text);
}
function phoneTime() { return Math.floor(Date.now() / 1000); }
function sendForm(id, parts, label, action, extra) {
var place = el('p', { 'class': 'message', hidden: true });
var button = el('button', { type: 'submit', 'class': 'btn', text: label });
var form = el('form', { id: id, novalidate: true, on: {
submit: function (event) {
event.preventDefault();
clearProblems(form);
say(place, '');
var work = action(form, place);
if (!work) { return; }
button.disabled = true;
say(place, t('working'), 'busy');
work.then(function (text) { button.disabled = false; if (text !== undefined) { say(place, text, 'good'); } }, function (problem) { button.disabled = false; if (form.isConnected) { showProblem(form, problem, place); } });
}
} }, parts.concat([place, el('p', { 'class': 'row' }, [button].concat(extra || []))]));
return form;
}
function showSignIn(text) {
showOutside([
el('h1', { text: t('signin.title') }), text ? el('p', { 'class': 'callout', role: 'status', text: text }) : null,
sendForm('sign-in-form', [field({ id: 'sign-in-pass', name: 'passphrase', label: t('passphrase'), type: 'password', attrs: { autocomplete: 'current-password', maxlength: '128' } })], t('signin.button'), function (form) {
var typed = byId('sign-in-pass').value;
if (!typed) { return fieldProblem(form, 'passphrase', t('check.empty')) || null; }
return call('POST', '/api/v1/admin/session', { answer: 'session.json', timeout: 30000, body: { passphrase: typed, client_time: phoneTime() } }).then(function (session) { signedIn(session); });
}, el('button', { type: 'button', 'class': 'btn quiet', id: 'forgot', text: t('signin.forgot'), on: { click: showRecover } }))
]);
}
function showRecover() {
showOutside([
el('h1', { text: t('recover.title') }), el('p', { text: t('recover.text') }),
sendForm('recover-form', [
field({ id: 'recover-code', name: 'recovery_code', label: t('recover.code'), attrs: { autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: '40' } }),
field({ id: 'recover-pass', name: 'passphrase', label: t('passphrase.new'), type: 'password', hint: t('passphrase.hint'), attrs: { autocomplete: 'new-password', maxlength: '128' } }),
field({ id: 'recover-pass2', label: t('passphrase.repeat'), type: 'password', attrs: { autocomplete: 'new-password', maxlength: '128' } })
], t('recover.button'), function (form) {
var code = byId('recover-code').value.trim();
if (code.replace(/[^0-9A-Za-z]/g, '').length !== 24) { return fieldProblem(form, 'recovery_code', t('check.code')) || null; }
var problem = passphraseProblem(byId('recover-pass').value);
if (problem) { return fieldProblem(form, 'passphrase', problem) || null; }
if (byId('recover-pass').value !== byId('recover-pass2').value) { return fieldProblem(form, 'recover-pass2', t('check.repeat')) || null; }
return call('POST', '/api/v1/admin/recover', { answer: 'session.json', timeout: 30000, body: { recovery_code: code.length < 24 ? code : code.slice(0, 40), passphrase: byId('recover-pass').value, client_time: phoneTime() } }).then(function (session) { signedIn(session); });
}, el('button', { type: 'button', 'class': 'btn quiet', text: t('back'), on: { click: function () { showSignIn(); } } })),
el('p', { 'class': 'hint', text: t('recovery.lost') })
]);
}
function showNewCode(code) {
byId('tabs').hidden = true;
add(clear(byId('panel')), el('section', { 'class': 'card narrow' }, [
el('h1', { text: t('recovery.title') }), el('p', { text: t('recovery.text') }), secretValue(code, 'new-recovery-code'), el('p', { text: t('recovery.lost') }),
el('button', { type: 'button', 'class': 'btn', id: 'code-written', text: t('recovery.written'), on: { click: function () { showTab(readTab()); } } })
]));
}
var TABS = ['overview', 'hotspot', 'notices', 'home', 'messages', 'plan', 'content', 'update', 'security', 'diagnostics'];
function readTab() { var name = location.hash.slice(1); return TABS.indexOf(name) === -1 ? 'overview' : name; }
function showTab(name, keepPlace) {
if (!owner.state) { return; }
if (keepPlace && owner.tab !== name) { paintTabs(); return; }
owner.tab = name;
byId('tabs').hidden = false;
paintTabs();
add(clear(byId('panel')), [el('h1', { id: 'tab-title', tabindex: '-1', text: t('tab.' + name) })].concat(PANELS[name]()));
if (!keepPlace) { byId('tab-title').focus({ preventScroll: true }); window.scrollTo(0, 0); }
}
function paintTabs() {
if (!owner.state || byId('tabs').hidden) { return; }
var waiting = owner.state.board.waiting + owner.state.safety.help;
add(clear(byId('tabs')), TABS.map(function (tab) {
var text = t('tab.' + tab) + (tab === 'messages' && waiting ? ' (' + formatNumber(waiting) + ')' : '');
return el('a', { href: '#' + tab, 'data-tab': tab, 'aria-current': tab === owner.tab ? 'page' : null, text: text });
}));
}
function refillQuietly() {
var list = byId('package-list');
if (owner.tab === 'content' && list && !list.querySelector('[role="alertdialog"]')) { fillPackages(); }
if (owner.tab === 'content' && byId('upload-checking')) { fillIncoming(); }
}
function watchChecks() {
clearTimeout(checkTimer);
var arrival = owner.state.content.incoming;
if (!(arrival && arrival.state === 'checking') && !owner.state.content.packages.some(function (one) { return one.state === 'checking'; })) { return; }
checkTimer = setTimeout(function () {
send('GET', 'state').then(refillQuietly, function () { return; });
}, 1500);
}
function signOut(text) {
send('DELETE', 'session', undefined, 'session.json').then(null, function () { return; }).then(function () { signedOut(text || t('session.out')); });
}
function goodbye(result, title, parts) {
owner.token = null;
owner.state = null;
showOutside([el('h1', { text: title })].concat(parts));
if (result.action === 'guest_mode' || result.action === 'reset' || result.action === 'owner_wifi') { return; }
var place = el('p', { role: 'status', id: 'restart-state', text: t('restart.waiting') });
byId('panel').firstChild.appendChild(place);
waitForMini(180, function (catalog) {
add(clear(place), [t('restart.back', { version: catalog.firmware }) + ' ', el('button', { type: 'button', 'class': 'btn', text: t('signin.button'), on: { click: begin } })]);
}, function () { place.textContent = t('restart.gave_up'); });
}
document.addEventListener('DOMContentLoaded', function () {
loadPreferences();
translatePage();
setUpDisplayControls();
byId('skip').addEventListener('click', function (event) { event.preventDefault(); byId('main').focus(); });
byId('sign-out').addEventListener('click', function () { signOut(); });
window.addEventListener('hashchange', function () { showTab(readTab()); });
languageListeners.push(function () { if (owner.state) { showTab(owner.tab, true); } else if (byId('sign-in-form')) { showSignIn(); } });
['pointerdown', 'keydown'].forEach(function (type) { document.addEventListener(type, function () { lastTouch = Date.now(); }); });
setInterval(function () { if (owner.token && Date.now() - lastTouch > owner.idle * 1000) { signOut(t('session.ended')); } }, 10000);
begin();
});
})();
