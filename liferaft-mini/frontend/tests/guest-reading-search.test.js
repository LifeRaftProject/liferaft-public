'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

// Published metadata only. No book payloads, browser, storage or network.
for (const language of ['en', 'es']) {
  test(language + ' / guest search identifies the collection and selected reading format before opening', () => {
    const labels = { ...require('../src/locales/common.' + language), ...require('../src/locales/guest.' + language) };
    const ui = vm.createContext({ document: {}, window: {}, TEXT: { en: labels, [language]: labels } });
    for (const file of ['base', 'guest-data', 'guest-views']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file + '.js'), 'utf8'), ui);
    }
    ui.language = language;
    ui.el = (tag, attrs, children) => ({ tag, ...attrs, children: [].concat(children || []) });
    const walk = nodes => nodes.flatMap(n => n && typeof n === 'object' ? [n, ...walk(n.children)] : []);
    const entry = { id: 'fictional-shelf', version: '1.0.0', title: { en: 'Juniper Books', es: 'Libros del Álamo' } };
    const file = path => ({ path, size: 200, sha256: '0'.repeat(64) });
    const book = { id: 'river', version: entry.version, kind: 'download', section: 'reference',
      title: { en: 'River', es: 'Río' }, languages: ['en', 'es'], license: 'CC0', verified: '2020-01-01',
      source: { name: 'Fixture Press' }, files: { en: file('fictionalchapter.epub'), es: file('fictionalchapter.pdf') } };
    const plain = { ...book, id: 'plain', kind: 'document', files: { any: file('river.txt') } };
    ui.known.state = 'live';
    ui.known.catalog = { content: { storage: 'ok' }, packages: [entry], announcements: [], time: { unix: null } };
    ui.known.guides[language] = { guides: [] };
    ui.known.packages[ui.packageKey(entry)] = { items: [book, plain] };
    const collection = language === 'en' ? 'juniper' : 'alamo';
    const ext = language === 'en' ? 'epub' : 'pdf';
    const query = collection + ' ' + ext;
    assert.equal(ui.search(collection).length, 2);
    assert.equal(ui.search(language === 'en' ? 'pdf' : 'epub').length, 0);
    assert.equal(ui.search('fictionalchapter').length, 0);
    const nodes = walk(ui.searchView(query).parts);
    const links = nodes.filter(n => n.tag === 'a');
    assert.equal(links.length, 1);
    assert.equal(links[0].href, '#item=fictional-shelf/river');
    assert.ok(nodes.some(n => n.tag === 'small' && n.text === ext.toUpperCase() + ' · ' + entry.title[language]));
    const detail = walk(ui.itemView(links[0].href.slice(6)).parts);
    assert.ok(detail.some(n => n.download === book.files[language].path && n.href === 'content/' + entry.id + '/' + n.download));
    assert.equal(ui.search('TXT')[0].href, '#item=fictional-shelf/plain');
    book.expires = '2000-01-01';
    assert.equal(ui.search(ext).length, 0);
    ui.known.catalog.packages = [];
    assert.equal(ui.search(collection).length, 0);
  });
}
