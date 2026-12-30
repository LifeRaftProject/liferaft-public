'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

for (const language of ['en', 'es']) {
  test(language + ' / package summary counts map items by kind and keeps the map names separate', () => {
    const labels = require('../src/locales/admin.' + language + '.json');
    const ui = vm.createContext({ window: {}, document: {}, TEXT: { [language]: labels }, PANELS: {},
      owner: { state: {} } });
    for (const file of ['base.js', 'admin-content.js']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), ui);
    }
    ui.language = language;
    ui.el = (tag, attrs) => attrs;
    const pack = { manifest_sha256: 'a'.repeat(64), state: 'private', publisher: 'Fixture', created: '2026-01-01' };
    function lines(list) {
      ui.packageLists[pack.manifest_sha256] = list;
      return ui.packageDetails(pack).map(part => part.text);
    }
    const item = (kind, title) => ({ kind, section: 'maps', title: { en: title }, languages: ['en'], license: 'Fixture' });
    const north = item('map', 'Juniper'), south = item('map', 'Willow');
    const mixed = lines({ items: [item('article', 'Key'), north] });
    assert.ok(mixed.includes(language === 'en' ? 'Contains: 1 article, 1 map' : 'Contiene: 1 artículo, 1 mapa'), mixed.join(' / '));
    const maps = lines({ items: [north, south] });
    assert.ok(maps.includes(language === 'en' ? 'Contains: 2 maps' : 'Contiene: 2 mapas'));
    assert.ok(maps.includes(language === 'en' ? 'Maps: Juniper, Willow' : 'Mapas: Juniper, Willow'));
    const unknown = lines({ problem: true });
    assert.ok(unknown.includes(labels['content.no_list']));
    assert.ok(!unknown.some(line => /^(Contains|Contiene):/.test(line)));
  });
}
