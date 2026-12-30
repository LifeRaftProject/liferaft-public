'use strict';
// Exact upload controller and reviewed message helpers, with synthetic files,
// transport, timers and DOM boundaries. No browser/device/network/credentials.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '../src/js', name), 'utf8');
const source = read('admin-upload.js');
function between(text, start, end) {
  const a = text.indexOf(start), b = text.indexOf(end, a);
  assert.ok(a >= 0 && b > a, 'exact message helper boundaries');
  return text.slice(a, b);
}
const messageHelpers = between(read('owner-shared.js'), 'function say(', '\n\nfunction byteLength') + '\n' +
  between(read('admin-views.js'), 'function press(', '\n\nvar PANELS');

const SIZE = 1000, PIECE = 524288;
const partial = (received, total = SIZE) => ({ state: 'partial', id: 'example-package', version: '1.0.0', title: { en: 'Example package' }, received, total, files: 1, checked_files: 0 });
const checking = () => ({ ...partial(SIZE), state: 'checking' });
const installed = { id: 'example-package', version: '1.0.0', title: { en: 'Example package' }, state: 'private' };
const settle = () => new Promise(resolve => setImmediate(resolve));

function node(tag, attrs = {}, children = []) {
  return { tag, ...(tag === 'button' || tag === 'input' ? { disabled: false } : {}), ...attrs, children: Array.isArray(children) ? children : [children],
    textContent: attrs.text || '', setAttribute(name, value) { this[name] = value; } };
}
function find(nodes, id) {
  for (const n of nodes || []) {
    if (!n || typeof n !== 'object') continue;
    if (n.id === id) return n;
    const found = find(n.children, id); if (found) return found;
  }
  return null;
}
function fixture(initial, refreshed, options = {}) {
  const requests = [], pieces = [], timers = [];
  const content = { incoming: initial, packages: [] };
  const owner = { state: { content }, token: 'fixture', pauseGeneration: 0 };
  const message = node('p', { id: 'upload-message', hidden: true });
  let fills = 0, rendered = [], finishScan = null, failScan = Boolean(options.scanFails);
  const context = vm.createContext({
    owner, t: key => key, byId: id => id === 'upload-message' ? message : id === 'incoming' ? {} : null,
    clear: el => { el.textContent = ''; return el; },
    quietly: () => {}, explain: error => error.kind || 'problem',
    pick: title => title.en, formatBytes: String, formatNumber: String, el: node,
    fillPackages: () => {}, watchChecks: () => {},
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); },
    send: (method, name) => {
      requests.push([method, name]);
      if (method === 'GET' && name === 'state') {
        content.incoming = refreshed;
        if (options.refreshedPackages) content.packages = options.refreshedPackages;
        return Promise.resolve(owner.state);
      }
      if (method === 'POST' && name === 'packages/scan') {
        if (failScan) return Promise.reject({ kind: 'offline' });
        const result = () => { content.incoming = options.scanOutcome || null; return owner.state; };
        if (options.deferScan) return new Promise(resolve => { finishScan = () => resolve(result()); });
        return Promise.resolve(result());
      }
      if (method === 'DELETE' && name === 'incoming') { content.incoming = null; return Promise.resolve(owner.state); }
      throw new Error('Unexpected synthetic request: ' + method + ' ' + name);
    }
  });
  vm.runInContext(messageHelpers, context, { filename: 'reviewed-message-helpers.js' });
  vm.runInContext(source, context, { filename: 'admin-upload.js' });
  context.fillIncoming = () => { fills += 1; rendered = context.incomingParts(); };
  context.sendPiece = (offset, blob) => {
    let resolve, reject;
    const done = new Promise((ok, no) => { resolve = ok; reject = no; });
    pieces.push({ offset, size: blob.size, resolve, reject });
    return { done, stop: () => reject({ kind: 'stopped' }) };
  };
  const pack = {
    manifest: { id: 'example-package', version: '1.0.0', title: { en: 'Example package' } },
    file: { size: options.size || SIZE, slice: (from, to) => ({ size: to - from }) }
  };
  context.toSend = pack;
  context.fillIncoming();
  return {
    context, pack, requests, pieces, timers, content, message,
    pieceRanges: () => pieces.map(({ offset, size }) => [offset, size]),
    fills: () => fills, find: id => find(rendered, id), redraw: () => context.fillIncoming(),
    allowScan() { failScan = false; },
    finishScan() { assert.ok(finishScan); finishScan(); },
    async loseReply() { pieces.at(-1).reject({ kind: 'offline' }); await settle(); },
    async retry() {
      const retry = timers.find(timer => timer.ms === 2000);
      assert.ok(retry, 'the interrupted piece schedules the first retry');
      retry.fn(); await settle();
    }
  };
}

function reconciled(f) {
  assert.equal(f.context.sending, null);
  assert.equal(f.context.toSend, f.pack, 'preserve the picked file');
  assert.equal(f.context.arriving, null, 'never invent upload completion from ambiguous state');
  assert.equal(f.find('upload-added'), null);
  assert.ok(f.find('upload-reconcile'), 'show the neutral reconciliation status');
  assert.ok(f.find('upload-reconcile-scan'), 'offer explicit card recheck, not automatic resend');
}

test('lost final reply: complete partial scans without an empty piece, clears busy and retains selection', async () => {
  const f = fixture(partial(400), partial(SIZE));
  f.context.startUpload();
  await f.loseReply(); await f.retry();
  assert.deepEqual(f.pieceRanges(), [[400, 600]], 'a confirmed complete partial must not send an empty piece');
  assert.deepEqual(f.requests, [['GET', 'state'], ['POST', 'packages/scan']]);
  assert.equal(f.message.textContent, '', 'actual press Working must clear after a resolved scan');
  assert.equal(f.message.hidden, true);
  reconciled(f);
});

