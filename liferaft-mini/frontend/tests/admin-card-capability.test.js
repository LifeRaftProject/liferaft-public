'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function content(language, card, state, packages = []) {
  const labels = { ...require('../src/locales/common.' + language + '.json'), ...require('../src/locales/admin.' + language + '.json') };
  const timers = [];
  const ui = vm.createContext({
    CONFIG: { pages: { guest: 'index.html' } }, PANELS: {}, checkProblem: null, checkBusy: false, say() {},
    owner: { tab: 'content', state: {
      device: { capabilities: { card } },
      status: { storage: { state, total_bytes: 100, free_bytes: 80 } },
      content: { core_version: 'fixture-core', core_verified: '2026-01-01', packages, incoming: null }
    } },
    t: key => labels[key], formatDay: String, formatBytes: String,
    el: (tag, attrs, children) => ({ tag, ...attrs, children }),
    card: (title, children) => ({ title, children }), facts: rows => rows,
    setTimeout(fn) { timers.push(fn); }
  });
  for (const file of ['admin-upload.js', 'admin-content.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), ui);
  }
  const panel = JSON.stringify(ui.PANELS.content());
  assert.ok(panel.includes(labels['content.core']) && panel.includes('fixture-core'));
  return { panel, labels, timers, ui };
}

for (const language of ['en', 'es']) {
  test(language + ' / no slot keeps the guide facts and offers no card operations', () => {
    for (const state of ['none', 'error', 'ok']) {
      const { panel, labels, timers } = content(language, 'no', state);
      assert.ok(panel.includes(labels['storage.unsupported']));
      assert.ok(panel.includes(labels['content.builtin']));
      assert.ok(!panel.includes(labels['storage.' + state]));
      assert.doesNotMatch(panel, /upload-file|upload-send|"scan"|progress|data-publish/);
      assert.equal(timers.length, 0);
    }
    const { ui } = content(language, 'no', 'none', [{ id: 'stale' }]);
    assert.doesNotThrow(() => ui.readLists());
  });

  test(language + ' / supported slot keeps distinct missing and unreadable states', () => {
    for (const state of ['none', 'error']) {
      const { panel, labels } = content(language, 'yes', state);
      assert.ok(panel.includes(labels['storage.' + state]));
      assert.ok(!panel.includes(labels['storage.unverified']));
      assert.match(panel, /"scan"/);
      assert.match(panel, /upload-file/);
    }
  });

  test(language + ' / unverified support leaves status and recovery available', () => {
    for (const state of ['none', 'error', 'ok']) {
      const { panel, labels, ui } = content(language, 'unverified', state);
      assert.ok(panel.includes(labels['storage.unverified']));
      assert.ok(!panel.includes(labels['storage.none']));
      assert.ok(!panel.includes(labels['content.scan']));
      assert.ok(panel.includes(labels.again));
      assert.match(panel, /"scan"/);
      assert.match(panel, /"id":"upload-send"[^}]*"disabled":true/);
      if (state === 'error') assert.ok(panel.includes(labels['storage.error']));
      assert.equal(panel.includes('progress'), state === 'ok');
      assert.equal(ui.packageRows()[0].text, labels[state === 'ok' ? 'content.empty' : 'content.unavailable']);
    }
  });
}

for (const language of ['en', 'es']) {
  test(language + ' / cardless Content opens built-in guides without starting guest Wi-Fi', () => {
    const { ui, labels, timers } = content(language, 'no', 'none');
    const core = ui.PANELS.content()[0];
    const link = core.children.find(node => node.tag === 'a');
    assert.ok(link);
    assert.ok(link.text.includes(labels.guest_page) && link.text.includes(labels['content.core']));
    assert.equal(link.target, '_blank');
    assert.ok(link.rel.split(' ').includes('noopener'));
    assert.equal(link.on, undefined);
    assert.equal(timers.length, 0);
    const address = new URL(link.href, 'https://fixture.invalid/admin#content');
    assert.equal(address.origin, 'https://fixture.invalid');
    assert.equal(address.pathname, '/index.html');
    assert.ok(require('../tools/surfaces.json').guest.served_at.includes(address.pathname));
    assert.equal(address.search, '');

    const guest = vm.createContext({
      language, location: { hash: address.hash }, window: {}, media: () => ({}),
      document: { readyState: 'loading', addEventListener() {} },
      t: key => labels[key], el: (tag, attrs, children = []) => ({ tag, ...attrs, children })
    });
    for (const file of ['guest-data.js', 'guest-views.js', 'guest-main.js']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), guest);
    }
    guest.known.guides[language] = { guides: [{ id: 'demo', section: 'guides', title: 'Fixture' }] };
    const route = guest.readRoute();
    assert.equal(route.name, 'view');
    assert.equal(route.value, 'guides');
    assert.ok(guest.topicView(route.value).parts.some(part =>
      part.class === 'link-list' && part.children.some(item => item.href === '#guide=demo')));
  });
}

