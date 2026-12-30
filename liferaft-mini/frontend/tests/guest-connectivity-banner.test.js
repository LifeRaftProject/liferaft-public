'use strict';
/* Run the guest catalog and guide paths with fictional responses and no network. */
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = ['guest-data', 'guest-views', 'guest-main'].map(name =>
  fs.readFileSync(path.join(__dirname, '../src/js', name + '.js'), 'utf8')).join('\n');

for (const language of ['en', 'es']) {
  const words = { ...require('../src/locales/common.' + language), ...require('../src/locales/guest.' + language) };
  for (const state of ['saved', 'none', 'invalid']) {
    test(language + ' ' + state + ': catalog banner leaves guide status to the shortcuts', async () => {
      let connected = false;
      const nodes = {}, catalog = { firmware: 'fixture', content: { storage: 'none' }, packages: [] };
      const guides = { guides: [{ id: 'example', shortcut: 'Example' }] };
      const page = vm.createContext({
        language, CONFIG: { version: 'fixture', guides: { [language]: 'fixture.json' } },
        window: {}, document: { readyState: 'loading', addEventListener() {} }, location: { hash: '' },
        media: () => ({}), icon: () => null, setTimeout() {}, clearTimeout() {},
        keep: { get() {}, set() {} }, formatTime: () => '12:34',
        t: (key, args) => words[key].replace('{time}', args?.time),
        byId: id => nodes[id] ||= { setAttribute(k, v) { this[k] = v; }, getAttribute(k) { return this[k]; } },
        el: (tag, attrs, children) => ({ tag, attrs, children }),
        clear(node) { node.children = []; }, add(node, children) { node.children = children; },
        async call(method, url) {
          if (!connected) throw { kind: state === 'invalid' && url === page.CATALOG ? 'invalid' : 'offline' };
          return url === page.CATALOG ? catalog : guides;
        }
      });
      vm.runInContext(source, page);
      page.changeListeners.push(page.renderState);
      if (state === 'saved') {
        page.known.catalog = catalog;
        page.known.receivedAt = Date.now();
      }
      await page.refresh();
      assert.equal(page.shortcuts()[0].attrs.role, 'status');
      await page.loadGuides(language);
      assert.equal(page.currentGuides(), null);
      const [message, retry] = nodes.state.children;
      assert.equal(message.attrs.text, words['state.' + state + '.text'].replace('{time}', '12:34'));
      assert.doesNotMatch(message.attrs.text, /guides|guías/i);
      if (state === 'saved') assert.match(message.attrs.text, /12:34/);
      const alert = page.shortcuts()[0];
      assert.equal(alert.attrs.role, 'alert');
      assert.equal(alert.children[0].attrs.text, words['guide.missing']);
      const [again, fallback] = alert.children[1].children;
      assert.equal(again.attrs.on.click, page.retryGuides);
      assert.equal(fallback.attrs.href, 'offline.html');

      connected = true;
      await retry.attrs.on.click();
      await page.guideRequests[language];
      assert.equal(nodes.state.hidden, true);
      assert.equal(page.shortcuts()[0].attrs.href, '#guide=example');

      if (state === 'saved') {
        // A cached index can still list a map without the image being on this phone.
        const town = require('../demo/fixtures').packages().find(one => one.manifest.id === 'example-town');
        const { id, version, index } = town.manifest;
        catalog.time = { unix: null };
        catalog.packages = [{ id, version, index }];
        const key = page.packageKey(catalog.packages[0]);
        page.known.packages[key] = { items: JSON.parse(town.files[index].body).items };
        connected = false;
        await page.refresh();
        const warning = nodes.state.children[0].attrs.text;
        assert.match(warning, /12:34/);
        assert.match(warning, language === 'en' ? /listed files.*Wi-Fi/i : /archivos de la lista.*Wi-Fi/i);
        assert.equal(page.shortcuts()[0].attrs.href, '#guide=example');
        assert.equal(page.mapsPresentation().status, 'saved');
        assert.equal(page.mapsPresentation().items[0].item.id, 'town-map');
        delete page.known.packages[key];
        assert.equal(page.mapsPresentation().items.length, 0);
        assert.equal(page.mapsPresentation().status, 'saved');
        assert.equal(page.shortcuts()[0].attrs.href, '#guide=example');
      }
    });
  }
}