test('an acknowledged piece for a different stage keeps the selected file', async () => {
  for (const now of [{ ...checking(), version: '2.0.0' }, { ...checking(), state: 'damaged' }]) {
    const f = fixture(partial(400), null);
    f.context.startUpload();
    f.content.incoming = now;
    f.pieces[0].resolve(); await settle();
    assert.equal(f.context.toSend, f.pack);
    assert.equal(f.context.arriving, null);
    assert.deepEqual(f.requests, []);
  }
});

test('publish invitation follows only the matching version and an available Publish action', async () => {
  for (const change of [{ version: '0.9.0' }, { signature: 'invalid' },
    ...['checking', 'damaged', 'private_only', 'incompatible', 'public'].map(state => ({ state }))]) {
    const f = fixture(partial(400), null);
    f.context.startUpload();
    f.content.incoming = checking();
    f.pieces[0].resolve(); await settle();
    f.content.incoming = null;
    f.content.packages = [{ ...installed, ...change }];
    f.redraw();
    assert.equal(f.find('upload-added'), null, JSON.stringify(change));
    assert.deepEqual(f.requests, []);
  }
});

test('publication status refresh clears only the old invitation, leaving another selection intact', async () => {
  const f = fixture(partial(400), null);
  f.context.startUpload();
  f.content.incoming = null;
  f.content.packages = [{ ...installed, state: 'changed', manifest_sha256: 'a'.repeat(64) }];
  f.pieces[0].resolve(); await settle();
  const notice = f.find('upload-added');
  assert.ok(notice);
  const next = f.context.toSend = { manifest: { id: 'other' } };
  const nodes = { 'upload-added': notice, 'package-list': {}, 'storage-summary': {} };
  let removed = false;
  notice.remove = () => { removed = true; };
  Object.assign(f.context, { byId: id => nodes[id], add() {}, packageRows: () => [], storageSummary: () => [], readLists() {} });
  vm.runInContext(between(contentSource, 'function fillPackages()', 'function packageRows()'), f.context);
  f.context.fillPackages();
  assert.equal(removed, false);
  f.content.packages[0].state = 'checking';
  f.context.fillPackages();
  assert.equal(removed, true);
  assert.equal(f.context.arriving, null);
  assert.equal(f.context.toSend, next);
  assert.deepEqual(f.requests, []);
});

for (const language of ['en', 'es']) {
  test('same ID and version with a different manifest is only a listing match in ' + language, async () => {
    const f = fixture(partial(400), null);
    const words = require('../src/locales/admin.' + language + '.json');
    f.context.t = (key, args) => key === 'upload.added' ? words[key].replace('{title}', args?.title) : key;
    f.pack.manifest.title.en = 'Selected fixture';
    f.content.packages = [{ ...installed, title: { en: 'Earlier fixture' }, manifest_sha256: 'a'.repeat(64) }];
    f.context.startUpload();
    f.content.incoming = null;
    f.pieces[0].resolve(); await settle();
    const notice = f.find('upload-added');
    assert.ok(notice);
    assert.doesNotMatch(notice.textContent, /Selected fixture|Earlier fixture/);
    assert.match(notice.textContent, language === 'en' ? /same ID and version.*Review/ : /mismo ID y la misma versión.*Revise/);
    assert.equal(notice.class, 'message');
    assert.equal(f.content.packages[0].state, 'private');
    assert.deepEqual(f.requests, []);
  });
}

test('manual complete partial still scans, and its resolved Working indicator clears', async () => {
  const f = fixture(partial(SIZE), partial(SIZE));
  f.context.startUpload(); await settle();
  assert.deepEqual(f.pieceRanges(), []);
  assert.deepEqual(f.requests, [['POST', 'packages/scan']]);
  assert.equal(f.message.textContent, '');
  assert.equal(f.message.hidden, true);
  reconciled(f);
});

test('ordinary interrupted partial resumes from refreshed received byte count', async () => {
  const f = fixture(partial(400), partial(600));
  f.context.startUpload(); await f.loseReply(); await f.retry();
  assert.deepEqual(f.pieceRanges(), [[400, 600], [600, 400]]);
  assert.deepEqual(f.requests, [['GET', 'state']]);
  f.content.incoming = null; f.content.packages = [installed]; f.pieces.at(-1).resolve(); await settle();
  assert.equal(f.context.sending, null);
  assert.equal(f.context.toSend, null);
  assert.equal(f.context.arriving.id, 'example-package');
  assert.ok(f.find('upload-added'));
});

test('pausing before a delayed retry prevents the old transfer retry', async () => {
  const f = fixture(partial(400), partial(600));
  f.context.startUpload(); await f.loseReply(); f.context.pauseUpload(); await f.retry();
  assert.deepEqual(f.pieceRanges(), [[400, 600]]);
  assert.deepEqual(f.requests, []);
  assert.equal(f.context.sending, null);
  assert.equal(f.context.toSend, f.pack);
});

test('failed scan after final reply loss retains picked file, error and explicit recheck', async () => {
  const f = fixture(partial(400), partial(SIZE), { scanFails: true });
  f.context.startUpload(); await f.loseReply(); await f.retry();
  assert.deepEqual(f.pieceRanges(), [[400, 600]]);
  assert.deepEqual(f.requests, [['GET', 'state'], ['POST', 'packages/scan']]);
  assert.equal(f.message.textContent, 'offline');
  assert.equal(f.message.role, 'alert');
  reconciled(f);
  f.allowScan(); f.find('upload-reconcile-scan').on.click(); await settle();
  assert.deepEqual(f.requests, [['GET', 'state'], ['POST', 'packages/scan'], ['POST', 'packages/scan']]);
  assert.equal(f.message.textContent, '');
  reconciled(f);
});

