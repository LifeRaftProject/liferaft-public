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
    const original = book.files[language].path;
    book.files[language].path = original.replace(/\.[^.]+$/, language === 'en' ? '.EPUB' : '.PdF');
    assert.equal(ui.search(query)[0]?.href, '#item=fictional-shelf/river');
    const strict = { format: ext, collection: entry.id };
    assert.equal(ui.search(collection, strict)[0]?.href, links[0].href);
    assert.equal(ui.search('fictionalchapter').length, 0);
    plain.files.any.path = 'river.TxT';
    assert.equal(ui.search(collection, { ...strict, format: 'txt' })[0]?.href, '#item=fictional-shelf/plain');
    const mixed = walk(ui.itemView(links[0].href.slice(6)).parts);
    assert.ok(mixed.some(n => n.download === book.files[language].path && n.href === 'content/' + entry.id + '/' + n.download));
    book.files[language].path = original;
    book.expires = '2000-01-01';
    assert.equal(ui.search(ext).length, 0);
    ui.known.catalog.packages = [];
    assert.equal(ui.search(collection).length, 0);
    // A replacement shelf can restore the same title with a new edition and format.
    const next = { ...entry, version: '2.0.0' };
    const replacement = language === 'en' ? 'pdf' : 'epub';
    const newPath = 'replacement.' + replacement;
    const updated = { ...book, version: next.version, files: { [language]: file(newPath) } };
    delete updated.expires;
    ui.known.catalog.packages = [next];
    assert.equal(ui.search(ext).length, 0);
    ui.known.packages[ui.packageKey(next)] = { items: [updated] };
    assert.equal(ui.search(ext).length, 0);
    assert.equal(ui.search(replacement)[0]?.href, '#item=fictional-shelf/river');
    assert.equal(ui.search(collection, strict).length, 0);
    assert.equal(ui.search(collection, { ...strict, format: replacement })[0]?.href, links[0].href);
    const restored = walk(ui.itemView('fictional-shelf/river').parts);
    assert.ok(restored.some(n => n.href === 'content/' + next.id + '/' + newPath && n.download === newPath));
  });
}