for (const transition of ['changed', 'invalid', 'removed']) {
  test('open guide keeps checklist and position when emergency number is ' + transition, async () => {
    let answer = '0001';
    const nodes = {};
    const node = (tag, attrs = {}, children = []) => ({
      tag, ...attrs, textContent: attrs.text || '', children: [].concat(children),
      getAttribute(key) { return this[key]; }, removeAttribute(key) { delete this[key]; }
    });
    const walk = n => typeof n === 'string' ? [{ textContent: n }] : typeof n === 'object' && n ? [n, ...n.children.flatMap(walk)] : [];
    const reader = nodes.page = node('main', { scrollTop: 314,
      querySelectorAll(selector) { return walk(this).filter(n => selector.slice(1, -1) in n); }
    });
    const page = vm.createContext({
      language: 'en', window: {}, document: { readyState: 'loading', addEventListener() {} }, location: { hash: '#guide=demo' },
      media: () => ({}), icon: () => null, setTimeout() {}, clearTimeout() {}, keep: { set() {}, get() {} },
      el: node, byId: id => nodes[id] ||= node('div'), t: key => key,
      clear(n) { n.children = []; }, add(n, children) { n.children = children; },
      async call() {
        if (answer === 'invalid' || answer === 'offline') throw { kind: answer };
        return { content: { storage: 'none' }, region: { emergency_number: answer }, packages: [] };
      }
    });
    vm.runInContext(source, page);
    page.renderState = page.renderUrgent = page.applyPalette = () => {};
    page.render = () => assert.fail('must not rebuild the open guide');
    page.ticks = () => ({});
    const picture = node('figure');
    page.stepPicture = () => picture;
    page.changeListeners.push(page.onChange);
    await page.refresh();
    reader.children.push(page.guideBlock({ type: 'text', text: 'Demo {emergency}' }),
      page.guideBlock({ type: 'steps', items: ['Step {emergency}'], pictures: ['fixture'] }),
      page.guideBlock({ type: 'checks', items: [{ id: 'a', text: 'Check {emergency}' }] }, 'demo'));
    const box = walk(reader).find(n => n.tag === 'input');
    box.checked = true;
    page.document.activeElement = box;
    function verify(value) {
      const text = walk(reader).map(n => n.textContent).filter(Boolean);
      assert.deepEqual(text, ['Demo ' + value, 'Step ' + value, 'Check ' + value]);
      assert.ok(walk(reader).includes(picture));
      assert.equal(walk(reader).find(n => n.tag === 'input'), box);
      assert.equal(box.checked, true);
      assert.equal(page.document.activeElement, box);
      assert.equal(reader.scrollTop, 314);
      const unknown = value === 'emergency.unknown';
      assert.equal(nodes['sos-call'].hidden, unknown);
      assert.equal(nodes['sos-call'].href, unknown ? undefined : 'tel:' + value);
    }
    verify('0001');
    answer = transition === 'changed' ? '0002' : transition === 'removed' ? null : 'invalid';
    await page.refresh();
    verify(transition === 'changed' ? '0002' : 'emergency.unknown');
    answer = 'offline';
    await page.refresh();
    verify(transition === 'changed' ? '0002' : 'emergency.unknown');
    answer = '0003';
    await page.refresh();
    verify('0003');
  });
}