test('lost final reply while matching inspection is pending: never re-upload, show check progress', async () => {
  const f = fixture(partial(400), checking());
  f.context.startUpload(); await f.loseReply(); await f.retry();
  assert.deepEqual(f.pieceRanges(), [[400, 600]], 'no zero-offset restart while checking');
  assert.deepEqual(f.requests, [['GET', 'state']]);
  assert.equal(f.context.sending, null);
  assert.equal(f.context.toSend, f.pack);
  assert.equal(f.context.arriving, null);
  assert.ok(f.find('upload-checking'));
  assert.equal(f.find('upload-send'), null);
  f.context.startUpload(); // stale click must not submit while checking
  assert.deepEqual(f.pieceRanges(), [[400, 600]]);
  f.content.incoming = null; f.content.packages = [installed]; f.redraw();
  reconciled(f);
});

test('lost final reply with settled/unknown incoming does not infer success or auto-restart', async () => {
  const f = fixture(partial(400), null, { refreshedPackages: [installed] });
  f.context.startUpload(); await f.loseReply(); await f.retry();
  assert.deepEqual(f.pieceRanges(), [[400, 600]], 'settled state is not permission to resend');
  assert.deepEqual(f.requests, [['GET', 'state']]);
  reconciled(f);
  f.redraw(); reconciled(f); // remains on ordinary panel redraw
  f.find('upload-reconcile-scan').on.click(); await settle();
  assert.deepEqual(f.requests, [['GET', 'state'], ['POST', 'packages/scan']]);
  reconciled(f);
  f.find('upload-send').on.click(); // explicit owner choice, not automatic
  assert.deepEqual(f.pieceRanges(), [[400, 600], [0, SIZE]]);
  assert.equal(f.find('upload-reconcile'), null);
});

test('unrelated partial or damaged incoming is not replaced automatically while recovering', async () => {
  for (const now of [{ ...partial(700), id: 'other-package' }, { ...partial(SIZE), state: 'damaged' }]) {
    const f = fixture(partial(400), now);
    f.context.startUpload(); await f.loseReply(); await f.retry();
    assert.deepEqual(f.pieceRanges(), [[400, 600]]);
    assert.deepEqual(f.requests, [['GET', 'state']]);
    assert.equal(f.content.incoming, now);
    reconciled(f);
  }
});

test('non-final interruption with no partial record keeps ordinary restart-from-zero behavior', async () => {
  const size = 1200000;
  const f = fixture(partial(1000, size), null, { size });
  f.context.startUpload(); await f.loseReply(); await f.retry();
  assert.deepEqual(f.pieceRanges(), [[1000, PIECE], [0, PIECE]]);
  assert.deepEqual(f.requests, [['GET', 'state']]);
  assert.equal(f.context.toSend, f.pack);
});

test('one scan at a time: no repeat scan or send while working, then controls return', async () => {
  const f = fixture(partial(SIZE), partial(SIZE), { deferScan: true });
  f.context.startUpload();
  assert.equal(f.message.textContent, 'working');
  assert.equal(f.find('upload-send').disabled, true);
  assert.equal(f.find('upload-reconcile-scan').disabled, true);
  f.context.startUpload();
  f.find('upload-reconcile-scan').on.click();
  assert.deepEqual(f.requests, [['POST', 'packages/scan']]);
  assert.deepEqual(f.pieceRanges(), []);
  f.finishScan(); await settle();
  assert.equal(f.message.hidden, true);
  reconciled(f);
  assert.equal(f.find('upload-send').disabled, false);
  assert.equal(f.find('upload-reconcile-scan').disabled, false);
});

test('acknowledged final piece still reported complete partial uses scan, not invented completion', async () => {
  const f = fixture(partial(400), partial(SIZE));
  f.context.startUpload();
  f.content.incoming = partial(SIZE);
  f.pieces.at(-1).resolve(); await settle();
  assert.deepEqual(f.pieceRanges(), [[400, 600]]);
  assert.deepEqual(f.requests, [['POST', 'packages/scan']]);
  assert.equal(f.message.hidden, true);
  reconciled(f);
});

test('neutral reconciliation message is present in both existing locales', () => {
  const readLocale = lang => JSON.parse(fs.readFileSync(path.join(__dirname, '../src/locales/admin.' + lang + '.json'), 'utf8'));
  assert.equal(readLocale('en')['upload.reconcile'], 'The Mini has not confirmed this file was added. Check the package list before sending it again.');
  assert.equal(readLocale('es')['upload.reconcile'], 'La Mini no ha confirmado que se haya añadido este archivo. Revise la lista de paquetes antes de volver a enviarlo.');
});

/* Real Content panel builder plus the exact upload controller/message helpers.
   Only DOM rendering boundaries and synthetic send outcomes are represented. */
const contentSource = read('admin-content.js');
const panelSource = between(contentSource, 'function showCheckProblem(', 'PANELS.content = function () {') +
  contentSource.slice(contentSource.indexOf('PANELS.content = function () {')) + '\n' +
  between(read('admin-main.js'), 'var checkProblem =', '\n\nfunction resetCheckRead(');
