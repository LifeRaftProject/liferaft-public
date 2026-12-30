'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const fixtures = require('../demo/fixtures');

function pack(edit) {
  const { manifest, files } = fixtures.packages().find(one => one.manifest.id === 'example-town');
  if (edit) edit(manifest);
  const json = Buffer.from(JSON.stringify(manifest));
  const header = Buffer.alloc(16);
  header.write('LRPACK01');
  header.writeUInt32LE(json.length, 8);
  return new Blob([header, json, ...manifest.files.map(file => files[file.path].body)]);
}

function chooser(t = key => key) {
  const nodes = { 'upload-message': {} };
  const ui = vm.createContext({
    owner: { state: { content: { incoming: null, packages: [] } } },
    FileReader: class {
      async readAsArrayBuffer(blob) { this.result = await blob.arrayBuffer(); this.onload(); }
    },
    TextDecoder, t, pick: title => title.en, formatBytes: String,
    el(tag, attrs) { if (attrs.id) nodes[attrs.id] = attrs; return attrs; },
    byId: id => nodes[id], say(node, text) { node.textContent = text; }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js/admin-upload.js'), 'utf8'), ui);
  ui.incomingParts();
  return async file => {
    const input = nodes['upload-file'];
    input.files = [file];
    input.on.change();
    await new Promise(resolve => setImmediate(resolve));
    return [nodes['upload-send'].disabled, nodes['upload-message'].textContent, ui.toSend?.file];
  };
}

for (const [name, edit] of [
  ['missing index', manifest => { manifest.index = 'missing.json'; }],
  ['wrong index case', manifest => { manifest.index = 'INDEX.JSON'; }],
  ['empty file list', manifest => { manifest.files = []; }],
  ['too many files', manifest => { while (manifest.files.length < 257) manifest.files.push(manifest.files[0]); }],
  ['zero size with unchanged total', manifest => { manifest.files[1].size += manifest.files[0].size; manifest.files[0].size = 0; }],
  ['fractional sizes with unchanged total', manifest => { manifest.files[0].size += 0.5; manifest.files[1].size -= 0.5; }]
]) {
  test('Content rejects ' + name + ' locally and accepts a corrected selection', async () => {
    const select = chooser();
    const good = pack();
    assert.deepEqual(await select(good), [false, '', good]);
    assert.deepEqual(await select(pack(edit)), [true, 'upload.not_pack', undefined]);
    assert.deepEqual(await select(good), [false, '', good]);
  });
}

test('Content preserves product and truncation diagnostics', async () => {
  const select = chooser();
  assert.deepEqual(await select(pack(manifest => { manifest.compatibility.products = ['pi']; })), [true, 'upload.other_product', undefined]);
  assert.deepEqual(await select(pack().slice(0, -1)), [true, 'upload.incomplete', undefined]);
});

for (const [language, message] of [
  ['en', 'Choose a valid Mini .lrpack package file from a trusted source. Loose files and ZIP archives cannot be sent here.'],
  ['es', 'Elija un archivo de paquete .lrpack válido para la Mini de una fuente de confianza. Aquí no se admiten archivos sueltos ni ZIP.']
]) {
  test(language + ' / Content rejects junk.lrpack with package file guidance and disables Send', async () => {
    const labels = require('../src/locales/admin.' + language + '.json');
    const select = chooser(key => labels[key] || key);
    const good = pack();
    assert.deepEqual(await select(good), [false, '', good]);
    const junk = new File(['this is not a package'], 'junk.lrpack');
    assert.deepEqual(await select(junk), [true, message, undefined]);
    assert.deepEqual(await select(good), [false, '', good]);
  });
}

// Keep payload bytes and sizes constant while varying only the declared names.
function namedPack(id, paths) {
  const sha256 = require('node:crypto').createHash('sha256').update(Buffer.alloc(1)).digest('hex');
  const files = ['index.json', ...paths].map(path => ({ path, size: 1, sha256 }));
  const json = Buffer.from(JSON.stringify({
    schema: 'liferaft.content-manifest/1', id, version: '1.0.0', title: { en: 'Fixture' },
    publisher: 'Fixture', created: '2026-01-01', visibility: 'private', dependencies: [],
    compatibility: { products: ['mini'], min_mini: '0.1.0' }, index: 'index.json', files
  }));
  const header = Buffer.alloc(16);
  header.write('LRPACK01');
  header.writeUInt32LE(json.length, 8);
  return new Blob([header, json, Buffer.alloc(files.length)]);
}

for (const language of ['en', 'es']) {
  for (const [id, paths] of [
    ['-bad', []], ['Bad', []], ['a'.repeat(41), []],
    ['town', ['a'.repeat(97)]], ['town', ['Manifest.JSON']], ['town', ['MANIFEST.SIG']],
    ['town', ['Index.JSON']], ['town', ['Book.txt', 'Book.txt']],
    ['town', ['Reading/A.TXT', 'reading/a.txt']], ['town', ['Maps./one.png']],
    ['town', ['Reading//one.txt']], ['town', ['Book.']]
  ]) {
    test(language + ' / block incompatible names and recover: ' + [id, ...paths].join(', '), async () => {
      const labels = require('../src/locales/admin.' + language);
      const select = chooser(key => labels[key]);
      const good = namedPack('a'.repeat(40), ['Reading/Guide.PdF', 'b'.repeat(96), 'Other/Guide.PdF']);
      assert.deepEqual(await select(good), [false, '', good]);
      const [disabled, message, retained] = await select(namedPack(id, paths));
      assert.equal(disabled, true);
      assert.equal(retained, undefined);
      assert.equal(message, labels['upload.names']);
      assert.match(message, language === 'en' ? /publisher.*corrected/ : /proveedor.*corregido/);
      assert.deepEqual(await select(good), [false, '', good]);
    });
  }
}
