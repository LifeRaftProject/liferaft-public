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
var CONFIG = {"version":"0.1.3","content":"2026.12.26","pages":{"guest":"index.html","setup":"setup.html","admin":"admin.html"}};
var TEXT = {"en":{"skip":"Skip to the content","lang.change":"Change language","display":"Display","theme.auto":"Automatic","theme.light":"Light","theme.dark":"Dark","text.large":"Large text","contrast.high":"High contrast","loading":"Loading…","again":"Try again","reload":"Reload","hours.one":"1 hour","hours.many":"{n} hours","minutes.one":"1 minute","minutes.many":"{n} minutes","seconds.one":"1 second","seconds.many":"{n} seconds","problem.offline":"The Mini isn't answering. Check that your phone is on its Wi-Fi.","problem.timeout":"The Mini took too long to answer.","problem.invalid":"The Mini's answer can't be read by this page.","problem.internal":"Something went wrong. Nothing was changed.","problem.wait":"Try again in {time}.","error.not_found":"The Mini doesn't have this.","error.busy":"The Mini is busy.","error.storage":"The memory card can't be read.","error.too_many_tries":"Too many tries.","board.category.general":"General","board.category.information":"Information","board.category.supplies":"Supplies","board.category.looking_for":"Looking for someone","board.category.help":"Help requested","board.category.safety":"Safety update","board.category.community":"Community coordination","notice.urgent":"Urgent notice","notice.info":"Notice","notice.important":"Important notice","notice.from":"From: {name}","notice.posted":"Posted {time}","notice.until":"Until {time}","notice.read":"Read all","foot.changes":"What’s new","foot.project":"Project website (needs internet):","topic.first_aid":"First aid","topic.checklists":"Checklists","topic.water":"Water","topic.food":"Food","topic.power":"Power","topic.shelter":"Shelter and hazards","topic.comms":"Reach others","topic.maps":"Maps","topic.guides":"Be prepared","topic.calculators":"Calculators","topic.reference":"Reference","topic.downloads":"Keep a copy","topic.games":"Games","topic.meet":"Find each other","topic.safety":"Are you OK?","back":"Back","next":"Next","cancel":"Cancel","secret.show":"Show","secret.hide":"Hide","passphrase":"Passphrase","passphrase.new":"New passphrase","passphrase.repeat":"The same passphrase again","passphrase.hint":"At least 12 characters. Four or five random words work well.","hotspot.name":"Wi-Fi name for guests","hotspot.name.hint":"Everybody nearby can see this name. Don't use your own name or address.","hotspot.access":"Who can join","access.password":"With a password","access.password.about":"You give the guest card to the people you choose.","access.open":"Open for everybody nearby","access.open.about":"Nobody needs a password. Others nearby could read along.","hotspot.session":"Length of a visit","hotspot.session.none":"No limit","hotspot.guests":"Phones at the same time","power.mode":"Power mode","mode.EMERGENCY":"Always on","mode.EMERGENCY.about":"The guest Wi-Fi stays on as long as there is power.","mode.CONSERVATION":"Save power","mode.CONSERVATION.about":"The guest Wi-Fi is on for part of each hour.","mode.TRAVEL":"On request","mode.TRAVEL.about":"The guest Wi-Fi starts for 30 minutes when you press the button. On a Mini without a button, when you plug it in.","region.country":"Country","region.none":"Not set","region.other":"Another country","region.number":"Emergency number","region.number.hint":"Guests see this number on every page. Check that it is right where you are.","region.unset":"Not set","recovery.title":"Write down your recovery code","recovery.text":"If you forget the passphrase, only this code lets you back in. It is shown this one time.","recovery.lost":"Without the passphrase and without this code nobody can open the settings, not even the maker. You would have to erase the Mini with the installer and set it up again.","guest_mode.start":"Start the guest Wi-Fi now","guest_mode.started":"The guest Wi-Fi is starting. This owner network closes now, so your phone loses the connection. To open it again, hold the Mini's button for 10 seconds. On a Mini without a button, plug it in three times in a row and unplug it after about 3 seconds each time; the third time, leave it in.","card.join":"Join the Wi-Fi","card.open":"Open the page","card.password":"Password","card.none":"None","card.address":"Address","card.text":"Emergency guides without internet. Scan code 1, then code 2.","card.print":"Print this card","fact.mini":"This Mini","fact.version":"Version","fact.card":"Memory card","check.passphrase.short":"Use at least 12 characters.","check.passphrase.long":"Use at most 128 characters.","check.passphrase.simple":"Too simple. Use more different characters.","check.repeat":"The two entries are different.","check.name.empty":"Enter a name.","check.name.long":"Too long for a Wi-Fi name.","check.wifi_password":"Use 8 to 63 letters without accents, numbers or signs.","check.number":"Enter 2 to 6 digits, or choose \"Not set\".","error.bad_value":"The Mini doesn't accept this value.","error.bad_request":"The Mini couldn't read the request.","error.forbidden":"The Mini refused this request. Open the page at http://192.168.219.1/ and try again.","error.not_stored":"The Mini couldn't store this. The old settings are still in place.","page.setup":"Setup","setup.steps":"Steps","setup.step":"Step {n} of {all}:","setup.welcome.short":"Start","setup.passphrase.short":"Passphrase","setup.hotspot.short":"Wi-Fi","setup.place.short":"Place","setup.review.short":"Check","setup.welcome.title":"Set up your Life Raft Mini","setup.welcome.text":"Five short steps. The Mini stores nothing until you finish the last one, and everything stays on the Mini.","setup.time":"The Mini has no clock of its own and takes the time from your phone.","setup.card.ok":"Found","setup.card.none":"None. The built-in guides work without it.","setup.card.error":"Can't be read. The Mini never formats a card by itself.","fact.phone_time":"Time on your phone","setup.passphrase.title":"Choose a passphrase","setup.passphrase.text":"It protects the settings of this Mini. Guests never need it.","setup.hotspot.title":"Wi-Fi for guests","setup.hotspot.text":"Phones that join see the guides, your notices and what you publish. They can't see the settings.","hotspot.password":"Password for guests","hotspot.password.hint":"This one was made at random. You can change it.","setup.place.title":"Emergency number and power","setup.place.text":"The guides and the emergency button use this number.","setup.review.title":"Is everything right?","setup.review.text":"The Mini stores this now. You can change it later.","check.same":"Choose something other than your passphrase.","setup.hidden":"Chosen, not shown here","setup.finish":"Set up the Mini","setup.storing":"The Mini is storing the settings…","setup.unsure":"If this keeps happening, reload the page to see whether the Mini already has an owner.","setup.owned":"This Mini already has an owner.","setup.to_owner":"Open the owner page","setup.done":"The Mini is ready","owner_network.title":"Your owner network","owner_network.text":"Hold the Mini's button for 10 seconds to open this network for 15 minutes. On a Mini without a button, plug it in three times in a row and unplug it after about 3 seconds each time; the third time, leave it in. Its password has changed, so write it down too.","setup.guests":"Card for your guests","setup.profile":"Import setup YAML","setup.profile.hint":"Paste a setup profile. Only supported settings are accepted. Nothing is saved until the final step.","setup.secretinput":"Optional private named secrets (never share)","setup.apply":"Review imported settings","setup.profile.error":"Profile could not be read or contains unsupported settings. Check the configuration and try again.","setup.generate":"Generate unique password","setup.reveal":"Show or hide passphrase","setup.keep":"Save your passphrase privately before continuing.","setup.random.error":"Secure randomness is unavailable. Choose your own passphrase.","setup.ownerqr":"Private owner Wi-Fi QR","setup.ownerqr.hint":"This code contains the owner network password. Keep it private and do not print it on public signs.","setup.profile.example":"schema_version: 2","setup.profile.defaults":"Use secure defaults","setup.profile.file":"Open a YAML file (optional)","setup.profile.loaded":"Profile loaded. Review it before applying.","setup.secretfile":"Open a secrets file (optional, private)","setup.profile.line":"Line {line}: {text}","setup.profile.e.too_large":"The profile is too large. It can have 8192 characters.","setup.profile.e.syntax":"This is not \"name: value\". Use two spaces for each level, and quotes around text with special characters.","setup.profile.e.duplicate":"{path} appears twice.","setup.profile.e.version":"schema_version must be 1 or 2.","setup.profile.e.section":"{path} is a group of settings. Put its settings on the lines below it.","setup.profile.e.unknown":"{path} is not a setting of the first setup.","setup.profile.e.instead":"{path} is not a setting of the first setup. Use {hint} instead.","setup.profile.e.choice":"{path} must be one of: {choices}.","setup.profile.e.range":"{path} must be a whole number from {min} to {max}.","setup.profile.e.ssid":"guest.ssid must be a name of 1 to 32 bytes.","setup.profile.e.country":"region.country must be a two-letter country code in capitals, or null.","setup.profile.e.number":"region.emergency_number must be 2 to 6 digits, or null.","setup.profile.e.plain_password":"{path} has a password written into it. A profile never does. Write !secret and a name, and give the password separately.","setup.profile.e.secret_name":"{path} must name a secret: small letters, digits and _.","setup.profile.e.mode":"{path}: password_mode does not agree with the password setting next to it.","setup.profile.e.open_password":"An open guest network has no password. Remove the guest password settings.","setup.profile.e.hardware":"device.hardware must be auto, xiao-esp32s3-sense or esp32-classic-4mb.","setup.profile.e.wrong_board":"This profile is for {value}. This Mini is {board}.","setup.profile.e.secrets_syntax":"In the secrets, this is not name: \"value\".","setup.profile.e.secret_missing":"The secret \"{name}\" was not given.","setup.profile.e.secret_owner":"The secret \"{name}\" must be 12 to 128 characters.","setup.profile.e.secret_guest":"The secret \"{name}\" must be 8 to 63 plain keyboard characters.","setup.profile.e.same_password":"The guest Wi-Fi password must differ from the owner passphrase.","setup.quick.title":"Set up your Life Raft Mini","setup.quick.text":"You are connected to the private setup Wi-Fi. Choose your permanent Admin password. No separate login is needed yet.","setup.quick.name":"Guest Wi-Fi name (optional)","setup.quick.defaults":"Open access lets anyone nearby join. Choose With a password for a generated guest password. Admin stays private.","setup.quick.advanced":"Advanced settings or import YAML","setup.quick.save":"Download private recovery details (optional)","setup.quick.private":"PRIVATE — do not share with guests."},"es":{"skip":"Ir al contenido","lang.change":"Cambiar idioma","display":"Pantalla","theme.auto":"Automático","theme.light":"Claro","theme.dark":"Oscuro","text.large":"Texto grande","contrast.high":"Alto contraste","loading":"Cargando…","again":"Intentar de nuevo","reload":"Volver a cargar","hours.one":"1 hora","hours.many":"{n} horas","minutes.one":"1 minuto","minutes.many":"{n} minutos","seconds.one":"1 segundo","seconds.many":"{n} segundos","problem.offline":"La Mini no responde. Compruebe que su teléfono está en su Wi-Fi.","problem.timeout":"La Mini tardó demasiado en responder.","problem.invalid":"Esta página no puede leer la respuesta de la Mini.","problem.internal":"Algo salió mal. No se cambió nada.","problem.wait":"Intente de nuevo en {time}.","error.not_found":"La Mini no tiene esto.","error.busy":"La Mini está ocupada.","error.storage":"No se puede leer la tarjeta de memoria.","error.too_many_tries":"Demasiados intentos.","board.category.general":"General","board.category.information":"Información","board.category.supplies":"Provisiones","board.category.looking_for":"Busco a alguien","board.category.help":"Se pide ayuda","board.category.safety":"Aviso de seguridad","board.category.community":"Coordinación vecinal","notice.urgent":"Aviso urgente","notice.info":"Aviso","notice.important":"Aviso importante","notice.from":"De: {name}","notice.posted":"Publicado el {time}","notice.until":"Hasta el {time}","notice.read":"Leer todo","foot.changes":"Novedades","foot.project":"Sitio del proyecto (necesita internet):","topic.first_aid":"Primeros auxilios","topic.checklists":"Listas de verificación","topic.water":"Agua","topic.food":"Comida","topic.power":"Electricidad","topic.shelter":"Refugio y peligros","topic.comms":"Comunicarse","topic.maps":"Mapas","topic.guides":"Prepararse","topic.calculators":"Calculadoras","topic.reference":"Consulta","topic.downloads":"Guardar una copia","topic.games":"Juegos","topic.meet":"Punto de encuentro","topic.safety":"¿Está bien?","back":"Volver","next":"Siguiente","cancel":"Cancelar","secret.show":"Mostrar","secret.hide":"Ocultar","passphrase":"Frase de acceso","passphrase.new":"Nueva frase de acceso","passphrase.repeat":"La misma frase otra vez","passphrase.hint":"Al menos 12 caracteres. Cuatro o cinco palabras al azar funcionan bien.","hotspot.name":"Nombre del Wi-Fi para visitantes","hotspot.name.hint":"Todos los que estén cerca ven este nombre. No use su nombre ni su dirección.","hotspot.access":"Quién puede entrar","access.password":"Con contraseña","access.password.about":"Usted da la tarjeta a las personas que elija.","access.open":"Abierto para todos los que estén cerca","access.open.about":"Nadie necesita contraseña. Otras personas cercanas podrían leer lo que se envía.","hotspot.session":"Duración de una visita","hotspot.session.none":"Sin límite","hotspot.guests":"Teléfonos a la vez","power.mode":"Modo de energía","mode.EMERGENCY":"Siempre encendida","mode.EMERGENCY.about":"El Wi-Fi para visitantes sigue encendido mientras haya energía.","mode.CONSERVATION":"Ahorrar energía","mode.CONSERVATION.about":"El Wi-Fi para visitantes se enciende una parte de cada hora.","mode.TRAVEL":"A petición","mode.TRAVEL.about":"El Wi-Fi para visitantes empieza por 30 minutos cuando usted pulsa el botón. En una Mini sin botón, cuando la conecta a la corriente.","region.country":"País","region.none":"Sin definir","region.other":"Otro país","region.number":"Número de emergencia","region.number.hint":"Los visitantes ven este número en todas las páginas. Compruebe que sea correcto donde usted está.","region.unset":"Sin definir","recovery.title":"Anote su código de recuperación","recovery.text":"Si olvida la frase de acceso, solo este código le permite volver a entrar. Se muestra solo esta vez.","recovery.lost":"Sin la frase y sin este código nadie puede abrir los ajustes, ni siquiera el fabricante. Tendría que borrar la Mini con el instalador y configurarla de nuevo.","guest_mode.start":"Iniciar ahora el Wi-Fi para visitantes","guest_mode.started":"El Wi-Fi para visitantes está empezando. Esta red del dueño se cierra ahora, así que su teléfono pierde la conexión. Para abrirla otra vez, mantenga pulsado el botón de la Mini 10 segundos. En una Mini sin botón, conéctela a la corriente tres veces seguidas y desconéctela cada vez a los 3 segundos más o menos; la tercera vez, déjela conectada.","card.join":"Conectarse al Wi-Fi","card.open":"Abrir la página","card.password":"Contraseña","card.none":"Ninguna","card.address":"Dirección","card.text":"Guías de emergencia sin internet. Escanee el código 1 y después el código 2.","card.print":"Imprimir esta tarjeta","fact.mini":"Esta Mini","fact.version":"Versión","fact.card":"Tarjeta de memoria","check.passphrase.short":"Use al menos 12 caracteres.","check.passphrase.long":"Use como máximo 128 caracteres.","check.passphrase.simple":"Demasiado simple. Use más caracteres distintos.","check.repeat":"Las dos entradas son diferentes.","check.name.empty":"Escriba un nombre.","check.name.long":"Demasiado largo para un nombre de Wi-Fi.","check.wifi_password":"Use de 8 a 63 letras sin acento, números o signos.","check.number":"Escriba de 2 a 6 cifras, o elija \"Sin definir\".","error.bad_value":"La Mini no acepta este valor.","error.bad_request":"La Mini no pudo leer la solicitud.","error.forbidden":"La Mini rechazó esta solicitud. Abra la página en http://192.168.219.1/ e intente de nuevo.","error.not_stored":"La Mini no pudo guardarlo. Los ajustes anteriores siguen vigentes.","page.setup":"Configuración","setup.steps":"Pasos","setup.step":"Paso {n} de {all}:","setup.welcome.short":"Inicio","setup.passphrase.short":"Frase","setup.hotspot.short":"Wi-Fi","setup.place.short":"Lugar","setup.review.short":"Revisar","setup.welcome.title":"Configure su Life Raft Mini","setup.welcome.text":"Cinco pasos cortos. La Mini no guarda nada hasta que termine el último, y todo se queda en la Mini.","setup.time":"La Mini no tiene reloj propio y toma la hora de su teléfono.","setup.card.ok":"Encontrada","setup.card.none":"Ninguna. Las guías incluidas funcionan sin ella.","setup.card.error":"No se puede leer. La Mini nunca formatea una tarjeta por sí sola.","fact.phone_time":"Hora de su teléfono","setup.passphrase.title":"Elija una frase de acceso","setup.passphrase.text":"Protege los ajustes de esta Mini. Los visitantes nunca la necesitan.","setup.hotspot.title":"Wi-Fi para visitantes","setup.hotspot.text":"Los teléfonos que se conectan ven las guías, sus avisos y lo que usted publique. No pueden ver los ajustes.","hotspot.password":"Contraseña para visitantes","hotspot.password.hint":"Esta se creó al azar. Puede cambiarla.","setup.place.title":"Número de emergencia y energía","setup.place.text":"Las guías y el botón de emergencia usan este número.","setup.review.title":"¿Está todo bien?","setup.review.text":"La Mini guarda esto ahora. Puede cambiarlo después.","check.same":"Elija algo distinto de su frase de acceso.","setup.hidden":"Elegida, no se muestra aquí","setup.finish":"Configurar la Mini","setup.storing":"La Mini está guardando los ajustes…","setup.unsure":"Si sigue ocurriendo, vuelva a cargar la página para ver si la Mini ya tiene dueño.","setup.owned":"Esta Mini ya tiene dueño.","setup.to_owner":"Abrir la página del dueño","setup.done":"La Mini está lista","owner_network.title":"Su red de dueño","owner_network.text":"Mantenga pulsado el botón de la Mini 10 segundos para abrir esta red durante 15 minutos. En una Mini sin botón, conéctela a la corriente tres veces seguidas y desconéctela cada vez a los 3 segundos más o menos; la tercera vez, déjela conectada. Su contraseña ha cambiado, así que anótela también.","setup.guests":"Tarjeta para sus visitantes","setup.profile":"Importar configuración YAML","setup.profile.hint":"Pegue un perfil de configuración. Solo se aceptan los ajustes compatibles. No se guarda nada hasta el último paso.","setup.secretinput":"Secretos privados opcionales (no compartir)","setup.apply":"Revisar ajustes importados","setup.profile.error":"No se pudo leer el perfil o contiene ajustes incompatibles. Revise la configuración.","setup.generate":"Generar contraseña única","setup.reveal":"Mostrar u ocultar frase de acceso","setup.keep":"Guarde su frase de acceso en privado antes de continuar.","setup.random.error":"No hay aleatoriedad segura. Elija su propia frase de acceso.","setup.ownerqr":"QR privado de Wi-Fi del dueño","setup.ownerqr.hint":"Este código contiene la contraseña de la red del dueño. Manténgalo privado y no lo imprima en letreros públicos.","setup.profile.example":"Perfil YAML, versión 2","setup.profile.defaults":"Usar ajustes seguros","setup.profile.file":"Abrir un archivo YAML (opcional)","setup.profile.loaded":"Perfil cargado. Revísalo antes de aplicarlo.","setup.secretfile":"Abrir un archivo de secretos (opcional, privado)","setup.profile.line":"Línea {line}: {text}","setup.profile.e.too_large":"El perfil es demasiado grande. Puede tener 8192 caracteres.","setup.profile.e.syntax":"Esto no es «nombre: valor». Use dos espacios por nivel y comillas en el texto con caracteres especiales.","setup.profile.e.duplicate":"{path} aparece dos veces.","setup.profile.e.version":"schema_version debe ser 1 o 2.","setup.profile.e.section":"{path} es un grupo de ajustes. Escriba sus ajustes en las líneas de abajo.","setup.profile.e.unknown":"{path} no es un ajuste de la primera configuración.","setup.profile.e.instead":"{path} no es un ajuste de la primera configuración. Use {hint}.","setup.profile.e.choice":"{path} debe ser uno de: {choices}.","setup.profile.e.range":"{path} debe ser un número entero de {min} a {max}.","setup.profile.e.ssid":"guest.ssid debe ser un nombre de 1 a 32 bytes.","setup.profile.e.country":"region.country debe ser un código de país de dos letras mayúsculas, o null.","setup.profile.e.number":"region.emergency_number debe tener de 2 a 6 cifras, o ser null.","setup.profile.e.plain_password":"{path} tiene una contraseña escrita. Un perfil nunca la tiene. Escriba !secret y un nombre, y dé la contraseña aparte.","setup.profile.e.secret_name":"{path} debe nombrar un secreto: letras minúsculas, cifras y _.","setup.profile.e.mode":"{path}: password_mode no coincide con el ajuste de contraseña de al lado.","setup.profile.e.open_password":"Una red de invitados abierta no tiene contraseña. Quite sus ajustes de contraseña.","setup.profile.e.hardware":"device.hardware debe ser auto, xiao-esp32s3-sense o esp32-classic-4mb.","setup.profile.e.wrong_board":"Este perfil es para {value}. Este Mini es {board}.","setup.profile.e.secrets_syntax":"En los secretos, esto no es nombre: \"valor\".","setup.profile.e.secret_missing":"No se dio el secreto «{name}».","setup.profile.e.secret_owner":"El secreto «{name}» debe tener de 12 a 128 caracteres.","setup.profile.e.secret_guest":"El secreto «{name}» debe tener de 8 a 63 caracteres sencillos del teclado.","setup.profile.e.same_password":"La contraseña Wi-Fi de invitados debe ser distinta de la frase del dueño.","setup.quick.title":"Configura tu Life Raft Mini","setup.quick.text":"Estás conectado a la red privada de configuración. Elige tu contraseña de administración permanente. Aún no necesitas iniciar sesión.","setup.quick.name":"Nombre de Wi-Fi para invitados (opcional)","setup.quick.defaults":"Con acceso abierto, cualquiera cerca puede entrar. Elige una contraseña generada para limitar el acceso. Admin sigue siendo privado.","setup.quick.advanced":"Ajustes avanzados o importar YAML","setup.quick.save":"Descargar datos privados de recuperación (opcional)","setup.quick.private":"PRIVADO — no compartir con invitados."}};
var SCHEMAS = {"accepted.json":{"type":"object","required":["schema","action","in_seconds","next_owner_network"],"properties":{"schema":{"const":"liferaft.accepted/1"},"action":{"enum":["restart","guest_mode","activate_update","owner_wifi","reset"]},"in_seconds":{"type":"integer","minimum":0,"maximum":60},"next_owner_network":{"type":["object","null"],"required":["ssid","password"],"properties":{"ssid":{"$ref":"common.json#/$defs/wifiName"},"password":{"$ref":"common.json#/$defs/wifiPassword"}}}}},"announcement.json":{"type":"object","required":["id","level","title","message","posted","expires"],"properties":{"id":{"type":"string","pattern":"^n-[0-9a-f]{8}$"},"level":{"enum":["urgent","important","info"]},"title":{"$ref":"common.json#/$defs/shortText"},"message":{"$ref":"common.json#/$defs/longText"},"source":{"$ref":"common.json#/$defs/shortText"},"posted":{"$ref":"common.json#/$defs/unixTimeOrNull"},"starts":{"$ref":"common.json#/$defs/unixTime"},"pinned":{"type":"boolean"},"category":{"$ref":"common.json#/$defs/category"},"expires":{"$ref":"common.json#/$defs/unixTimeOrNull"}}},"common.json":{"$defs":{"packageId":{"type":"string","pattern":"^[a-z0-9][a-z0-9-]{0,39}$"},"itemId":{"type":"string","pattern":"^[a-z0-9][a-z0-9._-]{0,63}$"},"filePath":{"type":"string","maxLength":96,"pattern":"^[A-Za-z0-9_-]([A-Za-z0-9._-]*[A-Za-z0-9_-])?(/[A-Za-z0-9_-]([A-Za-z0-9._-]*[A-Za-z0-9_-])?)*$"},"sha256":{"type":"string","pattern":"^[0-9a-f]{64}$"},"version":{"type":"string","pattern":"^[0-9]{1,5}\\.[0-9]{1,5}\\.[0-9]{1,5}(-[0-9A-Za-z.-]{1,24})?$"},"date":{"type":"string","pattern":"^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$"},"unixTime":{"type":"integer","minimum":1700000000,"maximum":4102444800},"unixTimeOrNull":{"type":["integer","null"],"minimum":1700000000,"maximum":4102444800},"language":{"type":"string","pattern":"^[a-z]{2,3}(-[A-Z]{2})?$"},"category":{"enum":["general","information","supplies","looking_for","help","safety","community"]},"topic":{"enum":["first_aid","checklists","water","food","power","shelter","comms","maps","guides","calculators","reference","downloads","games","meet"]},"homeSettings":{"type":"object","additionalProperties":false,"required":["theme","hidden","featured"],"properties":{"theme":{"enum":["harbor","forest","indigo"]},"name":{"type":"string","minLength":1,"maxLength":40},"welcome":{"type":"object","required":["en"],"propertyNames":{"$ref":"#/$defs/language"},"additionalProperties":{"type":"string","minLength":1,"maxLength":280}},"hidden":{"type":"array","maxItems":14,"uniqueItems":true,"items":{"$ref":"#/$defs/topic"}},"featured":{"type":"array","maxItems":4,"uniqueItems":true,"items":{"type":"string","pattern":"^(guide:[a-z0-9][a-z0-9._-]{0,63}|package:[a-z0-9][a-z0-9-]{0,39})$"}}}},"shortText":{"type":"object","required":["en"],"propertyNames":{"$ref":"#/$defs/language"},"additionalProperties":{"type":"string","minLength":1,"maxLength":80}},"longText":{"type":"object","required":["en"],"propertyNames":{"$ref":"#/$defs/language"},"additionalProperties":{"type":"string","minLength":1,"maxLength":500}},"source":{"type":"object","required":["name"],"properties":{"name":{"type":"string","minLength":1,"maxLength":160},"url":{"type":"string","pattern":"^https?://[^\\s<>\"]+$","maxLength":300},"date":{"$ref":"#/$defs/date"}}},"section":{"enum":["first_aid","checklists","water","food","shelter","power","comms","guides","maps","reference","downloads"]},"powerMode":{"enum":["DOCKED","STANDBY","STORAGE","EMERGENCY","CONSERVATION","CRITICAL","TRAVEL","BALANCED","SCHEDULED"]},"deploymentMode":{"enum":["STANDALONE","MANAGED","COMMUNITY","GIFT","DEMONSTRATION","PRIVATE_RECOVERY"]},"reading":{"type":"object","required":["quality","value"],"properties":{"quality":{"enum":["MEASURED","ESTIMATED","MANUALLY_ENTERED","UNAVAILABLE","STALE"]},"value":{"type":["number","null"]},"at":{"$ref":"#/$defs/unixTimeOrNull"}}},"wifiName":{"type":"string","minLength":1,"maxLength":32},"wifiPassword":{"type":"string","pattern":"^[ -~]{8,63}$"}}},"error.json":{"type":"object","required":["schema","error"],"properties":{"schema":{"const":"liferaft.error/1"},"error":{"enum":["bad_request","bad_value","too_large","wrong_type","not_found","method","forbidden","not_signed_in","wrong_passphrase","wrong_code","too_many_tries","busy","conflict","storage","not_stored","full","not_available","bad_signature","wrong_board","old_version","damaged","changed","private_package","internal"]},"field":{"type":["string","null"],"maxLength":40},"retry_after":{"type":["integer","null"],"minimum":0,"maximum":3600}}},"public-catalog.json":{"type":"object","required":["schema","product","firmware","boot","time","region","hotspot","content","announcements","board","safety","home","packages"],"properties":{"schema":{"const":"liferaft.public-catalog/1"},"product":{"const":"Life Raft Mini"},"firmware":{"$ref":"common.json#/$defs/version"},"boot":{"type":"string","pattern":"^[0-9a-f]{8}$"},"time":{"type":"object","required":["unix","quality"],"properties":{"unix":{"$ref":"common.json#/$defs/unixTimeOrNull"},"quality":{"enum":["set","estimated","unknown"]}}},"region":{"type":"object","required":["country","emergency_number"],"properties":{"country":{"type":["string","null"],"pattern":"^[A-Z]{2}$"},"emergency_number":{"type":["string","null"],"pattern":"^[0-9]{2,6}$"}}},"hotspot":{"type":"object","required":["password_required","session_minutes","schedule"],"properties":{"password_required":{"type":"boolean"},"session_minutes":{"type":"integer","minimum":0,"maximum":1440},"hours":{"type":"object","required":["start_minute","minutes"],"properties":{"start_minute":{"type":"integer","minimum":0,"maximum":1439},"minutes":{"type":"integer","minimum":5,"maximum":1440}}},"schedule":{"type":["object","null"],"required":["on_minutes","period_minutes"],"properties":{"on_minutes":{"type":"integer","minimum":1,"maximum":1440},"period_minutes":{"type":"integer","minimum":1,"maximum":1440}}}}},"content":{"type":"object","required":["core_version","core_verified","storage"],"properties":{"core_version":{"$ref":"common.json#/$defs/version"},"core_verified":{"$ref":"common.json#/$defs/date"},"storage":{"enum":["ok","none","error"]}}},"board":{"type":"object","required":["mode"],"properties":{"mode":{"enum":["off","read_only","on"]}}},"safety":{"type":"object","required":["on"],"properties":{"on":{"type":"boolean"}}},"home":{"$ref":"common.json#/$defs/homeSettings"},"announcements":{"type":"array","maxItems":8,"items":{"$ref":"announcement.json"}},"packages":{"type":"array","maxItems":32,"items":{"type":"object","required":["id","version","title","index","signed"],"properties":{"id":{"$ref":"common.json#/$defs/packageId"},"version":{"$ref":"common.json#/$defs/version"},"title":{"$ref":"common.json#/$defs/shortText"},"index":{"$ref":"common.json#/$defs/filePath"},"signed":{"type":"boolean"}}}}}},"setup-result.json":{"type":"object","required":["schema","provisioned","recovery_code","owner_network","guest_network","token"],"properties":{"schema":{"const":"liferaft.setup-result/1"},"provisioned":{"const":true},"recovery_code":{"type":"string","pattern":"^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$"},"owner_network":{"type":"object","required":["ssid","password"],"properties":{"ssid":{"$ref":"common.json#/$defs/wifiName"},"password":{"$ref":"common.json#/$defs/wifiPassword"}}},"guest_network":{"type":"object","required":["ssid","access","password"],"properties":{"ssid":{"$ref":"common.json#/$defs/wifiName"},"access":{"enum":["password","open"]},"password":{"type":["string","null"],"minLength":8,"maxLength":63}}},"token":{"type":"string","pattern":"^[0-9a-f]{64}$"}}},"setup-status.json":{"type":"object","required":["schema","provisioned","device","deployment","suggested","storage"],"properties":{"schema":{"const":"liferaft.setup-status/1"},"provisioned":{"const":false},"device":{"type":"object","required":["label","firmware","board"],"properties":{"label":{"type":"string","pattern":"^[0-9A-F]{4}$"},"firmware":{"$ref":"common.json#/$defs/version"},"board":{"type":"string","pattern":"^[a-z0-9-]{1,40}$"}}},"deployment":{"$ref":"common.json#/$defs/deploymentMode"},"suggested":{"type":"object","required":["ssid","password","access","session_minutes","max_guests","power_mode"],"properties":{"ssid":{"$ref":"common.json#/$defs/wifiName"},"password":{"$ref":"common.json#/$defs/wifiPassword"},"access":{"enum":["password","open"]},"session_minutes":{"type":"integer","minimum":0,"maximum":1440},"max_guests":{"type":"integer","minimum":1,"maximum":10},"power_mode":{"$ref":"common.json#/$defs/powerMode"}}},"storage":{"enum":["ok","none","error"]}}}};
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
var STEPS = ['welcome', 'passphrase', 'hotspot', 'place', 'review'];
var step = 0;
var quick = true;
var device = null;
var wish = null;
var done = null;
function begin() {
call('GET', '/api/v1/setup/status', { answer: 'setup-status.json' }).then(function (status) {
device = status;
if (!wish) {
wish = {
passphrase: '', repeat: '', ssid: status.suggested.ssid, access: status.suggested.access, password: status.suggested.password,
session_minutes: status.suggested.session_minutes, max_guests: status.suggested.max_guests, region: { country: null, emergency_number: null }, power_mode: status.suggested.power_mode
};
}
show();
}, function (problem) {
var owned = problem.kind === 'refused' && problem.code === 'not_found';
message(owned ? t('setup.owned') : explain(problem), owned ? el('a', { 'class': 'btn', href: CONFIG.pages.admin, text: t('setup.to_owner') }) : el('button', { type: 'button', 'class': 'btn', text: t('again'), on: { click: begin } }));
});
}
function message(text, action) { add(clear(byId('wizard')), [el('p', { role: 'status', 'data-testid': 'setup-message', text: text }), action]); byId('steps').hidden = true; }
function guessRegion() {
var match = /-([A-Z]{2})\b/.exec(navigator.language || '');
var found = match && COUNTRIES.filter(function (one) { return one[0] === match[1]; })[0];
return found ? { country: found[0], emergency_number: found[1] || null } : { country: null, emergency_number: null };
}
function showSteps() {
byId('steps').hidden = false;
add(clear(byId('steps')), STEPS.map(function (name, at) {
return el('li', { 'class': at < step ? 'done' : at === step ? 'now' : '', 'aria-current': at === step ? 'step' : null }, [el('span', { 'class': 'visually-hidden', text: t('setup.step', { n: at + 1, all: STEPS.length }) + ' ' }), t('setup.' + STEPS[at] + '.short')]);
}));
}
function show() {
if (quick) { showQuick(); return; }
showSteps();
var problemPlace = el('p', { 'class': 'message', id: 'setup-problem', hidden: true });
var form = el('form', { id: 'setup-form', novalidate: true, on: { submit: next } }, [
el('h1', { id: 'step-title', tabindex: '-1', text: t('setup.' + STEPS[step] + '.title') })
].concat(VIEWS[STEPS[step]](), [
problemPlace,
el('p', { 'class': 'row' }, [
el('button', { type: 'submit', 'class': 'btn', id: 'setup-next', text: t(step === STEPS.length - 1 ? 'setup.finish' : 'next') }),
step ? el('button', { type: 'button', 'class': 'btn quiet', id: 'setup-back', text: t('back'), on: { click: function () { READ[STEPS[step]](true); step -= 1; show(); focusTitle(); } } }) : null
])
]));
add(clear(byId('wizard')), form);
}
function showQuick() {
var access = choiceCards('access', t('hotspot.access'), [['password', t('access.password'), t('access.password.about')], ['open', t('access.open'), t('access.open.about')]], wish.access);
access.addEventListener('change', function () { wish.access = chosen(access, 'access'); });
byId('steps').hidden = true;
var form = el('form', { id: 'setup-form', novalidate: true, on: { submit: next } }, [
el('h1', { id: 'step-title', tabindex: '-1', text: t('setup.quick.title') }),
el('p', { text: t('setup.quick.text') }),
field({ id: 'wiz-quick-ssid', name: 'hotspot/ssid', label: t('setup.quick.name'), value: wish.ssid, attrs: { maxlength: '32', autocomplete: 'off' } })
].concat([access], VIEWS.passphrase(), [
el('p', { text: t('setup.quick.defaults'), 'class': 'hint' }),
el('p', { id: 'setup-problem', 'class': 'message', hidden: true }),
el('button', { type: 'submit', 'class': 'btn', id: 'setup-next', text: t('setup.finish') }),
el('button', { type: 'button', 'class': 'btn quiet', id: 'setup-advanced', text: t('setup.quick.advanced'), on: { click: function () { READ.passphrase(true); wish.ssid = byId('wiz-quick-ssid').value.trim() || device.suggested.ssid; quick = false; step = 0; show(); focusTitle(); } } })
]));
add(clear(byId('wizard')), form);
}
function focusTitle() { var title = byId('step-title'); if (title) { title.focus({ preventScroll: true }); window.scrollTo(0, 0); } }
function randomBytes(bytes) {
if (!window.crypto || !window.crypto.getRandomValues) throw Error('Randomness unavailable');
window.crypto.getRandomValues(bytes);
}
function privateOwnerCode(network) {
var code = el('div', {});
var details = el('details', { id: 'setup-owner-qr' }, [
el('summary', { text: t('setup.ownerqr') }),
el('p', { text: t('setup.ownerqr.hint') }), code
]);
details.addEventListener('toggle', function () {
clear(code);
if (details.open) add(code, codePicture(LRQr.wifi({access:'password',ssid:network.ssid,password:network.password}),t('setup.ownerqr')));
});
return details;
}
function importProfile() {
var profile = el('textarea', { id: 'setup-profile', rows: '5', maxlength: '8192', autocomplete: 'off', placeholder: t('setup.profile.example') });
var secrets = el('textarea', { id: 'setup-secrets', rows: '3', maxlength: '8192', autocomplete: 'off', spellcheck: 'false' });
var status = el('p', { role: 'status' });
var faults = el('ul', { id: 'setup-profile-faults', hidden: true });
function tell(text, problems) {
status.textContent = text;
add(clear(faults), (problems || []).map(function (one) {
var said = t('setup.profile.e.' + one.code, one);
return el('li', { text: one.line ? t('setup.profile.line', { line: one.line, text: said }) : said });
}));
faults.hidden = !(problems && problems.length);
}
function apply(text, secretText) {
try {
var candidate = LRSetupConfig.resolveProfile(text, secretText, wish, randomBytes, { board: device.device.board });
if (passphraseProblem(candidate.passphrase) || wifiNameProblem(candidate.ssid)) throw Error('Invalid profile');
wish = candidate;
profile.value = ''; secrets.value = '';
step = 1; show(); focusTitle();
} catch (problem) { tell(t('setup.profile.error'), problem.problems); secrets.value = ''; }
}
function fileFor(id, box) {
var file = el('input', { type: 'file', id: id, accept: '.yaml,.yml,text/plain' });
file.addEventListener('change', function () {
var selected = file.files && file.files[0];
if (!selected) return;
if (selected.size > 8192) { file.value = ''; tell(t('setup.profile.error'), [{ code: 'too_large' }]); return; }
selected.text().then(function (text) { box.value = text; tell(t('setup.profile.loaded')); }, function () { tell(t('setup.profile.error')); }).finally(function () { file.value = ''; });
});
return file;
}
return el('details', {}, [
el('summary', { text: t('setup.profile') }),
el('p', { text: t('setup.profile.hint') }),
el('button', { type:'button', id:'setup-default-profile', 'class':'btn quiet', text:t('setup.profile.defaults'), on:{click:function(){apply('schema_version: 2','');}} }),
el('label', {}, [t('setup.profile.file'), fileFor('setup-profile-file', profile)]),
el('label', {}, [t('setup.profile'), profile]),
el('label', {}, [t('setup.secretfile'), fileFor('setup-secrets-file', secrets)]),
el('label', {}, [t('setup.secretinput'), secrets]),
el('button', { type: 'button', id: 'setup-import', 'class': 'btn quiet', text: t('setup.apply'), on: { click: function () {
apply(profile.value,secrets.value);
} } }), status, faults
]);
}
var VIEWS = {
welcome: function () {
var card = { ok: t('setup.card.ok'), none: t('setup.card.none'), error: t('setup.card.error') }[device.storage];
return [
el('p', { text: t('setup.welcome.text') }),
el('dl', { 'class': 'facts' }, [
el('dt', { text: t('fact.mini') }), el('dd', { text: device.device.label }),
el('dt', { text: t('fact.version') }), el('dd', { text: device.device.firmware }),
el('dt', { text: t('fact.card') }), el('dd', { text: card }),
el('dt', { text: t('fact.phone_time') }), el('dd', { text: formatTime(Math.floor(Date.now() / 1000)) })
]),
el('p', { 'class': 'hint', text: t('setup.time') }),
importProfile()
];
},
passphrase: function () {
return [
el('p', { text: t('setup.passphrase.text') }),
field({ id: 'wiz-pass', name: 'passphrase', label: t('passphrase.new'), type: 'password', value: wish.passphrase, hint: t('passphrase.hint'), attrs: { autocomplete: 'new-password', maxlength: '128' } }),
field({ id: 'wiz-pass2', label: t('passphrase.repeat'), type: 'password', value: wish.repeat, attrs: { autocomplete: 'new-password', maxlength: '128' } }),
el('button', { type: 'button', 'class': 'btn quiet', id: 'setup-generate', text: t('setup.generate'), on: { click: function () {
try { var value = LRSetupConfig.generate(randomBytes); byId('wiz-pass').value = value; byId('wiz-pass2').value = value; byId('wiz-pass').type = 'text'; }
catch (_) { say(byId('setup-problem'), t('setup.random.error'), 'bad'); }
} } }),
el('button', { type: 'button', 'class': 'btn quiet', id: 'setup-reveal', text: t('setup.reveal'), on: { click: function () {
var input = byId('wiz-pass'); input.type = input.type === 'password' ? 'text' : 'password';
} } }),
el('p', { 'class': 'hint', text: t('setup.keep') })
];
},
hotspot: function () {
var password = field({ id: 'wiz-hotspot-password', name: 'hotspot/password', label: t('hotspot.password'), value: wish.password, hint: t('hotspot.password.hint'), attrs: { autocomplete: 'off', maxlength: '63' } });
var access = choiceCards('access', t('hotspot.access'), [['password', t('access.password'), t('access.password.about')], ['open', t('access.open'), t('access.open.about')]], wish.access);
function toggle() { password.hidden = chosen(access, 'access') === 'open'; }
access.addEventListener('change', toggle);
toggle();
return [
el('p', { text: t('setup.hotspot.text') }),
field({ id: 'wiz-ssid', name: 'hotspot/ssid', label: t('hotspot.name'), value: wish.ssid, hint: t('hotspot.name.hint'), attrs: { autocomplete: 'off', maxlength: '32' } }),
access, password,
el('button', { type: 'button', 'class': 'btn quiet', text: t('setup.generate'), on: { click: function () {
try { byId('wiz-hotspot-password').value = LRSetupConfig.generate(randomBytes); }
catch (_) { say(byId('setup-problem'), t('setup.random.error'), 'bad'); }
} } }),
el('div', { 'class': 'fields' }, [
field({ id: 'wiz-session', name: 'hotspot/session_minutes', label: t('hotspot.session'), value: wish.session_minutes, choices: sessionChoices(wish.session_minutes) }),
field({ id: 'wiz-guests', name: 'hotspot/max_guests', label: t('hotspot.guests'), value: wish.max_guests, choices: guestChoices() })
])
];
},
place: function () {
return [
el('p', { text: t('setup.place.text') }), regionFields(wish.region, 'wiz'),
choiceCards('power', t('power.mode'), ['EMERGENCY', 'CONSERVATION', 'TRAVEL'].map(function (mode) { return [mode, t('mode.' + mode), t('mode.' + mode + '.about')]; }), wish.power_mode)
];
},
review: function () {
return [
el('p', { text: t('setup.review.text') }),
el('dl', { 'class': 'facts', id: 'setup-review' }, [
el('dt', { text: t('hotspot.name') }), el('dd', { text: wish.ssid }),
el('dt', { text: t('hotspot.access') }), el('dd', { text: t('access.' + wish.access) }),
wish.access === 'password' ? el('dt', { text: t('hotspot.password') }) : null, wish.access === 'password' ? el('dd', { text: wish.password }) : null,
el('dt', { text: t('hotspot.session') }), el('dd', { text: sessionText(wish.session_minutes) }),
el('dt', { text: t('hotspot.guests') }), el('dd', { text: formatNumber(wish.max_guests) }),
el('dt', { text: t('region.number') }), el('dd', { text: wish.region.emergency_number || t('region.unset') }),
el('dt', { text: t('power.mode') }), el('dd', { text: t('mode.' + wish.power_mode) }),
el('dt', { text: t('passphrase') }), el('dd', { text: t('setup.hidden') })
])
];
}
};
var READ = {
welcome: function () { return true; },
passphrase: function (keepOnly) {
var form = byId('setup-form');
wish.passphrase = byId('wiz-pass').value;
wish.repeat = byId('wiz-pass2').value;
if (keepOnly) { return true; }
var problem = passphraseProblem(wish.passphrase);
if (problem) { return fieldProblem(form, 'passphrase', problem); }
if (wish.passphrase !== wish.repeat) { return fieldProblem(form, 'wiz-pass2', t('check.repeat')); }
return true;
},
hotspot: function (keepOnly) {
var form = byId('setup-form');
wish.ssid = byId('wiz-ssid').value.trim();
wish.access = chosen(form, 'access');
wish.password = byId('wiz-hotspot-password').value;
wish.session_minutes = Number(byId('wiz-session').value);
wish.max_guests = Number(byId('wiz-guests').value);
if (keepOnly) { return true; }
var problem = wifiNameProblem(wish.ssid);
if (problem) { return fieldProblem(form, 'hotspot/ssid', problem); }
if (wish.access === 'password') {
problem = wifiPasswordProblem(wish.password) || (wish.password === wish.passphrase ? t('check.same') : null);
if (problem) { return fieldProblem(form, 'hotspot/password', problem); }
}
return true;
},
place: function (keepOnly) {
var form = byId('setup-form');
wish.power_mode = chosen(form, 'power') || wish.power_mode;
var region = readRegion(form, 'wiz');
if (region) { wish.region = region; }
return keepOnly || Boolean(region);
},
review: function () { return true; }
};
function next(event) {
event.preventDefault();
clearProblems(byId('setup-form'));
if (quick) {
wish.ssid = byId('wiz-quick-ssid').value.trim() || device.suggested.ssid;
if (!READ.passphrase()) return;
if (wifiNameProblem(wish.ssid)) return fieldProblem(byId('setup-form'), 'hotspot/ssid', wifiNameProblem(wish.ssid));
if (wish.access === 'password' && wish.passphrase === wish.password) return fieldProblem(byId('setup-form'), 'passphrase', t('check.same'));
commit(); return;
}
if (!READ[STEPS[step]]()) { return; }
if (step < STEPS.length - 1) { step += 1; show(); focusTitle(); return; }
commit();
}
var STEP_OF = { passphrase: 1, 'hotspot/ssid': 2, 'hotspot/password': 2, 'region/country': 3, 'region/emergency_number': 3, power_mode: 3 };
function commit() {
var button = byId('setup-next');
var place = byId('setup-problem');
button.disabled = true;
say(place, t('setup.storing'), 'busy');
var hotspot = { ssid: wish.ssid, access: wish.access, session_minutes: wish.session_minutes, max_guests: wish.max_guests };
if (wish.access === 'password') { hotspot.password = wish.password; }
call('POST', '/api/v1/setup/commit', {
answer: 'setup-result.json', timeout: 30000,
body: { schema: 'liferaft.setup-request/1', passphrase: wish.passphrase, hotspot: hotspot, region: wish.region, power_mode: wish.power_mode, client_time: Math.floor(Date.now() / 1000) }
}).then(function (result) { done = result; wish.passphrase = ''; wish.repeat = ''; finished(); }, function (problem) {
button.disabled = false;
if (problem.field && STEP_OF[problem.field] !== undefined) {
quick = false; step = STEP_OF[problem.field];
show();
fieldProblem(byId('setup-form'), problem.field, t('error.bad_value'));
return;
}
say(byId('setup-problem'), explain(problem) + ' ' + t('setup.unsure'), 'bad');
});
}
function finished() {
byId('steps').hidden = true;
var after = el('div', { id: 'setup-after' }, [
el('h2', { text: t('setup.guests') }), guestCard(done.guest_network),
el('p', { 'class': 'row' }, [
el('button', { type: 'button', 'class': 'btn quiet', text: t('card.print'), on: { click: printGuestCard } }),
el('a', { 'class': 'btn', href: CONFIG.pages.admin, id: 'setup-open-owner', text: t('setup.to_owner') }),
el('button', { type: 'button', 'class': 'btn quiet', id: 'setup-start', text: t('guest_mode.start'), on: { click: startGuests } })
]),
el('p', { 'class': 'message', id: 'setup-start-message', hidden: true })
]);
add(clear(byId('wizard')), [
el('h1', { id: 'step-title', tabindex: '-1', text: t('setup.done') }),
el('section', { 'class': 'callout caution' }, [
el('strong', { text: t('recovery.title') }), el('p', { text: t('recovery.text') }), secretValue(done.recovery_code, 'recovery-code'), el('p', { text: t('recovery.lost') })
]),
el('section', { 'class': 'callout' }, [
el('strong', { text: t('owner_network.title') }), el('p', { text: t('owner_network.text') }),
el('dl', { 'class': 'facts' }, [el('dt', { text: 'Wi-Fi' }), el('dd', { text: done.owner_network.ssid }), el('dt', { text: t('card.password') }), el('dd', {}, secretValue(done.owner_network.password, 'owner-key'))]),
privateOwnerCode(done.owner_network)
]),
el('button', { type: 'button', 'class': 'btn quiet', id: 'setup-save-private', text: t('setup.quick.save'), on: { click: function () {
saveFile('Life-Raft-PRIVATE-Admin-Recovery.txt', t('setup.quick.private') + '\n' + t('recovery.title') + ': ' + done.recovery_code + '\nWi-Fi: ' + done.owner_network.ssid + '\n' + t('card.password') + ': ' + done.owner_network.password + '\n' + location.origin + CONFIG.pages.admin + '\n', 'text/plain');
} } }), after
]);
focusTitle();
}
function startGuests() {
var place = byId('setup-start-message');
call('POST', '/api/v1/admin/guest-mode', { answer: 'accepted.json', headers: { 'X-Life-Raft-Token': done.token } }).then(function () {
say(place, t('guest_mode.started'), 'good');
}, function (problem) { say(place, explain(problem), 'bad'); });
}
document.addEventListener('DOMContentLoaded', function () {
loadPreferences();
translatePage();
setUpDisplayControls();
byId('skip').addEventListener('click', function (event) { event.preventDefault(); byId('main').focus(); });
languageListeners.push(function () { if (done || !device) { return; } if (quick) { READ.passphrase(true); wish.ssid = byId('wiz-quick-ssid').value.trim(); } else READ[STEPS[step]](true); show(); });
begin();
});
})();