function panelFixture(received = SIZE) {
  const content = { incoming: partial(received), packages: [], core_version: 'synthetic', core_verified: null };
  const owner = { state: { content }, token: 'fixture', pauseGeneration: 0 };
  const requests = [], pending = [], pieces = [], timers = [];
  let visible = [];
  const context = vm.createContext({
    owner, PANELS: {}, packageLists: {}, t: key => key, el: node,
    card: (_title, parts) => node('section', {}, parts), facts: () => node('dl'),
    storageSummary: () => [], packageRows: () => [], formatDay: String, readLists: () => {},
    formatBytes: String, formatNumber: String, pick: title => title.en,
    clear: el => { el.textContent = ''; el.children = []; return el; },
    add: (el, children) => { el.children = children; return el; },
    explain: error => error.kind || 'problem', setTimeout: (fn, ms) => { timers.push({ fn, ms }); },
    byId: id => find(visible, id), fillPackages: () => {}, watchChecks: () => {},
    call: (method, url, options) => {
      assert.equal(options.answer, 'admin-state.json');
      assert.equal(options.headers['X-Life-Raft-Token'], 'fixture');
      assert.ok(url.startsWith('/api/v1/admin/'));
      requests.push([method, url.slice('/api/v1/admin/'.length)]);
      return new Promise((resolve, reject) => pending.push({ resolve: (state = owner.state) => resolve(state), reject }));
    }
  });
  vm.runInContext(between(read('admin-main.js'), 'function send(', 'function begin()'), context);
  vm.runInContext(messageHelpers, context, { filename: 'reviewed-message-helpers.js' });
  vm.runInContext(source, context, { filename: 'admin-upload.js' });
  vm.runInContext(panelSource, context, { filename: 'reviewed-content-panel.js' });
  context.sendPiece = (offset, blob) => {
    let resolve, reject;
    const done = new Promise((ok, no) => { resolve = ok; reject = no; });
    pieces.push({ offset, size: blob.size, resolve, reject });
    return { done, stop: () => reject({ kind: 'stopped' }) };
  };
  context.toSend = { manifest: { id: 'example-package', version: '1.0.0', title: { en: 'Example package' } },
    file: { size: SIZE, slice: (a, b) => ({ size: b - a }) } };
  const redraw = () => { visible = context.PANELS.content(); };
  redraw();
  return { context, content, requests, pending, pieces, redraw, find: id => find(visible, id),
    fire(ms) { const i = timers.findIndex(one => one.ms === ms); assert.ok(i >= 0); timers.splice(i, 1)[0].fn(); } };
}

test('integrated panel: existing card recheck is disabled and guarded during upload scan', () => {
  const f = panelFixture();
  const staleLower = f.find('scan');
  f.find('upload-send').on.click();
  assert.deepEqual(f.requests, [['POST', 'packages/scan']]);
  assert.ok(f.find('upload-reconcile-scan').disabled);
  const lowerDisabled = f.find('scan').disabled;
  staleLower.on.click(); // even a stale event cannot send another scan
  assert.deepEqual(f.requests, [['POST', 'packages/scan']], 'one scan across both controls');
  assert.equal(lowerDisabled, true);
});

test('integrated panel: upload reconciliation is disabled and guarded during existing card scan', () => {
  const f = panelFixture();
  const staleSend = f.find('upload-send');
  f.find('scan').on.click();
  assert.deepEqual(f.requests, [['POST', 'packages/scan']]);
  const lowerDisabled = f.find('scan').disabled, uploadDisabled = f.find('upload-send').disabled;
  staleSend.on.click();
  assert.deepEqual(f.requests, [['POST', 'packages/scan']], 'one scan across both controls');
  assert.equal(lowerDisabled, true);
  assert.equal(uploadDisabled, true);
});

test('integrated panel: upload scan failure remains visible after current panel redraw', async () => {
  const f = panelFixture();
  f.find('upload-send').on.click();
  const old = f.find('upload-message');
  assert.equal(old.textContent, 'working');
  f.redraw();
  const current = f.find('upload-message');
  assert.notEqual(current, old);
  const pendingText = current.textContent, lowerDisabled = f.find('scan').disabled;
  f.pending[0].reject({ kind: 'offline' }); await settle();
  assert.equal(current.textContent, 'offline', 'actual error belongs to current panel');
  assert.equal(pendingText, 'working', 'pending scan status restored to current panel');
  assert.equal(lowerDisabled, true);
  assert.equal(current.role, 'alert');
  assert.equal(f.find('upload-reconcile').textContent, 'upload.reconcile');
  assert.equal(f.find('upload-reconcile-scan').disabled, false);
  assert.equal(f.find('scan').disabled, false);
  f.redraw();
  assert.equal(f.find('upload-message').textContent, 'offline', 'failure survives further redraw');
  assert.equal(f.find('upload-message').role, 'alert');
});

test('integrated panel: existing card scan failure remains visible after current panel redraw', async () => {
  const f = panelFixture();
  f.find('scan').on.click();
  const old = f.find('content-message');
  assert.equal(old.textContent, 'working');
  f.redraw();
  const current = f.find('content-message');
  assert.notEqual(current, old);
  const pendingText = current.textContent, uploadDisabled = f.find('upload-send').disabled;
  f.pending[0].reject({ kind: 'offline' }); await settle();
  assert.equal(current.textContent, 'offline', 'actual error belongs to current panel');
  assert.equal(pendingText, 'working');
  assert.equal(uploadDisabled, true);
  assert.equal(current.role, 'alert');
  assert.equal(f.find('scan').disabled, false);
  assert.equal(f.find('upload-send').disabled, false);
  f.redraw();
  assert.equal(f.find('content-message').textContent, 'offline');
  assert.equal(f.find('content-message').role, 'alert');
});

test('integrated panel: successful upload recheck clears busy, existing card scan keeps truthful Done', async () => {
  const f = panelFixture();
  f.find('upload-send').on.click();
  f.redraw();
  f.content.incoming = null; f.pending[0].resolve(); await settle();
  assert.equal(f.find('upload-message').hidden, true);
  assert.equal(f.find('upload-reconcile').textContent, 'upload.reconcile');
  assert.equal(f.find('upload-added'), null, 'card scan is not upload completion');
  const lowerEnabled = f.find('scan').disabled === false;
  f.find('scan').on.click();
  f.redraw();
  f.pending[1].resolve(); await settle();
  assert.equal(f.find('content-message').textContent, 'content.scanned');
  assert.equal(f.find('content-message').role, 'status');
  assert.equal(lowerEnabled, true);
  assert.equal(f.find('upload-added'), null);
  assert.equal(f.find('upload-send').disabled, false);
});

test('integrated panel: no lower scan during active transfer; normal completion restores card scan', async () => {
  const f = panelFixture(400);
  const staleLower = f.find('scan');
  f.find('upload-send').on.click();
  assert.deepEqual(f.pieces.map(piece => [piece.offset, piece.size]), [[400, 600]]);
  const lowerDisabled = f.find('scan').disabled;
  staleLower.on.click();
  assert.deepEqual(f.requests, [], 'do not interleave card scan with an active upload');
  assert.equal(lowerDisabled, true);
  f.content.incoming = null; f.content.packages = [installed]; f.pieces[0].resolve(); await settle();
  assert.ok(f.find('upload-added'), 'normal acknowledged completion remains');
  assert.equal(f.find('scan').disabled, false);
  f.find('scan').on.click();
  assert.deepEqual(f.requests, [['POST', 'packages/scan']]);
});