for (const language of ['en', 'es']) {
  test(language + ' / Content explains the local package source before selection and separates publication', () => {
    const { ui, labels } = content(language, 'yes', 'ok');
    const upload = ui.PANELS.content().find(section => section.title === labels['upload.title']);
    const help = upload.children.find(node => node.tag === 'details');
    assert.ok(help);
    assert.equal(help.children[0].tag, 'summary');
    assert.match(help.children[0].text, /\.lrpack/);
    const words = help.children.slice(1).map(node => node.text).join(' ');
    assert.match(words, /make-lrpack\.js/);
    assert.match(words, /Command/);
    assert.match(words, /ZIP/);
    assert.match(words, /Depot/);
    assert.doesNotMatch(JSON.stringify(help), /"href"|"on"|https?:/);
    const picker = upload.children.find(node => node.id === 'incoming');
    assert.ok(upload.children.indexOf(help) < upload.children.indexOf(picker));
    const instructions = picker.children[0].text;
    const choose = instructions.indexOf(labels['upload.choose']);
    const send = instructions.indexOf(labels['upload.send']);
    const publish = instructions.indexOf(labels['content.publish']);
    assert.ok(choose >= 0 && choose < send && send < publish);
    assert.match(instructions.slice(send, publish), language === 'en' ? /Mini.*check/i : /Mini.*compruebe/i);
    const cardless = content(language, 'no', 'none').panel;
    assert.ok(cardless.includes(labels['content.core']));
    assert.doesNotMatch(cardless, /\.lrpack|upload-file|make-lrpack/);
  });
}

for (const language of ['en', 'es']) {
  test(language + ' / Overview distinguishes card support from a missing or unreadable card', () => {
    const { ui, labels } = content(language, 'yes', 'none');
    Object.assign(labels, require('../src/locales/owner.' + language));
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js/admin-views.js'), 'utf8'), ui);
    Object.assign(ui, {
      cardForGuests() {}, formatNumber: String, formatMinutes: String
    });
    const state = ui.owner.state;
    Object.assign(state, { board: {}, safety: {}, hotspot: {}, power: {}, region: {}, announcements: [],
      owner_network: { closes_in_seconds: 900 } });
    Object.assign(state.status, { power: { battery_percent: { value: null } }, time: { unix: null } });
    ui.add = (node, children) => { node.children = (node.children || []).concat(children); };
    for (const support of ['no', 'unverified', 'yes', undefined]) {
      state.device.capabilities = support ? { card: support } : undefined;
      for (const storage of ['none', 'error', 'ok']) {
        state.status.storage.state = storage;
        const facts = ui.PANELS.overview().find(n => n?.children?.some(child => child?.tag === 'dl'))
          .children.find(child => child?.tag === 'dl').children;
        const at = facts.findIndex(n => n.tag === 'dt' && n.text === labels['fact.card']);
        assert.ok(at >= 0);
        const value = facts[at + 1].text;
        const reading = labels['storage.' + storage];
        if (support === 'no') assert.equal(value, labels['storage.unsupported']);
        else if (support === 'unverified') {
          const qualification = labels['storage.unverified'];
          if (storage === 'none') {
            assert.equal(value, qualification);
          } else {
            assert.ok(value.startsWith(qualification) && value.endsWith(reading));
            const separator = value.slice(qualification.length, value.length - reading.length);
            assert.match(separator, /^[\s\p{P}]+$/u);
          }
        } else assert.equal(value, reading);
      }
    }
  });
}

for (const language of ['en', 'es']) {
  test(language + ' / unknown card space does not hide scan results or imply an empty card', () => {
    const { ui, labels } = content(language, 'yes', 'ok');
    const { storage } = ui.owner.state.status;
    const catalog = ui.owner.state.content;
    ui.t = (key, args) => labels[key]?.replace(/\{(\w+)\}/g, (_, name) => args[name]);
    ui.t2 = (key, n) => ui.t(key + (n === 1 ? '.one' : '.many'), { n });
    ui.formatBytes = bytes => { assert.ok(Number.isFinite(bytes)); return bytes + ' B'; };
    storage.total_bytes = storage.free_bytes = null;
    for (const n of [1, 3]) {
      catalog.unreadable = n;
      const parts = ui.storageSummary();
      assert.ok(parts.some(node => node.text === ui.t2('content.unreadable', n)));
      assert.equal(parts.some(node => node.tag === 'progress'), false);
      assert.equal(parts.flat().find(row => row[0] === labels['content.free'])[1], labels['reason.unknown']);
      assert.equal(parts.flat().find(row => row[0] === labels['content.used'])[1], labels['reason.unknown']);
      assert.equal(ui.packageRows()[0].text, labels['content.unavailable']);
    }
    storage.total_bytes = 100;
    storage.free_bytes = 80;
    assert.equal(ui.packageRows()[0].text, labels['content.unavailable']);
    assert.ok(ui.storageSummary().some(node => node.tag === 'progress'));
    storage.total_bytes = storage.free_bytes = null;
    catalog.unreadable = 0;
    assert.equal(ui.packageRows()[0].text, labels['content.empty']);
    catalog.packages = [{ state: 'private', size_bytes: 41 }];
    assert.equal(ui.storageSummary().flat().find(row => row[0] === labels['content.used'])[1], '41 B');
    storage.total_bytes = 100;
    storage.free_bytes = 0;
    const measured = ui.storageSummary();
    assert.equal(measured.find(node => node.tag === 'progress').value, '100');
    assert.equal(measured.flat().find(row => row[0] === labels['content.free'])[1],
      ui.t('content.space', { free: '0 B', total: '100 B' }));
  });
}
