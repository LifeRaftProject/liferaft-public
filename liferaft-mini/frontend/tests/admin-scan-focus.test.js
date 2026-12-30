'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function panel() {
  const doc = { activeElement: null };
  const nodes = {};
  let resolve, reject, requests = 0;
  const response = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  function el(tag, attrs = {}) {
    let disabled = !!attrs.disabled;
    const node = {
      ...attrs, ownerDocument: doc, contains: () => false,
      get disabled() { return disabled; },
      set disabled(value) {
        disabled = value;
        if (value && doc.activeElement === node) doc.activeElement = null;
      },
      focus() {
        assert.ok(!disabled && !node.hidden);
        assert.ok(tag === 'button' || tag === 'input' || attrs.tabindex === '-1');
        doc.activeElement = node;
      }
    };
    if (attrs.id) nodes[attrs.id] = node;
    return node;
  }
  const ui = vm.createContext({
    owner: { pauseGeneration: 0, state: { device: { capabilities: { card: 'yes' } }, content: {} } },
    el, PANELS: {}, byId: id => nodes[id], setTimeout() {}, clear: n => n, add() {},
    t: key => key, formatDay: String, facts() {}, card() {}, checkBusy: false, checkProblem: null,
    say(n, text, kind) { n.hidden = !text; n.textContent = text; n.role = kind === 'bad' ? 'alert' : 'status'; },
    explain: e => e.kind,
    send(method, route) {
      assert.deepEqual([method, route], ['POST', 'packages/scan']);
      requests++;
      return response;
    }
  });
  for (const name of ['admin-content.js', 'admin-upload.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', name), 'utf8'), ui);
  }
  ui.storageSummary = ui.packageRows = () => [];
  ui.fillPackages = () => {};
  ui.PANELS.content();
  return { doc, nodes, resolve, reject, requests: () => requests };
}

for (const result of ['success', 'error', 'moved', 'replaced', 'unfocused']) {
  test('card recheck keyboard focus on ' + result, async () => {
    const f = panel();
    const scan = f.nodes.scan, notice = f.nodes['content-message'];
    const other = {};
    if (result === 'unfocused') f.doc.activeElement = other;
    else scan.focus();
    scan.on.click();
    assert.equal(scan.disabled, true);
    assert.equal(f.doc.activeElement, result === 'unfocused' ? other : notice);
    assert.equal(notice.textContent, 'working');
    scan.on.click();
    assert.equal(f.requests(), 1);
    if (result === 'replaced') { scan.disabled = false; f.nodes.scan = { disabled: false }; }
    if (result === 'moved') f.doc.activeElement = other;
    if (result === 'success') f.resolve();
    else f.reject({ kind: 'offline' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.nodes.scan.disabled, false);
    assert.equal(notice.textContent, result === 'success' ? 'content.scanned' : 'offline');
    const expected = result === 'replaced' ? notice : result === 'moved' || result === 'unfocused' ? other : scan;
    assert.equal(f.doc.activeElement, expected);
  });
}