function sharedGuest() {
  const files = require('../tools/surfaces.json').guest.js;
  const bundle = files.map(file => fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8')).join('\n');
  const ui = vm.createContext({ window: {}, document: { readyState: 'loading', addEventListener() {} },
    LRSchema: require('../../../liferaft-shared/js/schema'), SCHEMAS: require('../../../liferaft-shared/js/load-schemas').readAll(),
    location: { hash: '#guide=demo' }, TEXT: { en: require('../src/locales/guest.en.json') } });
  vm.runInContext(bundle, ui);
  const node = (tag, attrs = {}, children = []) => ({ tag, ...attrs, textContent: attrs.text || '',
    children: [].concat(children), getAttribute(key) { return this[key]; }, removeAttribute(key) { delete this[key]; } });
  const walk = n => Array.isArray(n) ? n.flatMap(walk) :
    n && typeof n === 'object' ? [n, ...n.children.flatMap(walk)] : [];
  const nodes = {}, reader = nodes.page = node('main');
  reader.querySelectorAll = selector => walk(reader).filter(n => selector.slice(1, -1) in n);
  Object.assign(ui, { el: node, byId: id => nodes[id] ||= node('div'), icon() {}, formatDay: String,
    clear(n) { n.children = []; }, add(n, children) { n.children = children; },
    renderState() {}, renderUrgent() {}, applyPalette() {}, render() { assert.fail('unexpected full render'); } });
  ui.known.state = 'live';
  ui.known.catalog = { content: { storage: 'none' }, time: { unix: null }, announcements: [], packages: [], region: { emergency_number: '0001' } };
  return { ui, reader, nodes, walk };
}

for (const language of ['en', 'es']) {
  test(language + ' / delayed background guide after reconnect keeps the open section and its link', async () => {
    const { ui, reader, walk, nodes } = sharedGuest();
    let offline = true;
    const other = language === 'en' ? 'es' : 'en';
    const guides = { guides: [{ id: 'fixture', section: 'water', title: 'Fixture', summary: 'Demo' }] };
    let release;
    const delayed = new Promise(resolve => { release = resolve; });
    Object.assign(ui, {
      language, CONFIG: { guides: { en: 'en', es: 'es' } }, clearTimeout() {}, setTimeout() {},
      clear(node) { node.children = []; return node; },
      call(method, path) {
        assert.equal(method, 'GET');
        if (path === ui.CATALOG) return Promise.resolve(ui.known.catalog);
        if (path === other) return delayed;
        return offline ? Promise.reject({ kind: 'offline' }) : Promise.resolve(guides);
      },
      render() {
        ui.renderPage(ui.readRoute());
        nodes['topic-packages'] = walk(reader).find(n => n.id === 'topic-packages');
      }
    });
    ui.location.hash = '#view=guides';
    reader.setAttribute = (name, value) => { reader[name] = value; };
    ui.changeListeners.push(ui.onChange);
    await ui.loadGuides(language);
    assert.ok(walk(reader).some(n => n.role === 'alert'));
    const background = ui.loadGuides(other);
    offline = false;
    await ui.refresh();
    await ui.guideRequests[language];
    const section = walk(reader).find(n => n.tag === 'details');
    section.open = true;
    const link = walk(section).find(n => n.href === '#guide=fixture');
    assert.ok(link);
    ui.document.activeElement = link;
    release({ guides: [] });
    await background;
    assert.ok(ui.known.guides[other]);
    assert.equal(ui.currentGuides(), guides);
    assert.ok(walk(reader).includes(section) && section.open);
    assert.ok(walk(reader).includes(ui.document.activeElement));
  });
}

test('English fallback and then selected guide recovery both notify readers', async () => {
  const { ui } = sharedGuest();
  ui.language = 'es';
  ui.CONFIG = { guides: { en: 'en', es: 'es' } };
  ui.call = async (method, path) => ({ language: path, guides: [] });
  const seen = [];
  ui.changeListeners.push(what => { if (what === 'guides') seen.push(ui.currentGuides().language); });
  await ui.loadGuides('en');
  await ui.loadGuides('es');
  assert.deepEqual(seen, ['en', 'es']);
});

test('shared guest bundle indexes guide bodies and updates visible cards and text leaves', () => {
  const { ui, reader, nodes, walk } = sharedGuest();
  const guide = { id: 'demo', title: 'Demo', section: 'water', summary: 'Lead {emergency}',
    related: ['other'], sources: [], blocks: [
      ...['heading', 'text', 'warning', 'note'].map(type => ({ type, text: type + ' {emergency}' })),
      { type: 'list', items: ['quartz {emergency}'] },
      { type: 'table', columns: ['Fixture'], rows: [['cell {emergency}']] }
    ] };
  ui.known.guides.en = { guides: [guide, { ...guide, id: 'other', title: 'Other', summary: 'Related {emergency}', blocks: [] }] };
  assert.equal(ui.search('quartz')[0].href, '#guide=demo');
  reader.children = ui.guideParts(guide, '2025-01-01');
  function verify(prefixes, value) {
    const words = walk(reader).map(n => n.textContent);
    for (const prefix of prefixes) assert.ok(words.includes(prefix + ' ' + value), prefix + ' ' + value);
  }
  const prefixes = ['Lead', 'Related', 'heading', 'text', 'warning', 'note', 'quartz', 'cell'];
  verify(prefixes, '0001');
  ui.known.catalog.region.emergency_number = '0002';
  ui.onChange('catalog');
  verify(prefixes, '0002');
  ui.location.hash = '#search=quartz';
  reader.children = ui.searchView('quartz').parts;
  nodes['search-results'] = reader.children[0];
  verify(['Lead'], '0002');
  ui.known.catalog.region.emergency_number = '0003';
  ui.onChange('catalog');
  verify(['Lead'], '0003');
  assert.equal(reader.children[0], nodes['search-results']);
});

for (const route of ['messages', 'safety']) {
  test(route + ' updates emergency warnings without replacing the draft', () => {
    const { ui, reader, nodes, walk } = sharedGuest();
    ui.known.catalog.safety = { on: true };
    ui.known.catalog.board = { mode: 'open' };
    ui.loadBoard = () => {};
    ui.draft.category = 'help';
    reader.querySelector = () => walk(reader).find(n => n['data-safety']);
    ui.location.hash = '#view=' + route;
    reader.children = route === 'messages' ? ui.boardView().parts : ui.safetyView().parts;
    const field = () => walk(reader).find(n => n.id === (route === 'messages' ? 'board-text' : 'safety-note'));
    const input = field();
    input.value = 'Fixture draft';
    const warnings = walk(reader).filter(n => n.textContent.includes('0001'));
    assert.equal(warnings.length, route === 'messages' ? 2 : 1);
    for (const number of [null, '0002']) {
      ui.invalidRegion = !number;
      if (number) ui.known.catalog.region.emergency_number = number;
      ui.onChange('catalog');
      assert.equal(nodes['sos-call'].hidden, !number);
      for (const warning of warnings) {
        assert.ok(warning.textContent.includes(number || ui.t('emergency.unknown')));
        assert.ok(!warning.textContent.includes('0001'));
      }
      assert.equal(field(), input);
      assert.equal(input.value, 'Fixture draft');
    }
  });
}

test('changing a warning preserves Retry until recovery or a different action', () => {
  const banner = {
    children: [], setAttribute(k, v) { this[k] = v; }, getAttribute(k) { return this[k]; },
    get firstElementChild() { return this.children[0]; },
    get lastElementChild() { return this.children.at(-1); }
  };
  const document = { readyState: 'loading', addEventListener() {} };
  const page = vm.createContext({
    window: {}, document, location: { hash: '' }, media: () => ({}), CONFIG: { version: 'fixture' },
    byId: id => id === 'state' ? banner : { setAttribute() {} },
    el: (tag, attrs) => ({ tag, ...attrs, textContent: attrs.text }),
    clear(node) {
      if (node.children.includes(document.activeElement)) document.activeElement = null;
      node.children = [];
    },
    add(node, children) { node.children = children; },
    formatTime: () => '12:34', t: key => key
  });
  vm.runInContext(source, page);
  page.known.state = 'none';
  page.renderState();
  const retry = banner.lastElementChild;
  document.activeElement = retry;
  page.known.problem = { kind: 'invalid' };
  page.renderState();
  assert.equal(banner.firstElementChild.textContent, 'state.invalid.text');
  assert.equal(document.activeElement, retry);
  assert.equal(banner.lastElementChild, retry);
  assert.equal(retry.on.click, page.refresh);
  const elsewhere = document.activeElement = {};
  page.known.state = 'saved';
  page.renderState();
  assert.equal(banner.firstElementChild.textContent, 'state.saved.text');
  assert.equal(document.activeElement, elsewhere);
  page.known.state = 'live';
  page.known.catalog = { firmware: 'new' };
  page.renderState();
  assert.equal(banner.lastElementChild.textContent, 'reload');
  assert.notEqual(banner.lastElementChild.on.click, page.refresh);
  page.known.catalog.firmware = 'fixture';
  page.renderState();
  assert.equal(banner.hidden, true);
  assert.equal(banner.children.length, 0);
});

for (const topic of ['guides', 'downloads']) {
  for (const storage of ['none', 'error', 'ok']) {
    test(topic + ' removes the last published link on catalog refresh with storage ' + storage, async () => {
      const { ui, reader, walk, nodes } = sharedGuest();
      const town = require('../demo/fixtures').packages().find(p => p.manifest.id === 'example-town');
      const { id, version, title, index } = town.manifest;
      const entry = { id, version, title, index, signed: false, manifest_sha256: town.sha256 };
      const available = { ...ui.known.catalog, content: { storage: 'ok' }, packages: [entry] };
      let catalog = available;
      let reads = 0;
      Object.assign(ui, {
        keep: { set() {} }, setTimeout() {}, clearTimeout() {}, formatBytes: String, clear(n) { n.children = []; return n; },
        async call(method, url) {
          assert.equal(method, 'GET');
          if (url === ui.CATALOG) return catalog;
          assert.equal(url, 'content/' + id + '/' + index);
          reads++;
          return JSON.parse(town.files[index].body);
        }
      });
      ui.known.guides.en = { guides: [{ id: 'demo', section: 'water', title: 'Fixture', summary: 'Local' }] };
      const refresh = async () => { await ui.refresh(); await new Promise(resolve => setImmediate(resolve)); };
      await refresh();
      ui.location.hash = '#view=' + topic;
      reader.children = ui.topicView(topic).parts;
      for (const n of walk(reader)) {
        if (n.id) nodes[n.id] = n;
        n.contains = active => walk(n).includes(active);
        n.setAttribute = (key, value) => { n[key] = value; };
      }
      const link = () => walk(reader).find(n => n.href?.startsWith('#item='));
      const local = () => walk(reader).find(n => n.href === (topic === 'guides' ? '#guide=demo' : 'offline.html'));
      const first = ui.document.activeElement = local();
      assert.ok(first);
      if (topic === 'guides') walk(reader).find(n => n.tag === 'details').open = true;
      assert.ok(link());
      ui.changeListeners.push(ui.onChange);
      catalog = { ...available, content: { storage }, packages: [] };
      await refresh();
      assert.equal(link(), undefined);
      assert.equal(reads, 1);
      assert.equal(local(), first);
      catalog = available;
      await refresh();
      assert.equal(reads, 2);
      assert.ok(link());
      assert.equal(local(), first);
      assert.equal(ui.document.activeElement, first);
      if (topic === 'guides') assert.equal(walk(reader).find(n => n.tag === 'details').open, true);
    });
  }
}

for (const [language, label] of [['en', 'Built-in guides'], ['es', 'Guías incluidas']]) {
  test(language + ' / empty maps lead to built-in guides without losing the map status or retry', () => {
    const { ui, walk } = sharedGuest();
    ui.language = language;
    ui.TEXT[language] = { ...require('../src/locales/common.' + language), ...require('../src/locales/guest.' + language) };
    const follow = link => {
      ui.location.hash = link.href;
      const route = ui.readRoute();
      return route.name === 'view' ? ui.topicView(route.value) : ui.guideView(route.value);
    };
    for (const [storage, status] of [['none', 'nocard'], ['error', 'storage'], ['ok', 'none']]) {
      ui.known.catalog.content.storage = storage;
      const maps = walk(ui.topicView('maps').parts);
      assert.ok(maps.some(n => n['data-state'] === status));
      assert.equal(maps.some(n => n['data-testid'] === 'maps-retry'), storage === 'error');
      const link = maps.find(n => n.tag === 'a' && n.href === '#view=guides');
      assert.equal(link?.text, label);
      ui.known.guidesProblem = true;
      const failed = walk(follow(link).parts);
      assert.ok(failed.some(n => n.role === 'alert'));
      assert.ok(failed.some(n => n.href === 'offline.html'));
      assert.ok(!failed.some(n => n.tag === 'h2' && n.text === label));
      ui.known.guidesProblem = null;
      ui.known.guides[language] = { guides: [{ id: 'demo', section: 'water', title: 'Fixture', summary: 'Demo',
        blocks: [{ type: 'text', text: 'Local fixture' }], sources: [] }] };
      const list = walk(follow(link).parts);
      assert.ok(list.some(n => n.tag === 'h2' && n.text === label));
      assert.ok(list.some(n => n.tag === 'summary'));
      const guide = follow(list.find(n => n.href === '#guide=demo'));
      assert.ok(walk(guide.parts).some(n => n.text === 'Local fixture'));
      delete ui.known.guides[language];
    }
  });
}

for (const selected of ['en', 'es']) {
  test('paused guide on reconnect / ' + (selected === 'en' ? 'background preload keeps the drawing' : 'selected document replaces fallback'), async () => {
    const { ui, reader, walk } = sharedGuest();
    const fixture = id => ({ language: id, guides: [{ id: 'demo', section: 'water', title: 'Demo ' + id,
      summary: 'Fixture', sources: [], blocks: [{ type: 'steps', items: ['Step ' + id],
        pictures: [{ id: 'dot', alt: 'Dot ' + id }] }] }] });
    let online = false, release;
    const delayed = new Promise(resolve => { release = resolve; });
    ui.TEXT.es = require('../src/locales/guest.es.json');
    ui.known.receivedAt = Date.now();
    Object.assign(ui, {
      language: selected, CONFIG: { guides: { en: 'en', es: 'es' }, pictures: { dot: '<animate/>' } },
      clearTimeout() {}, setTimeout() {}, clear(node) { node.children = []; return node; },
      render() { ui.renderPage(ui.readRoute()); },
      DOMParser: class { parseFromString() { return { documentElement: {} }; } },
      call(method, path) {
        assert.equal(method, 'GET');
        if (path === 'en') return Promise.resolve(fixture('en'));
        if (!online && (path === ui.CATALOG || selected === 'es')) return Promise.reject({ kind: 'offline' });
        return path === ui.CATALOG ? Promise.resolve(ui.known.catalog) : delayed;
      }
    });
    // Each import gets its own clock so replacing a paused drawing is observable.
    ui.document.importNode = () => Object.assign(ui.el('svg'), {
      setAttribute(key, value) { this[key] = value; }, querySelector() { return true; },
      pauseAnimations() { this.paused = true; }, animationsPaused() { return !!this.paused; },
      unpauseAnimations() { this.paused = false; }
    });
    reader.setAttribute = (name, value) => { reader[name] = value; };
    ui.changeListeners.push(ui.onChange);
    if (selected === 'es') await ui.loadGuides('es');
    await ui.loadGuides('en');
    if (selected === 'en') ui.loadGuides('es');
    const figure = () => walk(reader).find(n => n.tag === 'figure');
    const [svg, button] = figure().children;
    button.on.click();
    assert.ok(svg.animationsPaused());
    assert.equal(button.textContent, ui.t('guide.picture.play'));
    await ui.refresh();
    assert.equal(ui.known.state, 'saved');
    online = true;
    await ui.refresh();
    assert.equal(ui.known.state, 'live');
    assert.equal(figure().children[0], svg);
    release(fixture('es'));
    await ui.guideRequests.es;
    assert.equal(ui.known.guides.es.language, 'es');
    assert.ok(walk(reader).some(n => n.tag === 'li' && n.text === 'Step ' + selected));
    const [current, control] = figure().children;
    assert.equal(current['aria-label'], 'Dot ' + selected);
    if (selected === 'es') {
      assert.notEqual(current, svg);
    } else {
      assert.equal(current, svg);
      assert.equal(control, button);
      assert.ok(current.animationsPaused());
      control.on.click();
      assert.ok(!current.animationsPaused());
      assert.equal(control.textContent, ui.t('guide.picture.pause'));
    }
  });
}

for (const target of ['shortcut', 'retry button', 'offline link']) {
  test('first visit without a catalog keeps focus on the ' + target + ' during refresh', async () => {
    const nodes = {};
    const document = { readyState: 'loading', addEventListener() {} };
    const walk = node => node ? [node, ...(node.children || []).flatMap(walk)] : [];
    const page = vm.createContext({
      window: {}, document, location: { hash: '' }, language: 'en', CONFIG: { guides: { en: 'fixture.json' } },
      media: () => ({}), icon: () => null, t: key => key, setTimeout() {}, clearTimeout() {},
      keep: { get() { return null; } }, orderNotices: list => list, safetyOn() {}, boardMode() {},
      byId: id => nodes[id] ||= { children: [], get firstChild() { return this.children[0]; } },
      el: (tag, attrs, children) => ({ tag, ...attrs, children: [].concat(children || []) }),
      clear(node) {
        if (walk(node).includes(document.activeElement)) document.activeElement = null;
        node.children = [];
        return node;
      },
      add(node, children) { node.children = children; },
      async call(method, url) {
        if (url === 'fixture.json' && page.available) return { guides: [{ id: 'example', shortcut: 'Example' }] };
        throw { kind: 'offline' };
      }
    });
    vm.runInContext(source, page);
    Object.assign(page, { renderUrgent() {}, renderEmergency() {}, renderState() {}, applyPalette() {} });
    page.changeListeners.push(page.onChange);
    page.renderHome();
    page.available = target === 'shortcut';
    await page.loadGuides('en');
    const controls = () => walk(nodes.shortcuts);
    const active = controls().find(n => target === 'retry button' ? n.tag === 'button'
      : n.href === (target === 'shortcut' ? '#guide=example' : 'offline.html'));
    assert.ok(active);
    document.activeElement = active;
    for (let i = 0; i < 2; i++) {
      await page.refresh();
      assert.equal(page.known.state, 'none');
      assert.equal(page.known.catalog, null);
      assert.equal(document.activeElement, active);
      assert.ok(controls().includes(active));
    }
    page.changed('packages');
    assert.equal(document.activeElement, active);
    page.available = true;
    await page.loadGuides('en');
    assert.ok(controls().some(n => n.href === '#guide=example'));
    assert.ok(!controls().some(n => n.tag === 'button'));
  });
}

for (const outcome of ['loaded', 'offline', 'moved']) {
  test('direct guide retry keeps keyboard focus through loading and ' + outcome, async () => {
    const { ui, reader, walk, nodes } = sharedGuest();
    const el = ui.el;
    const outside = el('input');
    reader.contains = element => walk(reader).includes(element);
    reader.setAttribute = (key, value) => { reader[key] = value; };
    Object.assign(ui, {
      CONFIG: { guides: { en: 'fixture' } }, language: 'en',
      el(...args) {
        const node = el(...args);
        node.focus = () => { ui.document.activeElement = node; };
        return node;
      },
      clear(node) {
        if (walk(node).includes(ui.document.activeElement)) ui.document.activeElement = null;
        node.children = [];
        return node;
      },
      render() {
        ui.renderPage(ui.readRoute());
        nodes['page-title'] = walk(reader).find(n => n.id === 'page-title');
      },
      async call() {
        if (outcome === 'offline') throw { kind: 'offline' };
        return { guides: [{ id: 'demo', title: 'Fixture', section: 'water', summary: 'Demo', blocks: [], sources: [] }] };
      }
    });
    ui.known.catalog = null;
    ui.known.state = 'none';
    ui.known.guidesProblem = { kind: 'offline' };
    ui.changeListeners.push(ui.onChange);
    ui.render();
    const retry = walk(reader).find(n => n.tag === 'button');
    retry.focus();
    retry.on.click();
    assert.equal(ui.document.activeElement, nodes['page-title']);
    if (outcome === 'moved') ui.document.activeElement = outside;
    await ui.guideRequests.en;
    assert.equal(ui.document.activeElement, outcome === 'moved' ? outside : nodes['page-title']);
    if (outcome === 'offline') assert.ok(walk(reader).some(n => n.role === 'alert'));
    else assert.equal(nodes['page-title'].text, 'Fixture');
  });
}

for (const language of ['en', 'es']) {
  test(language + ' / Keep a copy distinguishes empty, missing card and interrupted file lists', () => {
    const { ui, walk } = sharedGuest();
    const labels = { ...require('../src/locales/common.' + language), ...require('../src/locales/guest.' + language) };
    ui.language = language;
    ui.TEXT[language] = labels;
    ui.location.hash = '#view=downloads';
    let retries = 0;
    ui.refresh = () => { retries++; };
    const catalog = ui.known.catalog;
    function check(status, retry) {
      const view = ui.topicView(ui.readRoute().value);
      assert.ok(walk(view.parts[0]).some(n => n.href === 'offline.html' && n.download === 'life-raft-essentials.html'));
      const panel = walk(view.parts).find(n => n.id === 'topic-packages');
      assert.ok(panel && !panel.hidden, status);
      const nodes = walk(panel);
      const note = nodes.find(n => n.role === 'status');
      assert.ok(note?.text && note.text === labels['downloads.' + status], status);
      const button = nodes.find(n => n.tag === 'button');
      assert.equal(Boolean(button), retry);
      if (retry) {
        assert.equal(button.type, 'button');
        assert.equal(button.text, labels['search.retry']);
        const before = retries;
        button.on.click();
        assert.equal(retries, before + 1);
      }
      return nodes;
    }
    check('nocard', false);
    catalog.content.storage = 'ok';
    check('none', false);
    catalog.content.storage = 'error';
    check('storage', true);
    catalog.content.storage = 'ok';
    const town = require('../demo/fixtures').packages().find(p => p.manifest.id === 'example-town');
    const entry = town.manifest, other = { id: 'another-package', version: '1.0.0' };
    catalog.packages = [entry, other];
    check('loading', false);
    ui.known.packages[ui.packageKey(entry)] = JSON.parse(town.files[entry.index].body);
    ui.known.packages[ui.packageKey(other)] = { problem: true };
    const listed = nodes => nodes.some(n => n.href?.startsWith('#item=example-town/'));
    assert.ok(listed(check('incomplete', true)));
    ui.known.state = 'saved';
    assert.ok(listed(check('saved', true)));
    ui.known.state = 'none';
    ui.known.catalog = null;
    check('unreachable', true);
    assert.equal(retries, 4);
  });
}

test('Keep a copy updates an empty list in place and keeps retry focus across errors', () => {
  const { ui, walk, reader, nodes } = sharedGuest();
  ui.location.hash = '#view=downloads';
  ui.known.catalog.content.storage = 'error';
  reader.children = ui.topicView('downloads').parts;
  const guides = reader.children[0];
  const panel = nodes['topic-packages'] = reader.children[1];
  panel.contains = active => walk(panel).includes(active);
  panel.querySelectorAll = () => walk(panel).filter(n => n.tag === 'button' || n.href);
  panel.setAttribute = (key, value) => { panel[key] = value; };
  ui.clear = n => { n.children = []; return n; };
  const el = ui.el;
  ui.el = (...args) => {
    const n = el(...args);
    n.focus = () => { ui.document.activeElement = n; };
    return n;
  };
  const retry = () => walk(panel).find(n => n['data-testid'] === 'downloads-retry');
  const first = ui.document.activeElement = retry();
  assert.ok(first);
  ui.known.state = 'saved';
  ui.onChange('catalog');
  assert.ok(retry() && retry() !== first);
  assert.equal(ui.document.activeElement, retry());
  const save = ui.document.activeElement = walk(guides).find(n => n.download);
  ui.known.state = 'live';
  ui.known.catalog.content.storage = 'ok';
  ui.onChange('catalog');
  assert.equal(retry(), undefined);
  assert.ok(walk(panel).some(n => n.text === ui.t('downloads.none')));
  assert.equal(reader.children[0], guides);
  assert.equal(ui.document.activeElement, save);
});

for (const start of ['saved', 'storage']) {
  test('Keep a copy / ' + start + ' retry immediately shows checking until the catalog settles', async () => {
    const { ui, walk, reader, nodes } = sharedGuest();
    ui.location.hash = '#view=downloads';
    ui.known.receivedAt = Date.now();
    const town = require('../demo/fixtures').packages().find(p => p.manifest.id === 'example-town');
    if (start === 'saved') {
      ui.known.state = 'saved';
      ui.known.catalog.content.storage = 'ok';
      ui.known.catalog.packages = [town.manifest];
      ui.known.packages[ui.packageKey(town.manifest)] = JSON.parse(town.files[town.manifest.index].body);
    } else {
      ui.known.catalog.content.storage = 'error';
    }
    let fail;
    const requests = [];
    const el = ui.el;
    Object.assign(ui, {
      setTimeout() {}, clearTimeout() {},
      call(method, url) {
        requests.push([method, url]);
        return new Promise((resolve, reject) => { fail = reject; });
      },
      clear(n) { n.children = []; return n; },
      el(...args) {
        const n = el(...args);
        n.focus = () => { ui.document.activeElement = n; };
        return n;
      }
    });
    reader.children = ui.topicView('downloads').parts;
    const panel = nodes['topic-packages'] = reader.children[1];
    panel.contains = active => walk(panel).includes(active);
    panel.querySelectorAll = () => walk(panel).filter(n => n.tag === 'button' || n.href);
    panel.setAttribute = (key, value) => { panel[key] = value; };
    const retry = () => walk(panel).find(n => n['data-testid'] === 'downloads-retry');
    const listed = () => walk(panel).find(n => n.href?.startsWith('#item='));
    const save = walk(reader).find(n => n.download);
    const original = start === 'saved' ? listed() : save;
    assert.ok(original);
    ui.document.activeElement = original;
    ui.changeListeners.push(ui.onChange);
    const pending = retry().on.click();
    assert.equal(retry(), undefined);
    assert.ok(walk(panel).some(n => n.role === 'status' && n.text === ui.t('downloads.loading')));
    assert.equal(ui.document.activeElement.href, original.href);
    assert.equal(walk(reader).find(n => n.download), save);
    assert.equal(Boolean(listed()), start === 'saved');
    ui.document.activeElement = save;
    fail({ kind: 'offline' });
    await pending;
    assert.ok(retry());
    assert.ok(walk(panel).some(n => n.text === ui.t('downloads.saved')));
    assert.equal(ui.document.activeElement, save);
    assert.equal(Boolean(listed()), start === 'saved');
    assert.deepEqual(requests, [['GET', ui.CATALOG]]);
  });
}

for (const language of ['en', 'es']) {
  test(language + ' / empty maps keep the guide route focused through offline and incomplete checks', () => {
    const { ui, nodes, walk } = sharedGuest();
    ui.language = language;
    ui.TEXT[language] = { ...require('../src/locales/common.' + language), ...require('../src/locales/guest.' + language) };
    ui.location.hash = '#view=maps';
    ui.known.guides[language] = { guides: [{ id: 'demo', section: 'guides', title: 'Fixture', summary: 'Demo' }] };
    ui.call = () => assert.fail('navigation must not start a request');
    const make = ui.el;
    ui.el = (...args) => {
      const node = make(...args);
      node.focus = () => { ui.document.activeElement = node; };
      return node;
    };
    nodes['page-title'] = ui.el('h1');
    ui.clear = node => { node.children = []; return node; };
    const list = nodes['maps-results'] = ui.topicView('maps').parts[0];
    list.contains = node => walk(list).includes(node);
    list.setAttribute = (key, value) => { list[key] = value; };
    list.querySelectorAll = selector => {
      assert.equal(selector, 'a[href]');
      return walk(list).filter(n => n.href);
    };
    const link = () => walk(list).find(n => n.href === '#view=guides');
    link().focus();
    const catalog = ui.known.catalog;
    const entry = { id: 'fixture', version: '1.0.0' };
    for (const [state, status] of [['saved', 'saved'], ['loading', 'loading'], ['none', 'unreachable'], ['live', 'incomplete']]) {
      ui.known.state = state;
      ui.known.catalog = state === 'none' ? null : catalog;
      if (state === 'live') {
        catalog.content.storage = 'ok';
        catalog.packages = [entry];
        ui.known.packages[ui.packageKey(entry)] = { problem: true, items: [] };
      }
      ui.updateMaps();
      assert.ok(walk(list).some(n => n['data-state'] === status));
      assert.equal(walk(list).some(n => n['data-testid'] === 'maps-retry'), status !== 'loading');
      assert.ok(!walk(list).some(n => n.href?.startsWith('#item=')));
      assert.equal(link()?.text, ui.t('guide.builtin'));
      assert.equal(ui.document.activeElement, link());
    }
    ui.location.hash = link().href;
    assert.ok(walk(ui.topicView(ui.readRoute().value).parts).some(n => n.href === '#guide=demo'));
  });
}

for (const language of ['en', 'es']) {
  test(language + ' / Keep a copy distinguishes equal titles and sizes by file format and collection', () => {
    const { ui, walk } = sharedGuest();
    ui.language = language;
    const labels = ui.TEXT[language] = { ...require('../src/locales/common.' + language), ...require('../src/locales/guest.' + language) };
    const catalog = ui.known.catalog;
    catalog.content.storage = 'ok';
    const title = 'Juniper' + 'x'.repeat(60);
    for (const id of ['north', 'south']) {
      const entry = { id, title: { en: id + ' books', es: 'Libros ' + id }, version: '1.0.0' };
      catalog.packages.push(entry);
      const file = ext => ({ path: 'inside/edition.' + ext, size: 320 });
      ui.known.packages[ui.packageKey(entry)] = { items: [
        { id: 'edition', kind: 'download', title: { en: title }, files: {
          en: file(id === 'north' ? 'ePuB' : 'txt'), es: file(id === 'north' ? 'TXT' : 'epub')
        } }
      ] };
    }
    const cards = walk(ui.topicView('downloads').parts).filter(n => n.href?.startsWith('#item='));
    assert.deepEqual(Array.from(cards, n => n.href), ['#item=north/edition', '#item=south/edition']);
    const texts = cards.map(card => walk(card).map(n => n.text).filter(Boolean).join(' '));
    assert.notEqual(texts[0], texts[1]);
    for (const [i, text] of texts.entries()) {
      assert.ok(text.includes(title));
      assert.ok(text.includes(catalog.packages[i].title[language]));
      assert.ok(text.includes(labels['reading.collection']));
      assert.ok(text.includes((i === 0) === (language === 'en') ? 'EPUB' : 'TXT'));
      assert.doesNotMatch(text, /inside|edition\./);
    }
  });
}