test('integrated panel: pause keeps ordinary state confirmation and restores explicit card scan', async () => {
  const f = panelFixture(400);
  f.find('upload-send').on.click();
  f.find('upload-pause').on.click();
  await settle();
  f.fire(500);
  assert.deepEqual(f.requests, [['GET', 'state']]);
  f.content.incoming = partial(450); f.pending[0].resolve(); await settle();
  assert.equal(f.context.sending, null);
  assert.ok(f.context.toSend, 'picked file stays after pause');
  assert.equal(f.find('scan').disabled, false);
  f.find('scan').on.click();
  assert.deepEqual(f.requests, [['GET', 'state'], ['POST', 'packages/scan']]);
});

for (const state of ['none', 'error']) {
  test('interrupted non-final upload stops before resending when storage is ' + state, async () => {
    const size = 1200000;
    const f = fixture(partial(1000, size), state === 'none' ? null : partial(1500, size), { size, scanOutcome: partial(1700, size) });
    f.context.startUpload();
    await f.loseReply();
    f.context.owner.state.status = { storage: { state, total_bytes: null, free_bytes: null } };
    await f.retry();
    assert.deepEqual(f.requests, [['GET', 'state']]);
    assert.deepEqual(f.pieceRanges(), [[1000, PIECE]]);
    reconciled(f);
    assert.equal(f.message.role, 'alert');
    assert.equal(f.message.textContent, 'storage.' + state);
    f.context.owner.state.status.storage.state = 'ok';
    f.find('upload-reconcile-scan').on.click();
    await settle();
    assert.deepEqual(f.requests, [['GET', 'state'], ['POST', 'packages/scan']]);
    assert.equal(f.pieces.length, 1);
    f.find('upload-send').on.click();
    assert.deepEqual(f.pieceRanges(), [[1000, PIECE], [1700, PIECE]]);
  });

  test('pause with ' + state + ' storage reports the card problem and keeps the file', async () => {
    const f = panelFixture(400);
    f.find('upload-send').on.click();
    f.find('upload-pause').on.click();
    f.fire(500);
    f.content.incoming = null;
    f.context.owner.state.status = { storage: { state, total_bytes: null, free_bytes: null } };
    f.pending[0].resolve(); await settle();
    assert.equal(f.find('upload-message').textContent, 'storage.' + state);
    assert.equal(f.find('upload-message').role, 'alert');
    assert.ok(f.context.toSend);
    assert.equal(f.find('scan').disabled, false);
    assert.deepEqual(f.requests, [['GET', 'state']]);
  });
}

test('pause confirms retention only for the matching partial upload', async () => {
  for (const incoming of [null, checking(), { ...partial(400), state: 'damaged' }, { ...partial(400), id: 'other' }, partial(450)]) {
    const f = panelFixture(400);
    f.find('upload-send').on.click();
    f.find('upload-pause').on.click();
    f.fire(500);
    f.content.incoming = incoming;
    f.pending[0].resolve(); await settle();
    const retained = incoming?.state === 'partial' && incoming.id === 'example-package';
    assert.equal(f.find('upload-message').textContent === 'upload.paused', retained);
    if (!retained) assert.ok(f.find('upload-checking') || f.find('upload-reconcile'));
    assert.ok(f.context.toSend);
    assert.deepEqual(f.requests, [['GET', 'state']]);
  }
});

test('offline pause confirmation keeps the selection and never claims retention', async () => {
  const f = panelFixture(400);
  f.find('upload-send').on.click();
  f.find('upload-pause').on.click();
  f.fire(500);
  f.pending[0].reject({ kind: 'offline' }); await settle();
  assert.equal(f.find('upload-message').role, 'alert');
  assert.equal(f.find('upload-message').textContent, 'offline');
  assert.ok(f.context.toSend);
  assert.equal(f.pieces.length, 1);
  assert.deepEqual(f.requests, [['GET', 'state']]);
});

test('a cleared selection cancels the delayed pause confirmation', async () => {
  const f = panelFixture(400);
  f.find('upload-send').on.click();
  f.find('upload-pause').on.click();
  f.context.stopSending();
  f.fire(500); await settle();
  assert.deepEqual(f.requests, []);
  assert.equal(f.context.toSend, null);
});

test('a second Pause while waiting for state leaves one confirmation in flight', async () => {
  const f = panelFixture(400);
  f.find('upload-send').on.click();
  f.find('upload-pause').on.click();
  f.fire(500);
  f.find('upload-pause').on.click();
  f.content.incoming = partial(450);
  f.pending[0].resolve(); await settle();
  assert.deepEqual(f.requests, [['GET', 'state']]);
  assert.equal(f.find('upload-message').textContent, 'upload.paused');
});

for (const late of ['success', 'offline', 'not_signed_in']) {
  test('reordered pause reads for the same selection ignore older ' + late, async () => {
    const f = panelFixture(400);
    let checks = 0, signouts = 0;
    f.context.watchChecks = () => { checks++; };
    f.context.signedOut = () => { signouts++; };
    const selected = f.context.toSend;
    for (let i = 0; i < 2; i++) {
      f.redraw();
      f.find('upload-send').on.click();
      f.find('upload-pause').on.click();
      f.fire(500);
    }
    const current = { content: { incoming: null, packages: [] }, status: { storage: { state: 'error' } } };
    f.pending[1].resolve(current); await settle();
    assert.equal(f.find('upload-message').textContent, 'storage.error');
    if (late === 'success') f.pending[0].resolve({ content: { incoming: partial(550), packages: [] } });
    else f.pending[0].reject({ kind: 'offline', code: late });
    await settle();
    assert.equal(f.context.owner.state, current);
    assert.equal(f.context.toSend, selected);
    assert.equal(f.find('upload-message').textContent, 'storage.error');
    assert.equal(checks, 1);
    assert.equal(signouts, 0);
    assert.deepEqual(f.requests, [['GET', 'state'], ['GET', 'state']]);
  });
}

