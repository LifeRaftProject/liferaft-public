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
(function () {
'use strict';
var CONFIG = {"version":"0.1.3","content":"2026.12.26","guides":{"en":"guides-en.726bcf2060.json","es":"guides-es.7857b9054a.json"},"portalCode":"portal.3ad042b367.svg","pictures":{"baby-back":"<path class=\"hl\" stroke-width=\"44\" d=\"M292 40L296 186\"/><path class=\"hl\" stroke-width=\"22\" d=\"M276 44L258 100\"/><path class=\"hl\" stroke-width=\"20\" d=\"M258 100L120 146\"/><circle class=\"hd\" cx=\"112\" cy=\"148\" r=\"11\"/><path class=\"pl\" stroke-width=\"14\" d=\"M214 102L240 118L238 146\"/><path class=\"pl\" stroke-width=\"30\" d=\"M210 92L142 116\"/><circle class=\"pf\" cx=\"118\" cy=\"122\" r=\"20\"/><path class=\"pl\" stroke-width=\"10\" d=\"M150 122L140 160\"/><path class=\"hl\" stroke-width=\"13\" d=\"M262 46L214 56L172 82\"><animate attributeName=\"d\" values=\"M262 46L214 56L172 82;M262 46L222 18L188 34;M262 46L222 18L188 34;M262 46L214 56L172 82\" dur=\"1.2s\" repeatCount=\"indefinite\"/></path><g class=\"al\" stroke-width=\"3\"><animate attributeName=\"opacity\" values=\"1;0;0;1\" dur=\"1.2s\" repeatCount=\"indefinite\"/><path d=\"M166 70v-7M156 74l-6 -5M176 74l6 -5\"/></g>","baby-breath":"<path class=\"g\" stroke-width=\"3\" d=\"M20 174L300 174\"/><path class=\"hl\" stroke-width=\"18\" d=\"M268 168L222 168L236 128\"/><path class=\"hl\" stroke-width=\"30\" d=\"M234 124L176 92\"/><path class=\"pf\" d=\"M112 150Q160 134 206 150H230V172H112Z\"><animate attributeName=\"d\" values=\"M112 150Q160 134 206 150H230V172H112Z;M112 150H230V172H112Z;M112 150H230V172H112Z;M112 150Q160 134 206 150H230V172H112Z\" dur=\"3s\" repeatCount=\"indefinite\"/></path><path class=\"pl\" stroke-width=\"13\" d=\"M230 162L262 164\"/><circle class=\"pf\" cx=\"94\" cy=\"154\" r=\"20\"/><path class=\"hl\" stroke-width=\"11\" d=\"M170 84L96 70L70 140\"/><circle class=\"hf\" cx=\"108\" cy=\"116\" r=\"28\"/><rect class=\"hd\" x=\"56\" y=\"134\" width=\"24\" height=\"11\" rx=\"5.5\"/><g><animate attributeName=\"opacity\" values=\"1;0;0;1\" dur=\"3s\" repeatCount=\"indefinite\"/><path class=\"al\" stroke-width=\"4\" d=\"M178 140L178 118\"/><path class=\"al\" stroke-width=\"4\" d=\"M183.6 126.3L178 118L172.4 126.3\"/></g>","baby-chest":"<path class=\"hl\" stroke-width=\"44\" d=\"M292 60L296 186\"/><path class=\"hl\" stroke-width=\"22\" d=\"M278 76L252 128\"/><path class=\"hl\" stroke-width=\"20\" d=\"M252 128L122 162\"/><path class=\"pl\" stroke-width=\"14\" d=\"M214 118L244 116L262 136\"/><path class=\"pl\" stroke-width=\"30\" d=\"M210 122L140 138\"/><circle class=\"pf\" cx=\"112\" cy=\"138\" r=\"20\"/><path class=\"pf\" d=\"M104 120L110 108L117 120Z\"/><g><animateTransform attributeName=\"transform\" type=\"translate\" values=\"0 0;0 9;0 0\" dur=\"0.8s\" repeatCount=\"indefinite\"/><path class=\"hl\" stroke-width=\"14\" d=\"M232 24L190 56L174 104\"/><rect class=\"hd\" x=\"158\" y=\"104\" width=\"30\" height=\"14\" rx=\"7\"/></g><path class=\"al\" stroke-width=\"4\" d=\"M130 58L130 94\"/><path class=\"al\" stroke-width=\"4\" d=\"M124.4 85.7L130 94L135.6 85.7\"/>","baby-push":"<path class=\"hl\" stroke-width=\"26\" d=\"M40 190L96 150L112 116\"/><path class=\"hl\" stroke-width=\"26\" d=\"M280 190L224 150L208 116\"/><path class=\"pl\" stroke-width=\"14\" d=\"M132 92L108 128L104 150\"/><path class=\"pl\" stroke-width=\"14\" d=\"M188 92L212 128L216 150\"/><path class=\"pl\" stroke-width=\"18\" d=\"M146 160L132 190\"/><path class=\"pl\" stroke-width=\"18\" d=\"M174 160L188 190\"/><circle class=\"pf\" cx=\"160\" cy=\"44\" r=\"30\"/><path class=\"pf\" d=\"M128 80Q160 66 192 80Q202 120 186 168H134Q118 120 128 80Z\"/><circle class=\"df\" cx=\"144\" cy=\"100\" r=\"3\"/><circle class=\"df\" cx=\"176\" cy=\"100\" r=\"3\"/><path class=\"hl\" stroke-width=\"14\" d=\"M104 140L152 122\"/><path class=\"hl\" stroke-width=\"14\" d=\"M216 140L168 122\"/><circle class=\"al\" cx=\"160\" cy=\"120\" r=\"14\" stroke-width=\"3\"><animate attributeName=\"r\" values=\"14;21;14\" dur=\"0.545s\" repeatCount=\"indefinite\"/></circle><circle class=\"af\" cx=\"284\" cy=\"40\" r=\"9\"><animate attributeName=\"r\" values=\"9;15;9\" dur=\"0.545s\" repeatCount=\"indefinite\"/></circle>","back-blows":"<path class=\"g\" stroke-width=\"3\" d=\"M20 184L300 184\"/><path class=\"pl\" stroke-width=\"17\" d=\"M160 182L180 130L178 116\"/><path class=\"pl\" stroke-width=\"34\" d=\"M178 114L120 108\"/><circle class=\"pf\" cx=\"92\" cy=\"112\" r=\"18\"/><path class=\"pl\" stroke-width=\"12\" d=\"M120 114L112 164\"/><path class=\"hl\" stroke-width=\"18\" d=\"M236 182L228 128L222 118\"/><path class=\"hl\" stroke-width=\"32\" d=\"M222 116L214 72\"/><circle class=\"hf\" cx=\"210\" cy=\"44\" r=\"17\"/><path class=\"hl\" stroke-width=\"12\" d=\"M210 82L162 140L136 128\"/><path class=\"hl\" stroke-width=\"13\" d=\"M214 70L204 96L160 96\"><animate attributeName=\"d\" values=\"M214 70L204 96L160 96;M214 74L248 72L240 38;M214 74L248 72L240 38;M214 70L204 96L160 96\" dur=\"1.2s\" repeatCount=\"indefinite\"/></path><g class=\"al\" stroke-width=\"3\"><animate attributeName=\"opacity\" values=\"1;0;0;1\" dur=\"1.2s\" repeatCount=\"indefinite\"/><path d=\"M150 80v-7M140 84l-6 -5M160 84l6 -5\"/></g>","belly-pushes":"<path class=\"g\" stroke-width=\"3\" d=\"M20 186L300 186\"/><path class=\"hl\" stroke-width=\"18\" d=\"M196 184L192 136L190 128\"/><path class=\"hl\" stroke-width=\"32\" d=\"M190 126L188 78\"/><circle class=\"hf\" cx=\"188\" cy=\"48\" r=\"17\"/><path class=\"pl\" stroke-width=\"18\" d=\"M140 184L150 136L152 128\"/><path class=\"pl\" stroke-width=\"34\" d=\"M152 126L152 80\"/><circle class=\"pf\" cx=\"150\" cy=\"50\" r=\"18\"/><g><animateTransform attributeName=\"transform\" type=\"translate\" values=\"0 0;8 -8;0 0\" dur=\"1.1s\" repeatCount=\"indefinite\"/><path class=\"hl\" stroke-width=\"13\" d=\"M186 84L178 118L140 114\"/><circle class=\"hd\" cx=\"136\" cy=\"114\" r=\"11\"/><path class=\"hl\" stroke-width=\"11\" d=\"M188 92L170 122L148 120\"/></g><path class=\"al\" stroke-width=\"5\" d=\"M104 132Q116 130 124 112\"/><path class=\"al\" stroke-width=\"5\" d=\"M112 114L125 110L128 124\"/>","boil":"<path class=\"df\" d=\"M92 82H228L216 146H104Z\"/><path class=\"dl\" stroke-width=\"8\" d=\"M76 90L92 90\"/><path class=\"dl\" stroke-width=\"8\" d=\"M228 90L244 90\"/><path class=\"wf\" d=\"M98 96H222L214 140H106Z\"/><circle class=\"wl\" cx=\"130\" cy=\"126\" r=\"7\" stroke-width=\"3\"><animate attributeName=\"cy\" values=\"126;104;126\" dur=\"0.9s\" repeatCount=\"indefinite\"/></circle><circle class=\"wl\" cx=\"162\" cy=\"118\" r=\"9\" stroke-width=\"3\"><animate attributeName=\"cy\" values=\"118;94;118\" dur=\"0.9s\" repeatCount=\"indefinite\"/></circle><circle class=\"wl\" cx=\"194\" cy=\"128\" r=\"6\" stroke-width=\"3\"><animate attributeName=\"cy\" values=\"128;108;128\" dur=\"0.9s\" repeatCount=\"indefinite\"/></circle><path class=\"g\" stroke-width=\"4\" d=\"M130 70L124 54L132 40\"/><path class=\"g\" stroke-width=\"4\" d=\"M176 70L170 52L178 36\"/><path class=\"af\" d=\"M122 186q-12 -14 4 -30q0 12 10 16q-2 -16 12 -22q-2 18 10 22q8 8 -2 14z\"/><path class=\"af\" d=\"M178 186q-12 -14 4 -30q0 12 10 16q-2 -16 12 -22q-2 18 10 22q8 8 -2 14z\"/><circle class=\"dl\" cx=\"44\" cy=\"46\" r=\"22\" stroke-width=\"4\"/><path class=\"dl\" stroke-width=\"4\" d=\"M44 46L44 32\"/><path class=\"dl\" stroke-width=\"4\" d=\"M44 46L56 52\"/>","breath":"<path class=\"g\" stroke-width=\"3\" d=\"M20 174L300 174\"/><path class=\"hl\" stroke-width=\"18\" d=\"M262 168L214 168L228 128\"/><path class=\"hl\" stroke-width=\"30\" d=\"M226 124L182 84\"/><path class=\"pf\" d=\"M122 150Q180 128 250 150H288V172H122Z\"><animate attributeName=\"d\" values=\"M122 150Q180 128 250 150H288V172H122Z;M122 150H288V172H122Z;M122 150H288V172H122Z;M122 150Q180 128 250 150H288V172H122Z\" dur=\"4s\" repeatCount=\"indefinite\"/></path><circle class=\"pf\" cx=\"90\" cy=\"150\" r=\"22\"/><path class=\"pf\" d=\"M80 132L84 114L96 130Z\"/><circle class=\"pf\" cx=\"116\" cy=\"138\" r=\"9\"/><path class=\"pl\" stroke-width=\"16\" d=\"M108 160L124 160\"/><path class=\"hl\" stroke-width=\"12\" d=\"M176 78L122 62L86 112\"/><path class=\"hl\" stroke-width=\"12\" d=\"M192 98L178 140L130 143\"/><circle class=\"hf\" cx=\"115\" cy=\"111\" r=\"21\"/><rect class=\"hd\" x=\"70\" y=\"122\" width=\"30\" height=\"12\" rx=\"6\"/><rect class=\"hd\" x=\"108\" y=\"138\" width=\"26\" height=\"11\" rx=\"5.5\"/><g><animate attributeName=\"opacity\" values=\"1;0;0;1\" dur=\"4s\" repeatCount=\"indefinite\"/><path class=\"al\" stroke-width=\"4\" d=\"M214 140L214 112\"/><path class=\"al\" stroke-width=\"4\" d=\"M219.6 120.3L214 112L208.4 120.3\"/></g>","call":"<rect class=\"df\" x=\"52\" y=\"22\" width=\"92\" height=\"160\" rx=\"16\"/><rect class=\"c\" x=\"62\" y=\"38\" width=\"72\" height=\"122\" rx=\"6\"/><path class=\"af\" d=\"M82 72c-6 4 -6 12 -4 20c6 22 20 38 40 46c8 2 16 -2 18 -10l-18 -10l-8 8c-10 -6 -18 -16 -22 -26l8 -6l-4 -20z\"/><path class=\"al\" stroke-width=\"5\" d=\"M154 62q14 16 0 32\"/><path class=\"al\" stroke-width=\"5\" d=\"M168 48q28 30 0 60\"/><circle class=\"dl\" cx=\"248\" cy=\"112\" r=\"44\" stroke-width=\"6\"/><path class=\"dl\" stroke-width=\"6\" d=\"M248 112L248 80\"/><path class=\"al\" stroke-width=\"6\" d=\"M248 112L270 126\"/>","car-roof":"<path class=\"g2\" d=\"M84 134L106 104H184L214 134H244V166H64V134Z\"/><rect class=\"c\" x=\"114\" y=\"110\" width=\"30\" height=\"20\"/><rect class=\"c\" x=\"150\" y=\"110\" width=\"30\" height=\"20\"/><circle class=\"k\" cx=\"96\" cy=\"166\" r=\"13\"/><circle class=\"k\" cx=\"212\" cy=\"166\" r=\"13\"/><rect class=\"wf\" x=\"115\" y=\"120\" width=\"28\" height=\"9\" rx=\"2\"/><rect class=\"wf\" x=\"151\" y=\"120\" width=\"28\" height=\"9\" rx=\"2\"/><circle class=\"pf\" cx=\"150\" cy=\"46\" r=\"15\"/><path class=\"pl\" stroke-width=\"24\" d=\"M150 74L150 90\"/><path class=\"pl\" stroke-width=\"10\" d=\"M142 72L120 48\"/><path class=\"pl\" stroke-width=\"10\" d=\"M158 72L182 92\"/><path class=\"pl\" stroke-width=\"11\" d=\"M146 92L134 102\"/><path class=\"pl\" stroke-width=\"11\" d=\"M154 92L170 102\"/><path class=\"wl\" stroke-width=\"5\" d=\"M0 144q12 -10 24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0\"/><path class=\"wl\" stroke-width=\"5\" d=\"M0 166q12 -10 24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0\"/><path class=\"al\" stroke-width=\"6\" d=\"M262 112L262 66\"/><path class=\"al\" stroke-width=\"6\" d=\"M267.6 74.3L262 66L256.4 74.3\"/>","chest-pushes":"<path class=\"g\" stroke-width=\"3\" d=\"M20 186L300 186\"/><path class=\"hl\" stroke-width=\"18\" d=\"M196 184L192 136L190 128\"/><path class=\"hl\" stroke-width=\"32\" d=\"M190 126L188 78\"/><circle class=\"hf\" cx=\"188\" cy=\"48\" r=\"17\"/><path class=\"pl\" stroke-width=\"18\" d=\"M140 184L150 136L152 128\"/><path class=\"pl\" stroke-width=\"34\" d=\"M152 126L152 80\"/><path class=\"pf\" d=\"M144 100Q112 120 144 142Z\"/><circle class=\"pf\" cx=\"150\" cy=\"50\" r=\"18\"/><g><animateTransform attributeName=\"transform\" type=\"translate\" values=\"0 0;8 0;0 0\" dur=\"1.1s\" repeatCount=\"indefinite\"/><path class=\"hl\" stroke-width=\"13\" d=\"M186 80L178 104L142 94\"/><circle class=\"hd\" cx=\"138\" cy=\"94\" r=\"11\"/><path class=\"hl\" stroke-width=\"11\" d=\"M188 88L170 102L150 98\"/></g><path class=\"al\" stroke-width=\"4\" d=\"M96 92L122 92\"/><path class=\"al\" stroke-width=\"4\" d=\"M113.7 97.6L122 92L113.7 86.4\"/>","cold-packs":"<path class=\"pl\" stroke-width=\"15\" d=\"M100 76L138 50L184 48\"/><path class=\"pl\" stroke-width=\"15\" d=\"M100 124L138 150L184 152\"/><path class=\"pl\" stroke-width=\"22\" d=\"M190 86L296 80\"/><path class=\"pl\" stroke-width=\"22\" d=\"M190 114L296 120\"/><circle class=\"pf\" cx=\"54\" cy=\"100\" r=\"22\"/><rect class=\"pf\" x=\"72\" y=\"92\" width=\"20\" height=\"16\"/><path class=\"pf\" d=\"M90 70Q96 66 108 66L196 76Q204 100 196 124L108 134Q96 134 90 130Z\"/><rect class=\"wf\" x=\"74\" y=\"76\" width=\"15\" height=\"15\" rx=\"4\"/><rect class=\"wf\" x=\"74\" y=\"109\" width=\"15\" height=\"15\" rx=\"4\"/><rect class=\"wf\" x=\"98\" y=\"62\" width=\"20\" height=\"18\" rx=\"5\"/><rect class=\"wf\" x=\"98\" y=\"120\" width=\"20\" height=\"18\" rx=\"5\"/><rect class=\"wf\" x=\"176\" y=\"90\" width=\"20\" height=\"20\" rx=\"5\"/><path class=\"wl\" stroke-width=\"4\" d=\"M116 30q14 -12 28 0t28 0t28 0\"/><path class=\"wl\" stroke-width=\"4\" d=\"M116 176q14 -12 28 0t28 0t28 0\"/>","cool-water":"<path class=\"dl\" stroke-width=\"12\" d=\"M300 36L176 36L176 54\"/><path class=\"dl\" stroke-width=\"7\" d=\"M240 36L240 20\"/><path class=\"dl\" stroke-width=\"7\" d=\"M228 20L252 20\"/><path class=\"pl\" stroke-width=\"40\" d=\"M34 148L196 146\"/><path class=\"pl\" stroke-width=\"28\" d=\"M200 146L250 142\"/><path class=\"pl\" stroke-width=\"9\" d=\"M254 134L288 126\"/><path class=\"pl\" stroke-width=\"9\" d=\"M258 144L294 142\"/><path class=\"pl\" stroke-width=\"9\" d=\"M252 154L284 158\"/><path class=\"af\" d=\"M150 134a26 9 0 1 0 52 0a26 9 0 1 0 -52 0\"/><path class=\"wl\" stroke-width=\"11\" stroke-dasharray=\"14 7\" stroke-dashoffset=\"0\" d=\"M176 60V126\"><animate attributeName=\"stroke-dashoffset\" values=\"0;-21\" dur=\"0.6s\" repeatCount=\"indefinite\"/></path><path class=\"wl\" stroke-width=\"4\" d=\"M158 124L142 112\"/><path class=\"wl\" stroke-width=\"4\" d=\"M194 124L210 112\"/><path class=\"wl\" stroke-width=\"4\" d=\"M156 136L136 136\"/><circle class=\"dl\" cx=\"56\" cy=\"64\" r=\"22\" stroke-width=\"4\"/><path class=\"dl\" stroke-width=\"4\" d=\"M56 64L56 50\"/><path class=\"dl\" stroke-width=\"4\" d=\"M56 64L68 70\"/>","cover-head":"<path class=\"g\" stroke-width=\"3\" d=\"M20 178L300 178\"/><path class=\"g\" stroke-width=\"4\" d=\"M36 24L36 178\"/><rect class=\"g2\" x=\"236\" y=\"108\" width=\"56\" height=\"70\" rx=\"8\"/><path class=\"pl\" stroke-width=\"18\" d=\"M118 160L152 172L104 172\"/><path class=\"pl\" stroke-width=\"36\" d=\"M120 148L166 128\"/><circle class=\"pf\" cx=\"192\" cy=\"142\" r=\"18\"/><path class=\"pl\" stroke-width=\"13\" d=\"M164 124L196 116L214 140\"/><path class=\"pl\" stroke-width=\"13\" d=\"M160 132L184 108L206 122\"/><path class=\"al\" stroke-width=\"6\" d=\"M150 66L150 102\"/><path class=\"al\" stroke-width=\"6\" d=\"M144.4 93.7L150 102L155.6 93.7\"/>","cpr-hands":"<path class=\"pl\" stroke-width=\"16\" d=\"M118 88L88 150L84 186\"/><path class=\"pl\" stroke-width=\"16\" d=\"M202 88L232 150L236 186\"/><circle class=\"pf\" cx=\"160\" cy=\"38\" r=\"24\"/><rect class=\"pf\" x=\"148\" y=\"56\" width=\"24\" height=\"16\"/><path class=\"pf\" d=\"M112 78Q160 66 208 78L196 190H124Z\"/><circle class=\"df\" cx=\"126\" cy=\"112\" r=\"3.5\"/><circle class=\"df\" cx=\"194\" cy=\"112\" r=\"3.5\"/><path class=\"dl\" stroke-width=\"2\" stroke-dasharray=\"4 5\" d=\"M132 112H188\"/><path class=\"hl\" stroke-width=\"17\" d=\"M318 70L236 96L172 108\"/><path class=\"hl\" stroke-width=\"17\" d=\"M318 140L234 134L166 120\"/><rect class=\"hd\" x=\"141\" y=\"101\" width=\"38\" height=\"24\" rx=\"11\"/><rect class=\"hf\" x=\"146\" y=\"97\" width=\"32\" height=\"18\" rx=\"9\"/><circle class=\"al\" cx=\"160\" cy=\"112\" r=\"27\" stroke-width=\"3\"/>","cpr-push":"<g><animateTransform attributeName=\"transform\" type=\"translate\" values=\"0 0;0 14;0 0\" dur=\"0.545s\" repeatCount=\"indefinite\"/><circle class=\"hf\" cx=\"140\" cy=\"36\" r=\"18\"/><path class=\"hs\" d=\"M108 62Q140 50 172 62L165 132H115Z\"/></g><path class=\"g\" stroke-width=\"3\" d=\"M20 162L300 162\"/><circle class=\"pf\" cx=\"48\" cy=\"143\" r=\"17\"/><rect class=\"pf\" x=\"60\" y=\"138\" width=\"14\" height=\"14\"/><path class=\"pl\" stroke-width=\"17\" d=\"M204 151L298 151\"/><path class=\"pl\" stroke-width=\"10\" d=\"M300 152L304 137\"/><path class=\"pf\" d=\"M70 134Q78 126 92 126H118Q140 126 160 126L190 128Q206 132 206 146V160H70Z\"><animate attributeName=\"d\" values=\"M70 134Q78 126 92 126H118Q140 126 160 126L190 128Q206 132 206 146V160H70Z;M70 134Q78 126 92 126H118Q140 143 160 127L190 128Q206 132 206 146V160H70Z;M70 134Q78 126 92 126H118Q140 126 160 126L190 128Q206 132 206 146V160H70Z\" dur=\"0.545s\" repeatCount=\"indefinite\"/></path><g><animateTransform attributeName=\"transform\" type=\"translate\" values=\"0 0;0 14;0 0\" dur=\"0.545s\" repeatCount=\"indefinite\"/><path class=\"hl\" stroke-width=\"13\" d=\"M116 64L137 112\"/><path class=\"hl\" stroke-width=\"13\" d=\"M164 64L143 112\"/><rect class=\"hd\" x=\"125\" y=\"115\" width=\"30\" height=\"11\" rx=\"5.5\"/><rect class=\"hf\" x=\"129\" y=\"108\" width=\"24\" height=\"10\" rx=\"5\"/></g><path class=\"dl\" stroke-width=\"4\" d=\"M196 96L196 120\"/><path class=\"dl\" stroke-width=\"4\" d=\"M190.4 111.7L196 120L201.6 111.7\"/><circle class=\"af\" cx=\"284\" cy=\"40\" r=\"9\"><animate attributeName=\"r\" values=\"9;15;9\" dur=\"0.545s\" repeatCount=\"indefinite\"/></circle>","crawl":"<path class=\"g2\" d=\"M0 0H320V74Q292 90 262 74Q232 92 202 74Q172 90 142 74Q112 92 82 74Q52 90 22 74L0 82Z\"/><path class=\"g\" stroke-width=\"3\" d=\"M20 176L300 176\"/><path class=\"pl\" stroke-width=\"30\" d=\"M122 134L196 126\"/><circle class=\"pf\" cx=\"228\" cy=\"122\" r=\"18\"/><path class=\"pl\" stroke-width=\"13\" d=\"M192 132L210 172L226 172\"/><path class=\"pl\" stroke-width=\"15\" d=\"M126 136L110 170L68 172\"/><path class=\"al\" stroke-width=\"6\" d=\"M256 154L300 154\"/><path class=\"al\" stroke-width=\"6\" d=\"M291.7 159.6L300 154L291.7 148.4\"/>","drop-roll":"<path class=\"g\" stroke-width=\"3\" d=\"M20 172L300 172\"/><path class=\"pl\" stroke-width=\"34\" d=\"M112 152L196 152\"/><circle class=\"pf\" cx=\"80\" cy=\"150\" r=\"20\"/><path class=\"pl\" stroke-width=\"12\" d=\"M124 146L98 134L76 142\"/><path class=\"pl\" stroke-width=\"19\" d=\"M204 154L248 160L292 158\"/><path class=\"af\" d=\"M134 132q-10 -14 2 -28q0 12 10 14q-2 -16 10 -24q0 16 8 20q6 10 -4 18z\"/><path class=\"af\" d=\"M184 134q-8 -12 2 -22q0 10 8 12q0 -12 8 -18q0 12 6 16q4 8 -4 12z\"/><path class=\"dl\" stroke-width=\"5\" d=\"M106 92Q160 36 222 92\"/><path class=\"dl\" stroke-width=\"5\" d=\"M204 90L222 92L224 74\"/>","epinephrine":"<path class=\"pl\" stroke-width=\"52\" d=\"M42 132L188 142\"/><path class=\"pl\" stroke-width=\"34\" d=\"M194 142L290 170\"/><circle class=\"wj\" cx=\"192\" cy=\"142\" r=\"12\"/><rect class=\"c\" x=\"108\" y=\"40\" width=\"26\" height=\"72\" rx=\"8\"/><rect class=\"af\" x=\"108\" y=\"40\" width=\"26\" height=\"16\" rx=\"6\"/><rect class=\"df\" x=\"114\" y=\"110\" width=\"14\" height=\"10\" rx=\"2\"/><rect class=\"hd\" x=\"98\" y=\"62\" width=\"46\" height=\"30\" rx=\"13\"/><path class=\"hl\" stroke-width=\"18\" d=\"M142 74L176 40L222 24\"/><g><animateTransform attributeName=\"transform\" type=\"translate\" values=\"0 0;0 7;0 0\" dur=\"1.4s\" repeatCount=\"indefinite\"/><path class=\"al\" stroke-width=\"5\" d=\"M82 56L82 104\"/><path class=\"al\" stroke-width=\"5\" d=\"M76.4 95.7L82 104L87.6 95.7\"/></g><circle class=\"al\" cx=\"121\" cy=\"126\" r=\"19\" stroke-width=\"3\"/>","eye-rinse":"<g transform=\"rotate(-22 150 110)\"><circle class=\"pf\" cx=\"150\" cy=\"112\" r=\"74\"/><circle class=\"df\" cx=\"122\" cy=\"96\" r=\"7\"/><path class=\"c\" d=\"M160 108q18 -16 36 0q-18 16 -36 0z\"/><circle class=\"k\" cx=\"178\" cy=\"108\" r=\"6\"/><path class=\"dl\" stroke-width=\"5\" d=\"M112 150q30 12 56 0\"/></g><path class=\"wl\" stroke-width=\"9\" stroke-dasharray=\"14 7\" stroke-dashoffset=\"0\" d=\"M268 22Q232 40 190 84\"><animate attributeName=\"stroke-dashoffset\" values=\"0;-21\" dur=\"0.6s\" repeatCount=\"indefinite\"/></path><path class=\"wl\" stroke-width=\"4\" d=\"M206 110L232 126\"/><path class=\"wl\" stroke-width=\"4\" d=\"M198 120L212 146\"/><path class=\"dl\" stroke-width=\"16\" d=\"M286 10L264 26\"/><path class=\"hl\" stroke-width=\"13\" d=\"M196 58L224 74\"/><circle class=\"dl\" cx=\"46\" cy=\"40\" r=\"22\" stroke-width=\"4\"/><path class=\"dl\" stroke-width=\"4\" d=\"M46 40L46 26\"/><path class=\"dl\" stroke-width=\"4\" d=\"M46 40L58 46\"/>","feel-door":"<path class=\"g\" stroke-width=\"3\" d=\"M20 186L300 186\"/><rect class=\"c\" x=\"164\" y=\"28\" width=\"96\" height=\"158\"/><circle class=\"k\" cx=\"180\" cy=\"112\" r=\"7\"/><path class=\"g\" stroke-width=\"6\" d=\"M270 40L278 30L270 20\"/><path class=\"g\" stroke-width=\"6\" d=\"M286 60L294 50L286 40\"/><circle class=\"pf\" cx=\"74\" cy=\"70\" r=\"20\"/><path class=\"pl\" stroke-width=\"34\" d=\"M74 110L74 140\"/><path class=\"pl\" stroke-width=\"14\" d=\"M70 140L62 182\"/><path class=\"pl\" stroke-width=\"14\" d=\"M80 140L92 182\"/><path class=\"pl\" stroke-width=\"13\" d=\"M82 108L120 104L150 84\"/><path class=\"pf\" d=\"M146 72q14 -8 16 6l-2 16q-8 8 -16 0z\"/><path class=\"al\" stroke-width=\"5\" d=\"M224 60q-10 -12 0 -24\"/><path class=\"al\" stroke-width=\"5\" d=\"M242 64q-10 -12 0 -24\"/>","fridge-closed":"<path class=\"g\" stroke-width=\"3\" d=\"M20 182L300 182\"/><rect class=\"c\" x=\"116\" y=\"20\" width=\"90\" height=\"160\" rx=\"10\"/><path class=\"g\" stroke-width=\"4\" d=\"M116 76L206 76\"/><path class=\"dl\" stroke-width=\"8\" d=\"M190 40L190 60\"/><path class=\"dl\" stroke-width=\"8\" d=\"M190 92L190 128\"/><path class=\"wl\" stroke-width=\"4\" d=\"M140 36v28M128 42l24 16M152 42l-24 16\"/><circle class=\"dl\" cx=\"260\" cy=\"62\" r=\"22\" stroke-width=\"4\"/><path class=\"dl\" stroke-width=\"4\" d=\"M260 62L260 48\"/><path class=\"dl\" stroke-width=\"4\" d=\"M260 62L272 68\"/><path class=\"al\" stroke-width=\"6\" d=\"M66 110L108 110\"/><path class=\"al\" stroke-width=\"6\" d=\"M99.7 115.6L108 110L99.7 104.4\"/>","generator-no":"<path class=\"g\" stroke-width=\"3\" d=\"M20 178L300 178\"/><path class=\"g2\" d=\"M44 178V80L160 26L276 80V178Z\"/><rect class=\"c\" x=\"94\" y=\"92\" width=\"132\" height=\"86\"/><rect class=\"hf\" x=\"128\" y=\"136\" width=\"64\" height=\"36\" rx=\"6\"/><circle class=\"k\" cx=\"140\" cy=\"174\" r=\"6\"/><circle class=\"k\" cx=\"180\" cy=\"174\" r=\"6\"/><circle class=\"g\" cx=\"204\" cy=\"126\" r=\"9\" stroke-width=\"4\"/><circle class=\"g\" cx=\"212\" cy=\"104\" r=\"11\" stroke-width=\"4\"/><path class=\"al\" stroke-width=\"15\" d=\"M104 100L216 176\"/><path class=\"al\" stroke-width=\"15\" d=\"M216 100L104 176\"/>","generator-out":"<path class=\"g\" stroke-width=\"3\" d=\"M20 176L300 176\"/><path class=\"g2\" d=\"M18 176V88L70 50L122 88V176Z\"/><rect class=\"c\" x=\"36\" y=\"110\" width=\"28\" height=\"26\"/><rect class=\"c\" x=\"84\" y=\"128\" width=\"24\" height=\"48\"/><rect class=\"hf\" x=\"236\" y=\"134\" width=\"62\" height=\"36\" rx=\"6\"/><circle class=\"k\" cx=\"248\" cy=\"172\" r=\"7\"/><circle class=\"k\" cx=\"286\" cy=\"172\" r=\"7\"/><path class=\"dl\" stroke-width=\"5\" d=\"M236 138L222 126\"/><g><animateTransform attributeName=\"transform\" type=\"translate\" values=\"0 0;8 -10;0 0\" dur=\"1.6s\" repeatCount=\"indefinite\"/><circle class=\"g\" cx=\"266\" cy=\"112\" r=\"9\" stroke-width=\"4\"/><circle class=\"g\" cx=\"284\" cy=\"92\" r=\"12\" stroke-width=\"4\"/></g><path class=\"al\" stroke-width=\"4\" d=\"M172 190L124 190\"/><path class=\"al\" stroke-width=\"4\" d=\"M132.3 184.4L124 190L132.3 195.6\"/><path class=\"al\" stroke-width=\"4\" d=\"M172 190L232 190\"/><path class=\"al\" stroke-width=\"4\" d=\"M223.7 195.6L232 190L223.7 184.4\"/>","go-bag":"<path class=\"g\" stroke-width=\"3\" d=\"M20 182L300 182\"/><path class=\"hl\" stroke-width=\"8\" d=\"M104 46Q104 24 124 24Q144 24 144 46\"/><path class=\"hf\" d=\"M78 68Q78 46 102 46H146Q170 46 170 68V182H78Z\"/><rect class=\"hs\" x=\"92\" y=\"126\" width=\"64\" height=\"42\" rx=\"10\"/><rect class=\"c\" x=\"107\" y=\"68\" width=\"34\" height=\"42\" rx=\"6\"/><rect class=\"af\" x=\"118\" y=\"74\" width=\"12\" height=\"30\" rx=\"2\"/><rect class=\"af\" x=\"109\" y=\"83\" width=\"30\" height=\"12\" rx=\"2\"/><rect class=\"c\" x=\"20\" y=\"112\" width=\"46\" height=\"68\" rx=\"4\"/><path class=\"g\" stroke-width=\"4\" d=\"M28 128L56 128\"/><path class=\"g\" stroke-width=\"4\" d=\"M28 142L56 142\"/><path class=\"g\" stroke-width=\"4\" d=\"M28 156L46 156\"/><rect class=\"df\" x=\"30\" y=\"48\" width=\"24\" height=\"30\" rx=\"5\"/><path class=\"dl\" stroke-width=\"4\" d=\"M36 48L36 36\"/><path class=\"dl\" stroke-width=\"4\" d=\"M48 48L48 36\"/><path class=\"dl\" stroke-width=\"4\" d=\"M42 78Q42 100 62 100Q76 100 78 112\"/><rect class=\"hs\" x=\"186\" y=\"134\" width=\"30\" height=\"48\" rx=\"7\"/><rect class=\"c\" x=\"190\" y=\"122\" width=\"22\" height=\"14\" rx=\"3\"/><rect class=\"c\" x=\"186\" y=\"148\" width=\"30\" height=\"18\"/><rect class=\"af\" x=\"197\" y=\"150\" width=\"8\" height=\"14\" rx=\"1\"/><rect class=\"af\" x=\"194\" y=\"153\" width=\"14\" height=\"8\" rx=\"1\"/><path class=\"pf\" d=\"M236 182Q230 140 262 130L288 140V182H274L270 164H262L258 182Z\"/><circle class=\"pf\" cx=\"280\" cy=\"122\" r=\"18\"/><path class=\"pf\" d=\"M290 116L310 122Q312 134 298 134H288Z\"/><path class=\"pf\" d=\"M266 104L272 130L256 122Z\"/><circle class=\"k\" cx=\"284\" cy=\"116\" r=\"3\"/><circle class=\"k\" cx=\"307\" cy=\"124\" r=\"3\"/><path class=\"pl\" stroke-width=\"9\" d=\"M238 170L224 148\"/>","go-inside":"<path class=\"g\" stroke-width=\"3\" d=\"M20 178L300 178\"/><path class=\"g2\" d=\"M36 178V94L108 44L180 94V178Z\"/><rect class=\"c\" x=\"70\" y=\"110\" width=\"70\" height=\"56\"/><circle class=\"pf\" cx=\"105\" cy=\"128\" r=\"13\"/><path class=\"pl\" stroke-width=\"20\" d=\"M105 152L105 162\"/><g><animate attributeName=\"opacity\" values=\"1;0.25;1;1\" dur=\"1.4s\" repeatCount=\"indefinite\"/><path class=\"af\" d=\"M266 10L228 88H250L230 156L292 66H266L292 10Z\"/></g><path class=\"al\" stroke-width=\"6\" d=\"M232 172L190 172\"/><path class=\"al\" stroke-width=\"6\" d=\"M198.3 166.4L190 172L198.3 177.6\"/>","hold-head":"<circle class=\"pf\" cx=\"112\" cy=\"100\" r=\"28\"/><path class=\"pl\" stroke-width=\"52\" d=\"M170 100L268 100\"/><path class=\"pl\" stroke-width=\"15\" d=\"M152 80L190 62L250 58\"/><path class=\"pl\" stroke-width=\"15\" d=\"M152 120L190 138L250 142\"/><path class=\"dl\" stroke-width=\"3\" stroke-dasharray=\"7 7\" d=\"M36 100H308\"/><path class=\"hl\" stroke-width=\"17\" d=\"M34 26L96 62\"/><path class=\"hl\" stroke-width=\"17\" d=\"M34 174L96 138\"/><rect class=\"hd\" x=\"90\" y=\"58\" width=\"46\" height=\"20\" rx=\"10\"/><rect class=\"hd\" x=\"90\" y=\"122\" width=\"46\" height=\"20\" rx=\"10\"/>","legs-up":"<path class=\"g\" stroke-width=\"3\" d=\"M20 176L300 176\"/><circle class=\"pf\" cx=\"50\" cy=\"156\" r=\"18\"/><path class=\"pl\" stroke-width=\"30\" d=\"M80 162L164 162\"/><path class=\"pl\" stroke-width=\"11\" d=\"M96 168L150 172\"/><rect class=\"g2\" x=\"236\" y=\"132\" width=\"58\" height=\"44\" rx=\"6\"/><path class=\"pl\" stroke-width=\"20\" d=\"M170 162L214 146L268 124\"/><path class=\"pl\" stroke-width=\"11\" d=\"M270 122L276 104\"/><path class=\"dl\" stroke-width=\"2\" d=\"M218 176V150\"/><path class=\"al\" stroke-width=\"4\" d=\"M206 170L206 146\"/><path class=\"al\" stroke-width=\"4\" d=\"M211.6 154.3L206 146L200.4 154.3\"/>","no-water-drive":"<path class=\"g2\" d=\"M90 122L112 92H190L220 122H250V154H70V122Z\"/><rect class=\"c\" x=\"120\" y=\"98\" width=\"30\" height=\"20\"/><rect class=\"c\" x=\"156\" y=\"98\" width=\"30\" height=\"20\"/><circle class=\"k\" cx=\"102\" cy=\"154\" r=\"13\"/><circle class=\"k\" cx=\"218\" cy=\"154\" r=\"13\"/><path class=\"wl\" stroke-width=\"5\" d=\"M0 148q12 -10 24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0\"/><path class=\"wl\" stroke-width=\"5\" d=\"M0 172q12 -10 24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0\"/><path class=\"al\" stroke-width=\"14\" d=\"M108 56L212 158\"/><path class=\"al\" stroke-width=\"14\" d=\"M212 56L108 158\"/>","nosebleed":"<path class=\"pl\" stroke-width=\"46\" d=\"M110 142L96 204\"/><circle class=\"pf\" cx=\"138\" cy=\"92\" r=\"48\"/><path class=\"pf\" d=\"M178 100L212 124L174 132Z\"/><circle class=\"df\" cx=\"162\" cy=\"92\" r=\"5.5\"/><path class=\"hl\" stroke-width=\"11\" d=\"M256 160L222 128L200 122\"/><path class=\"hl\" stroke-width=\"11\" d=\"M246 96L208 106L196 116\"/><path class=\"af\" d=\"M214 140q-10 14 0 19q10 -5 0 -19z\"/><circle class=\"dl\" cx=\"272\" cy=\"40\" r=\"22\" stroke-width=\"4\"/><path class=\"dl\" stroke-width=\"4\" d=\"M272 40L272 26\"/><path class=\"dl\" stroke-width=\"4\" d=\"M272 40L284 46\"/>","nothing-in-mouth":"<circle class=\"pf\" cx=\"106\" cy=\"100\" r=\"66\"/><circle class=\"df\" cx=\"126\" cy=\"82\" r=\"6\"/><path class=\"dl\" stroke-width=\"5\" d=\"M122 126q16 8 34 -2\"/><path class=\"g\" stroke-width=\"11\" d=\"M184 134L268 110\"/><path class=\"g2\" d=\"M160 140a18 12 -16 1 0 34 -10a18 12 -16 1 0 -34 10\"/><path class=\"al\" stroke-width=\"13\" d=\"M192 88L266 164\"/><path class=\"al\" stroke-width=\"13\" d=\"M266 88L192 164\"/>","power-line":"<path class=\"g\" stroke-width=\"3\" d=\"M20 176L300 176\"/><path class=\"dl\" stroke-width=\"9\" d=\"M44 24L44 176\"/><path class=\"dl\" stroke-width=\"5\" d=\"M24 38L64 38\"/><path class=\"dl\" stroke-width=\"4\" d=\"M44 40Q96 62 90 148q-2 24 34 26\"/><g class=\"al\" stroke-width=\"4\"><animate attributeName=\"opacity\" values=\"1;0.2;1\" dur=\"0.5s\" repeatCount=\"indefinite\"/><path d=\"M128 166l10 -18M136 174l22 -8M112 162l-4 -20\"/></g><circle class=\"hf\" cx=\"270\" cy=\"84\" r=\"15\"/><path class=\"hl\" stroke-width=\"24\" d=\"M270 112L270 138\"/><path class=\"hl\" stroke-width=\"11\" d=\"M268 142L258 174\"/><path class=\"hl\" stroke-width=\"11\" d=\"M272 142L284 174\"/><path class=\"hl\" stroke-width=\"9\" d=\"M262 110L240 100\"/><path class=\"al\" stroke-width=\"4\" d=\"M196 190L130 190\"/><path class=\"al\" stroke-width=\"4\" d=\"M138.3 184.4L130 190L138.3 195.6\"/><path class=\"al\" stroke-width=\"4\" d=\"M196 190L262 190\"/><path class=\"al\" stroke-width=\"4\" d=\"M253.7 195.6L262 190L253.7 184.4\"/>","press":"<path class=\"pl\" stroke-width=\"44\" d=\"M30 146L290 146\"/><g><animateTransform attributeName=\"transform\" type=\"translate\" values=\"0 0;0 5;0 0\" dur=\"1.5s\" repeatCount=\"indefinite\"/><rect class=\"c\" x=\"128\" y=\"108\" width=\"66\" height=\"20\" rx=\"6\"/><path class=\"hl\" stroke-width=\"18\" d=\"M122 20L146 90\"/><path class=\"hl\" stroke-width=\"18\" d=\"M200 20L176 90\"/><rect class=\"hd\" x=\"132\" y=\"96\" width=\"58\" height=\"16\" rx=\"8\"/><rect class=\"hf\" x=\"138\" y=\"84\" width=\"46\" height=\"16\" rx=\"8\"/></g><path class=\"al\" stroke-width=\"3\" d=\"M112 112L98 104\"/><path class=\"al\" stroke-width=\"3\" d=\"M210 112L224 104\"/><path class=\"dl\" stroke-width=\"4\" d=\"M252 60L252 110\"/><path class=\"dl\" stroke-width=\"4\" d=\"M246.4 101.7L252 110L257.6 101.7\"/>","push-away":"<path class=\"g\" stroke-width=\"3\" d=\"M20 176L300 176\"/><rect class=\"g2\" x=\"204\" y=\"168\" width=\"86\" height=\"10\" rx=\"3\"/><circle class=\"hf\" cx=\"250\" cy=\"56\" r=\"17\"/><path class=\"hl\" stroke-width=\"28\" d=\"M250 90L250 126\"/><path class=\"hl\" stroke-width=\"13\" d=\"M246 130L236 166\"/><path class=\"hl\" stroke-width=\"13\" d=\"M254 130L266 166\"/><path class=\"hl\" stroke-width=\"11\" d=\"M244 88L214 102L196 108\"/><path class=\"dl\" stroke-width=\"6\" d=\"M214 104L118 122\"/><path class=\"dl\" stroke-width=\"16\" d=\"M112 108L122 138\"/><circle class=\"pf\" cx=\"76\" cy=\"90\" r=\"17\"/><path class=\"pl\" stroke-width=\"28\" d=\"M80 118L76 140\"/><path class=\"pl\" stroke-width=\"12\" d=\"M74 144L66 174\"/><path class=\"pl\" stroke-width=\"12\" d=\"M82 144L96 174\"/><path class=\"pl\" stroke-width=\"10\" d=\"M82 112L104 124\"/><path class=\"af\" d=\"M20 104l18 8h-12l14 16l-26 -12h12z\"/><path class=\"al\" stroke-width=\"4\" d=\"M110 70L62 62\"/><path class=\"al\" stroke-width=\"4\" d=\"M71.1 57.8L62 62L69.2 68.9\"/>","reach":"<rect class=\"g2\" x=\"196\" y=\"132\" width=\"124\" height=\"68\" rx=\"4\"/><path class=\"wl\" stroke-width=\"4\" d=\"M0 142q12 -9 24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0\"/><path class=\"wl\" stroke-width=\"4\" d=\"M10 172q12 -9 24 0t24 0t24 0t24 0t24 0t24 0t24 0\"/><circle class=\"pf\" cx=\"58\" cy=\"126\" r=\"17\"/><path class=\"pl\" stroke-width=\"11\" d=\"M72 134L88 116L104 110\"/><path class=\"dl\" stroke-width=\"6\" d=\"M96 108L236 114\"/><path class=\"hl\" stroke-width=\"28\" d=\"M228 118L298 122\"/><circle class=\"hf\" cx=\"214\" cy=\"94\" r=\"15\"/><path class=\"hl\" stroke-width=\"11\" d=\"M228 108L206 116\"/><path class=\"al\" stroke-width=\"5\" d=\"M140 86L186 88\"/><path class=\"al\" stroke-width=\"5\" d=\"M177.5 93.3L186 88L178 82\"/>","recovery":"<path class=\"g\" stroke-width=\"3\" d=\"M20 180L300 180\"/><path class=\"pl\" stroke-width=\"15\" d=\"M188 170L298 170\"/><path class=\"pl\" stroke-width=\"34\" d=\"M112 156L184 162\"/><path class=\"pl\" stroke-width=\"13\" d=\"M106 164L88 176L52 176\"/><circle class=\"pf\" cx=\"78\" cy=\"148\" r=\"22\"/><circle class=\"df\" cx=\"70\" cy=\"141\" r=\"2.6\"/><circle class=\"df\" cx=\"70\" cy=\"157\" r=\"2.6\"/><path class=\"dl\" stroke-width=\"3\" d=\"M84 144v10\"/><path class=\"pl\" stroke-width=\"19\" d=\"M188 154L224 172L268 160\"/><path class=\"pl\" stroke-width=\"12\" d=\"M118 146L136 176L100 172\"/><rect class=\"pf\" x=\"66\" y=\"168\" width=\"34\" height=\"10\" rx=\"5\"/><path class=\"al\" stroke-width=\"4\" d=\"M246 124L232 152\"/><path class=\"al\" stroke-width=\"4\" d=\"M230.6 142.1L232 152L240.7 147.1\"/>","scrape":"<path class=\"pl\" stroke-width=\"62\" d=\"M34 156L286 156\"/><path class=\"dl\" stroke-width=\"4\" d=\"M168 126L176 104\"/><circle class=\"af\" cx=\"167\" cy=\"127\" r=\"6\"/><g><animateTransform attributeName=\"transform\" type=\"translate\" values=\"0 0;20 0;0 0\" dur=\"1.6s\" repeatCount=\"indefinite\"/><path class=\"c\" d=\"M86 62L152 94L138 126L72 94Z\"/><path class=\"hl\" stroke-width=\"17\" d=\"M30 34L88 82\"/><circle class=\"hd\" cx=\"90\" cy=\"84\" r=\"11\"/></g><path class=\"al\" stroke-width=\"5\" d=\"M190 92L244 92\"/><path class=\"al\" stroke-width=\"5\" d=\"M235.7 97.6L244 92L235.7 86.4\"/>","seal-window":"<rect class=\"c\" x=\"100\" y=\"36\" width=\"140\" height=\"120\" rx=\"6\"/><path class=\"g\" stroke-width=\"5\" d=\"M170 36L170 156\"/><path class=\"g\" stroke-width=\"5\" d=\"M100 96L240 96\"/><path class=\"dl\" stroke-width=\"3\" stroke-dasharray=\"8 6\" d=\"M88 24H252V168H88Z\"/><path class=\"hl\" stroke-width=\"12\" d=\"M90 26L250 26\"/><path class=\"hl\" stroke-width=\"12\" d=\"M250 26L250 166\"/><path class=\"hl\" stroke-width=\"12\" d=\"M250 166L90 166\"/><path class=\"hl\" stroke-width=\"12\" d=\"M90 166L90 100\"/><circle class=\"hd\" cx=\"90\" cy=\"96\" r=\"12\"/><path class=\"pl\" stroke-width=\"16\" d=\"M30 190L56 140L86 104\"/>","seizure-safe":"<path class=\"g\" stroke-width=\"3\" d=\"M20 178L300 178\"/><rect class=\"c\" x=\"28\" y=\"162\" width=\"50\" height=\"16\" rx=\"8\"/><circle class=\"pf\" cx=\"54\" cy=\"146\" r=\"18\"/><path class=\"pl\" stroke-width=\"30\" d=\"M86 160L160 162\"/><path class=\"pl\" stroke-width=\"18\" d=\"M166 162L218 168\"/><path class=\"pl\" stroke-width=\"11\" d=\"M100 152L122 126L146 140\"/><path class=\"dl\" stroke-width=\"6\" d=\"M262 104L262 176\"/><path class=\"dl\" stroke-width=\"6\" d=\"M262 140L298 140L298 176\"/><path class=\"al\" stroke-width=\"5\" d=\"M214 112L252 104\"/><path class=\"al\" stroke-width=\"5\" d=\"M245.1 111.2L252 104L242.8 100.2\"/><path class=\"al\" stroke-width=\"3\" d=\"M84 120L76 108\"/><path class=\"al\" stroke-width=\"3\" d=\"M98 112L96 98\"/>","splint":"<rect class=\"g2\" x=\"34\" y=\"130\" width=\"248\" height=\"16\" rx=\"6\"/><rect class=\"c\" x=\"58\" y=\"114\" width=\"200\" height=\"16\" rx=\"8\"/><path class=\"pl\" stroke-width=\"32\" d=\"M46 97L236 97\"/><circle class=\"pf\" cx=\"262\" cy=\"98\" r=\"17\"/><path class=\"pl\" stroke-width=\"8\" d=\"M268 88L292 82\"/><path class=\"al\" stroke-width=\"5\" d=\"M152 82l8 30M166 82l4 28\"/><path class=\"hl\" stroke-width=\"11\" d=\"M102 76L102 150\"/><path class=\"hl\" stroke-width=\"11\" d=\"M214 76L214 150\"/><circle class=\"hd\" cx=\"102\" cy=\"74\" r=\"9\"/><circle class=\"hd\" cx=\"214\" cy=\"74\" r=\"9\"/>","strain":"<path class=\"g2\" d=\"M104 120H220L208 186H116Z\"/><path class=\"c\" d=\"M92 116Q162 146 232 116L224 108Q162 132 100 108Z\"/><circle class=\"k\" cx=\"142\" cy=\"122\" r=\"4\"/><circle class=\"k\" cx=\"184\" cy=\"123\" r=\"3\"/><circle class=\"k\" cx=\"164\" cy=\"129\" r=\"3.5\"/><path class=\"c\" d=\"M50 28L106 14L122 54L70 72Z\"/><path class=\"wf\" d=\"M58 44L112 30L122 54L70 72Z\"/><path class=\"c\" d=\"M106 14L134 36L122 54Z\"/><path class=\"dl\" stroke-width=\"6\" d=\"M54 32Q34 38 62 64\"/><path class=\"wl\" stroke-width=\"9\" stroke-dasharray=\"14 7\" stroke-dashoffset=\"0\" d=\"M134 38Q160 58 160 108\"><animate attributeName=\"stroke-dashoffset\" values=\"0;-21\" dur=\"0.6s\" repeatCount=\"indefinite\"/></path><path class=\"wf\" d=\"M120 160H204L200 186H124Z\"/>","stroke-arms":"<circle class=\"pf\" cx=\"160\" cy=\"46\" r=\"24\"/><path class=\"pl\" stroke-width=\"42\" d=\"M160 98L160 180\"/><path class=\"pl\" stroke-width=\"16\" d=\"M140 90L108 84L64 66\"/><path class=\"pl\" stroke-width=\"16\" d=\"M180 90L208 114L244 146\"><animate attributeName=\"d\" values=\"M180 90L208 114L244 146;M180 90L212 84L256 66;M180 90L212 84L256 66;M180 90L208 114L244 146\" dur=\"3.2s\" repeatCount=\"indefinite\"/></path><path class=\"al\" stroke-width=\"5\" d=\"M278 84L278 138\"/><path class=\"al\" stroke-width=\"5\" d=\"M272.4 129.7L278 138L283.6 129.7\"/>","stroke-face":"<circle class=\"pf\" cx=\"160\" cy=\"100\" r=\"76\"/><circle class=\"df\" cx=\"134\" cy=\"78\" r=\"7\"/><circle class=\"df\" cx=\"188\" cy=\"86\" r=\"7\"/><path class=\"dl\" stroke-width=\"5\" d=\"M122 62Q134 56 148 62\"/><path class=\"dl\" stroke-width=\"5\" d=\"M176 72Q190 72 202 80\"/><path class=\"dl\" stroke-width=\"6\" d=\"M126 126Q142 144 164 136Q182 132 194 154\"/><path class=\"al\" stroke-width=\"6\" d=\"M262 84L262 136\"/><path class=\"al\" stroke-width=\"6\" d=\"M256.4 127.7L262 136L267.6 127.7\"/>","stroke-speech":"<circle class=\"pf\" cx=\"62\" cy=\"128\" r=\"40\"/><circle class=\"df\" cx=\"78\" cy=\"116\" r=\"4.5\"/><path class=\"dl\" stroke-width=\"4\" d=\"M70 146q10 6 22 -4\"/><path class=\"c\" d=\"M128 36H292Q304 36 304 48V108Q304 120 292 120H174L128 146L144 120H128Q116 120 116 108V48Q116 36 128 36Z\"/><path class=\"al\" stroke-width=\"5\" d=\"M134 80q9 -20 18 0t18 0q7 -26 16 -4t22 8q7 10 15 -10q9 -18 17 6t18 2\"/>","text":"<rect class=\"df\" x=\"92\" y=\"12\" width=\"112\" height=\"176\" rx=\"18\"/><rect class=\"c\" x=\"102\" y=\"30\" width=\"92\" height=\"134\" rx=\"6\"/><rect class=\"hs\" x=\"110\" y=\"44\" width=\"62\" height=\"24\" rx=\"10\"/><rect class=\"wf\" x=\"124\" y=\"76\" width=\"62\" height=\"24\" rx=\"10\"/><rect class=\"hs\" x=\"110\" y=\"108\" width=\"50\" height=\"24\" rx=\"10\"/><circle class=\"g2\" cx=\"148\" cy=\"177\" r=\"6\"/><path class=\"al\" stroke-width=\"5\" d=\"M220 56q14 16 0 32\"/><path class=\"al\" stroke-width=\"5\" d=\"M236 42q28 30 0 60\"/>","tick":"<rect class=\"pf\" x=\"20\" y=\"156\" width=\"280\" height=\"44\" rx=\"12\"/><g><animateTransform attributeName=\"transform\" type=\"translate\" values=\"0 0;0 -18;0 0\" dur=\"2.2s\" repeatCount=\"indefinite\"/><path class=\"dl\" stroke-width=\"3\" d=\"M150 146L132 136\"/><path class=\"dl\" stroke-width=\"3\" d=\"M150 138L130 122\"/><path class=\"dl\" stroke-width=\"3\" d=\"M170 146L188 136\"/><path class=\"dl\" stroke-width=\"3\" d=\"M170 138L190 122\"/><circle class=\"df\" cx=\"160\" cy=\"130\" r=\"16\"/><path class=\"dl\" stroke-width=\"7\" d=\"M160 144L160 158\"/><path class=\"g\" stroke-width=\"9\" d=\"M118 36L153 153\"/><path class=\"g\" stroke-width=\"9\" d=\"M202 36L167 153\"/></g><path class=\"al\" stroke-width=\"6\" d=\"M240 130L240 70\"/><path class=\"al\" stroke-width=\"6\" d=\"M245.6 78.3L240 70L234.4 78.3\"/>","tourniquet":"<path class=\"pl\" stroke-width=\"56\" d=\"M28 96L70 104\"/><path class=\"pl\" stroke-width=\"38\" d=\"M74 108L196 126\"/><path class=\"pl\" stroke-width=\"28\" d=\"M200 128L292 134\"/><circle class=\"wj\" cx=\"198\" cy=\"127\" r=\"13\"/><path class=\"al\" stroke-width=\"5\" d=\"M166 108l8 36M178 112l6 30\"/><path class=\"dl\" stroke-width=\"14\" d=\"M116 96L108 138\"/><path class=\"dl\" stroke-width=\"6\" d=\"M96 100L130 94\"/><path class=\"dl\" stroke-width=\"2\" stroke-dasharray=\"3 4\" d=\"M112 70V88M172 76V100\"/><path class=\"dl\" stroke-width=\"3\" d=\"M142 74L114 72\"/><path class=\"dl\" stroke-width=\"3\" d=\"M122.6 67L114 72L121.8 78.2\"/><path class=\"dl\" stroke-width=\"3\" d=\"M142 74L170 76\"/><path class=\"dl\" stroke-width=\"3\" d=\"M161.4 81L170 76L162.2 69.8\"/>","under-table":"<path class=\"g\" stroke-width=\"3\" d=\"M20 180L300 180\"/><g><animateTransform attributeName=\"transform\" type=\"translate\" values=\"0 0;4 0;-4 0;0 0\" dur=\"0.5s\" repeatCount=\"indefinite\"/><path class=\"dl\" stroke-width=\"12\" d=\"M66 70L258 70\"/><path class=\"dl\" stroke-width=\"9\" d=\"M80 76L80 180\"/><path class=\"dl\" stroke-width=\"9\" d=\"M244 76L244 180\"/></g><path class=\"pl\" stroke-width=\"17\" d=\"M118 166L140 176L96 176\"/><path class=\"pl\" stroke-width=\"32\" d=\"M120 150L164 138\"/><circle class=\"pf\" cx=\"190\" cy=\"130\" r=\"17\"/><path class=\"pl\" stroke-width=\"12\" d=\"M156 132L184 108L206 124\"/><path class=\"pl\" stroke-width=\"12\" d=\"M166 144L206 148L240 140\"/><path class=\"al\" stroke-width=\"4\" d=\"M30 104L48 96\"/><path class=\"al\" stroke-width=\"4\" d=\"M30 130L50 130\"/><path class=\"al\" stroke-width=\"4\" d=\"M292 104L274 96\"/><path class=\"al\" stroke-width=\"4\" d=\"M292 130L272 130\"/>","wait":"<rect class=\"c\" x=\"120\" y=\"52\" width=\"96\" height=\"134\" rx=\"16\"/><path class=\"wf\" d=\"M124 96H212V170Q212 182 200 182H136Q124 182 124 170Z\"/><rect class=\"g2\" x=\"142\" y=\"34\" width=\"52\" height=\"18\" rx=\"5\"/><path class=\"dl\" stroke-width=\"7\" d=\"M192 20L168 108\"/><path class=\"al\" stroke-width=\"5\" d=\"M142 118q24 -18 50 0\"/><path class=\"al\" stroke-width=\"5\" d=\"M180 114L192 118L190 105\"/><circle class=\"dl\" cx=\"64\" cy=\"100\" r=\"22\" stroke-width=\"4\"/><path class=\"dl\" stroke-width=\"4\" d=\"M64 100L64 86\"/><path class=\"dl\" stroke-width=\"4\" d=\"M64 100L76 106\"/>","warm-packs":"<path class=\"pl\" stroke-width=\"15\" d=\"M100 76L138 50L184 48\"/><path class=\"pl\" stroke-width=\"15\" d=\"M100 124L138 150L184 152\"/><path class=\"pl\" stroke-width=\"22\" d=\"M190 86L296 80\"/><path class=\"pl\" stroke-width=\"22\" d=\"M190 114L296 120\"/><circle class=\"pf\" cx=\"54\" cy=\"100\" r=\"22\"/><rect class=\"pf\" x=\"72\" y=\"92\" width=\"20\" height=\"16\"/><path class=\"pf\" d=\"M90 70Q96 66 108 66L196 76Q204 100 196 124L108 134Q96 134 90 130Z\"/><rect class=\"af\" x=\"74\" y=\"76\" width=\"15\" height=\"15\" rx=\"4\"/><rect class=\"af\" x=\"74\" y=\"109\" width=\"15\" height=\"15\" rx=\"4\"/><rect class=\"af\" x=\"118\" y=\"86\" width=\"28\" height=\"28\" rx=\"6\"/><rect class=\"af\" x=\"176\" y=\"90\" width=\"20\" height=\"20\" rx=\"5\"/><path class=\"al\" stroke-width=\"4\" d=\"M132 56q-8 -10 0 -20t0 -20\"/><path class=\"al\" stroke-width=\"4\" d=\"M188 66q-8 -10 0 -20t0 -20\"/>","warm-soak":"<path class=\"g2\" d=\"M52 118H262L242 184H72Z\"/><path class=\"pl\" stroke-width=\"26\" d=\"M256 40L190 134\"/><circle class=\"pf\" cx=\"178\" cy=\"146\" r=\"19\"/><path class=\"pl\" stroke-width=\"9\" d=\"M166 150L132 156\"/><path class=\"pl\" stroke-width=\"9\" d=\"M172 160L144 172\"/><path class=\"pl\" stroke-width=\"9\" d=\"M172 134L140 134\"/><path class=\"wl\" stroke-width=\"4\" stroke-dasharray=\"14 7\" stroke-dashoffset=\"0\" d=\"M64 130q12 -8 24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0\"><animate attributeName=\"stroke-dashoffset\" values=\"0;-21\" dur=\"0.6s\" repeatCount=\"indefinite\"/></path><path class=\"al\" stroke-width=\"4\" d=\"M84 100q-8 -10 0 -20t0 -20\"/><path class=\"al\" stroke-width=\"4\" d=\"M112 100q-8 -10 0 -20t0 -20\"/><rect class=\"c\" x=\"284\" y=\"38\" width=\"16\" height=\"96\" rx=\"8\"/><circle class=\"af\" cx=\"292\" cy=\"132\" r=\"13\"/><path class=\"al\" stroke-width=\"7\" d=\"M292 132L292 78\"/>"}};
var TEXT = {"en":{"skip":"Skip to the content","lang.change":"Change language","display":"Display","theme.auto":"Automatic","theme.light":"Light","theme.dark":"Dark","text.large":"Large text","contrast.high":"High contrast","loading":"Loading…","again":"Try again","reload":"Reload","hours.one":"1 hour","hours.many":"{n} hours","minutes.one":"1 minute","minutes.many":"{n} minutes","seconds.one":"1 second","seconds.many":"{n} seconds","problem.offline":"The Mini isn't answering. Check that your phone is on its Wi-Fi.","problem.timeout":"The Mini took too long to answer.","problem.invalid":"The Mini's answer can't be read by this page.","problem.internal":"Something went wrong. Nothing was changed.","problem.wait":"Try again in {time}.","error.not_found":"The Mini doesn't have this.","error.busy":"The Mini is busy.","error.storage":"The memory card can't be read.","error.too_many_tries":"Too many tries.","board.category.general":"General","board.category.information":"Information","board.category.supplies":"Supplies","board.category.looking_for":"Looking for someone","board.category.help":"Help requested","board.category.safety":"Safety update","board.category.community":"Community coordination","notice.urgent":"Urgent notice","notice.info":"Notice","notice.important":"Important notice","notice.from":"From: {name}","notice.posted":"Posted {time}","notice.until":"Until {time}","notice.read":"Read all","foot.changes":"What’s new","foot.project":"Project website (needs internet):","topic.first_aid":"First aid","topic.checklists":"Checklists","topic.water":"Water","topic.food":"Food","topic.power":"Power","topic.shelter":"Shelter and hazards","topic.comms":"Reach others","topic.maps":"Maps","topic.guides":"Be prepared","topic.calculators":"Calculators","topic.reference":"Reference","topic.downloads":"Keep a copy","topic.games":"Games","topic.meet":"Find each other","topic.safety":"Are you OK?","safety.clear":"Clear check-in on this phone","safety.clearConfirm":"Clear this local copy? The owner keeps any answer already sent.","guest.forget":"Clear my guest details","guest.confirm":"Clear this phone’s check-in, meeting card, board nickname and checklist progress? You will lose access to the check-in reply. Sent posts and owner records remain. Close other tabs first.","guest.failed":"Could not clear all saved details. Check browser storage before sharing this phone.","guest.wait":"Wait for your check-in to finish.","solar.title":"Daily solar and device use","solar.count":"Number of panels","solar.panel":"Watts per panel","solar.sun":"Peak sun hours per day","solar.yield":"Yield after shade and losses (%)","solar.cap":"Solar input limit (W)","solar.device":"Device","solar.watts":"Average watts","calc.hoursDaily":"Hours per day","solar.add":"Add device","solar.remove":"Remove device","solar.under":"less than one minute","solar.result":"Solar {input} Wh · Use {use} Wh · Net {balance} Wh per day","solar.hint":"Estimate only. A daily surplus does not guarantee overnight power. Check panel and charger compatibility separately.","home":"Home","back":"Back","home.title":"Emergency information","home.first":"First help","home.topics":"Topics","home.featured":"Featured","sos.label":"Emergency","sos.title":"Life in danger? Call {number}.","sos.title.unknown":"Life in danger? Call your local emergency number.","sos.note":"This Wi-Fi has no internet. A call uses your phone's own signal.","sos.call":"Call {number}","emergency.unknown":"the emergency number","state.loading":"Asking the Mini…","state.live":"Connected to the Mini","state.saved":"The Mini isn't answering","state.none":"The Mini isn't answering","state.saved.text":"The Mini isn't answering. Notices and lists are from {time} and may be out of date. The guides still work.","state.none.text":"The Mini isn't answering, so notices and maps can't be shown. The guides on this page still work.","state.invalid.text":"The Mini sent something that this page can't read, so notices and maps aren't shown. The guides on this page still work.","state.newer.text":"The Mini's software has changed. Reload this page.","search.label":"Search the guides","search.placeholder":"Search: water, burns, power","search.button":"Search","search.title":"Search: {query}","search.found.one":"1 result","search.found.many":"{n} results","search.nothing":"Nothing found for \"{query}\". Try one short word, or go back and choose a topic.","search.tool":"Tool","notice.more.one":"1 more urgent notice","notice.more.many":"{n} more urgent notices","notice.count.one":"1 notice","notice.count.many":"{n} notices","notice.none":"There are no notices right now.","notice.unreachable":"The Mini isn't answering, so this page doesn't know if there are notices.","topic.notices":"Notices","topic.first_aid.about":"Injuries, breathing, heart, poison","topic.checklists.about":"Step by step, with ticks","topic.water.about":"Make it safe, store it","topic.food.about":"What is safe without power","topic.power.about":"Outages, generators, phones","topic.shelter.about":"Fire, storms, floods, earthquakes","topic.comms.about":"Messages and radio","topic.maps.about":"Maps that the owner published","topic.maps.words":"map area street","topic.guides.about":"Kit, plan and all guides","topic.calculators.about":"Water to store, battery time","topic.calculators.words":"calculator water battery liters gallons","topic.reference.about":"Units and conversions","topic.downloads.about":"Files for your phone","topic.downloads.words":"download save file copy","topic.games.about":"Something calm while you wait","topic.games.words":"game play children","topic.bookmark":"Come back to this page","topic.bookmark.about":"Address, bookmark, Wi-Fi help","topic.bookmark.words":"bookmark address wifi no internet qr","topic.messages":"Message board","topic.messages.about":"Read and post messages on this Wi-Fi","topic.messages.words":"message board post write people chat notes","hotspot.title":"This Wi-Fi","hotspot.text":"It belongs to a Life Raft Mini nearby. It has no internet and needs none.","hotspot.session":"A visit lasts {time}. After that, just connect again.","hotspot.schedule":"To save power, the Wi-Fi is on for {on} in every {period}.","hotspot.hours":"To save power, the Wi-Fi is on every day from {from} to {to}.","hotspot.open":"This Wi-Fi has no password. Don't send anything private over it.","hotspot.card":"The Mini's memory card can't be read. Only the built-in guides are available.","hotspot.return":"How to come back to this page","guide.warning":"Warning","guide.note":"Good to know","guide.table":"Table","guide.related":"See also","guide.sources":"Sources","guide.read":"read {day}","guide.checked":"Compared with these sources on {day}.","guide.links":"The links need internet.","guide.print":"Print","guide.picture.pause":"Pause","guide.picture.play":"Play","maps.nocard":"Maps need a memory card, and this Mini has none.","checks.note":"Tick each step when it's done. The ticks stay on this phone.","checks.clear":"Clear the ticks","guide.missing":"The guides didn't load.","missing.title":"Not on this Mini","missing.text":"This page doesn't exist, or the owner has taken it back.","item.card":"From the memory card","item.guide":"Guide","item.article":"Article","item.map":"Map","item.document":"Document","item.download":"File","item.read":"Open","item.save":"Save on this phone","item.leaves":"This opens a separate page. Use your phone's back button to return.","item.facts":"Where this comes from","item.source":"Source","item.dated":"Date of the source","item.verified":"Checked","item.expires":"Valid until","item.license":"License","item.package":"Package","item.signature":"Signature","item.signed":"Signed by a publisher that this Mini knows","item.unsigned":"Not signed. The owner of this Mini published it.","map.alt":"Map: {title}","map.in":"Zoom in","map.out":"Zoom out","map.whole":"Whole map","map.north.up":"North is up","map.north.marked":"North is marked on the map","map.drawn":"Drawn {day}","map.places":"Places","map.failed":"The map can't be loaded.","maps.none":"The owner of this Mini hasn't published any maps.","maps.unreachable":"The Mini isn't answering, so maps can't be shown.","offline.title":"The essential guides as one file","offline.about":"CPR, choking, bleeding, burns, safe water and power outages. The file works without this Wi-Fi, in both languages.","offline.save":"Save on this phone","offline.open":"Open the essential guides","calc.check":"Check the numbers in the marked fields.","calc.water":"Water to store","calc.people":"People","calc.days":"Days","calc.water.result":"{gallons} gallons ({liters} liters)","calc.water.basis":"Counted with 1 gallon for each person and day, for drinking and hygiene.","calc.water.more":"When you need more","calc.battery":"How long a battery lasts","calc.size":"Battery size","calc.size.hint":"Printed on the battery or power bank","calc.unit":"Unit","calc.unit.mah":"mAh (power bank)","calc.unit.wh":"Wh","calc.load":"Power the device uses, in watts","calc.load.hint":"Printed on the device or its charger","calc.share":"Part you can really use, in percent","calc.share.hint":"An assumption. Cold, age and cables take a part.","calc.battery.result":"About {time} (battery: {energy} Wh)","calc.battery.basis":"An estimate, not a measurement. mAh are counted at 3.7 volts, the usual voltage inside a power bank.","game.again":"New game","game.memory":"Find the pairs","game.memory.about":"Turn two cards. Equal pictures stay open.","game.memory.state":"Moves: {moves}. Pairs: {found} of {all}.","game.memory.done":"All pairs found in {moves} moves.","game.memory.open":"Card {n}: {name}","game.memory.closed":"Card {n}, face down","game.picture.medical":"cross","game.picture.water":"drop","game.picture.food":"bowl","game.picture.shelter":"house","game.picture.radio":"radio","game.picture.heart":"heart","game.line":"Three in a row","game.line.about":"For two players on one phone.","game.line.turn":"{player} plays","game.line.won":"{player} wins","game.line.draw":"Nobody wins this time","game.line.free":"Square {n}, free","game.line.taken":"Square {n}: {player}","bookmark.step1":"Some phones open this page in a small window that closes again. Open your normal browser instead, such as Safari or Chrome.","bookmark.step2":"Stay on this Wi-Fi and type http://liferaft/ with http:// in front and the slash at the end.","bookmark.step3":"If that doesn't open, type http://192.168.219.1/ instead.","bookmark.step4":"Save the page as a bookmark, or put it on your home screen from the browser's menu.","bookmark.other":"Open it on another phone","bookmark.other.text":"Connect that phone to this Wi-Fi first. Then scan this code with its camera.","bookmark.code":"QR code with the address http://192.168.219.1/","bookmark.problems":"If something doesn't work","bookmark.problem1":"Your phone says that this Wi-Fi has no internet. That is right. Choose to stay connected.","bookmark.problem2":"The page doesn't open while your phone is connected. Turn off mobile data and any VPN for a moment.","bookmark.problem3":"The browser writes https:// in front. Type the address again with http://.","bookmark.problem4":"Somebody asks you to install a certificate or an app. Don't. This Wi-Fi never needs that.","how.title":"How this Wi-Fi works","how.what":"A small box sends out this Wi-Fi. The guides, maps and tools are stored in it, so they work when the power grid and the internet are down.","how.internet":"It has no internet. Messages, calls over Wi-Fi and other websites don't work here.","how.notices":"Only the owner of the box can put up notices. Each one says when it was posted. They are not official alerts.","how.back":"If you walk away and come back, your phone usually joins by itself. If not, choose this Wi-Fi again and open http://liferaft/","how.leave":"When you are done, turn Wi-Fi off, or choose your own Wi-Fi. Then mobile data and your apps work as before.","foot.note":"No internet, no account, no tracking.","board.home":"Message board: read and leave messages","board.home.readonly":"Message board: read the messages","board.off":"The owner hasn't turned on the message board.","board.readonly":"The owner has set the board to read only. You can read, but not post.","board.not_emergency.title":"Not for emergencies","board.not_emergency":"Nothing here is sent to emergency services or to anyone outside this Wi-Fi. If someone is in danger, call {number}.","board.who":"Anyone on this Wi-Fi can read these messages. Names are what people typed; the Mini doesn't check who anyone is.","board.new":"New message","board.name":"Your name or a nickname","board.nickname":"Make up a nickname","board.nick.first":"Amber|Blue|Calm|Bright|Quiet|Green|Silver|Kind|Swift|Golden|Red|Brave","board.nick.second":"Otter|Heron|Fox|Owl|Finch|Badger|Robin|Lynx|Seal|Wren|Moose|Hare","board.category":"Topic","board.help_note":"Posting here doesn't call for help. If someone is in danger, call {number}.","board.text":"Message","board.count":"{n} of {most} characters","board.send":"Post message","board.sending":"Posting…","board.sent":"Posted.","board.sent.waiting":"Sent. It shows here after the owner has checked it.","board.need_name":"Write a name or nickname first.","board.need_text":"Write a message first.","board.too_long":"The message is too long.","board.too_many_lines":"Use fewer line breaks.","board.replying":"Replying to {name}","board.cancel_reply":"Don't reply","board.reply":"Reply","board.report":"Report","board.reported":"Reported to the owner.","board.messages":"Messages","board.empty":"No messages yet.","board.stale":"These messages may be out of date.","board.older":"Show older messages","board.check":"Check for new messages","board.older_parent":"Reply to an older message","board.time.unknown":"Time unknown","board.unreachable":"The Mini isn't answering, so messages can't be shown.","board.problem.not_available":"The board doesn't take messages right now.","board.problem.forbidden":"The owner has stopped this phone from posting.","board.problem.busy":"Messages are coming too fast.","board.problem.full":"Too many messages are waiting for the owner. Try again later.","board.problem.not_found":"That message is gone.","board.problem.not_stored":"The Mini couldn't save this. Nothing was posted.","board.problem.bad_value":"The Mini didn't accept this. Check the name and the message.","topic.meet.about":"A card to fill in before you separate","topic.meet.words":"meet meeting point family contact reunion together","topic.safety.about":"Tell the owner you are safe, or need help","topic.safety.words":"safe okay help check in","meet.lead":"Agree on a time, a meeting point and a second plan before you separate. If you use mesh radios, both need the same protocol and matching settings.","meet.private":"What you type stays on this phone. It isn’t sent to the Mini. Take a screenshot so you can open it later. If other people use this phone too, clear the card when you’re done.","meet.name":"Name or callsign","meet.where":"Meeting point","meet.second":"Second meeting point","meet.times":"Check-in times","meet.outside":"Contact who lives far away","meet.radio":"Radio protocol and channel","meet.no_reply":"If no one answers, we will","meet.clear":"Clear the card","safety.home":"Are you OK? Tell the owner of this Mini","safety.intro":"Tell the owner of this Mini that you’re OK, or that you need help. Only the owner sees it.","safety.warning":"This doesn’t call for help. If someone is in danger, call {number}.","safety.note":"Where you are, or what you need (optional)","safety.ok":"I’m OK","safety.help":"I need help","safety.sending":"Sending…","safety.sent.ok":"The owner sees that you’re OK.","safety.sent.help":"The owner sees that you need help.","safety.at":"Sent {time}.","safety.again":"Send again to change it.","safety.off":"The owner has turned this off.","safety.unreachable":"The Mini isn’t answering, so this can’t be sent now."},"es":{"skip":"Ir al contenido","lang.change":"Cambiar idioma","display":"Pantalla","theme.auto":"Automático","theme.light":"Claro","theme.dark":"Oscuro","text.large":"Texto grande","contrast.high":"Alto contraste","loading":"Cargando…","again":"Intentar de nuevo","reload":"Volver a cargar","hours.one":"1 hora","hours.many":"{n} horas","minutes.one":"1 minuto","minutes.many":"{n} minutos","seconds.one":"1 segundo","seconds.many":"{n} segundos","problem.offline":"La Mini no responde. Compruebe que su teléfono está en su Wi-Fi.","problem.timeout":"La Mini tardó demasiado en responder.","problem.invalid":"Esta página no puede leer la respuesta de la Mini.","problem.internal":"Algo salió mal. No se cambió nada.","problem.wait":"Intente de nuevo en {time}.","error.not_found":"La Mini no tiene esto.","error.busy":"La Mini está ocupada.","error.storage":"No se puede leer la tarjeta de memoria.","error.too_many_tries":"Demasiados intentos.","board.category.general":"General","board.category.information":"Información","board.category.supplies":"Provisiones","board.category.looking_for":"Busco a alguien","board.category.help":"Se pide ayuda","board.category.safety":"Aviso de seguridad","board.category.community":"Coordinación vecinal","notice.urgent":"Aviso urgente","notice.info":"Aviso","notice.important":"Aviso importante","notice.from":"De: {name}","notice.posted":"Publicado el {time}","notice.until":"Hasta el {time}","notice.read":"Leer todo","foot.changes":"Novedades","foot.project":"Sitio del proyecto (necesita internet):","topic.first_aid":"Primeros auxilios","topic.checklists":"Listas de verificación","topic.water":"Agua","topic.food":"Comida","topic.power":"Electricidad","topic.shelter":"Refugio y peligros","topic.comms":"Comunicarse","topic.maps":"Mapas","topic.guides":"Prepararse","topic.calculators":"Calculadoras","topic.reference":"Consulta","topic.downloads":"Guardar una copia","topic.games":"Juegos","topic.meet":"Punto de encuentro","topic.safety":"¿Está bien?","safety.clear":"Borrar mi copia local","safety.clearConfirm":"Esto borra la copia local. El administrador conserva la respuesta enviada.","guest.forget":"Borrar mis datos de visitante","guest.confirm":"¿Borrar de este teléfono tu aviso, tarjeta de encuentro, apodo y progreso en las listas? Perderás acceso a la respuesta. Los mensajes enviados y registros del administrador se conservan. Cierra antes las otras pestañas.","guest.failed":"No se pudieron borrar todos los datos. Revisa el almacenamiento del navegador antes de compartir el teléfono.","guest.wait":"Espera a que termine el envío.","solar.title":"Energía solar y consumo diario","solar.count":"Número de paneles","solar.panel":"Vatios por panel","solar.sun":"Horas de sol pico al día","solar.yield":"Rendimiento tras sombra y pérdidas (%)","solar.cap":"Límite de entrada solar (W)","solar.device":"Dispositivo","solar.watts":"Vatios medios","calc.hoursDaily":"Horas por día","solar.add":"Añadir dispositivo","solar.remove":"Quitar dispositivo","solar.under":"menos de un minuto","solar.result":"Solar {input} Wh · Consumo {use} Wh · Saldo {balance} Wh al día","solar.hint":"Estimación diaria. Un saldo positivo no garantiza energía toda la noche. Compruebe por separado la compatibilidad del panel y del cargador.","home":"Inicio","back":"Volver","home.title":"Información de emergencia","home.first":"Primera ayuda","home.topics":"Temas","home.featured":"Destacado","sos.label":"Emergencia","sos.title":"¿Hay una vida en peligro? Llame al {number}.","sos.title.unknown":"¿Hay una vida en peligro? Llame al número de emergencia local.","sos.note":"Este Wi-Fi no tiene internet. La llamada usa la señal de su teléfono.","sos.call":"Llamar al {number}","emergency.unknown":"número de emergencia","state.loading":"Consultando la Mini…","state.live":"Conectado a la Mini","state.saved":"La Mini no responde","state.none":"La Mini no responde","state.saved.text":"La Mini no responde. Los avisos y las listas son del {time} y pueden estar desactualizados. Las guías siguen funcionando.","state.none.text":"La Mini no responde, así que no se pueden mostrar avisos ni mapas. Las guías de esta página siguen funcionando.","state.invalid.text":"La Mini envió algo que esta página no puede leer, así que no se muestran avisos ni mapas. Las guías de esta página siguen funcionando.","state.newer.text":"El software de la Mini ha cambiado. Vuelva a cargar esta página.","search.label":"Buscar en las guías","search.placeholder":"Buscar: agua, quemaduras, luz","search.button":"Buscar","search.title":"Búsqueda: {query}","search.found.one":"1 resultado","search.found.many":"{n} resultados","search.nothing":"No hay resultados para \"{query}\". Pruebe una palabra corta o vuelva y elija un tema.","search.tool":"Herramienta","notice.more.one":"1 aviso urgente más","notice.more.many":"{n} avisos urgentes más","notice.count.one":"1 aviso","notice.count.many":"{n} avisos","notice.none":"No hay avisos en este momento.","notice.unreachable":"La Mini no responde, así que esta página no sabe si hay avisos.","topic.notices":"Avisos","topic.first_aid.about":"Heridas, respiración, corazón, venenos","topic.checklists.about":"Paso a paso, para ir marcando","topic.water.about":"Hacerla segura, guardarla","topic.food.about":"Qué es seguro sin electricidad","topic.power.about":"Apagones, generadores, teléfonos","topic.shelter.about":"Incendios, tormentas, inundaciones, terremotos","topic.comms.about":"Mensajes y radio","topic.maps.about":"Mapas que publicó el dueño","topic.maps.words":"mapa zona calle","topic.guides.about":"Equipo, plan y todas las guías","topic.calculators.about":"Agua para guardar, duración de la batería","topic.calculators.words":"calculadora agua batería litros galones","topic.reference.about":"Unidades y conversiones","topic.downloads.about":"Archivos para su teléfono","topic.downloads.words":"descargar guardar archivo copia","topic.games.about":"Algo tranquilo mientras espera","topic.games.words":"juego jugar niños","topic.bookmark":"Volver a esta página","topic.bookmark.about":"Dirección, marcador, ayuda con el Wi-Fi","topic.bookmark.words":"marcador dirección wifi sin internet qr","topic.messages":"Tablón de mensajes","topic.messages.about":"Leer y escribir mensajes en este Wi-Fi","topic.messages.words":"mensaje tablón publicar escribir personas notas","hotspot.title":"Este Wi-Fi","hotspot.text":"Es de una Life Raft Mini cercana. No tiene internet y no lo necesita.","hotspot.session":"Una visita dura {time}. Después, simplemente vuelva a conectarse.","hotspot.schedule":"Para ahorrar energía, el Wi-Fi está encendido {on} de cada {period}.","hotspot.hours":"Para ahorrar energía, el Wi-Fi está encendido cada día de {from} a {to}.","hotspot.open":"Este Wi-Fi no tiene contraseña. No envíe nada privado por él.","hotspot.card":"No se puede leer la tarjeta de memoria de la Mini. Solo están disponibles las guías incluidas.","hotspot.return":"Cómo volver a esta página","guide.warning":"Advertencia","guide.note":"Conviene saber","guide.table":"Tabla","guide.related":"Vea también","guide.sources":"Fuentes","guide.read":"leído el {day}","guide.checked":"Comparado con estas fuentes el {day}.","guide.links":"Los enlaces necesitan internet.","guide.print":"Imprimir","guide.picture.pause":"Pausar","guide.picture.play":"Reanudar","maps.nocard":"Los mapas necesitan una tarjeta de memoria, y esta Mini no tiene ninguna.","checks.note":"Marque cada paso cuando esté hecho. Las marcas se quedan en este teléfono.","checks.clear":"Borrar las marcas","guide.missing":"Las guías no se cargaron.","missing.title":"No está en esta Mini","missing.text":"Esta página no existe, o el dueño la ha retirado.","item.card":"De la tarjeta de memoria","item.guide":"Guía","item.article":"Artículo","item.map":"Mapa","item.document":"Documento","item.download":"Archivo","item.read":"Abrir","item.save":"Guardar en este teléfono","item.leaves":"Esto abre una página aparte. Use el botón de volver de su teléfono para regresar.","item.facts":"De dónde viene esto","item.source":"Fuente","item.dated":"Fecha de la fuente","item.verified":"Comprobado","item.expires":"Válido hasta","item.license":"Licencia","item.package":"Paquete","item.signature":"Firma","item.signed":"Firmado por un editor que esta Mini conoce","item.unsigned":"Sin firma. Lo publicó el dueño de esta Mini.","map.alt":"Mapa: {title}","map.in":"Acercar","map.out":"Alejar","map.whole":"Mapa completo","map.north.up":"El norte está arriba","map.north.marked":"El norte está marcado en el mapa","map.drawn":"Dibujado el {day}","map.places":"Lugares","map.failed":"No se puede cargar el mapa.","maps.none":"El dueño de esta Mini no ha publicado mapas.","maps.unreachable":"La Mini no responde, así que no se pueden mostrar mapas.","offline.title":"Las guías esenciales en un archivo","offline.about":"RCP, atragantamiento, sangrado, quemaduras, agua segura y apagones. El archivo funciona sin este Wi-Fi, en los dos idiomas.","offline.save":"Guardar en este teléfono","offline.open":"Abrir las guías esenciales","calc.check":"Revise los números en los campos marcados.","calc.water":"Agua para guardar","calc.people":"Personas","calc.days":"Días","calc.water.result":"{gallons} galones ({liters} litros)","calc.water.basis":"Calculado con 1 galón por persona y día, para beber e higiene.","calc.water.more":"Cuándo se necesita más","calc.battery":"Cuánto dura una batería","calc.size":"Tamaño de la batería","calc.size.hint":"Está impreso en la batería","calc.unit":"Unidad","calc.unit.mah":"mAh (batería portátil)","calc.unit.wh":"Wh","calc.load":"Potencia que usa el aparato, en vatios","calc.load.hint":"Está impresa en el aparato o su cargador","calc.share":"Parte que realmente se puede usar, en porcentaje","calc.share.hint":"Es una suposición. El frío, la edad y los cables quitan una parte.","calc.battery.result":"Aproximadamente {time} (batería: {energy} Wh)","calc.battery.basis":"Es una estimación, no una medición. Los mAh se calculan a 3.7 voltios, el voltaje habitual dentro de una batería portátil.","game.again":"Juego nuevo","game.memory":"Encuentre las parejas","game.memory.about":"Dé la vuelta a dos cartas. Las imágenes iguales quedan abiertas.","game.memory.state":"Jugadas: {moves}. Parejas: {found} de {all}.","game.memory.done":"Todas las parejas encontradas en {moves} jugadas.","game.memory.open":"Carta {n}: {name}","game.memory.closed":"Carta {n}, boca abajo","game.picture.medical":"cruz","game.picture.water":"gota","game.picture.food":"tazón","game.picture.shelter":"casa","game.picture.radio":"radio","game.picture.heart":"corazón","game.line":"Tres en raya","game.line.about":"Para dos jugadores en un teléfono.","game.line.turn":"Juega {player}","game.line.won":"Gana {player}","game.line.draw":"Esta vez no gana nadie","game.line.free":"Casilla {n}, libre","game.line.taken":"Casilla {n}: {player}","bookmark.step1":"Algunos teléfonos abren esta página en una ventana pequeña que se cierra. Abra su navegador normal, como Safari o Chrome.","bookmark.step2":"Quédese en este Wi-Fi y escriba http://liferaft/ con http:// delante y la barra al final.","bookmark.step3":"Si eso no abre, escriba http://192.168.219.1/ en su lugar.","bookmark.step4":"Guarde la página como marcador, o póngala en la pantalla de inicio desde el menú del navegador.","bookmark.other":"Abrirla en otro teléfono","bookmark.other.text":"Conecte primero ese teléfono a este Wi-Fi. Después escanee este código con su cámara.","bookmark.code":"Código QR con la dirección http://192.168.219.1/","bookmark.problems":"Si algo no funciona","bookmark.problem1":"Su teléfono dice que este Wi-Fi no tiene internet. Es correcto. Elija seguir conectado.","bookmark.problem2":"La página no abre aunque el teléfono está conectado. Apague un momento los datos móviles y cualquier VPN.","bookmark.problem3":"El navegador pone https:// delante. Escriba la dirección otra vez con http://.","bookmark.problem4":"Alguien le pide instalar un certificado o una aplicación. No lo haga. Este Wi-Fi nunca lo necesita.","how.title":"Cómo funciona este Wi-Fi","how.what":"Una caja pequeña emite este Wi-Fi. Las guías, los mapas y las herramientas están guardados en ella, por eso funcionan sin red eléctrica y sin internet.","how.internet":"No tiene internet. Aquí no funcionan los mensajes, las llamadas por Wi-Fi ni otras páginas web.","how.notices":"Solo el dueño de la caja puede poner avisos. Cada uno dice cuándo se publicó. No son alertas oficiales.","how.back":"Si se aleja y vuelve, su teléfono suele conectarse solo. Si no, elija este Wi-Fi otra vez y abra http://liferaft/","how.leave":"Cuando termine, apague el Wi-Fi o elija su propio Wi-Fi. Así los datos móviles y sus aplicaciones funcionan como antes.","foot.note":"Sin internet, sin cuenta, sin rastreo.","board.home":"Tablón de mensajes: lea y deje mensajes","board.home.readonly":"Tablón de mensajes: lea los mensajes","board.off":"El dueño no ha activado el tablón de mensajes.","board.readonly":"El dueño dejó el tablón solo para leer. Puede leer, pero no publicar.","board.not_emergency.title":"No es para emergencias","board.not_emergency":"Nada de esto se envía a los servicios de emergencia ni a nadie fuera de este Wi-Fi. Si alguien está en peligro, llame al {number}.","board.who":"Cualquiera en este Wi-Fi puede leer estos mensajes. Los nombres son los que cada persona escribió; el Mini no comprueba quién es nadie.","board.new":"Mensaje nuevo","board.name":"Su nombre o un apodo","board.nickname":"Inventar un apodo","board.nick.first":"Nutria|Garza|Zorro|Búho|Jilguero|Tejón|Petirrojo|Lince|Foca|Liebre|Alce|Delfín","board.nick.second":"Azul|Verde|Gris|Alegre|Valiente|Amable|Feliz|Ágil|Brillante|Gentil|Audaz|Leal","board.category":"Tema","board.help_note":"Publicar aquí no pide ayuda. Si alguien está en peligro, llame al {number}.","board.text":"Mensaje","board.count":"{n} de {most} caracteres","board.send":"Publicar mensaje","board.sending":"Publicando…","board.sent":"Publicado.","board.sent.waiting":"Enviado. Aparecerá aquí cuando el dueño lo revise.","board.need_name":"Escriba primero un nombre o apodo.","board.need_text":"Escriba primero un mensaje.","board.too_long":"El mensaje es demasiado largo.","board.too_many_lines":"Use menos saltos de línea.","board.replying":"Respondiendo a {name}","board.cancel_reply":"No responder","board.reply":"Responder","board.report":"Denunciar","board.reported":"Denunciado al dueño.","board.messages":"Mensajes","board.empty":"Todavía no hay mensajes.","board.stale":"Puede que estos mensajes no estén al día.","board.older":"Ver mensajes anteriores","board.check":"Buscar mensajes nuevos","board.older_parent":"Respuesta a un mensaje anterior","board.time.unknown":"Hora desconocida","board.unreachable":"El Mini no responde, así que no se pueden mostrar los mensajes.","board.problem.not_available":"El tablón no admite mensajes en este momento.","board.problem.forbidden":"El dueño impidió que este teléfono publique.","board.problem.busy":"Llegan mensajes demasiado rápido.","board.problem.full":"Hay demasiados mensajes esperando al dueño. Inténtelo más tarde.","board.problem.not_found":"Ese mensaje ya no está.","board.problem.not_stored":"El Mini no pudo guardarlo. No se publicó nada.","board.problem.bad_value":"El Mini no lo aceptó. Revise el nombre y el mensaje.","topic.meet.about":"Una ficha para llenar antes de separarse","topic.meet.words":"encuentro reunión familia contacto punto juntos","topic.safety.about":"Avise al dueño que está bien, o que necesita ayuda","topic.safety.words":"bien ayuda salvo aviso estado","meet.lead":"Antes de separarse, acuerden una hora, un punto de encuentro y un plan alternativo. Si usan radios de malla, ambas necesitan el mismo protocolo y ajustes compatibles.","meet.private":"Lo que escriba se queda en este teléfono. No se envía a la Mini. Tome una captura de pantalla para verlo después. Si otras personas también usan este teléfono, borre la ficha cuando termine.","meet.name":"Nombre o indicativo","meet.where":"Punto de encuentro","meet.second":"Segundo punto de encuentro","meet.times":"Horas de contacto","meet.outside":"Contacto que vive lejos","meet.radio":"Protocolo y canal de radio","meet.no_reply":"Si nadie responde, vamos a","meet.clear":"Borrar la ficha","safety.home":"¿Está bien? Avise al dueño de esta Mini","safety.intro":"Diga al dueño de esta Mini que está bien o que necesita ayuda. Solo el dueño lo ve.","safety.warning":"Esto no pide ayuda de emergencia. Si alguien está en peligro, llame al {number}.","safety.note":"Dónde está, o qué necesita (opcional)","safety.ok":"Estoy bien","safety.help":"Necesito ayuda","safety.sending":"Enviando…","safety.sent.ok":"El dueño ve que está bien.","safety.sent.help":"El dueño ve que necesita ayuda.","safety.at":"Enviado: {time}.","safety.again":"Envíe otra vez para cambiarlo.","safety.off":"El dueño desactivó esta función.","safety.unreachable":"La Mini no responde, así que no se puede enviar ahora."}};
var SCHEMAS = {"announcement.json":{"type":"object","required":["id","level","title","message","posted","expires"],"properties":{"id":{"type":"string","pattern":"^n-[0-9a-f]{8}$"},"level":{"enum":["urgent","important","info"]},"title":{"$ref":"common.json#/$defs/shortText"},"message":{"$ref":"common.json#/$defs/longText"},"source":{"$ref":"common.json#/$defs/shortText"},"posted":{"$ref":"common.json#/$defs/unixTimeOrNull"},"starts":{"$ref":"common.json#/$defs/unixTime"},"pinned":{"type":"boolean"},"category":{"$ref":"common.json#/$defs/category"},"expires":{"$ref":"common.json#/$defs/unixTimeOrNull"}}},"common.json":{"$defs":{"packageId":{"type":"string","pattern":"^[a-z0-9][a-z0-9-]{0,39}$"},"itemId":{"type":"string","pattern":"^[a-z0-9][a-z0-9._-]{0,63}$"},"filePath":{"type":"string","maxLength":96,"pattern":"^[A-Za-z0-9_-]([A-Za-z0-9._-]*[A-Za-z0-9_-])?(/[A-Za-z0-9_-]([A-Za-z0-9._-]*[A-Za-z0-9_-])?)*$"},"sha256":{"type":"string","pattern":"^[0-9a-f]{64}$"},"version":{"type":"string","pattern":"^[0-9]{1,5}\\.[0-9]{1,5}\\.[0-9]{1,5}(-[0-9A-Za-z.-]{1,24})?$"},"date":{"type":"string","pattern":"^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$"},"unixTime":{"type":"integer","minimum":1700000000,"maximum":4102444800},"unixTimeOrNull":{"type":["integer","null"],"minimum":1700000000,"maximum":4102444800},"language":{"type":"string","pattern":"^[a-z]{2,3}(-[A-Z]{2})?$"},"category":{"enum":["general","information","supplies","looking_for","help","safety","community"]},"topic":{"enum":["first_aid","checklists","water","food","power","shelter","comms","maps","guides","calculators","reference","downloads","games","meet"]},"homeSettings":{"type":"object","additionalProperties":false,"required":["theme","hidden","featured"],"properties":{"theme":{"enum":["harbor","forest","indigo"]},"name":{"type":"string","minLength":1,"maxLength":40},"welcome":{"type":"object","required":["en"],"propertyNames":{"$ref":"#/$defs/language"},"additionalProperties":{"type":"string","minLength":1,"maxLength":280}},"hidden":{"type":"array","maxItems":14,"uniqueItems":true,"items":{"$ref":"#/$defs/topic"}},"featured":{"type":"array","maxItems":4,"uniqueItems":true,"items":{"type":"string","pattern":"^(guide:[a-z0-9][a-z0-9._-]{0,63}|package:[a-z0-9][a-z0-9-]{0,39})$"}}}},"shortText":{"type":"object","required":["en"],"propertyNames":{"$ref":"#/$defs/language"},"additionalProperties":{"type":"string","minLength":1,"maxLength":80}},"longText":{"type":"object","required":["en"],"propertyNames":{"$ref":"#/$defs/language"},"additionalProperties":{"type":"string","minLength":1,"maxLength":500}},"source":{"type":"object","required":["name"],"properties":{"name":{"type":"string","minLength":1,"maxLength":160},"url":{"type":"string","pattern":"^https?://[^\\s<>\"]+$","maxLength":300},"date":{"$ref":"#/$defs/date"}}},"section":{"enum":["first_aid","checklists","water","food","shelter","power","comms","guides","maps","reference","downloads"]},"powerMode":{"enum":["DOCKED","STANDBY","STORAGE","EMERGENCY","CONSERVATION","CRITICAL","TRAVEL","BALANCED","SCHEDULED"]},"deploymentMode":{"enum":["STANDALONE","MANAGED","COMMUNITY","GIFT","DEMONSTRATION","PRIVATE_RECOVERY"]},"reading":{"type":"object","required":["quality","value"],"properties":{"quality":{"enum":["MEASURED","ESTIMATED","MANUALLY_ENTERED","UNAVAILABLE","STALE"]},"value":{"type":["number","null"]},"at":{"$ref":"#/$defs/unixTimeOrNull"}}},"wifiName":{"type":"string","minLength":1,"maxLength":32},"wifiPassword":{"type":"string","pattern":"^[ -~]{8,63}$"}}},"content-index.json":{"type":"object","required":["schema","package","version","items"],"properties":{"schema":{"const":"liferaft.content-index/1"},"package":{"$ref":"common.json#/$defs/packageId"},"version":{"$ref":"common.json#/$defs/version"},"items":{"type":"array","minItems":1,"maxItems":200,"items":{"type":"object","required":["id","version","section","kind","title","languages","source","license","verified","files"],"properties":{"id":{"$ref":"common.json#/$defs/itemId"},"version":{"$ref":"common.json#/$defs/version"},"section":{"$ref":"common.json#/$defs/section"},"kind":{"enum":["guide","article","map","document","download"]},"title":{"$ref":"common.json#/$defs/shortText"},"summary":{"$ref":"common.json#/$defs/longText"},"keywords":{"type":"array","maxItems":20,"items":{"type":"string","minLength":1,"maxLength":40}},"tags":{"type":"array","maxItems":10,"items":{"type":"string","pattern":"^[a-z0-9-]{1,30}$"}},"languages":{"type":"array","minItems":1,"maxItems":10,"uniqueItems":true,"items":{"$ref":"common.json#/$defs/language"}},"source":{"$ref":"common.json#/$defs/source"},"license":{"type":"string","minLength":1,"maxLength":120},"verified":{"$ref":"common.json#/$defs/date"},"expires":{"$ref":"common.json#/$defs/date"},"map":{"type":"object","required":["area","north","drawn"],"properties":{"area":{"$ref":"common.json#/$defs/shortText"},"north":{"enum":["up","marked"]},"scale":{"type":"string","minLength":1,"maxLength":60},"drawn":{"$ref":"common.json#/$defs/date"},"places":{"type":"array","maxItems":60,"items":{"type":"object","required":["name","x","y"],"properties":{"name":{"$ref":"common.json#/$defs/shortText"},"detail":{"$ref":"common.json#/$defs/longText"},"x":{"type":"number","minimum":0,"maximum":100},"y":{"type":"number","minimum":0,"maximum":100}}}}}},"files":{"type":"object","propertyNames":{"type":"string","pattern":"^(any|[a-z]{2,3}(-[A-Z]{2})?)$"},"additionalProperties":{"type":"object","required":["path","size","sha256"],"properties":{"path":{"$ref":"common.json#/$defs/filePath"},"size":{"type":"integer","minimum":1,"maximum":2147483647},"sha256":{"$ref":"common.json#/$defs/sha256"}}}}}}}}},"error.json":{"type":"object","required":["schema","error"],"properties":{"schema":{"const":"liferaft.error/1"},"error":{"enum":["bad_request","bad_value","too_large","wrong_type","not_found","method","forbidden","not_signed_in","wrong_passphrase","wrong_code","too_many_tries","busy","conflict","storage","not_stored","full","not_available","bad_signature","wrong_board","old_version","damaged","changed","private_package","internal"]},"field":{"type":["string","null"],"maxLength":40},"retry_after":{"type":["integer","null"],"minimum":0,"maximum":3600}}},"guide-document.json":{"type":"object","required":["schema","language","version","verified","guides"],"properties":{"schema":{"const":"liferaft.guide-document/1"},"language":{"$ref":"common.json#/$defs/language"},"version":{"$ref":"common.json#/$defs/version"},"verified":{"$ref":"common.json#/$defs/date"},"guides":{"type":"array","minItems":1,"maxItems":200,"items":{"type":"object","required":["id","section","title","summary","blocks","sources"],"properties":{"id":{"$ref":"common.json#/$defs/itemId"},"section":{"$ref":"common.json#/$defs/section"},"title":{"type":"string","minLength":1,"maxLength":80},"summary":{"type":"string","minLength":1,"maxLength":200},"keywords":{"type":"array","maxItems":20,"items":{"type":"string","minLength":1,"maxLength":40}},"blocks":{"type":"array","minItems":1,"maxItems":40,"items":{"anyOf":[{"type":"object","additionalProperties":false,"required":["type","text"],"properties":{"type":{"enum":["heading","text","warning","note"]},"text":{"type":"string","minLength":1,"maxLength":700}}},{"type":"object","additionalProperties":false,"required":["type","items"],"properties":{"type":{"enum":["steps","list"]},"items":{"type":"array","minItems":1,"maxItems":30,"items":{"type":"string","minLength":1,"maxLength":700}},"pictures":{"type":"object","propertyNames":{"type":"string","pattern":"^[0-9]{1,2}$"},"additionalProperties":{"type":"object","additionalProperties":false,"required":["id","alt"],"properties":{"id":{"type":"string","pattern":"^[a-z0-9-]{1,40}$"},"alt":{"type":"string","minLength":1,"maxLength":300}}}}}},{"type":"object","additionalProperties":false,"required":["type","items"],"properties":{"type":{"const":"checks"},"items":{"type":"array","minItems":1,"maxItems":30,"items":{"type":"object","additionalProperties":false,"required":["id","text"],"properties":{"id":{"$ref":"common.json#/$defs/itemId"},"text":{"type":"string","minLength":1,"maxLength":700}}}}}},{"type":"object","additionalProperties":false,"required":["type","columns","rows"],"properties":{"type":{"const":"table"},"columns":{"type":"array","minItems":2,"maxItems":5,"items":{"type":"string","minLength":1,"maxLength":60}},"rows":{"type":"array","minItems":1,"maxItems":60,"items":{"type":"array","minItems":2,"maxItems":5,"items":{"type":"string","maxLength":160}}}}}]}},"shortcut":{"type":"string","minLength":1,"maxLength":24},"verified":{"$ref":"common.json#/$defs/date"},"related":{"type":"array","maxItems":6,"items":{"$ref":"common.json#/$defs/itemId"}},"sources":{"type":"array","minItems":1,"maxItems":16,"items":{"$ref":"common.json#/$defs/source"}}}}}}},"message-posted.json":{"type":"object","required":["schema","id","state"],"properties":{"schema":{"const":"liferaft.message-posted/1"},"id":{"type":"string","pattern":"^m-[0-9]{1,9}$"},"state":{"enum":["visible","waiting"]}}},"message-reported.json":{"type":"object","required":["schema","id"],"properties":{"schema":{"const":"liferaft.message-reported/1"},"id":{"type":"string","pattern":"^m-[0-9]{1,9}$"}}},"messages.json":{"type":"object","required":["schema","mode","approve","letters","messages","older"],"properties":{"schema":{"const":"liferaft.messages/1"},"mode":{"enum":["off","read_only","on"]},"approve":{"type":"boolean"},"letters":{"type":"integer","minimum":80,"maximum":400},"messages":{"type":"array","maxItems":10,"items":{"type":"object","required":["id","posted","name","text","category","reply_to"],"properties":{"id":{"type":"string","pattern":"^m-[0-9]{1,9}$"},"posted":{"$ref":"common.json#/$defs/unixTimeOrNull"},"name":{"type":"string","minLength":1,"maxLength":24},"text":{"type":"string","minLength":1,"maxLength":400},"category":{"enum":["general","information","supplies","looking_for","help","safety","community"]},"reply_to":{"type":["string","null"],"pattern":"^m-[0-9]{1,9}$"}}}},"older":{"type":["integer","null"],"minimum":1}}},"public-catalog.json":{"type":"object","required":["schema","product","firmware","boot","time","region","hotspot","content","announcements","board","safety","home","packages"],"properties":{"schema":{"const":"liferaft.public-catalog/1"},"product":{"const":"Life Raft Mini"},"firmware":{"$ref":"common.json#/$defs/version"},"boot":{"type":"string","pattern":"^[0-9a-f]{8}$"},"time":{"type":"object","required":["unix","quality"],"properties":{"unix":{"$ref":"common.json#/$defs/unixTimeOrNull"},"quality":{"enum":["set","estimated","unknown"]}}},"region":{"type":"object","required":["country","emergency_number"],"properties":{"country":{"type":["string","null"],"pattern":"^[A-Z]{2}$"},"emergency_number":{"type":["string","null"],"pattern":"^[0-9]{2,6}$"}}},"hotspot":{"type":"object","required":["password_required","session_minutes","schedule"],"properties":{"password_required":{"type":"boolean"},"session_minutes":{"type":"integer","minimum":0,"maximum":1440},"hours":{"type":"object","required":["start_minute","minutes"],"properties":{"start_minute":{"type":"integer","minimum":0,"maximum":1439},"minutes":{"type":"integer","minimum":5,"maximum":1440}}},"schedule":{"type":["object","null"],"required":["on_minutes","period_minutes"],"properties":{"on_minutes":{"type":"integer","minimum":1,"maximum":1440},"period_minutes":{"type":"integer","minimum":1,"maximum":1440}}}}},"content":{"type":"object","required":["core_version","core_verified","storage"],"properties":{"core_version":{"$ref":"common.json#/$defs/version"},"core_verified":{"$ref":"common.json#/$defs/date"},"storage":{"enum":["ok","none","error"]}}},"board":{"type":"object","required":["mode"],"properties":{"mode":{"enum":["off","read_only","on"]}}},"safety":{"type":"object","required":["on"],"properties":{"on":{"type":"boolean"}}},"home":{"$ref":"common.json#/$defs/homeSettings"},"announcements":{"type":"array","maxItems":8,"items":{"$ref":"announcement.json"}},"packages":{"type":"array","maxItems":32,"items":{"type":"object","required":["id","version","title","index","signed"],"properties":{"id":{"$ref":"common.json#/$defs/packageId"},"version":{"$ref":"common.json#/$defs/version"},"title":{"$ref":"common.json#/$defs/shortText"},"index":{"$ref":"common.json#/$defs/filePath"},"signed":{"type":"boolean"}}}}}},"safety-posted.json":{"type":"object","required":["schema","status","time"],"properties":{"schema":{"const":"liferaft.safety-posted/1"},"status":{"enum":["ok","help"]},"time":{"$ref":"common.json#/$defs/unixTimeOrNull"}}}};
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
var CATALOG = '/api/v1/public/bootstrap';
var KEEP_CATALOG_MS = 24 * 3600 * 1000;
var REFRESH_MS = 60000;
var known = { state: 'loading', problem: null, catalog: null, receivedAt: 0, guides: {}, guidesProblem: null, packages: {} };
var changeListeners = [];
var generation = 0;
var running = null;
var failures = 0;
var timer = null;
function changed(what) { changeListeners.forEach(function (listener) { listener(what); }); }
function refresh() {
generation += 1;
var mine = generation;
clearTimeout(timer);
if (running) { running.abort(); }
running = window.AbortController ? new AbortController() : null;
return call('GET', CATALOG, { answer: 'public-catalog.json', timeout: 8000, signal: running ? running.signal : null }).then(function (catalog) {
if (mine !== generation) { return; }
failures = 0;
known.state = 'live';
known.problem = null;
known.catalog = catalog;
known.receivedAt = Date.now();
keep.set('catalog', { at: known.receivedAt, catalog: catalog });
changed('catalog');
loadPackages(mine);
}, function (problem) {
if (mine !== generation) { return; }
failures += 1;
known.problem = problem;
if (!known.catalog) { useSavedCatalog(); } else { known.state = 'saved'; }
if (known.catalog && Date.now() - known.receivedAt > KEEP_CATALOG_MS) { known.catalog = null; }
if (!known.catalog) { known.state = 'none'; }
changed('catalog');
}).then(function () { if (mine === generation) { planRefresh(); } });
}
function useSavedCatalog() {
var saved = keep.get('catalog');
if (!saved || typeof saved.at !== 'number' || !checker.isValid('public-catalog.json', saved.catalog)) { return; }
var age = Date.now() - saved.at;
if (age < 0 || age > KEEP_CATALOG_MS) { keep.remove('catalog'); return; }
known.catalog = saved.catalog;
known.receivedAt = saved.at;
known.state = 'saved';
}
function planRefresh() {
clearTimeout(timer);
if (document.hidden) { return; }
var wait = failures ? Math.min(REFRESH_MS, 5000 * Math.pow(2, failures - 1)) : REFRESH_MS;
timer = setTimeout(refresh, wait);
}
function currentTime() {
var catalog = known.catalog;
if (catalog && catalog.time.unix !== null) { return catalog.time.unix + Math.max(0, Math.floor((Date.now() - known.receivedAt) / 1000)); }
return Math.floor(Date.now() / 1000);
}
function currentNotices(level) {
if (!known.catalog) { return []; }
var now = currentTime();
return known.catalog.announcements.filter(function (notice) {
return (notice.expires === null || notice.expires > now) && (!level || notice.level === level);
});
}
function emergencyNumber() { return known.catalog ? known.catalog.region.emergency_number : null; }
function withNumber(text) { return text.replace(/\{emergency\}/g, emergencyNumber() || t('emergency.unknown')); }
var guideRequests = {};
function loadGuides(id) {
if (known.guides[id]) { return Promise.resolve(known.guides[id]); }
if (!guideRequests[id]) {
guideRequests[id] = call('GET', CONFIG.guides[id], { answer: 'guide-document.json', timeout: 30000, cache: 'default' }).then(function (document) {
known.guides[id] = document;
if (id === language) { known.guidesProblem = null; }
changed('guides');
return document;
}, function (problem) {
guideRequests[id] = null;
if (id === language) { known.guidesProblem = problem; changed('guides'); }
return null;
});
}
return guideRequests[id];
}
function retryGuides() {
guideRequests[language] = null;
known.guidesProblem = null;
changed('guides');
loadGuides(language);
}
function currentGuides() { return known.guides[language] || known.guides.en || null; }
function findGuide(id) {
var found = null;
var document = currentGuides();
if (document) { document.guides.forEach(function (guide) { if (guide.id === id) { found = guide; } }); }
return found;
}
function packageKey(entry) { return entry.id + '@' + entry.version; }
function contentPath(id, file) { return 'content/' + id + '/' + file; }
function loadPackages(mine) {
var waiting = known.catalog.packages.filter(function (entry) { return !known.packages[packageKey(entry)] || known.packages[packageKey(entry)].problem; });
return waiting.reduce(function (before, entry) {
return before.then(function () {
if (mine !== generation) { return null; }
return call('GET', contentPath(entry.id, entry.index), { answer: 'content-index.json', timeout: 20000 }).then(function (index) {
if (index.package !== entry.id || index.version !== entry.version) { throw new Problem('invalid', 200); }
known.packages[packageKey(entry)] = { items: index.items, problem: null };
}).then(null, function (problem) {
known.packages[packageKey(entry)] = { items: [], problem: problem };
}).then(function () { changed('packages'); });
});
}, Promise.resolve());
}
function packageItems(filter) {
var out = [];
if (!known.catalog) { return out; }
var today = new Date(currentTime() * 1000).toISOString().slice(0, 10);
known.catalog.packages.forEach(function (entry) {
var loaded = known.packages[packageKey(entry)];
((loaded && loaded.items) || []).forEach(function (item) {
if ((!item.expires || item.expires >= today) && (!filter || filter(item))) { out.push({ entry: entry, item: item }); }
});
});
return out;
}
function findItem(packageId, itemId) {
return packageItems(function (item) { return item.id === itemId; }).filter(function (found) { return found.entry.id === packageId; })[0] || null;
}
function itemFile(item) {
var file = item.files[language] || item.files.any || item.files.en || item.files[Object.keys(item.files)[0]];
return file || null;
}
function plain(text) {
var lower = String(text).toLowerCase();
return lower.normalize ? lower.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : lower;
}
function guideText(guide) {
return guide.blocks.map(function (block) {
if (block.text) { return block.text; }
if (block.items) { return block.items.map(function (item) { return item.text || item; }).join(' '); }
return block.columns.join(' ') + ' ' + block.rows.map(function (row) { return row.join(' '); }).join(' ');
}).join(' ');
}
function searchEntries() {
var out = [];
var document = currentGuides();
if (document) {
document.guides.forEach(function (guide) {
out.push({ href: '#guide=' + guide.id, title: guide.title, summary: guide.summary, words: (guide.keywords || []).join(' '), text: guideText(guide), kind: t('topic.' + guide.section) });
});
}
packageItems().forEach(function (found) {
out.push({
href: '#item=' + found.entry.id + '/' + found.item.id, title: pick(found.item.title), summary: pick(found.item.summary),
words: (found.item.keywords || []).concat(found.item.tags || []).join(' '), text: '', kind: pick(found.entry.title)
});
});
currentNotices().forEach(function (notice) {
out.push({ href: '#view=notices', title: pick(notice.title), summary: pick(notice.message), words: '', text: '', kind: t('topic.notices') });
});
var views = ['meet', 'calculators', 'maps', 'games', 'downloads', 'bookmark'];
if (known.catalog && known.catalog.safety && known.catalog.safety.on) { views.unshift('safety'); }
if (known.catalog && known.catalog.board && known.catalog.board.mode !== 'off') { views.push('messages'); }
views.forEach(function (view) {
out.push({ href: '#view=' + view, title: t('topic.' + view), summary: t('topic.' + view + '.about'), words: t('topic.' + view + '.words'), text: '', kind: t('search.tool') });
});
return out;
}
function search(query) {
var words = plain(query).split(/[^a-z0-9]+/).filter(Boolean).slice(0, 8);
var longer = words.filter(function (word) { return word.length > 1 || /[0-9]/.test(word); });
if (longer.length) { words = longer; }
if (!words.length) { return []; }
function points(entry, word) {
var title = ' ' + plain(entry.title);
var score = 0;
if (title.indexOf(' ' + word) !== -1) { score += 12; } else if (title.indexOf(word) !== -1) { score += 6; }
if ((' ' + plain(entry.words)).indexOf(' ' + word) !== -1) { score += 7; }
if ((' ' + plain(entry.summary)).indexOf(' ' + word) !== -1) { score += 4; }
if ((' ' + plain(entry.text)).indexOf(' ' + word) !== -1) { score += 1; }
return score;
}
var scored = searchEntries().map(function (entry) {
var each = words.map(function (word) { return points(entry, word); });
return { entry: entry, all: each.every(Boolean), total: each.reduce(function (a, b) { return a + b; }, 0) };
}).filter(function (one) { return one.total > 0; });
var complete = scored.filter(function (one) { return one.all; });
return (complete.length ? complete : scored).sort(function (a, b) { return b.total - a.total; }).slice(0, 30).map(function (one) { return one.entry; });
}
var LITERS_PER_GALLON = 3.785411784;
function numberField(id, label, value, limits, hint) {
return el('div', { 'class': 'field' }, [
el('label', { 'for': id, text: label }),
el('input', { id: id, type: 'number', inputmode: 'decimal', min: limits[0], max: limits[1], step: limits[2], value: value, 'aria-describedby': hint ? id + '-hint' : null }),
hint ? el('small', { id: id + '-hint', 'class': 'hint', text: hint }) : null
]);
}
function readNumber(id) {
var input = byId(id);
var value = parseFloat(String(input.value).replace(',', '.'));
var fine = isFinite(value) && value >= parseFloat(input.min) && value <= parseFloat(input.max);
input.setAttribute('aria-invalid', fine ? 'false' : 'true');
return fine ? value : null;
}
function dailyBalance() {
var result = el('p', { role: 'status', 'class': 'result', id: 'solar-result' });
var rows = el('div', { id: 'energy-items' });
var plus = el('button', { type: 'button', 'class': 'btn quiet', id: 'add-load', text: t('solar.add'), on: { click: addLoad } });
var next = 0;
function addLoad() {
var id = 'daily-' + next++;
var row = el('fieldset', { 'class': 'fields', 'data-load': id }, [
el('legend', { text: t('solar.device') }),
numberField(id + '-watts', t('solar.watts'), 50, [0, 100000, 'any']),
numberField(id + '-hours', t('calc.hoursDaily'), 4, [0, 24, 'any']),
el('button', { type: 'button', 'class': 'btn quiet', text: t('solar.remove'), on: { click: function () {
rows.removeChild(row);
plus.disabled = false;
update();
} } })
]);
rows.appendChild(row);
plus.disabled = rows.children.length >= 12;
if (document.getElementById('energy-items')) { update(); }
}
function update() {
var values = ['count', 'watts', 'sun', 'yield', 'cap'].map(function (key) { return readNumber('solar-' + key); });
var valid = values.indexOf(null) === -1 && Number.isInteger(values[0]);
byId('solar-count').setAttribute('aria-invalid', Number.isInteger(values[0]) ? 'false' : 'true');
var use = 0;
Array.prototype.forEach.call(rows.children, function (row) {
var id = row.getAttribute('data-load');
var watts = readNumber(id + '-watts');
var hours = readNumber(id + '-hours');
if (watts === null || hours === null) { valid = false; }
else { use += watts * hours; }
});
if (!valid) { result.textContent = t('calc.check'); return; }
var incoming = Math.min(values[4], values[0] * values[1] * values[3] / 100) * values[2];
result.textContent = t('solar.result', { input: formatNumber(incoming, 1), use: formatNumber(use, 1), balance: formatNumber(incoming - use, 1) });
}
addLoad();
var panel = el('section', { 'class': 'card', on: { input: update } }, [
el('h2', { text: t('solar.title') }),
el('div', { 'class': 'fields' }, [
numberField('solar-count', t('solar.count'), 1, [0, 100, 1]),
numberField('solar-watts', t('solar.panel'), 200, [0, 5000, 'any']),
numberField('solar-sun', t('solar.sun'), 5, [0, 12, 'any']),
numberField('solar-yield', t('solar.yield'), 75, [0, 100, 'any']),
numberField('solar-cap', t('solar.cap'), 800, [0, 100000, 'any'])
]),
rows, plus, result, el('p', { 'class': 'hint', text: t('solar.hint') })
]);
return { panel: panel, update: update };
}
function calculators() {
var energy = dailyBalance();
var water = el('p', { 'class': 'result', role: 'status', 'data-testid': 'water-result' });
var battery = el('p', { 'class': 'result', role: 'status', 'data-testid': 'battery-result' });
function showWater() {
var people = readNumber('water-people');
var days = readNumber('water-days');
if (people === null || days === null) { water.textContent = t('calc.check'); return; }
var gallons = Math.ceil(people) * Math.ceil(days);
water.textContent = t('calc.water.result', { gallons: formatNumber(gallons), liters: formatNumber(Math.ceil(gallons * LITERS_PER_GALLON)) });
}
function showBattery() {
var size = readNumber('battery-size');
var load = readNumber('battery-load');
var share = readNumber('battery-share');
if (size === null || load === null || share === null) { battery.textContent = t('calc.check'); return; }
var wattHours = byId('battery-unit').value === 'mah' ? size * 3.7 / 1000 : size;
var minutes = Math.floor(wattHours * share / 100 / load * 60);
battery.textContent = t('calc.battery.result', { time: minutes < 1 ? t('solar.under') : formatMinutes(minutes), energy: formatNumber(wattHours, 1) });
}
return [
el('section', { 'class': 'card', on: { input: showWater } }, [
el('h2', { text: t('calc.water') }),
el('div', { 'class': 'fields' }, [
numberField('water-people', t('calc.people'), 4, [1, 200, 1]),
numberField('water-days', t('calc.days'), 14, [1, 90, 1])
]),
water,
el('p', { 'class': 'hint' }, [t('calc.water.basis') + ' ', el('a', { href: '#guide=water-store', text: t('calc.water.more') })])
]),
el('section', { 'class': 'card', on: { input: showBattery, change: showBattery } }, [
el('h2', { text: t('calc.battery') }),
el('div', { 'class': 'fields' }, [
numberField('battery-size', t('calc.size'), 10000, [1, 1000000, 'any'], t('calc.size.hint')),
el('div', { 'class': 'field' }, [
el('label', { 'for': 'battery-unit', text: t('calc.unit') }),
el('select', { id: 'battery-unit' }, [el('option', { value: 'mah', text: t('calc.unit.mah') }), el('option', { value: 'wh', text: t('calc.unit.wh') })])
]),
numberField('battery-load', t('calc.load'), 5, [0.1, 5000, 'any'], t('calc.load.hint')),
numberField('battery-share', t('calc.share'), 70, [10, 100, 1], t('calc.share.hint'))
]),
battery,
el('p', { 'class': 'hint', text: t('calc.battery.basis') })
]),
energy.panel,
function () { showWater(); showBattery(); energy.update(); }
];
}
var PAIRS = ['medical', 'water', 'food', 'shelter', 'radio', 'heart'];
var LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
function memoryGame() {
var cards = PAIRS.concat(PAIRS);
for (var i = cards.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var swap = cards[i]; cards[i] = cards[j]; cards[j] = swap; }
var open = [];
var found = 0;
var moves = 0;
var locked = false;
var status = el('p', { role: 'status', 'class': 'result', 'data-testid': 'memory-status' });
function tell() { status.textContent = found === PAIRS.length ? t('game.memory.done', { moves: formatNumber(moves) }) : t('game.memory.state', { moves: formatNumber(moves), found: found, all: PAIRS.length }); }
function face(button, up) {
clear(button);
button.setAttribute('aria-pressed', up ? 'true' : 'false');
var place = Number(button.getAttribute('data-place')) + 1;
var name = cards[place - 1];
button.setAttribute('aria-label', up ? t('game.memory.open', { n: place, name: t('game.picture.' + name) }) : t('game.memory.closed', { n: place }));
if (up) { button.appendChild(icon(name)); }
}
function turn(button) {
if (locked || button.getAttribute('aria-pressed') === 'true') { return; }
face(button, true);
open.push(button);
if (open.length < 2) { return; }
moves += 1;
var pair = open;
open = [];
if (cards[pair[0].getAttribute('data-place')] === cards[pair[1].getAttribute('data-place')]) {
found += 1;
pair.forEach(function (one) { one.className = 'game-card found'; });
} else {
locked = true;
setTimeout(function () { pair.forEach(function (one) { face(one, false); }); locked = false; }, 900);
}
tell();
}
var board = el('div', { 'class': 'memory', role: 'group', 'aria-label': t('game.memory') }, cards.map(function (name, place) {
var button = el('button', { type: 'button', 'class': 'game-card', 'data-place': String(place), on: { click: function () { turn(button); } } });
face(button, false);
return button;
}));
tell();
return [status, board];
}
function lineGame() {
var cells = ['', '', '', '', '', '', '', '', ''];
var turnOf = 'X';
var over = false;
var status = el('p', { role: 'status', 'class': 'result', 'data-testid': 'line-status', text: t('game.line.turn', { player: 'X' }) });
function play(button, place) {
if (over || cells[place]) { return; }
cells[place] = turnOf;
button.textContent = turnOf;
button.setAttribute('aria-label', t('game.line.taken', { n: place + 1, player: turnOf }));
var won = LINES.some(function (line) { return line.every(function (at) { return cells[at] === turnOf; }); });
if (won) { over = true; status.textContent = t('game.line.won', { player: turnOf }); return; }
if (cells.every(Boolean)) { over = true; status.textContent = t('game.line.draw'); return; }
turnOf = turnOf === 'X' ? 'O' : 'X';
status.textContent = t('game.line.turn', { player: turnOf });
}
var board = el('div', { 'class': 'lines', role: 'group', 'aria-label': t('game.line') }, cells.map(function (nothing, place) {
var button = el('button', { type: 'button', 'class': 'game-cell', 'aria-label': t('game.line.free', { n: place + 1 }), on: { click: function () { play(button, place); } } });
return button;
}));
return [status, board];
}
function games() {
function game(title, about, make) {
var place = el('div', {}, make());
return el('section', { 'class': 'card' }, [
el('h2', { text: title }), el('p', { text: about }), place,
el('button', { type: 'button', 'class': 'btn quiet', text: t('game.again'), on: { click: function () { add(clear(place), make()); } } })
]);
}
return [game(t('game.memory'), t('game.memory.about'), memoryGame), game(t('game.line'), t('game.line.about'), lineGame)];
}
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
var TOPICS = [
{ id: 'first_aid', icon: 'medical' }, { id: 'checklists', icon: 'checklist' }, { id: 'water', icon: 'water' }, { id: 'food', icon: 'food' }, { id: 'power', icon: 'power' },
{ id: 'shelter', icon: 'shelter' }, { id: 'comms', icon: 'radio' }, { id: 'meet', icon: 'meet' }, { id: 'maps', icon: 'map' }, { id: 'guides', icon: 'guide' },
{ id: 'calculators', icon: 'calc' }, { id: 'reference', icon: 'book' }, { id: 'downloads', icon: 'download' }, { id: 'games', icon: 'game' }
];
var GUIDE_SECTIONS = ['first_aid', 'checklists', 'water', 'food', 'power', 'shelter', 'comms', 'guides', 'reference'];
var SHORTCUT_ICONS = { 'cpr-adult': 'heart', choking: 'medical', bleeding: 'drop', burns: 'flame', 'water-safe': 'water', 'power-outage': 'power' };
function linkCard(href, title, about, iconName, extra) {
return el('a', { 'class': 'link-card', href: href }, [
iconName ? el('span', { 'class': 'tile-icon' }, icon(iconName)) : null,
el('span', { 'class': 'link-copy' }, [el('strong', { text: title }), about ? el('span', { text: about }) : null, extra ? el('small', { text: extra }) : null])
]);
}
var ticked = null;
function ticks() {
if (!ticked) { var saved = keep.get('ticks'); ticked = saved && typeof saved === 'object' ? saved : {}; }
return ticked;
}
function checkList(items, list) {
return el('ul', { 'class': 'checklist' }, items.map(function (item) {
var key = list + '/' + item.id;
var box = el('input', { type: 'checkbox', checked: ticks()[key] === 1, on: { change: function () {
if (box.checked) { ticks()[key] = 1; } else { delete ticks()[key]; }
keep.set('ticks', ticks());
} } });
return el('li', {}, el('label', {}, [box, el('span', { text: withNumber(item.text) })]));
}));
}
function clearTicks(list, place) {
Object.keys(ticks()).forEach(function (key) { if (key.indexOf(list + '/') === 0) { delete ticks()[key]; } });
keep.set('ticks', ticks());
Array.prototype.forEach.call(place.querySelectorAll('.checklist input'), function (box) { box.checked = false; });
}
function stepPicture(picture) {
var body = CONFIG.pictures[picture.id];
if (!body) { return null; }
var parsed = new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" class="pic" role="img"><rect class="bg" width="320" height="200" rx="12"/>' + body + '</svg>', 'image/svg+xml');
var svg = document.importNode(parsed.documentElement, true);
svg.setAttribute('aria-label', picture.alt);
var pause = null;
if (svg.querySelector('animate, animateTransform')) {
var still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
if (still) { svg.pauseAnimations(); }
pause = el('button', { type: 'button', 'class': 'btn quiet no-print', text: t(still ? 'guide.picture.play' : 'guide.picture.pause'), on: { click: function () {
var stopped = svg.animationsPaused();
if (stopped) { svg.unpauseAnimations(); } else { svg.pauseAnimations(); }
pause.textContent = t(stopped ? 'guide.picture.pause' : 'guide.picture.play');
} } });
}
return el('figure', { 'class': 'step-picture' }, [svg, pause]);
}
function guideBlock(block, list) {
if (block.type === 'checks') { return checkList(block.items, list); }
if (block.type === 'heading') { return el('h2', { text: withNumber(block.text) }); }
if (block.type === 'text') { return el('p', { text: withNumber(block.text) }); }
if (block.type === 'warning' || block.type === 'note') {
return el('div', { 'class': 'callout ' + block.type }, [el('strong', { text: t('guide.' + block.type) }), el('p', { text: withNumber(block.text) })]);
}
if (block.type === 'steps' || block.type === 'list') {
return el(block.type === 'steps' ? 'ol' : 'ul', { 'class': block.type }, block.items.map(function (item, at) {
var picture = block.pictures && block.pictures[at];
return picture ? el('li', {}, [withNumber(item), stepPicture(picture)]) : el('li', { text: withNumber(item) });
}));
}
return el('div', { 'class': 'table-box', tabindex: '0', role: 'region', 'aria-label': t('guide.table') }, el('table', {}, [
el('thead', {}, el('tr', {}, block.columns.map(function (name) { return el('th', { scope: 'col', text: name }); }))),
el('tbody', {}, block.rows.map(function (row) { return el('tr', {}, row.map(function (cell) { return el('td', { text: withNumber(cell) }); })); }))
]));
}
function sourceList(sources, verified) {
return el('section', { 'class': 'sources' }, [
el('h2', { text: t('guide.sources') }),
el('ul', { 'class': 'list' }, sources.map(function (source) {
return el('li', {}, [
source.url ? el('a', { href: source.url, rel: 'noopener noreferrer', target: '_blank', text: source.name }) : source.name,
source.date ? ' (' + t('guide.read', { day: formatDay(source.date) }) + ')' : null
]);
})),
el('p', { 'class': 'hint', text: t('guide.checked', { day: formatDay(verified) }) + ' ' + t('guide.links') })
]);
}
function guideBody(guide, language) {
return el('div', { 'class': 'guide', lang: language }, guide.blocks.map(function (block) { return guideBlock(block, guide.id); }));
}
function isChecklist(guide) { return guide.blocks.some(function (block) { return block.type === 'checks'; }); }
function guideParts(guide, verified) {
var related = (guide.related || []).map(findGuide).filter(Boolean);
var body = guideBody(guide);
var checklist = isChecklist(guide);
return [
el('p', { 'class': 'lead', text: withNumber(guide.summary) }),
checklist ? el('p', { 'class': 'hint no-print', text: t('checks.note') }) : null,
body,
checklist ? el('p', {}, el('button', { type: 'button', 'class': 'btn quiet no-print', 'data-testid': 'clear-ticks', text: t('checks.clear'), on: { click: function () { clearTicks(guide.id, body); } } })) : null,
related.length ? el('section', {}, [el('h2', { text: t('guide.related') }), el('div', { 'class': 'link-list' }, related.map(guideCard))]) : null,
sourceList(guide.sources, guide.verified || verified),
el('button', { type: 'button', 'class': 'btn quiet no-print', text: t('guide.print'), on: { click: function () { window.print(); } } })
];
}
function guideCard(guide) { return linkCard('#guide=' + guide.id, guide.title, withNumber(guide.summary)); }
function guidesMissing() {
if (!known.guidesProblem) { return el('p', { 'class': 'card', role: 'status', text: t('loading') }); }
return el('div', { 'class': 'card', role: 'alert' }, [
el('p', { text: t('guide.missing') }),
el('p', { 'class': 'row' }, [
el('button', { type: 'button', 'class': 'btn', text: t('again'), on: { click: retryGuides } }),
el('a', { 'class': 'btn quiet', href: 'offline.html', text: t('offline.open') })
])
]);
}
function guideView(id) {
var document = currentGuides();
if (!document) { return { title: t('topic.guides'), parts: [guidesMissing()] }; }
var guide = findGuide(id);
if (!guide) { return missingView(); }
return { title: guide.title, topic: guide.section, parts: guideParts(guide, document.verified) };
}
function missingView() { return { title: t('missing.title'), parts: [el('p', { 'class': 'card', text: t('missing.text') })] }; }
function itemCard(found) {
var item = found.item;
var file = itemFile(item);
var about = [t('item.' + item.kind), file && item.kind !== 'guide' ? formatBytes(file.size) : null].filter(Boolean).join(' · ');
return linkCard('#item=' + found.entry.id + '/' + item.id, pick(item.title), pick(item.summary), { map: 'map', download: 'download', document: 'guide' }[item.kind] || 'book', about);
}
function itemFacts(found) {
var item = found.item;
var source = item.source;
return el('section', { 'class': 'sources' }, [
el('h2', { text: t('item.facts') }),
el('dl', { 'class': 'facts' }, [
el('dt', { text: t('item.source') }), el('dd', {}, source.url ? el('a', { href: source.url, rel: 'noopener noreferrer', target: '_blank', text: source.name }) : source.name),
source.date ? el('dt', { text: t('item.dated') }) : null, source.date ? el('dd', { text: formatDay(source.date) }) : null,
el('dt', { text: t('item.verified') }), el('dd', { text: formatDay(item.verified) }),
item.expires ? el('dt', { text: t('item.expires') }) : null, item.expires ? el('dd', { text: formatDay(item.expires) }) : null,
el('dt', { text: t('item.license') }), el('dd', { text: item.license }),
el('dt', { text: t('item.package') }), el('dd', { text: pick(found.entry.title) + ' ' + found.entry.version }),
el('dt', { text: t('item.signature') }), el('dd', { text: found.entry.signed ? t('item.signed') : t('item.unsigned') })
])
]);
}
function itemView(value) {
var parts = value.split('/');
var found = findItem(parts[0], parts[1] || '');
if (!found) {
var waiting = known.state === 'loading' || (known.catalog && known.catalog.packages.some(function (entry) { return entry.id === parts[0] && !known.packages[packageKey(entry)]; }));
return waiting ? { title: t('loading'), parts: [] } : missingView();
}
var item = found.item;
var file = itemFile(item);
var address = contentPath(found.entry.id, file.path);
var body = null;
if (item.kind === 'map') { body = mapViewer(item, address); }
else if (item.kind === 'guide') { body = remoteGuide(address); }
else {
var download = item.kind === 'download';
body = el('div', { 'class': 'card' }, [
el('a', { 'class': 'btn', href: address, download: download ? file.path.split('/').pop() : null, text: (download ? t('item.save') : t('item.read')) + ' (' + formatBytes(file.size) + ')' }),
item.kind === 'article' ? el('p', { 'class': 'hint', text: t('item.leaves') }) : null
]);
}
return { title: pick(item.title), topic: item.section, parts: [item.summary ? el('p', { 'class': 'lead', text: pick(item.summary) }) : null, body, itemFacts(found)] };
}
function remoteGuide(address) {
var place = el('div', { role: 'status', text: t('loading') });
call('GET', address, { answer: 'guide-document.json', timeout: 30000 }).then(function (document) {
clear(place).removeAttribute('role');
document.guides.forEach(function (guide) {
if (document.guides.length > 1) { place.appendChild(el('h2', { text: guide.title })); }
add(place, [el('p', { 'class': 'lead', text: withNumber(guide.summary) }), guideBody(guide, document.language), sourceList(guide.sources, guide.verified || document.verified)]);
});
}, function (problem) { add(clear(place), el('p', { 'class': 'card', role: 'alert', text: explain(problem) })); });
return place;
}
function mapViewer(item, address) {
var map = item.map || null;
var sizes = [100, 150, 220, 320];
var at = 0;
var marker = el('span', { 'class': 'map-marker', hidden: true, 'aria-hidden': 'true' });
var picture = el('img', { src: address, alt: t('map.alt', { title: pick(item.title) }), 'data-testid': 'map-picture' });
var sheet = el('div', { 'class': 'map-sheet' }, [picture, marker]);
var frame = el('div', { 'class': 'map-frame', tabindex: '0', role: 'region', 'aria-label': pick(item.title) }, sheet);
var problem = el('p', { 'class': 'card', role: 'alert', hidden: true, text: t('map.failed') });
picture.addEventListener('error', function () { frame.hidden = true; problem.hidden = false; });
function zoom(step) {
at = step === 0 ? 0 : Math.max(0, Math.min(sizes.length - 1, at + step));
sheet.style.width = sizes[at] + '%';
out.disabled = at === 0;
into.disabled = at === sizes.length - 1;
}
function button(text, step) { return el('button', { type: 'button', 'class': 'btn quiet', text: text, on: { click: function () { zoom(step); } } }); }
var out = button(t('map.out'), -1);
var into = button(t('map.in'), 1);
zoom(0);
return el('div', {}, [
el('div', { 'class': 'row no-print' }, [into, out, button(t('map.whole'), 0), el('button', { type: 'button', 'class': 'btn quiet', text: t('guide.print'), on: { click: function () { window.print(); } } })]),
problem, frame,
map ? el('p', { 'class': 'hint', text: [pick(map.area), map.scale, t('map.north.' + map.north), t('map.drawn', { day: formatDay(map.drawn) })].filter(Boolean).join(' · ') }) : null,
map && map.places && map.places.length ? el('section', {}, [el('h2', { text: t('map.places') }), el('ol', { 'class': 'places' }, map.places.map(function (place) {
return el('li', {}, el('button', {
type: 'button', 'class': 'link-card', on: {
click: function () {
marker.hidden = false;
marker.style.left = place.x + '%';
marker.style.top = place.y + '%';
marker.scrollIntoView({ block: 'center', inline: 'center' });
}
}
}, el('span', { 'class': 'link-copy' }, [el('strong', { text: pick(place.name) }), place.detail ? el('span', { text: pick(place.detail) }) : null])));
}))]) : null
]);
}
function topicView(id) {
if (id === 'notices') { return noticesView(); }
if (id === 'messages') { return boardView(); }
if (id === 'safety') { return safetyView(); }
if (id === 'meet') { return meetView(); }
if (id === 'bookmark') { return bookmarkView(); }
if (id === 'calculators') { return { title: t('topic.calculators'), parts: calculators() }; }
if (id === 'games') { return { title: t('topic.games'), parts: games() }; }
if (!TOPICS.some(function (topic) { return topic.id === id; })) { return missingView(); }
var parts = [];
if (GUIDE_SECTIONS.indexOf(id) !== -1) {
var document = currentGuides();
if (!document) { parts.push(guidesMissing()); } else {
parts.push(el('div', { 'class': 'link-list' }, document.guides.filter(function (guide) { return guide.section === id; }).map(guideCard)));
if (id === 'guides') {
GUIDE_SECTIONS.filter(function (section) { return section !== 'guides'; }).forEach(function (section) {
var list = document.guides.filter(function (guide) { return guide.section === section; });
if (list.length) { parts.push(el('details', { 'class': 'card' }, [el('summary', { text: t('topic.' + section) + ' (' + list.length + ')' }), el('div', { 'class': 'link-list' }, list.map(guideCard))])); }
});
}
}
}
if (id === 'downloads') {
parts.push(el('div', { 'class': 'card' }, [
el('h2', { text: t('offline.title') }), el('p', { text: t('offline.about') }),
el('p', { 'class': 'row' }, [el('a', { 'class': 'btn', href: 'offline.html', download: 'life-raft-essentials.html', text: t('offline.save') }), el('a', { 'class': 'btn quiet', href: 'offline.html', text: t('offline.open') })])
]));
}
var items = packageItems(function (item) { return id === 'maps' ? item.kind === 'map' || item.section === 'maps' : item.section === id || (id === 'downloads' && item.kind === 'download'); });
if (items.length) { parts.push(el('h2', { text: t('item.card') }), el('div', { 'class': 'link-list' }, items.map(itemCard))); }
if (id === 'maps' && !items.length) {
var noCard = known.catalog && known.catalog.content && known.catalog.content.storage === 'none';
parts.push(el('p', { 'class': 'card', 'data-testid': 'no-maps', text: known.state === 'none' ? t('maps.unreachable') : t(noCard ? 'maps.nocard' : 'maps.none') }));
}
return { title: t('topic.' + id), parts: parts };
}
function noticesView() {
var list = orderNotices(currentNotices());
var empty = known.state === 'none' ? t('notice.unreachable') : t('notice.none');
return { title: t('topic.notices'), parts: [known.state === 'loading' ? el('p', { 'class': 'card', text: t('loading') }) : list.length ? el('div', { 'class': 'notices' }, list.map(function (notice) { return noticeCard(notice, false); })) : el('p', { 'class': 'card', text: empty })] };
}
function bookmarkView() {
return {
title: t('topic.bookmark'), parts: [
el('section', { 'class': 'card' }, [
el('ol', { 'class': 'steps' }, ['1', '2', '3', '4'].map(function (n) { return el('li', { text: t('bookmark.step' + n) }); })),
el('p', { 'class': 'addresses' }, [el('strong', { text: 'http://liferaft/' }), el('strong', { text: 'http://192.168.219.1/' })])
]),
el('section', { 'class': 'card qr-card' }, [
el('h2', { text: t('bookmark.other') }), el('p', { text: t('bookmark.other.text') }),
el('img', { 'class': 'qr', src: CONFIG.portalCode, width: '200', height: '200', alt: t('bookmark.code') })
]),
el('section', { 'class': 'card' }, [
el('h2', { text: t('bookmark.problems') }),
el('ul', { 'class': 'list' }, ['1', '2', '3', '4'].map(function (n) { return el('li', { text: t('bookmark.problem' + n) }); })),
el('h2', { text: t('how.title') }),
el('ul', { 'class': 'list', id: 'how' }, [t('how.what'), t('how.internet'), t('how.notices'), t('how.back'), t('how.leave')].map(function (words) { return el('li', { text: words }); }))
])
]
};
}
function searchView(query) {
var hits = search(query);
var parts = [el('p', { role: 'status', 'data-testid': 'search-count', text: hits.length ? t2('search.found', hits.length) : t('search.nothing', { query: query }) })];
if (hits.length) { parts.push(el('div', { 'class': 'link-list', 'data-testid': 'search-results-list' }, hits.map(function (hit) { return linkCard(hit.href, hit.title, withNumber(hit.summary), null, hit.kind); }))); }
if (!currentGuides()) { parts.push(guidesMissing()); }
return { title: t('search.title', { query: query }), parts: parts, search: true };
}
var BOARD_CATEGORIES = ['general', 'information', 'supplies', 'looking_for', 'help', 'safety', 'community'];
var BOARD_PROBLEMS = ['not_available', 'forbidden', 'busy', 'full', 'not_found', 'not_stored', 'bad_value'];
var BOARD_BYTES = 800;
var BOARD_LINES = 12;
var board = { list: [], older: null, pages: 1, loading: false, again: false, loaded: false, problem: null, letters: 280, replyTo: null, reported: {}, mode: null };
var draft = { name: null, text: '', category: 'general', status: null, sending: false };
function boardMode() { return known.catalog && known.catalog.board ? known.catalog.board.mode : null; }
function boardShown() { var route = readRoute(); return route.name === 'view' && route.value === 'messages'; }
function loadBoard() {
if (board.loading) { board.again = true; return; }
board.loading = true;
var list = [];
var wanted = board.pages;
function page(before, n) {
var path = before ? '/api/v1/public/messages-before/' + before : '/api/v1/public/messages';
return call('GET', path, { answer: 'messages.json', timeout: 10000 }).then(function (answer) {
list = list.concat(answer.messages);
board.letters = answer.letters;
if (answer.older !== null && n < wanted) { return page(answer.older, n + 1); }
board.older = answer.older;
board.pages = n;
return null;
});
}
page(null, 1).then(function () {
board.list = list;
board.loaded = true;
board.problem = null;
}, function (problem) {
board.problem = problem;
}).then(function () {
board.loading = false;
paintBoard();
if (board.again) { board.again = false; loadBoard(); }
});
}
function boardChanged() {
if (boardMode() !== board.mode) { render(false); return; }
if (board.mode && board.mode !== 'off') { loadBoard(); }
}
function boardProblem(problem) {
if (problem.kind !== 'refused' || BOARD_PROBLEMS.indexOf(problem.code) === -1) { return explain(problem); }
var text = t('board.problem.' + problem.code);
if (problem.retryAfter) { text += ' ' + t('problem.wait', { time: problem.retryAfter < 60 ? t2('seconds', problem.retryAfter) : t2('minutes', Math.ceil(problem.retryAfter / 60)) }); }
return text;
}
function boardStatus(text) {
draft.status = text;
var line = byId('board-status');
if (line) { line.textContent = text || ''; line.hidden = !text; }
}
function makeNickname() {
function any(words) {
var list = words.split('|');
var n = window.crypto && crypto.getRandomValues ? crypto.getRandomValues(new Uint32Array(1))[0] : Math.floor(Math.random() * 4294967296);
return list[n % list.length];
}
return any(t('board.nick.first')) + ' ' + any(t('board.nick.second'));
}
function replyTo(message) {
board.replyTo = message ? { id: message.id, name: message.name, text: message.text } : null;
paintReplying();
var box = byId('board-text');
if (message && box) { box.focus(); box.scrollIntoView({ block: 'center' }); }
}
function paintReplying() {
var place = byId('board-replying');
if (!place) { return; }
clear(place);
if (!board.replyTo) { return; }
var excerpt = Array.from(board.replyTo.text.replace(/\s+/g, ' ')).slice(0, 60).join('');
add(place, [el('div', { 'class': 'callout', 'data-testid': 'board-replying' }, [
el('p', {}, [el('strong', { dir: 'auto', text: t('board.replying', { name: board.replyTo.name }) })]),
el('p', { 'class': 'hint', dir: 'auto', text: excerpt }),
el('p', {}, el('button', { type: 'button', 'class': 'btn quiet', text: t('board.cancel_reply'), on: { click: function () { replyTo(null); } } }))
])]);
}
function countLetters() {
var line = byId('board-count');
if (!line) { return; }
var n = Array.from(draft.text).length;
line.textContent = t('board.count', { n: formatNumber(n), most: formatNumber(board.letters) });
line.classList.toggle('over', n > board.letters);
}
function wrongWithDraft(name, text) {
if (!name) { return ['board-name', t('board.need_name')]; }
if (!text) { return ['board-text', t('board.need_text')]; }
if (Array.from(text).length > board.letters || new TextEncoder().encode(text).length > BOARD_BYTES) { return ['board-text', t('board.too_long')]; }
if (text.split('\n').length - 1 > BOARD_LINES) { return ['board-text', t('board.too_many_lines')]; }
return null;
}
function sendMessage(event) {
event.preventDefault();
if (draft.sending) { return; }
var name = (draft.name || '').replace(/\s+/g, ' ').trim();
var text = draft.text.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').trim();
Array.prototype.forEach.call(document.querySelectorAll('#board-compose [aria-invalid]'), function (one) { one.removeAttribute('aria-invalid'); });
var wrong = wrongWithDraft(name, text);
if (wrong) {
byId(wrong[0]).setAttribute('aria-invalid', 'true');
byId(wrong[0]).focus();
boardStatus(wrong[1]);
return;
}
draft.sending = true;
var button = byId('board-send');
button.disabled = true;
boardStatus(t('board.sending'));
call('POST', '/api/v1/public/messages', {
answer: 'message-posted.json', timeout: 15000,
body: { schema: 'liferaft.message-post/1', name: name, text: text, category: draft.category, reply_to: board.replyTo ? board.replyTo.id : null }
}).then(function (answer) {
draft.text = '';
board.replyTo = null;
var box = byId('board-text');
if (box) { box.value = ''; }
countLetters();
paintReplying();
boardStatus(t(answer.state === 'waiting' ? 'board.sent.waiting' : 'board.sent'));
loadBoard();
}, function (problem) {
if (problem.code === 'not_found') { board.replyTo = null; paintReplying(); loadBoard(); }
boardStatus(boardProblem(problem));
}).then(function () {
draft.sending = false;
var again = byId('board-send');
if (again) { again.disabled = false; }
});
}
function reportMessage(id, button) {
button.disabled = true;
call('POST', '/api/v1/public/reports/' + id, { answer: 'message-reported.json', timeout: 10000 }).then(function () {
board.reported[id] = true;
paintBoard();
}, function (problem) {
button.disabled = false;
boardStatus(boardProblem(problem));
if (problem.code === 'not_found') { loadBoard(); }
});
}
function postCard(message, replies, orphan) {
var meta = t('board.category.' + message.category) + ' · ' + (message.posted ? formatTime(message.posted) : t('board.time.unknown'));
return el('article', { 'class': 'post', 'data-message': message.id }, [
orphan ? el('p', { 'class': 'hint', text: t('board.older_parent') }) : null,
el('p', { 'class': 'post-head' }, [el('strong', { 'class': 'post-name', dir: 'auto', text: message.name }), ' ', el('span', { 'class': 'post-meta', text: meta })]),
el('p', { 'class': 'post-text', dir: 'auto', text: message.text }),
el('p', { 'class': 'row post-actions no-print' }, [
board.mode === 'on' ? el('button', { type: 'button', 'class': 'btn quiet', 'data-testid': 'board-reply', text: t('board.reply'), on: { click: function () { replyTo(message); } } }) : null,
board.reported[message.id] ? el('span', { 'class': 'hint', role: 'status', text: t('board.reported') }) : el('button', { type: 'button', 'class': 'btn quiet', 'data-testid': 'board-report', text: t('board.report'), on: { click: function (event) { reportMessage(message.id, event.currentTarget); } } })
]),
replies && replies.length ? el('div', { 'class': 'replies' }, replies.map(function (reply) { return postCard(reply, null, false); })) : null
]);
}
function paintBoard() {
var place = byId('board-list');
if (!place || !boardShown()) { return; }
var picture = JSON.stringify([board.list, board.older, board.loaded, board.mode, board.reported, board.problem ? explain(board.problem) : null, language]);
if (place.lrPicture === picture) { return; }
place.lrPicture = picture;
clear(place);
var here = {};
board.list.forEach(function (message) { here[message.id] = true; });
var replies = {};
board.list.forEach(function (message) { if (message.reply_to && here[message.reply_to]) { (replies[message.reply_to] = replies[message.reply_to] || []).unshift(message); } });
if (board.problem) {
add(place, el('div', { 'class': 'card', role: 'alert' }, [
el('p', { text: board.loaded ? t('board.stale') + ' ' + boardProblem(board.problem) : boardProblem(board.problem) }),
el('p', { 'class': 'row' }, el('button', { type: 'button', 'class': 'btn', text: t('again'), on: { click: loadBoard } }))
]));
}
if (!board.loaded) {
if (!board.problem) { add(place, el('p', { 'class': 'card', role: 'status', text: t('loading') })); }
return;
}
if (!board.list.length) { add(place, el('p', { 'class': 'card', 'data-testid': 'board-empty', text: t('board.empty') })); }
add(place, board.list.filter(function (message) { return !message.reply_to || !here[message.reply_to]; }).map(function (message) {
return postCard(message, replies[message.id], Boolean(message.reply_to));
}));
if (board.older !== null) {
add(place, el('p', { 'class': 'row' }, el('button', { type: 'button', 'class': 'btn quiet', 'data-testid': 'board-older', text: t('board.older'), on: { click: function () { board.pages += 1; loadBoard(); } } })));
}
}
function composeForm() {
if (board.mode === 'read_only') { return el('p', { 'class': 'card', 'data-testid': 'board-readonly', text: t('board.readonly') }); }
if (draft.name === null) { var saved = keep.get('board_name'); draft.name = typeof saved === 'string' ? saved : ''; }
var helpNote = el('p', { 'class': 'callout warning', hidden: draft.category !== 'help', text: t('board.help_note', { number: emergencyNumber() || t('emergency.unknown') }) });
function setName(value) { draft.name = value; keep.set('board_name', value); }
var name = el('input', { id: 'board-name', type: 'text', maxlength: '24', autocomplete: 'nickname', value: draft.name, on: { input: function (event) { setName(event.target.value); } } });
return el('form', { 'class': 'card no-print', id: 'board-compose', 'data-testid': 'board-compose', novalidate: true, on: { submit: sendMessage } }, [
el('h2', { text: t('board.new') }),
el('div', { 'class': 'field' }, [
el('label', { 'for': 'board-name', text: t('board.name') }), name,
el('p', { 'class': 'row' }, el('button', { type: 'button', 'class': 'btn quiet', 'data-testid': 'board-nickname', text: t('board.nickname'), on: { click: function () { name.value = makeNickname(); setName(name.value); } } }))
]),
el('div', { 'class': 'field' }, [
el('label', { 'for': 'board-category', text: t('board.category') }),
el('select', { id: 'board-category', value: draft.category, on: { change: function (event) { draft.category = event.target.value; helpNote.hidden = draft.category !== 'help'; } } },
BOARD_CATEGORIES.map(function (one) { return el('option', { value: one, text: t('board.category.' + one) }); }))
]),
helpNote,
el('div', { id: 'board-replying' }),
el('div', { 'class': 'field' }, [
el('label', { 'for': 'board-text', text: t('board.text') }),
el('textarea', { id: 'board-text', rows: '4', maxlength: String(board.letters * 2), 'aria-describedby': 'board-count', value: draft.text, on: { input: function (event) { draft.text = event.target.value; countLetters(); } } }),
el('small', { 'class': 'hint', id: 'board-count' })
]),
el('p', { 'class': 'row' }, el('button', { type: 'submit', 'class': 'btn', id: 'board-send', 'data-testid': 'board-send', disabled: draft.sending, text: t('board.send') })),
el('p', { 'class': 'result', id: 'board-status', role: 'status', hidden: !draft.status, text: draft.status || '' })
]);
}
function boardView() {
board.mode = boardMode();
var title = t('topic.messages');
if (board.mode === null) { return { title: title, parts: [el('p', { 'class': 'card', role: 'status', text: known.state === 'loading' ? t('loading') : t('board.unreachable') })] }; }
if (board.mode === 'off') { return { title: title, parts: [el('p', { 'class': 'card', 'data-testid': 'board-off', text: t('board.off') })] }; }
var urgent = currentNotices('urgent');
return {
title: title, parts: [
el('div', { 'class': 'callout caution' }, [el('strong', { text: t('board.not_emergency.title') }), el('p', { text: t('board.not_emergency', { number: emergencyNumber() || t('emergency.unknown') }) })]),
el('p', { 'class': 'hint', text: t('board.who') }),
urgent.length ? el('div', { 'class': 'notices' }, urgent.map(function (notice) { return noticeCard(notice, true); })) : null,
composeForm(),
el('h2', { text: t('board.messages') }),
el('p', { 'class': 'row no-print' }, el('button', { type: 'button', 'class': 'btn quiet', 'data-testid': 'board-check', text: t('board.check'), on: { click: loadBoard } })),
el('div', { id: 'board-list', 'data-testid': 'board-list' }),
function () { paintReplying(); countLetters(); paintBoard(); loadBoard(); }
]
};
}
function safetyOn() { return known.catalog && known.catalog.safety ? known.catalog.safety.on : null; }
var mySafety = null;
function safetyMine() {
if (!mySafety) {
var saved = keep.get('safety');
mySafety = saved && typeof saved === 'object' ? saved : { name: '', note: '', status: null, time: null };
}
return mySafety;
}
function safetyToken() {
var mine = safetyMine();
if (!/^[0-9a-f]{32}$/.test(mine.token)) {
var bytes = new Uint8Array(16);
if (window.crypto && window.crypto.getRandomValues) { window.crypto.getRandomValues(bytes); } else { for (var i = 0; i < 16; i += 1) { bytes[i] = Math.floor(Math.random() * 256); } }
mine.token = Array.prototype.map.call(bytes, function (one) { return (one + 256).toString(16).slice(1); }).join('');
}
return mine.token;
}
function safetyWords(mine) {
if (!mine.status) { return ''; }
var words = t(mine.status === 'help' ? 'safety.sent.help' : 'safety.sent.ok');
return words + (mine.time ? ' ' + t('safety.at', { time: formatTime(mine.time) }) : '') + ' ' + t('safety.again');
}
function showSafety(words) {
var place = byId('safety-status');
if (!place) { return; }
place.hidden = !words;
place.textContent = words;
}
var safetySending = false;
function sendSafety(status) {
if (safetySending) { return; }
var mine = safetyMine();
var name = String(mine.name || '').replace(/\s+/g, ' ').trim();
var note = String(mine.note || '').replace(/\s+/g, ' ').trim();
var field = byId('safety-name');
field.removeAttribute('aria-invalid');
if (!name) { field.setAttribute('aria-invalid', 'true'); field.focus(); showSafety(t('board.need_name')); return; }
safetySending = true;
showSafety(t('safety.sending'));
call('POST', '/api/v1/public/safety', { answer: 'safety-posted.json', timeout: 15000, body: { schema: 'liferaft.safety-post/1', token: safetyToken(), name: name, status: status, note: note } })
.then(function (answer) {
mine.status = answer.status;
mine.time = answer.time;
keep.set('safety', mine);
showSafety(safetyWords(mine));
}, function (problem) { showSafety(explain(problem)); })
.then(function () { safetySending = false; });
}
function safetyState() {
var on = safetyOn();
return on === null ? (known.state === 'loading' ? 'loading' : 'unreachable') : on ? 'on' : 'off';
}
function safetyView() {
var title = t('topic.safety');
var state = safetyState();
if (state !== 'on') {
return { title: title, parts: [el('p', { 'class': 'card', role: 'status', 'data-safety': state, text: t(state === 'loading' ? 'loading' : state === 'off' ? 'safety.off' : 'safety.unreachable') })] };
}
var mine = safetyMine();
function field(id, label, key, most) {
var input = el('input', { id: id, type: 'text', maxlength: most, autocomplete: 'off', value: mine[key] || '', on: { input: function (event) { mine[key] = event.target.value; keep.set('safety', mine); } } });
return el('div', { 'class': 'field' }, [el('label', { 'for': id, text: label }), input]);
}
return { title: title, parts: [
el('p', { 'class': 'callout warning', text: t('safety.warning', { number: emergencyNumber() || t('emergency.unknown') }) }),
el('form', { 'class': 'card', id: 'safety-form', 'data-safety': state, 'data-testid': 'safety-form', novalidate: true, on: { submit: function (event) { event.preventDefault(); } } }, [
el('p', { text: t('safety.intro') }),
el('button', { type: 'button', 'class': 'btn quiet', id: 'clear-checkin',
text: t('safety.clear'),
on: { click: function () {
if (safetySending) { return; }
if (!window.confirm(t('safety.clearConfirm'))) { return; }
keep.remove('safety');
mySafety = null;
window.location.replace(window.location.pathname);
} }
}),
el('button', { type: 'button', 'class': 'btn quiet', id: 'alias-checkin', text: t('board.nickname'), on: { click: function () {
var alias = byId('safety-name');
alias.value = makeNickname();
alias.dispatchEvent(new Event('input'));
} } }),
field('safety-name', t('board.name'), 'name', '24'),
field('safety-note', t('safety.note'), 'note', '120'),
el('p', { 'class': 'row' }, [
el('button', { type: 'button', 'class': 'btn', 'data-testid': 'safety-ok', text: t('safety.ok'), on: { click: function () { sendSafety('ok'); } } }),
el('button', { type: 'button', 'class': 'btn danger', 'data-testid': 'safety-help', text: t('safety.help'), on: { click: function () { sendSafety('help'); } } })
]),
el('p', { 'class': 'result', id: 'safety-status', role: 'status', hidden: !mine.status, text: safetyWords(mine) })
])
] };
}
var MEET_FIELDS = ['name', 'where', 'second', 'times', 'outside', 'radio', 'no_reply'];
function meetView() {
var saved = keep.get('meet');
var card = saved && typeof saved === 'object' ? saved : {};
var form = el('form', { 'class': 'card', id: 'meet-card', 'data-testid': 'meet-card', on: { submit: function (event) { event.preventDefault(); } } }, MEET_FIELDS.map(function (id) {
return el('div', { 'class': 'field' }, [
el('label', { 'for': 'meet-' + id, text: t('meet.' + id) }),
el('input', { id: 'meet-' + id, type: 'text', maxlength: '200', autocomplete: 'off', value: card[id] || '', on: { input: function (event) { card[id] = event.target.value; keep.set('meet', card); } } })
]);
}));
return { title: t('topic.meet'), parts: [
el('p', { 'class': 'lead', text: t('meet.lead') }),
form,
el('p', { 'class': 'hint', text: t('meet.private') }),
el('p', { 'class': 'row no-print' }, [
el('button', { type: 'button', 'class': 'btn quiet', text: t('guide.print'), on: { click: function () { window.print(); } } }),
el('button', { type: 'button', 'class': 'btn quiet', 'data-testid': 'meet-clear', text: t('meet.clear'), on: { click: function () {
card = {};
keep.remove('meet');
Array.prototype.forEach.call(form.querySelectorAll('input'), function (input) { input.value = ''; });
} } })
])
] };
}
function readRoute() {
var hash = location.hash.replace(/^#/, '');
try { hash = decodeURIComponent(hash); } catch (e) { return { name: 'home', value: '' }; }
var at = hash.indexOf('=');
var name = at === -1 ? hash : hash.slice(0, at);
if (name === 'search' && window.demoQuery) { return { name: 'search', value: window.demoQuery }; }
var value = at === -1 ? '' : hash.slice(at + 1, at + 161);
return ['view', 'guide', 'item', 'search'].indexOf(name) !== -1 && value ? { name: name, value: value } : { name: 'home', value: '' };
}
var shown = '';
var stepsInside = 0;
function render(moved) {
var route = readRoute();
var home = route.name === 'home';
byId('home').hidden = !home;
byId('page').hidden = home;
byId('search-box').hidden = !(home || route.name === 'search');
renderUrgent();
if (route.name === 'search') { byId('search-input').value = route.value; }
if (home && moved) { byId('search-input').value = ''; }
if (home) { renderHome(); } else { renderPage(route); }
if (moved) {
window.scrollTo(0, 0);
if (!home) { byId('page-title').focus({ preventScroll: true }); } else if (shown) { byId('main').focus({ preventScroll: true }); }
}
shown = home ? 'home' : 'page';
}
function pageName() { var home = homeSettings(); return home && home.name ? home.name + ' · Life Raft Mini' : 'Life Raft Mini'; }
function renderPage(route) {
var view = route.name === 'view' ? topicView(route.value) : route.name === 'guide' ? guideView(route.value) : route.name === 'item' ? itemView(route.value) : searchView(route.value);
var after = null;
var parts = view.parts.filter(function (part) { if (typeof part === 'function') { after = part; return false; } return Boolean(part); });
var back = view.topic ? { href: '#view=' + view.topic, text: t('topic.' + view.topic) } : { href: '#', text: t('home') };
add(clear(byId('page')), [
el('nav', { 'class': 'back no-print', 'aria-label': t('back') }, [
el('a', { 'class': 'btn quiet', href: back.href, 'data-testid': 'back-btn', on: { click: goBack } }, [icon('back'), back.text]),
view.topic ? el('a', { 'class': 'btn quiet', href: '#', text: t('home') }) : null
]),
el('h1', { id: 'page-title', tabindex: '-1', text: view.title })
].concat(parts));
document.title = view.title + ' · Life Raft Mini';
if (after) { after(); }
}
function goBack(event) {
var target = event.currentTarget.getAttribute('href');
if (stepsInside > 0 && previous === (target === '#' ? '' : target)) { event.preventDefault(); history.back(); }
}
var previous = null;
var here = location.hash;
function homeSettings() { return (known.catalog && known.catalog.home) || null; }
function renderUrgent() {
var route = readRoute();
var urgent = route.name === 'view' && route.value === 'notices' ? [] : orderNotices(currentNotices('urgent'));
var place = clear(byId('urgent'));
urgent.slice(0, 1).forEach(function (notice) { place.appendChild(noticeCard(notice, true)); });
if (urgent.length > 1) { place.appendChild(el('a', { 'class': 'more-urgent', href: '#view=notices', text: t2('notice.more', urgent.length - 1) })); }
}
var PALETTES = { harbor: '#083F42', forest: '#1D4A2A', indigo: '#22386B' };
function applyPalette() {
var home = homeSettings();
var palette = home && PALETTES[home.theme] ? home.theme : 'harbor';
document.documentElement.setAttribute('data-palette', palette);
var meta = document.querySelector('meta[name="theme-color"]');
if (meta) { meta.setAttribute('content', PALETTES[palette]); }
}
function renderWelcome() {
var home = homeSettings();
var name = home && home.name;
var title = byId('home-title');
title.textContent = name || t('home.title');
title.className = name ? 'hub-name' : 'visually-hidden';
document.title = pageName();
var welcome = byId('welcome-text');
var words = home && home.welcome ? home.welcome : null;
welcome.textContent = words ? pick(words) : '';
welcome.hidden = !words;
if (words) { welcome.setAttribute('lang', pickLanguage(words)); }
}
function featuredCards() {
var home = homeSettings();
var cards = [];
((home && home.featured) || []).forEach(function (ref) {
var at = ref.indexOf(':'), id = ref.slice(at + 1);
if (ref.slice(0, at) === 'guide') {
var guide = findGuide(id);
if (guide) { cards.push(guideCard(guide)); }
} else {
packageItems().filter(function (found) { return found.entry.id === id; }).slice(0, 4).forEach(function (found) { cards.push(itemCard(found)); });
}
});
return cards;
}
function renderHome() {
var home = homeSettings();
var hidden = (home && home.hidden) || [];
renderWelcome();
add(clear(byId('shortcuts')), shortcuts());
var pinned = orderNotices(currentNotices()).filter(function (notice) { return notice.level !== 'urgent' && (notice.level === 'important' || notice.pinned); });
add(clear(byId('pinned')), pinned.map(function (notice) { return noticeCard(notice, true); }));
var featured = featuredCards();
byId('featured').hidden = !featured.length;
add(clear(byId('featured-list')), featured);
var topics = TOPICS.filter(function (topic) { return hidden.indexOf(topic.id) === -1; });
byId('topics-title').hidden = !topics.length;
add(clear(byId('topics')), topics.map(function (topic) {
return el('a', { 'class': 'tile', href: '#view=' + topic.id, 'data-topic': topic.id }, [
el('span', { 'class': 'tile-icon' }, icon(topic.icon)), el('strong', { text: t('topic.' + topic.id) }), el('span', { text: t('topic.' + topic.id + '.about') })
]);
}));
byId('safety-line').hidden = safetyOn() !== true;
if (safetyOn() === true) { add(clear(byId('safety-line')), [icon('meet'), el('span', { text: t('safety.home') })]); }
var messages = boardMode();
byId('board-line').hidden = !messages || messages === 'off';
if (messages && messages !== 'off') { add(clear(byId('board-line')), [icon('chat'), el('span', { text: t(messages === 'read_only' ? 'board.home.readonly' : 'board.home') })]); }
var info = orderNotices(currentNotices('info').filter(function (notice) { return !notice.pinned; }));
byId('info-line').hidden = !info.length;
if (info.length) { add(clear(byId('info-line')), [icon('notice'), el('span', { text: t2('notice.count', info.length) + ': ' + pick(info[0].title) })]); }
renderHotspot();
}
function shortcuts() {
var document = currentGuides();
if (!document) { return [guidesMissing()]; }
return document.guides.filter(function (guide) { return guide.shortcut; }).map(function (guide) {
return el('a', { 'class': 'shortcut', href: '#guide=' + guide.id, 'data-shortcut': guide.id }, [icon(SHORTCUT_ICONS[guide.id] || 'medical'), el('span', { text: guide.shortcut })]);
});
}
function renderHotspot() {
var catalog = known.catalog;
var lines = [];
if (catalog) {
var hotspot = catalog.hotspot;
if (hotspot.session_minutes) { lines.push(t('hotspot.session', { time: formatMinutes(hotspot.session_minutes) })); }
if (hotspot.schedule) { lines.push(t('hotspot.schedule', { on: formatMinutes(hotspot.schedule.on_minutes), period: formatMinutes(hotspot.schedule.period_minutes) })); }
if (hotspot.hours && hotspot.hours.minutes < 1440) { lines.push(t('hotspot.hours', { from: clockOfMinute(hotspot.hours.start_minute), to: clockOfMinute(hotspot.hours.start_minute + hotspot.hours.minutes) })); }
if (!hotspot.password_required) { lines.push(t('hotspot.open')); }
if (catalog.content.storage === 'error') { lines.push(t('hotspot.card')); }
}
add(clear(byId('hotspot-lines')), lines.map(function (line) { return el('p', { text: line }); }));
}
function renderEmergency() {
var number = emergencyNumber();
var button = byId('sos-call');
byId('sos-title').textContent = number ? t('sos.title', { number: number }) : t('sos.title.unknown');
byId('sos-note').textContent = t('sos.note');
button.hidden = !number;
if (number) { button.href = 'tel:' + number; clear(button); add(button, [icon('phone'), t('sos.call', { number: number })]); } else { button.removeAttribute('href'); }
}
function renderState() {
var banner = byId('state');
var status = byId('hotspot-status');
status.textContent = t('state.' + known.state);
byId('hotspot-led').setAttribute('data-state', known.state);
var text = null;
var action = null;
if (known.state === 'saved') { text = t('state.saved.text', { time: formatTime(Math.floor(known.receivedAt / 1000)) }); }
if (known.state === 'none') { text = t(known.problem && known.problem.kind === 'invalid' ? 'state.invalid.text' : 'state.none.text'); }
if (known.state === 'live' && known.catalog.firmware !== CONFIG.version) {
text = t('state.newer.text');
action = el('button', { type: 'button', 'class': 'btn', text: t('reload'), on: { click: function () { location.reload(); } } });
}
if (text && !action) { action = el('button', { type: 'button', 'class': 'btn', id: 'state-retry', text: t('again'), on: { click: refresh } }); }
var next = text || '';
if (banner.getAttribute('data-text') !== next) {
banner.setAttribute('data-text', next);
clear(banner);
if (text) { add(banner, [el('p', { text: text }), action]); }
}
banner.hidden = !text;
banner.setAttribute('data-state', known.state);
}
function onChange(what) {
renderEmergency();
renderState();
applyPalette();
if (what === 'catalog') { renderUrgent(); }
var route = readRoute();
if (route.name === 'home') { renderHome(); return; }
if (route.name === 'view' && route.value === 'messages') { if (what === 'catalog') { boardChanged(); } return; }
if (route.name === 'view' && route.value === 'meet') { return; }
if (route.name === 'view' && route.value === 'safety') {
var shownState = byId('page').querySelector('[data-safety]');
if (shownState && shownState.getAttribute('data-safety') !== safetyState()) { render(false); }
return;
}
var needsGuides = route.name === 'guide' || route.name === 'search' || (route.name === 'view' && GUIDE_SECTIONS.indexOf(route.value) !== -1);
if (what === 'guides' && needsGuides) { render(false); return; }
if (what === 'packages' && (route.name === 'item' ? !findItemShown(route.value) : ['calculators', 'games', 'bookmark', 'notices'].indexOf(route.value) === -1 && route.name !== 'guide')) { render(false); return; }
if (what === 'catalog' && route.value === 'notices') { render(false); }
if (what === 'catalog' && route.value === 'maps' && byId('page').querySelector('[data-testid="no-maps"]')) { render(false); }
}
var itemShown = null;
function findItemShown(value) {
if (itemShown === value) { return true; }
var parts = value.split('/');
if (findItem(parts[0], parts[1] || '')) { itemShown = value; }
return false;
}
function start() {
loadPreferences();
translatePage();
setUpDisplayControls();
languageListeners.push(function (id) {
renderEmergency();
byId('state').removeAttribute('data-text');
renderState();
render(false);
loadGuides(id);
});
changeListeners.push(onChange);
byId('search-form').addEventListener('submit', function (event) {
event.preventDefault();
var query = byId('search-input').value.trim();
if (query) { window.demoQuery = query; if (location.hash === '#search=demo') { render(true); } else { location.hash = '#search=demo'; } } else { byId('search-input').focus(); }
});
byId('skip').addEventListener('click', function (event) { event.preventDefault(); byId('main').focus(); });
window.addEventListener('hashchange', function () {
previous = here;
here = location.hash;
stepsInside += 1;
itemShown = null;
render(true);
});
document.addEventListener('visibilitychange', function () { if (document.hidden) { clearTimeout(timer); } else { refresh(); } });
window.addEventListener('online', refresh);
renderEmergency();
renderState();
render(false);
refresh();
loadGuides(language).then(function () { LANGUAGES.forEach(function (one) { loadGuides(one.id); }); });
}
if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', start); } else { start(); }
document.addEventListener('click', function (event) {
if (event.target.id !== 'forget-guest') { return; }
if (safetySending) { window.alert(t('guest.wait')); return; }
if (!window.confirm(t('guest.confirm'))) { return; }
var keys = ['safety', 'meet', 'board_name', 'ticks'];
keys.forEach(function (key) { keep.remove(key); });
try {
if (keys.some(function (key) { return localStorage.getItem('lrm_' + key) !== null; })) {
window.alert(t('guest.failed')); return;
}
} catch (err) { window.alert(t('guest.failed')); return; }
window.location.replace(window.location.pathname);
});
})();
