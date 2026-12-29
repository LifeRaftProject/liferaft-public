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
        PANELS: {},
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