test('older pause cannot install a response while the newer pause is pending', async () => {
  const f = panelFixture(400);
  const before = f.context.owner.state;
  for (let i = 0; i < 2; i++) {
    f.redraw();
    f.find('upload-send').on.click();
    f.find('upload-pause').on.click();
    f.fire(500);
  }
  f.pending[0].resolve({ content: { incoming: partial(410), packages: [] } }); await settle();
  assert.equal(f.context.owner.state, before);
  const newer = { content: { incoming: partial(600), packages: [] } };
  f.pending[1].resolve(newer); await settle();
  assert.equal(f.context.owner.state, newer);
  assert.equal(f.find('upload-message').textContent, 'upload.paused');
});

for (const change of ['owner state', 'token', 'sign out', 'stop']) {
  test('pause ignores a late confirmation after a change to ' + change, async () => {
    const f = panelFixture(400);
    const ui = f.context;
    f.find('upload-send').on.click();
    f.find('upload-pause').on.click();
    f.fire(500);
    if (change === 'owner state') ui.owner.state = { content: { packages: [], incoming: partial(500) } };
    if (change === 'token') ui.owner.token = 'new fixture';
    if (change === 'stop') ui.stopSending();
    if (change === 'sign out') {
      vm.runInContext(between(read('admin-main.js'), 'function signOut(', '/* The connection ends'), ui);
      ui.resetCheckRead = () => {};
      ui.send = () => new Promise(() => {});
      ui.signOut();
    }
    const current = ui.owner.state;
    ui.watchChecks = () => assert.fail('obsolete pause cannot restart polling');
    f.pending[0].resolve({ content: { incoming: partial(410), packages: [] } }); await settle();
    assert.equal(ui.owner.state, current);
    assert.equal(f.find('upload-message').textContent, '');
  });
}

test('a current expired session is still handled on pause', async () => {
  const f = panelFixture(400);
  let ended;
  f.context.signedOut = text => { ended = text; };
  f.find('upload-send').on.click();
  f.find('upload-pause').on.click();
  f.fire(500);
  f.pending[0].reject({ kind: 'refused', code: 'not_signed_in' }); await settle();
  assert.equal(ended, 'session.ended');
});

for (const language of ['en', 'es']) {
  test('pause reports the refreshed offset in ' + language, async () => {
    const f = panelFixture(400);
    const words = require('../src/locales/admin.' + language + '.json');
    f.context.t = (key, args) => key === 'upload.paused' ? words[key].replace('{bytes}', args.bytes) : key;
    f.find('upload-send').on.click();
    f.find('upload-pause').on.click();
    f.fire(500);
    f.pending[0].resolve({ content: { incoming: partial(537), packages: [] } }); await settle();
    assert.match(f.find('upload-message').textContent, /537 bytes/);
  });
}

for (const outcome of ['ok', 'none', 'refused']) {
  test('explicit discard affects only the staged upload: ' + outcome, async () => {
    const f = panelFixture(400);
    const ui = f.context, selected = ui.toSend;
    const published = { ...installed, state: 'public' };
    f.content.packages = [published];
    f.redraw();
    assert.deepEqual(f.requests, []);
    f.find('upload-discard').on.click();
    assert.equal(f.find('upload-message').textContent, 'working');
    assert.equal(ui.arrivedOf(selected), 400);
    if (outcome === 'refused') {
      f.pending[0].reject({ kind: 'refused', code: 'storage' });
    } else {
      f.pending[0].resolve({
        status: { storage: { state: outcome } },
        content: { incoming: null, packages: outcome === 'ok' ? [published] : [] }
      });
    }
    await settle();
    assert.deepEqual(f.requests, [['DELETE', 'incoming']]);
    assert.equal(f.pieces.length, 0);
    assert.equal(ui.toSend, selected);
    assert.equal(published.state, 'public');
    if (outcome === 'refused') {
      assert.equal(f.find('upload-message').role, 'alert');
      assert.equal(ui.arrivedOf(selected), 400);
      assert.ok(f.find('upload-discard'));
    } else {
      assert.equal(ui.arrivedOf(selected), 0);
      assert.equal(f.find('upload-discard'), null);
      // An absent card cannot prove physical removal of the staged bytes.
      assert.equal(f.find('upload-message').textContent, '');
      if (outcome === 'ok') assert.equal(ui.owner.state.content.packages[0], published);
    }
  });
}

for (const action of ['scan', 'upload-discard']) {
  for (const late of ['success', 'not_signed_in']) {
    test(action + ' supersedes an outstanding pause before ' + late, async () => {
      const f = panelFixture(400);
      const ui = f.context, before = ui.owner.state, selected = ui.toSend;
      let checks = 0, signouts = 0;
      ui.watchChecks = () => { checks++; };
      ui.signedOut = () => { signouts++; };
      f.find('upload-send').on.click();
      f.find('upload-pause').on.click();
      f.fire(500);
      f.redraw();
      f.find(action).on.click();
      const place = action === 'scan' ? 'content-message' : 'upload-message';
      assert.equal(f.find(place).textContent, 'working');
      if (late === 'success') f.pending[0].resolve({ content: { incoming: partial(430), packages: [] } });
      else f.pending[0].reject({ kind: 'refused', code: late });
      await settle();
      assert.equal(ui.owner.state, before);
      assert.equal(ui.toSend, selected);
      assert.equal(checks, 0);
      assert.equal(signouts, 0);
      assert.equal(f.find(place).textContent, 'working');
      const latest = { content: { incoming: null, packages: [] } };
      f.pending[1].resolve(latest); await settle();
      assert.equal(ui.owner.state, latest);
      assert.equal(checks, 1);
      assert.equal(f.find(place).textContent, action === 'scan' ? 'content.scanned' : '');
      assert.deepEqual(f.requests, [['GET', 'state'], action === 'scan' ? ['POST', 'packages/scan'] : ['DELETE', 'incoming']]);
    });
  }
}

