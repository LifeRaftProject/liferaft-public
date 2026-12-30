'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

for (const language of ['en', 'es']) {
  const labels = require('../src/locales/admin.' + language + '.json');
  for (const plan of [true, false]) {
    const script = plan ? 'admin-plan.js' : 'admin-board.js';
    test(script + ' requests a private copy without claiming storage (' + language + ')', async () => {
      const records = {
        supplies: { supplies: [{ name: 'Rope', have: 20, unit: 'm', use: 0 }] },
        notes: { notes: [{ time: null, text: 'Test shelf' }], older: null },
        messages: { messages: [{ id: 1, text: 'Test board' }], older: null }
      };
      const copies = [], statuses = [];
      const context = {
        PANELS: {}, owner: { token: 'synthetic', copyGeneration: 0 },
        byId: id => id, t: key => labels[key] || key, formatNumber: String,
        send: async (method, key) => { assert.equal(method, 'GET'); return records[key]; },
        press: (_, promise) => promise, quietly: assert.fail,
        // The browser accepts the request but never confirms a completed file.
        saveFile: (...args) => { copies.push(args); },
        say: (_, text) => statuses.push(text)
      };
      vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/js', script), 'utf8'), context);
      if (plan) context.savePlanCopy();
      else context.exportBoard();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(copies.length, 1);
      const [name, body] = copies[0];
      if (plan) {
        assert.equal(name, 'life-raft-mini-supplies-and-notes.txt');
        assert.match(body, /Rope: 2 m/);
        assert.match(body, /Test shelf/);
      } else {
        assert.equal(name, 'life-raft-mini-messages.json');
        assert.deepEqual(JSON.parse(body), { messages: records.messages.messages });
      }
      assert.equal(statuses.length, 1);
      assert.match(statuses[0], language === 'en' ? /Download requested.*Check.*downloads.*private/i :
        /Se solicitó la descarga.*Compruebe.*descargas.*privad/i);
      assert.doesNotMatch(statuses[0], /\b(saved|guardad[oa])\b/i);
    });
  }
}

for (const plan of [true, false]) {
  const script = plan ? 'admin-plan.js' : 'admin-board.js';
  const placeId = plan ? 'note-message' : 'board-message';
  function fixture(lang) {
    const labels = require('../src/locales/admin.' + lang + '.json');
    const statuses = [], requests = [], clicks = [], signedOut = [], cleanup = [];
    let resolve, reject, place = {};
    const delayed = new Promise((ok, fail) => { resolve = ok; reject = fail; });
    const ui = vm.createContext({ window: {}, Blob, document: { addEventListener() {}, body: { appendChild() {} } } });
    for (const file of ['base.js', 'admin-views.js', script, 'admin-main.js']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), ui);
    }
    Object.assign(ui, {
      t: key => labels[key] || key, explain: problem => problem.code,
      byId: id => id === placeId ? place : null,
      say: (_, text, kind) => statuses.push([text, kind]),
      clearTimeout() {},
      call(method, url) {
        requests.push([method, url]);
        if (url.endsWith('/notes-before/2')) return Promise.resolve({ notes: [], older: null });
        if (method === 'DELETE' || url.endsWith('/state')) return new Promise(() => {});
        return url.endsWith('/supplies') ? Promise.resolve({ supplies: [] }) : delayed;
      },
      URL: { createObjectURL: () => 'blob:fictional', revokeObjectURL() { cleanup.push("revoke"); } },
      setTimeout: fn => fn(),
      el: () => ({ click() { clicks.push(1); throw Error('fictional private detail'); }, remove() { cleanup.push("remove"); } })
    });
    ui.owner.token = 'synthetic';
    ui.stopSending = ui.showOutside = () => {};
    ui.showSignIn = text => signedOut.push(text);
    if (plan) ui.savePlanCopy();
    else ui.exportBoard();
    return { ui, cleanup, labels, statuses, requests, clicks, signedOut, reject, redraw() { place = {}; },
      finish(older = null) { resolve({ notes: [], messages: [], older }); } };
  }
  for (const lang of ['en', 'es']) {
    test(script + ' shows a private warning after a delayed click exception (' + lang + ')', async () => {
      const h = fixture(lang);
      assert.deepEqual(h.statuses, [[h.labels.working, 'busy']]);
      h.finish();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(h.clicks.length, 1);
      assert.deepEqual(h.cleanup, ['revoke', 'remove']);
      assert.deepEqual(h.statuses.slice(1), [[h.labels['backup.download_failed'], 'bad']]);
      assert.deepEqual(h.requests, (plan ? ['supplies', 'notes'] : ['messages']).map(key => ['GET', '/api/v1/admin/' + key]));
    });
  }
  if (plan) {
    for (const change of ['current', 'panel', 'sign-out', 'new token', 'same-token login']) {
      test('supplies copy reads older notes only for its original session and panel / ' + change, async () => {
        const h = fixture('en');
        if (change === 'panel') h.redraw();
        if (change === 'sign-out') h.ui.signOut();
        if (change === 'new token') h.ui.owner.token = 'replacement';
        if (change === 'same-token login') h.ui.signedIn({ token: h.ui.owner.token, idle_seconds: 900 });
        h.finish(2);
        await new Promise(resolve => setImmediate(resolve));
        const older = h.requests.filter(([, url]) => url.includes('/notes-before/'));
        assert.deepEqual(older, change === 'current' ? [['GET', '/api/v1/admin/notes-before/2']] : []);
        assert.equal(h.clicks.length, change === 'current' ? 1 : 0);
      });
    }
  }
  test(script + ' skips a stale copy after the panel is replaced', async () => {
    const h = fixture('en');
    h.redraw();
    h.finish();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.clicks.length, 0);
    assert.equal(h.statuses.length, 1);
  });
  for (const change of ['pending sign-out', 'new token', 'same-token login', 'signed out', 'goodbye']) {
    test(script + ' ignores late copy on unchanged panel after ' + change, async () => {
      const h = fixture('en');
      const ui = h.ui;
      if (change === 'pending sign-out') {
        ui.signOut();
        if (plan) ui.savePlanCopy();
        else ui.exportBoard();
      }
      if (change === 'new token') ui.owner.token = 'replacement';
      if (change === 'same-token login') ui.signedIn({ token: ui.owner.token, idle_seconds: 900 });
      if (change === 'signed out') ui.signedOut();
      if (change === 'goodbye') ui.goodbye({ action: 'guest_mode' }, 'fixture', []);
      h.finish();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(h.clicks.length, 0);
      assert.equal(h.statuses.length, 1);
      if (change === 'pending sign-out') assert.deepEqual(h.requests.at(-1), ['DELETE', '/api/v1/admin/session']);
    });
  }
  test(script + ' preserves a rejected owner request and session handling', async () => {
    const h = fixture('en');
    h.reject({ code: 'not_signed_in' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.signedOut.length, 1);
    assert.deepEqual(h.statuses.slice(1), [['not_signed_in', 'bad']]);
    assert.equal(h.clicks.length, 0);
  });
}
