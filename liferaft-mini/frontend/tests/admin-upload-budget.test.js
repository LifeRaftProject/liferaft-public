'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../src/js/admin-upload.js'), 'utf8');
const MiB = 1024 * 1024;

function preview(free, total, incoming = null, state = 'ok', language = 'en', checkedOnPhone = false, metadata = {}) {
  const labels = require('../src/locales/admin.' + language + '.json');
  const nodes = {};
  const ui = vm.createContext({
    owner: { state: { status: { storage: { state, free_bytes: free, total_bytes: total } }, content: { incoming, packages: [] } } },
    el(tag, attrs) { if (attrs.id) nodes[attrs.id] = attrs; return attrs; },
    t: (key, values) => labels[key].replace(/\{(\w+)\}/g, (_, name) => values[name]),
    pick: title => title.en, formatBytes: bytes => bytes + ' B'
  });
  vm.runInContext(source, ui);
  ui.toSend = { manifest: { id: 'town', version: '1.0.0', title: { en: 'Town' }, files: [{ size: 400 }, { size: 600 }], ...metadata }, file: { size: 1500 }, checkedOnPhone };
  ui.incomingParts();
  assert.equal(nodes['upload-send'].disabled, false, 'a storage estimate cannot authorize or block transfer');
  return nodes['upload-chosen'].textContent;
}

test('New package uses payload bytes and the capped reserve', () => {
  assert.match(preview(16 * MiB + 1000, 512 * MiB), /1000 B available/);
  assert.match(preview(16 * MiB + 999, 512 * MiB), /1 B more/);
  assert.match(preview(16 * MiB + 999, 512 * MiB, null, 'ok', 'es'), /1 B más/);
});

test('Small cards reserve a sixteenth, rounded down', () => {
  assert.match(preview(8 * MiB + 1100, 128 * MiB + 15), /1100 B available/);
});

test('Resume counts only remaining bytes and avoids guessing replacement credit', () => {
  const partial = { id: 'town', title: { en: 'Town' }, state: 'partial', version: '1.0.0', total: 1500, received: 1300 };
  assert.match(preview(16 * MiB + 200, 512 * MiB, partial), /200 B available/);
  assert.match(preview(16 * MiB + 199, 512 * MiB, partial), /1 B more/);
  assert.doesNotMatch(preview(16 * MiB + 199, 512 * MiB, { ...partial, id: 'other' }), /available|more/);
});

test('Unknown or absent card space produces no estimate', () => {
  for (const lang of ['en', 'es']) {
    const labels = require('../src/locales/admin.' + lang + '.json');
    const summary = 'Town 1.0.0 · 1500 B';
    for (const [free, total, state] of [[null, null, 'ok'], [1000, 10000, 'none']]) {
      assert.equal(preview(free, total, null, state, lang), summary + ' · ' + labels['upload.unchecked']);
      assert.equal(preview(free, total, null, state, lang, true), summary);
    }
  }
});

for (const language of ['en', 'es']) {
  test(language + ' / local selection distinguishes declared extensions, privacy and card limits', () => {
    const files = [{ path: 'fixture.pdf', size: 400 }, { path: 'copy.pdf', size: 100 },
      { path: 'fixture.epub', size: 200 }, { path: 'fixture.txt.zip', size: 300 }];
    const show = visibility => preview(16 * MiB + 999, 512 * MiB, null, 'ok', language, true, { visibility, files });
    const selected = show('public');
    assert.match(selected, /EPUB, PDF/);
    assert.doesNotMatch(selected, /fixture|TXT|ZIP/);
    assert.match(selected, language === 'en' ? /1 B more/ : /1 B más/);
    assert.match(selected, language === 'en' ? /licences.*Publish/ : /licencias.*Publicar/);
    assert.match(show('private'), language === 'en' ? /cannot be published/ : /no se puede publicar/);
    assert.doesNotMatch(show('private'), /Publish|Publicar/);
    assert.doesNotMatch(show(undefined), /Publish|Publicar/);
    const labels = require('../src/locales/admin.' + language + '.json');
    const ui = vm.createContext({ t: key => labels[key] });
    vm.runInContext(source, ui);
    const refused = ui.uploadProblem({ kind: 'refused', code: 'full' });
    assert.match(refused, language === 'en' ? /space.*package limit/ : /espacio.*límite de paquetes/);
    assert.doesNotMatch(refused, /delete|borre/i);
  });
}

test('A reserve shortfall stays visible after the phone checks a package', () => {
  const card = 256 * MiB - 1;
  const exact = 16 * MiB - 1 + 1000;
  assert.match(preview(exact, card, null, 'ok', 'en', true), /1000 B available/);
  const short = preview(exact - 1, card, null, 'ok', 'en', true);
  assert.match(short, /1 B more/);
  assert.match(short, /choose a smaller package/);
});

test('A loose document, wrong product and incomplete Mini package give distinct guidance', async () => {
  const labels = require('../src/locales/admin.en.json');
  const ui = vm.createContext({ TextDecoder, t: key => labels[key] });
  vm.runInContext(source, ui);
  ui.bytesOf = async bytes => Uint8Array.from(bytes).buffer;
  const pack = product => {
    const metadata = Buffer.from(JSON.stringify({
      schema: 'liferaft.content-manifest/1', id: 'town', version: '1.0.0', title: {en: 'Town'},
      compatibility: {products: [product]}, index: 'index.json',
      files: [{path:'index.json', size:10, sha256:'0'.repeat(64)}]
    }));
    const header = Buffer.alloc(16);
    header.write('LRPACK01');
    header.writeUInt32LE(metadata.length, 8);
    const data = Buffer.concat([header, metadata]);
    return {size:data.length, slice:(a,b) => data.subarray(a,b)};
  };
  for (const [file, key] of [[Buffer.from('%PDF-fictional'), 'upload.not_pack'],
    [pack('hub'), 'upload.other_product'], [pack('mini'), 'upload.incomplete']]) {
    assert.ok(labels[key]);
    await assert.rejects(ui.readPack(file), error => error === labels[key]);
  }
});