for (const valid of [true, false]) {
  test('choosing another file retires the previous private listing notice before ' + (valid ? 'acceptance' : 'rejection'), async () => {
    const f = fixture(null, null);
    f.context.startUpload();
    f.content.incoming = checking();
    f.pieces[0].resolve(); await settle();
    assert.ok(f.find('upload-checking'));
    assert.equal(f.find('upload-added'), null);
    f.content.incoming = null;
    f.content.packages = [{ ...installed }];
    f.redraw();
    const notice = f.find('upload-added');
    assert.ok(notice);
    let visible = true;
    notice.remove = () => { visible = false; };
    const lookup = f.context.byId;
    f.context.byId = id => id === 'upload-added' && visible ? notice : lookup(id);
    f.context.readPack = () => valid
      ? Promise.resolve({ ...f.pack.manifest, id: 'other-package', title: { en: 'Other package' } })
      : Promise.reject('Invalid fixture');
    const input = f.find('upload-file');
    input.files = [{ size: SIZE }];
    input.on.change();
    assert.equal(visible, false, 'old listing notice must disappear immediately');
    await settle();
    assert.equal(f.find('upload-send').disabled, !valid);
    if (valid) assert.match(f.find('upload-chosen').textContent, /Other package/);
    else assert.equal(f.message.textContent, 'Invalid fixture');
    f.redraw();
    assert.equal(f.find('upload-added'), null);
    assert.deepEqual(f.content.packages, [installed]);
    assert.equal(f.pieces.length, 1);
    assert.deepEqual(f.requests, []);
  });
}

// Model focus leaving the document subtree when clear() removes its controls.
function keyboardPanel(received) {
  const f = panelFixture(received), ui = f.context, panel = f.find('incoming');
  const doc = { activeElement: null };
  panel.ownerDocument = doc;
  panel.contains = target => !!target && !!target.id && find(panel.children, target.id) === target;
  const clear = ui.clear;
  ui.clear = el => {
    if (el === panel && panel.contains(doc.activeElement)) doc.activeElement = null;
    return clear(el);
  };
  ui.el = (...args) => {
    const el = node(...args);
    el.getAttribute = key => el[key];
    el.focus = () => {
      assert.ok(panel.contains(el), 'focus only after insertion');
      assert.ok(!el.disabled && (['button', 'input'].includes(el.tag) || el.tabindex === '-1'));
      doc.activeElement = el;
    };
    return el;
  };
  ui.fillIncoming();
  return { ...f, doc, activate(id) { const el = f.find(id); el.focus(); el.on.click(); } };
}

test('keyboard: send, pause and resume follow the retained selection and report progress', async () => {
  const f = keyboardPanel(400), pack = f.context.toSend;
  f.activate('upload-send');
  assert.equal(f.doc.activeElement, f.find('upload-pause'));
  f.activate('upload-pause');
  f.fire(500);
  f.content.incoming = partial(450);
  f.pending[0].resolve(); await settle();
  assert.equal(f.context.toSend, pack);
  assert.equal(f.doc.activeElement, f.find('upload-send'));
  assert.equal(f.doc.activeElement.textContent, 'upload.go_on');
  assert.equal(f.find('upload-message').textContent, 'upload.paused');
  assert.equal(f.find('upload-message').role, 'status');
  assert.equal(f.pieces.length, 1);
  f.activate('upload-send');
  assert.deepEqual(f.pieces.map(piece => piece.offset), [400, 450]);
  f.content.incoming = checking();
  f.pieces[1].resolve(); await settle();
  assert.equal(f.doc.activeElement, f.find('upload-checking'));
  f.content.incoming = null;
  f.content.packages = [installed];
  f.context.fillIncoming();
  assert.equal(f.doc.activeElement, f.find('upload-added'));
  assert.deepEqual(f.requests, [['GET', 'state']]);
});

test('keyboard: failed scan returns to explicit retry and never steals focus after moving on', async () => {
  const f = keyboardPanel(SIZE), pack = f.context.toSend;
  f.activate('upload-send');
  assert.equal(f.doc.activeElement, f.find('upload-reconcile'));
  f.pending[0].reject({ kind: 'offline' }); await settle();
  assert.equal(f.find('upload-message').role, 'alert');
  assert.equal(f.find('upload-message').hidden, false);
  assert.equal(f.doc.activeElement, f.find('upload-reconcile-scan'));
  f.activate('upload-reconcile-scan');
  const other = node('input', { id: 'another-field', value: 'draft' });
  f.doc.activeElement = other;
  f.pending[1].reject({ kind: 'offline' }); await settle();
  assert.equal(f.doc.activeElement, other);
  assert.equal(f.context.toSend, pack);
  assert.deepEqual(f.requests, Array(2).fill(['POST', 'packages/scan']));
  assert.equal(f.pieces.length, 0);
});

test('keyboard: a refreshed chooser stays on the file control without starting an upload', () => {
  const f = keyboardPanel(400);
  f.find('upload-file').focus();
  f.context.fillIncoming();
  assert.equal(f.doc.activeElement, f.find('upload-file'));
  assert.equal(f.pieces.length, 0);
  assert.deepEqual(f.requests, []);
});

test('keyboard: a failed status read leaves the error visible and retry ready without a resend', async () => {
  const f = keyboardPanel(400), pack = f.context.toSend;
  f.activate('upload-send');
  f.pieces[0].reject({ kind: 'timeout' }); await settle();
  f.fire(2000);
  f.pending[0].reject({ kind: 'offline' }); await settle();
  assert.equal(f.context.toSend, pack);
  assert.equal(f.doc.activeElement, f.find('upload-send'));
  assert.equal(f.find('upload-message').textContent, 'offline');
  assert.equal(f.find('upload-message').role, 'alert');
  assert.equal(f.find('upload-message').hidden, false);
  assert.equal(f.pieces.length, 1);
  assert.deepEqual(f.requests, [['GET', 'state']]);
});