for (const language of ['en', 'es']) {
  test(language + ' / explicit reading filters narrow before ranking and clear back to general search', () => {
    const { ui, walk, a, last, labels } = readingPage(language);
    const query = 'river';
    const links = () => Array.from(walk(parts).filter(n => n.href), n => n.href);
    const parts = ui.searchView(query).parts;
    ui.byId = id => walk(parts).find(n => n.id === id);
    assert.equal(links().length, 30);
    const format = ui.byId('reading-format'), collection = ui.byId('reading-collection');
    for (const field of [format, collection]) {
      assert.equal(field?.tag, 'select');
      assert.ok(walk(parts).some(n => n.tag === 'label' && n.for === field.id && n.text));
    }
    function choose(field, value) {
      assert.ok(field.children.some(option => option.value === value));
      field.focus(); field.value = value; field.on.change();
      assert.equal(ui.document.activeElement, field);
      assert.equal(ui.byId(field.id), field);
    }
    choose(format, 'pdf');
    assert.deepEqual(links(), [], 'PDF in keywords must not match an EPUB file');
    choose(format, '');
    choose(collection, 'south');
    assert.deepEqual(links(), ['#item=south/later']);
    choose(format, 'pdf');
    assert.deepEqual(links(), []);
    assert.ok(walk(parts).some(n => n.role === 'status' && n.text.includes(labels['reading.none'])));
    choose(format, 'epub');
    assert.deepEqual(links(), ['#item=south/later']);
    assert.match(ui.byId('reading-summary').textContent, /EPUB/);
    last.expires = '2000-01-01';
    ui.updateSearch(query);
    assert.deepEqual(links(), []);
    delete last.expires;
    ui.updateSearch(query);
    assert.deepEqual(links(), ['#item=south/later']);
    ui.known.catalog.packages = [a];
    ui.updateSearch(query);
    assert.deepEqual(links(), []);
    assert.equal(collection.value, 'south');
    assert.ok(collection.children.some(n => n.value === 'south' && n.text === labels['reading.unavailable']));
    ui.known.state = 'saved';
    ui.updateSearch(query);
    assert.ok(walk(parts).some(n => n['data-testid'] === 'search-retry'));
    assert.deepEqual(links(), []);
    ui.known.state = 'live';
    ui.byId('reading-clear').on.click();
    assert.equal(ui.document.activeElement, format);
    assert.equal(format.value, '');
    assert.equal(collection.value, '');
    assert.ok(links().includes('#guide=water'));
    assert.ok(ui.search('river pdf').some(n => n.href === '#guide=water'));
    assert.equal(ui.search('river absent', { format: 'txt' }).length, 0);
  });

  test(language + ' / a missing collection is distinct from a filter with no matches', () => {
    const { ui, walk, a, labels } = readingPage(language);
    const parts = ui.searchView('river').parts;
    ui.byId = id => walk(parts).find(n => n.id === id);
    const count = () => walk(parts).find(n => n['data-testid'] === 'search-count' && n.role === 'status').text;
    const collection = ui.byId('reading-collection'), format = ui.byId('reading-format');
    collection.value = 'south';
    format.value = 'pdf';
    format.on.change();
    assert.ok(count().includes(labels['reading.none']));
    const summary = ui.byId('reading-summary');
    ui.byId('reading-controls').open = false;
    summary.focus();
    ui.known.catalog.packages = [a];
    ui.updateSearch('river');
    assert.ok(count().includes(labels['reading.unavailable']));
    assert.ok(!count().includes(labels['reading.none']));
    assert.ok(count().includes(labels['reading.filters']) && count().includes(labels['reading.clear']));
    assert.equal(ui.document.activeElement, summary);
    assert.equal(collection.value, 'south');
    assert.equal(ui.byId('reading-controls').open, false);
    ui.known.state = 'saved';
    ui.updateSearch('river');
    assert.ok(count().includes(labels['reading.unavailable']));
    assert.ok(walk(parts).some(n => n['data-testid'] === 'search-retry'));
    ui.byId('reading-controls').open = true;
    ui.byId('reading-clear').on.click();
    assert.equal(ui.document.activeElement, format);
    assert.ok(!count().includes(labels['reading.unavailable']));
    assert.ok(walk(parts).some(n => n.href === '#guide=water'));
  });

  test(language + ' / search reports the visible limit and tracks matches beyond it', () => {
    const { ui, walk, a } = readingPage(language);
    const parts = ui.searchView('river').parts;
    ui.byId = id => walk(parts).find(n => n.id === id);
    const count = () => walk(parts).find(n => n['data-testid'] === 'search-count' && n.role === 'status').text;
    const limited = total => language === 'en' ? 'Showing 30 of ' + total + ' results.' : 'Se muestran 30 de ' + total + ' resultados.';
    assert.equal(count(), limited(33));
    ui.byId('reading-controls').open = true;
    const format = ui.byId('reading-format');
    format.focus();
    format.value = 'txt';
    format.on.change();
    assert.equal(count(), limited(31));
    const links = () => Array.from(walk(parts).filter(n => n.href), n => n.href);
    const first = links();
    assert.equal(first.length, 30);
    ui.known.packages[ui.packageKey(a)].items.pop();
    ui.updateSearch('river');
    assert.equal(count(), ui.t2('search.found', 30));
    assert.deepEqual(links(), first);
    assert.equal(ui.document.activeElement, format);
  });

  test(language + ' / a saved list cannot establish that there are no matches', () => {
    const { ui, walk } = readingPage(language);
    const query = 'zzzz';
    const parts = ui.searchView(query).parts;
    ui.byId = id => walk(parts).find(n => n.id === id);
    const count = () => walk(parts).find(n => n['data-testid'] === 'search-count').text;
    assert.equal(count(), ui.t('search.nothing', { query }));
    ui.known.state = 'saved';
    ui.updateSearch(query);
    assert.equal(count(), ui.t('search.partial.zero', { query }));
    assert.ok(walk(parts).some(n => n['data-testid'] === 'search-retry'));
  });
}

