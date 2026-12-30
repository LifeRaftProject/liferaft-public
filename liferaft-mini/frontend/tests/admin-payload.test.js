'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const code = fs.readFileSync(path.join(__dirname, '../src/js/admin-upload.js'), 'utf8');

function sample(size = 18, edit = () => {}, signature = 0) {
  const parts = [Buffer.from('{}'), Buffer.alloc(size, 65)];
  const files = parts.map((part, i) => ({ path: i ? 'files/01.txt' : 'index.json', size: part.length,
    sha256: crypto.createHash('sha256').update(part).digest('hex') }));
  edit(parts, files);
  const json = Buffer.from(JSON.stringify({ schema: 'liferaft.content-manifest/1', id: 'example',
    title: { en: 'Example' }, version: '1.0.0', visibility: 'private', compatibility: { products: ['mini'] },
    index: files[0].path, files }));
  const head = Buffer.alloc(16);
  head.write('LRPACK01');
  head.writeUInt32LE(json.length, 8);
  head.writeUInt32LE(signature, 12);
  return new Blob([head, json, Buffer.alloc(signature), ...parts]);
}

function chooser(subtle) {
  const nodes = { 'upload-message': {} }, reads = [];
  const ctx = vm.createContext({
    owner: { pauseGeneration: 0, state: { content: { incoming: null, packages: [] } } },
    crypto: { subtle }, TextDecoder, t: key => key, pick: title => title.en, formatBytes: String,
    el(tag, attrs) { if (attrs.id) nodes[attrs.id] = attrs; return attrs; },
    byId: id => nodes[id], say(node, text) { node.textContent = text; },
    FileReader: class {
      async readAsArrayBuffer(blob) { reads.push(blob.size); this.result = await blob.arrayBuffer(); this.onload(); }
    }
  });
  vm.runInContext(code, ctx);
  ctx.incomingParts();
  return { ctx, nodes, reads, async choose(file) {
    const input = nodes['upload-file'];
    input.files = [file];
    input.on.change();
    assert.equal(nodes['upload-send'].disabled, true);
    for (let i = 0; i < 100 && !ctx.toSend && !nodes['upload-message'].textContent; i++)
      await new Promise(r => setTimeout(r, 2));
    return ctx.toSend?.file;
  } };
}
test('same-length changes in either entry prevent Send, corrected selection works', async () => {
  const ui = chooser(crypto.webcrypto.subtle);
  for (const i of [0, 1]) {
    const bad = sample(18, parts => { parts[i][0] ^= 1; });
    assert.equal(await ui.choose(bad), undefined);
    assert.equal(ui.nodes['upload-send'].disabled, true);
    assert.equal(ui.nodes['upload-message'].textContent, 'upload.not_pack');
    const good = sample(18, undefined, 64);
    assert.equal(await ui.choose(good), good);
    assert.equal(ui.nodes['upload-send'].disabled, false);
  }
});
test('missing digest and digest failure cannot enable Send', async () => {
  const missing = sample(18, (_, files) => { delete files[1].sha256; });
  assert.equal(await chooser().choose(missing), undefined);
  assert.equal(await chooser({ digest: async () => { throw Error('fixture'); } }).choose(sample()), undefined);
});
test('large and non-WebCrypto inputs retain existing firmware path without payload reads', async () => {
  for (const [ui, file] of [[chooser(), sample()], [chooser(crypto.webcrypto.subtle), sample(2097153)]]) {
    assert.equal(await ui.choose(file), file);
    assert.equal(ui.reads.length, 2);
  }
});
test('late digest cannot resurrect a selection after leaving', async () => {
  let finish, started;
  const ready = new Promise(r => { started = r; });
  const ui = chooser({ digest(...args) { if (finish) return crypto.webcrypto.subtle.digest(...args); started(); return new Promise(r => { finish = () => r(crypto.webcrypto.subtle.digest(...args)); }); } });
  const pending = ui.choose(sample());
  await Promise.race([ready, pending]);
  ui.ctx.owner.pauseGeneration++;
  if (finish) finish();
  await pending;
  assert.equal(ui.ctx.toSend, null);
  assert.equal(ui.nodes['upload-send'].disabled, true);
});

for (const [language, expected] of [
  ['en', 'This phone did not verify the files. The Mini checks them before activating the package.'],
  ['es', 'Este teléfono no verificó los archivos. La Mini los comprueba antes de activar el paquete.']
]) {
  test('Send describes skipped checks on HTTP and over the limit in ' + language, async () => {
    const words = require('../src/locales/admin.' + language + '.json');
    for (const [subtle, file] of [[undefined, sample()], [crypto.webcrypto.subtle, sample(2097153)]]) {
      const ui = chooser(subtle);
      ui.ctx.t = key => words[key] || key;
      assert.equal(await ui.choose(file), file);
      for (let view = 0; view < 2; view++) {
        if (view) ui.ctx.incomingParts();
        const status = ui.nodes['upload-chosen'], send = ui.nodes['upload-send'];
        assert.equal(status.role, 'status');
        assert.equal(send['aria-describedby'], status.id);
        assert.equal(send.disabled, false);
        assert.ok(status.textContent.includes(expected), status.textContent);
      }
      assert.equal(await ui.choose(sample(18, (_, files) => { delete files[0].sha256; })), undefined);
      assert.equal(ui.nodes['upload-chosen'].textContent, '');
      assert.equal(ui.nodes['upload-send'].disabled, true);
    }
  });
}
test('a new checked file clears the skipped-check notice and a mismatch stays blocked', async () => {
  const ui = chooser(crypto.webcrypto.subtle);
  await ui.choose(sample(2097153));
  assert.match(ui.nodes['upload-chosen'].textContent, /upload\.unchecked/);
  const good = sample();
  assert.equal(await ui.choose(good), good);
  assert.doesNotMatch(ui.nodes['upload-chosen'].textContent, /upload\.unchecked/);
  await ui.choose(sample(18, parts => { parts[1][0] ^= 1; }));
  assert.equal(ui.nodes['upload-send'].disabled, true);
  assert.equal(ui.nodes['upload-chosen'].textContent, '');
  assert.equal(ui.nodes['upload-message'].textContent, 'upload.not_pack');
});

test('a local check that finishes after reopening Content updates the visible Send button', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const ui = chooser({ async digest(...args) {
    await gate;
    return crypto.webcrypto.subtle.digest(...args);
  } });
  ui.nodes.incoming = {};
  ui.ctx.clear = node => node;
  ui.ctx.add = () => {};
  const file = sample();
  const first = ui.nodes['upload-send'];
  const pending = ui.choose(file);
  ui.ctx.fillIncoming();
  assert.notEqual(ui.nodes['upload-send'], first);
  assert.equal(ui.nodes['upload-send'].disabled, true);
  release();
  assert.equal(await pending, file);
  assert.equal(ui.nodes['upload-send'].disabled, false);
  assert.match(ui.nodes['upload-chosen'].textContent, /Example 1\.0\.0/);
  assert.equal(ui.ctx.sending, null);
});

test('a newer selection on the reopened panel supersedes the old file check', async () => {
  const ui = chooser();
  const old = ui.choose(sample());
  ui.ctx.incomingParts();
  const next = sample(25);
  assert.equal(await ui.choose(next), next);
  await old;
  assert.equal(ui.ctx.toSend.file, next);
  assert.equal(ui.nodes['upload-send'].disabled, false);
  assert.equal(ui.ctx.sending, null);
});
