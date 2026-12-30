'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

for (const language of ['en', 'es']) {
  test(language + ' / offline directory and dated report never establish current shelter status', () => {
    const labels = { ...require('../src/locales/common.' + language), ...require('../src/locales/guest.' + language) };
    const ui = vm.createContext({ window: {}, document: {}, TEXT: { en: labels, [language]: labels } });
    for (const name of ['base', 'guest-data', 'guest-views']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', name + '.js'), 'utf8'), ui);
    }
    ui.language = language;
    ui.el = (tag, attrs, children) => ({ tag, ...attrs, children: [].concat(children || []) });
    const walk = nodes => nodes.flatMap(n => n && n.tag ? [n, ...walk(n.children)] : []);
    const entry = { id: 'fixture', version: '1.0.0', title: { en: 'Juniper' } };
    const directory = { id: 'directory', version: entry.version, section: 'shelter', kind: 'document',
      title: { en: 'Directory' }, languages: ['en'], source: { name: 'Fixture' }, license: 'CC0',
      verified: '2024-01-05', files: { any: { path: 'directory.txt', size: 80 } } };
    const report = { ...directory, id: 'report', kind: 'download', section: 'downloads',
      title: { en: 'Report' }, source: { name: 'Fixture', date: '2024-01-03' }, expires: '2024-01-06',
      files: { any: { path: 'report.pdf', size: 100 } } };
    ui.known.catalog = { content: { storage: 'ok' }, packages: [entry], announcements: [], time: { unix: null } };
    ui.known.guides[language] = { guides: [] };
    ui.known.packages[ui.packageKey(entry)] = { items: [directory, report] };
    ui.known.state = 'live';
    ui.currentTime = () => Date.UTC(2024, 0, 6, 23, 59) / 1000;
    const view = id => ui.itemView('fixture/' + id);
    for (const item of [directory, report]) {
      const nodes = walk(view(item.id).parts);
      const warning = nodes.findIndex(n => n.text === labels['item.offline_reference'] && n.tag === 'p');
      assert.ok(warning >= 0 && warning < nodes.findIndex(n => n['data-package-file']));
      assert.match(nodes[warning].text, language === 'en' ? /shelter.*open/ : /refugio.*abierto/);
      assert.equal(nodes.some(n => n.text === labels['item.expires']), item === report);
      for (const [key, day] of [['item.dated', item.source.date], ['item.verified', item.verified], ['item.expires', item.expires]]) {
        const terms = nodes.filter(n => n.tag === 'dt' && n.text === labels[key]);
        assert.equal(terms.length, day ? 1 : 0, key);
        if (!day) continue;
        const value = nodes[nodes.indexOf(terms[0]) + 1];
        assert.equal(value?.tag, 'dd', key);
        assert.equal(value.text, ui.formatDay(day), key);
      }
    }
    assert.ok(walk(view('report').parts).some(n => n.text === ui.formatDay(report.source.date)));
    ui.currentTime = () => Date.UTC(2024, 0, 7) / 1000;
    const expired = view('report');
    assert.equal(expired.title, labels['item.expired']);
    assert.match(expired.parts[0].text, language === 'en' ? /Mini or phone clock/ : /reloj de la Mini o del teléfono/);
    assert.ok(walk(expired.parts).some(n => n.text.includes(ui.formatDay(report.expires))));
    assert.ok(!walk(expired.parts).some(n => n.href));
    assert.equal(ui.search('report').length, 0);
    assert.equal(view('directory').itemState, 'ready');
    assert.equal(view('absent').title, labels['missing.title']);
    report.expires = '2023-02-31';
    assert.equal(view('report').title, labels['missing.title']);
    report.expires = '2024-01-06';
    ui.known.state = 'saved';
    assert.equal(view('report').itemState, 'unavailable');
  });
}