function readingPage(language) {
  const labels = { ...require('../src/locales/common.' + language), ...require('../src/locales/guest.' + language) };
  const ui = vm.createContext({ document: {}, window: {}, TEXT: { en: labels, [language]: labels } });
  for (const file of ['base', 'guest-data', 'guest-views']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file + '.js'), 'utf8'), ui);
  }
  ui.language = language;
  const walk = nodes => nodes.flatMap(n => n && typeof n === 'object' ? [n, ...walk(n.children)] : []);
  ui.el = (tag, attrs, children) => ({
    tag, ...attrs, children: [].concat(children || []), textContent: attrs?.text || '',
    getAttribute(key) { return this[key]; }, setAttribute(key, value) { this[key] = value; },
    contains(n) { return walk([this]).includes(n); }, focus() { ui.document.activeElement = this; }
  });
  ui.clear = n => { n.children = []; return n; };
  ui.add = (n, value) => n.children.push(...[].concat(value));
  const shelf = id => ({ id, version: '1.0.0', title: { en: 'Juniper Books' } });
  const a = shelf('north'), b = shelf('south');
  ui.known.state = 'live';
  ui.known.catalog = { content: { storage: 'ok' }, packages: [a, b], announcements: [], time: { unix: null } };
  ui.known.guides[language] = { guides: [{ id: 'water', title: 'River safety', section: 'water', blocks: [] }] };
  const book = (id, ext) => ({ id, kind: 'download', title: { en: 'River' }, files: { any: { path: id + '.' + ext } } });
  ui.known.packages[ui.packageKey(a)] = { items: Array.from({ length: 31 }, (_, i) => book('book-' + i, 'txt')) };
  const last = book('later', 'epub');
  last.keywords = ['pdf']; // A keyword is not proof of the selected file format.
  ui.known.packages[ui.packageKey(b)] = { items: [last] };
  return { ui, walk, a, last, labels };
}

for (const id of ['reading-format', 'reading-collection', 'reading-summary', 'reading-clear', 'search-input']) {
  test('last collection withdrawn while focused on ' + id, async () => {
    const { ui, walk, a } = readingPage('en');
    ui.known.catalog.packages = [a];
    const title = ui.el('h1', { id: 'page-title', tabindex: '-1' });
    const input = ui.el('input', { id: 'search-input', value: 'draft' });
    const parts = [title, input, ...ui.searchView('river').parts];
    ui.byId = key => walk(parts).find(n => n.id === key);
    const controls = ui.byId('reading-controls');
    assert.equal(controls.hidden, false);
    controls.open = true;
    const active = ui.byId(id);
    active.focus();
    let finish;
    Object.assign(ui, {
      clearTimeout() {}, setTimeout() {}, keep: { set() {} },
      call(method, path) {
        assert.equal(method, 'GET');
        assert.equal(path, ui.CATALOG);
        return new Promise(resolve => { finish = resolve; });
      }
    });
    ui.changeListeners.push(() => ui.updateSearch('river'));
    const pending = ui.refresh();
    assert.equal(ui.document.activeElement, active);
    finish({ ...ui.known.catalog, packages: [] });
    await pending;
    assert.equal(controls.hidden, true);
    assert.equal(ui.document.activeElement, active === input ? input : title);
    assert.equal(input.value, 'draft');
    assert.ok(walk(parts).some(n => n.href === '#guide=water'));
    assert.ok(!walk(parts).some(n => n.href?.startsWith('#item=')));
  });
}

for (const language of ['en', 'es']) {
  test(language + ' / search keeps guide retry distinct from catalog retry as offline files change', () => {
    const { ui, walk, a } = readingPage(language);
    const guides = ui.known.guides[language];
    ui.known.guides = {};
    ui.known.guidesProblem = { kind: 'offline' };
    ui.known.state = 'saved';
    const title = ui.el('h1', { id: 'page-title', tabindex: '-1' });
    const parts = [title, ...ui.searchView('river').parts];
    ui.byId = key => walk(parts).find(n => n.id === key);
    const matches = ui.byId('search-matches');
    matches.querySelectorAll = selector => {
      assert.equal(selector, 'a[href], button[data-testid]');
      return walk([matches]).filter(n => n.href || (n.tag === 'button' && n['data-testid']));
    };
    const retry = handler => walk([matches]).find(n => n.on?.click === handler);
    assert.ok(retry(ui.refresh));
    const original = retry(ui.retryGuides);
    original.focus();
    ui.known.state = 'live';
    ui.known.catalog.packages = [a];
    ui.updateSearch('river');
    assert.notEqual(retry(ui.retryGuides), original);
    assert.equal(ui.document.activeElement, retry(ui.retryGuides));
    assert.equal(retry(ui.refresh), undefined);
    ui.known.guides[language] = guides;
    ui.known.guidesProblem = null;
    ui.updateSearch('river');
    assert.equal(retry(ui.retryGuides), undefined);
    assert.equal(ui.document.activeElement, title);
    assert.ok(walk([matches]).some(n => n.href === '#guide=water'));
  });
}

