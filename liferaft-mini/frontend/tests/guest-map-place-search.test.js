'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const town = require('../demo/fixtures').packages().find(one => one.manifest.id === 'example-town');

function openCatalog() {
  const guest = vm.createContext({
    document: {}, window: {}, language: 'en', media: () => ({}), t: key => key, pick: text => text && text.en || ''
  });
  for (const file of ['guest-data.js', 'guest-views.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), guest);
  }
  const { id, version, index, title } = town.manifest;
  const entry = { id, version, index, title, signed: false };
  const { items } = JSON.parse(town.files[index].body);
  guest.known.state = 'live';
  guest.known.catalog = { content: { storage: 'ok' }, packages: [entry], time: { unix: null }, announcements: [] };
  guest.known.guides.en = { guides: [] };
  guest.known.packages[guest.packageKey(entry)] = { items, problem: null };
  return { guest, item: items.find(one => one.kind === 'map') };
}

test('Guest search finds a published map by its displayed place names', () => {
  const { guest } = openCatalog();
  for (const query of ['Clinic', 'Water point', 'Hall']) {
    const view = guest.searchPresentation(query);
    assert.equal(view.status, null);
    assert.equal(view.hits.length, 1, query);
    assert.equal(view.hits[0].href, '#item=example-town/town-map');
  }
});

test('A coverage label is searchable even without a list of places', () => {
  const { guest, item } = openCatalog();
  item.map.area = { en: 'Juniper Basin' };
  delete item.map.places;
  assert.equal(guest.searchPresentation('Juniper').hits[0]?.href, '#item=example-town/town-map');
});

test('Map place searches respect expiration and withdrawal', () => {
  const { guest, item } = openCatalog();
  item.expires = '2000-01-01';
  assert.equal(guest.searchPresentation('Clinic').hits.length, 0);
  delete item.expires;
  guest.known.catalog.packages = [];
  assert.equal(guest.searchPresentation('Clinic').hits.length, 0);
});

for (const language of ['en', 'es']) {
  test(language + ' / equally titled maps show their declared areas before opening', () => {
    const { guest, item } = openCatalog();
    const entry = guest.known.catalog.packages[0];
    const other = structuredClone(item);
    guest.known.catalog.region = { country: null, emergency_number: null };
    const areas = [{ en: 'Juniper Basin', es: 'Cuenca Enebro' }, { en: 'Amber Ridge', es: 'Sierra Ámbar' }];
    item.map.area = areas[0];
    other.id = 'other-map';
    other.map.area = areas[1];
    guest.known.packages[guest.packageKey(entry)].items = [item, other];
    const labels = require('../src/locales/guest.' + language);
    Object.assign(guest, {
      language, pick: value => value?.[language] || value?.en || '',
      pickLanguage: value => value?.[language] ? language : 'en',
      t: key => labels[key] || key, t2: key => key, icon: () => null, formatBytes: String,
      el: (tag, attrs, children) => ({ tag, ...attrs, children: [].concat(children || []) })
    });
    const walk = nodes => nodes.flatMap(n => n ? [n, ...walk(n.children)] : []);
    const links = nodes => walk(nodes).filter(n => n.href?.startsWith('#item='));
    const text = link => walk([link]).map(n => n.text).filter(Boolean).join(' ');
    const query = language === 'en' ? 'Clinic' : 'Clínica';
    for (const parts of [guest.mapsView().parts, guest.searchView(query).parts]) {
      const cards = links(parts);
      assert.equal(cards.length, 2);
      for (const [i, map] of [item, other].entries()) {
        const card = cards.find(n => n.href === '#item=' + entry.id + '/' + map.id);
        assert.ok(text(card).includes(areas[i][language]), text(card));
        assert.ok(!text(card).includes(areas[1 - i][language]));
        assert.ok(text(card).includes(guest.pick(entry.title)));
      }
    }
    delete item.map;
    assert.ok(!text(links(guest.mapsView().parts)[0]).includes(areas[0][language]));
  });
}
