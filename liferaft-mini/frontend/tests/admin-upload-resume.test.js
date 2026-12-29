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
  const owner = { state: { content } };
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
  const owner = { state: { content } };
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
    send: (method, name) => {
      requests.push([method, name]);
      return new Promise((resolve, reject) => pending.push({ resolve, reject }));
    }
  });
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
    fire(ms) { const timer = timers.find(one => one.ms === ms); assert.ok(timer); timer.fn(); } };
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