for (const language of ['en', 'es']) {
  for (const outcome of ['retained', 'withdrawn', 'different search']) {
    test(language + ' / browser Back from a filtered reading result: ' + outcome, async () => {
      const { ui, walk, a, last, labels } = readingPage(language);
      const events = {};
      ui.document.readyState = 'loading';
      ui.document.addEventListener = () => {};
      ui.location = { hash: '#search=river' };
      ui.window.addEventListener = (name, fn) => { events[name] = fn; };
      ui.window.scrollTo = () => {};
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js/guest-main.js'), 'utf8'), ui);
      const nodes = {};
      for (const id of ['home', 'page', 'search-box', 'search-form', 'search-input', 'skip']) {
        nodes[id] = ui.el('div', { id, addEventListener() {} });
      }
      const page = nodes.page;
      ui.byId = id => nodes[id] || walk([page]).find(n => n.id === id);
      const links = () => walk([page]).filter(n => n.href?.startsWith('#item='));
      const make = ui.el;
      ui.el = (...args) => {
        const node = make(...args);
        if (node.tag === 'select') {
          let value = '';
          Object.defineProperty(node, 'value', {
            get() { return value; },
            set(next) { value = node.children.some(option => option.value === next) ? next : ''; }
          });
        }
        node.querySelectorAll = function (selector) {
          assert.equal(selector, 'a[href]');
          return walk([this]).filter(n => n.href);
        };
        return node;
      };
      const noop = () => {};
      Object.assign(ui, {
        loadPreferences: noop, translatePage: noop, setUpDisplayControls: noop, renderEmergency: noop,
        renderState: noop, renderUrgent: noop, refresh: noop, loadGuides: async () => {}, LANGUAGES: [],
        icon: noop, formatBytes: String, formatDay: String, call() { assert.fail('unexpected request'); }
      });
      last.source = { name: 'Fixture' };
      last.section = 'downloads';
      ui.start();
      const controls = ui.byId('reading-controls');
      controls.open = true;
      for (const [id, value] of [['reading-format', 'epub'], ['reading-collection', 'south']]) {
        const field = ui.byId(id);
        field.value = value;
        field.on.change();
      }
      assert.equal(links().length, 1);
      const href = links()[0].href;
      links()[0].focus();
      ui.location.hash = href;
      events.hashchange();
      assert.equal(ui.document.activeElement, ui.byId('page-title'));
      if (outcome === 'withdrawn') ui.known.catalog.packages = [a];
      ui.location.hash = outcome === 'different search' ? '#search=safety' : '#search=river';
      events.hashchange();
      const same = outcome !== 'different search';
      assert.equal(ui.byId('reading-format').value, same ? 'epub' : '');
      assert.equal(ui.byId('reading-collection').value, same ? 'south' : '');
      if (same) {
        assert.equal(ui.byId('reading-controls').open, true);
        assert.ok(ui.byId('reading-summary').textContent.includes(labels['reading.filters']));
      }
      if (outcome === 'retained') {
        assert.equal(links().length, 1);
        assert.equal(links()[0].href, href);
        assert.equal(ui.document.activeElement, links()[0]);
      } else {
        assert.equal(ui.document.activeElement, ui.byId('page-title'));
        if (outcome === 'withdrawn') {
          assert.equal(links().length, 0);
          assert.ok(ui.byId('reading-summary').textContent.includes(labels['reading.unavailable']));
          const status = walk([page]).find(n => n['data-testid'] === 'search-count');
          assert.ok(status.text.includes(labels['reading.unavailable']) && status.text.includes(labels['reading.clear']));
        }
      }
    });
  }
}