for (const language of ['en', 'es']) {
  test(language + ' / pause replaces a stale estimate with one polite check before any receipt', async () => {
    const f = keyboardPanel(400), pack = f.context.toSend;
    const labels = require('../src/locales/admin.' + language);
    f.context.t = (key, args) => (labels[key] || key).replace(/\{(\w+)\}/g, (_, name) => args[name]);
    f.context.t2 = () => '1 s';
    f.activate('upload-send');
    const progress = f.find('upload-progress'), bar = f.find('upload-bar');
    const hint = f.find('upload-hint');
    assert.equal(hint?.role, 'status');
    assert.equal(hint.textContent, labels['upload.keep_open']);
    assert.equal(progress.role, undefined);
    assert.equal(progress['aria-live'], undefined);
    assert.equal(bar['aria-describedby'], progress.id);
    let changes = 0, words = hint.textContent;
    Object.defineProperty(hint, 'textContent', { get() { return words; }, set(value) { changes++; words = value; } });
    for (let at = 410; at <= 600; at += 10) f.context.showProgress(at, at - 400);
    assert.equal(bar.value, 600);
    assert.equal(changes, 0);
    f.activate('upload-pause');
    assert.equal(f.doc.activeElement, f.find('upload-pause'));
    assert.equal(f.doc.activeElement['aria-disabled'], 'true');
    assert.equal(progress.hidden, true);
    assert.equal(bar.hidden, true);
    assert.match(hint.textContent, language === 'en' ? /checking how much the Mini received/i : /comprobando cuánto ha recibido la Mini/i);
    assert.equal(f.context.toSend, pack);
    assert.deepEqual(f.requests, []);
    f.fire(500);
    f.find('upload-pause').on.click();
    assert.equal(changes, 1);
    assert.deepEqual(f.requests, [['GET', 'state']]);
    f.pending[0].reject({ kind: 'offline' }); await settle();
    assert.equal(f.find('upload-hint'), null);
    assert.equal(f.find('upload-message').role, 'alert');
    assert.equal(f.find('upload-message').textContent, 'offline');
    assert.equal(f.doc.activeElement, f.find('upload-send'));
    assert.equal(f.context.toSend, pack);
    assert.equal(f.pieces.length, 1);
  });
}

for (const language of ['en', 'es']) {
  for (const retained of [true, false]) {
    test(language + ' / retry redraws the reported offset before new progress, retained=' + retained, async () => {
      const size = retained ? SIZE : PIECE + 800;
      const offset = retained ? 600 : 0;
      const f = fixture(partial(400, size), retained ? partial(offset, size) : null, { size });
      const ui = f.context, lookup = ui.byId;
      const labels = require('../src/locales/admin.' + language + '.json');
      ui.byId = id => f.find(id) || lookup(id);
      ui.t = (key, values) => (labels[key] || key).replace(/\{(\w+)\}/g, (_, k) => values[k]);
      ui.t2 = String;
      ui.startUpload();
      const pause = f.find('upload-pause');
      ui.showProgress(400 + f.pieces[0].size, f.pieces[0].size);
      await f.loseReply();
      await f.retry();
      assert.equal(f.pieces[1].offset, offset);
      assert.equal(f.find('upload-bar').value, offset);
      assert.equal(f.find('upload-progress').textContent, ui.uploadProgressText(offset, size, 0));
      assert.equal(f.find('upload-pause'), pause);
      assert.equal(ui.toSend, f.pack);
      assert.deepEqual(f.requests, [['GET', 'state']]);
      assert.equal(f.pieces.length, 2);
      assert.equal(ui.arriving, null);
    });
  }
}

for (const language of ['en', 'es']) {
  test(language + ' / lost reply hides the old estimate until the Mini reports its offset', async () => {
    const f = fixture(partial(400), partial(600));
    const ui = f.context, lookup = ui.byId;
    const labels = require('../src/locales/admin.' + language);
    ui.byId = id => f.find(id) || lookup(id);
    ui.t = (key, values) => (labels[key] || key).replace(/\{(\w+)\}/g, (_, k) => values[k]);
    ui.t2 = String;
    ui.startUpload();
    const pause = f.find('upload-pause');
    ui.showProgress(850, 450);
    assert.match(f.find('upload-progress').textContent, /850/);
    await f.loseReply();
    function waiting() {
      assert.equal(f.find('upload-progress').hidden, true);
      assert.equal(f.find('upload-bar').hidden, true);
      assert.equal(f.find('upload-hint').role, 'status');
      assert.equal(f.find('upload-hint').textContent, labels['upload.pausing']);
      assert.equal(f.find('upload-pause').disabled, false);
      assert.equal(f.pieces.length, 1);
    }
    waiting();
    assert.equal(f.find('upload-pause'), pause);
    assert.deepEqual(f.requests, []);
    f.redraw();
    waiting();
    const send = ui.send;
    let finish;
    ui.send = (...args) => new Promise(resolve => { finish = () => resolve(send(...args)); });
    await f.retry();
    waiting();
    finish();
    await settle();
    assert.deepEqual(f.requests, [['GET', 'state']]);
    assert.equal(f.find('upload-hint').textContent, labels['upload.keep_open']);
    assert.equal(f.find('upload-bar').hidden, false);
    assert.equal(f.find('upload-progress').hidden, false);
    assert.equal(f.find('upload-bar').value, 600);
    assert.equal(f.find('upload-progress').textContent, ui.uploadProgressText(600, SIZE, 0));
    assert.deepEqual(f.pieceRanges(), [[400, 600], [600, 400]]);
  });
}
