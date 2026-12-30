'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

for (const language of ['en', 'es']) {
  const labels = Object.assign({}, ...['common', 'owner', 'admin'].map(name => require('../src/locales/' + name + '.' + language)));
  const en = language === 'en';

  test(language + ' / warn before interrupting guests and distinguish owner access methods', () => {
    const hint = labels['admin.owner_wifi'];
    assert.match(hint, en ? /Check that you have the right Mini/ : /Compruebe que sea la Mini correcta/);
    assert.match(hint, en ? /ask guests to save their work/i : /pida a los visitantes que guarden su trabajo/i);
    assert.match(hint, en ? /save.*work.*disconnects guests/i : /guarden.*trabajo.*desconecta a los visitantes/i);
    assert.match(hint, en ? /button.*10 seconds.*installer.*USB/i : /botón.*10 segundos.*instalador.*USB/i);
    assert.match(labels['power.maintenance.hint'], en ? /save.*work/i : /guarden.*trabajo/i);
  });

  test(language + ' / preview and sign-out guidance keep the guest switch behind confirmation', async () => {
    const requests = [], document = {};
    const state = {
      board: {}, safety: {}, device: {}, hotspot: {}, power: {}, region: {}, announcements: [],
      status: { power: { battery_percent: { value: null } }, storage: {}, time: { unix: null } },
      content: { packages: [] }, owner_network: { closes_in_seconds: 900 }
    };
    const ui = vm.createContext({
      document, window: {}, checkProblem: null, owner: { state }, CONFIG: { pages: { guest: 'index.html' } },
      TEXT: { en: labels, [language]: labels },
      send: async (method, path) => { requests.push([method, path]); return { action: 'guest_mode' }; },
      goodbye: result => { ui.ended = result.action; }
    });
    for (const file of ['base', 'owner-shared', 'admin-views']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file + '.js'), 'utf8'), ui);
    }
    ui.language = language;
    const walk = nodes => nodes.flatMap(n => n ? [n, ...walk(n.children)] : []);
    ui.el = (tag, attrs, children) => ({
      tag, ...attrs, children: [].concat(children || []), isConnected: true,
      focus() { document.activeElement = this; },
      setAttribute(key, value) { this[key] = value; },
      querySelector(selector) { return walk(this.children).find(n => selector === '[data-testid="' + n['data-testid'] + '"]'); }
    });
    ui.add = (node, children) => node.children.push(...[].concat(children));
    ui.clear = node => { node.children = []; return node; };
    const panel = ui.PANELS.overview();
    const find = key => walk(panel).find(n => n.id === key || n['data-testid'] === key);
    const preview = walk(panel).find(n => n.tag === 'a' && n.href === 'index.html');
    assert.match(preview.text, en ? /preview/i : /vista previa/i);
    const hint = walk(panel).find(n => n.text?.includes(ui.formatMinutes(15)));
    assert.match(hint.text, en ? /signing out.*does not start guest Wi-Fi/i : /cerrar sesión no activa el Wi-Fi para visitantes/i);
    assert.ok(hint.text.includes(find('start-guests').text));
    const start = find('start-guests');
    start.focus();
    start.on.click();
    assert.equal(document.activeElement, find('confirm-no'));
    find('confirm-no').on.click();
    assert.equal(document.activeElement, start);
    assert.deepEqual(requests, []);
    start.on.click();
    find('confirm-yes').on.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(requests, [['POST', 'guest-mode']]);
    assert.equal(ui.ended, 'guest_mode');
  });
}
