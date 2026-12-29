'use strict';
/* Exercise guest search and topic rendering in V8, then follow the links on a local pretend Mini. */
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { build } = require('../tools/build'), { start } = require('../tools/test-device');

test('Wi-Fi help and search lead to the standalone essential guides and a download link', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-offline-help-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  build({ out: folder, version: fs.readFileSync(path.join(__dirname, '../../VERSION'), 'utf8').trim() });
  const device = await start(folder, { packages: [] });
  t.after(() => device.stop());
  const get = async href => {
    const url = new URL(href, device.guest);
    assert.equal(url.origin, device.guest);
    const response = await fetch(url, { redirect: 'error' });
    assert.equal(response.status, 200);
    return response.text();
  };
  assert.match(await get('/'), /href="#view=bookmark"/);
  for (const [language, query] of [['en', 'offline guides'], ['es', 'guias sin conexion']]) {
    const texts = { ...require('../src/locales/common.' + language), ...require('../src/locales/guest.' + language) };
    const context = vm.createContext({
      language, window: {}, document: {}, media: () => ({}), CONFIG: {}, t: key => texts[key],
      el: (tag, attrs, children = []) => ({ tag, attrs, children })
    });
    for (const file of ['guest-data.js', 'guest-views.js']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), context);
    }
    const guides = device.table.files.find(f => f.path.startsWith('guides-' + language + '.') && f.path.endsWith('.json'));
    context.known.guides[language] = JSON.parse(await get(guides.served_at[0]));
    assert.equal(context.search(query)[0]?.href, '#view=downloads');
    for (const route of ['bookmark', 'downloads']) {
      const parts = context.topicView(route).parts;
      const card = parts.find(part => part.children.some(child => child.attrs.text === texts['offline.title']));
      assert.ok(card, route);
      const [save, open] = card.children.find(child => child.attrs.class === 'row').children;
      assert.equal(save.attrs.download, 'life-raft-essentials.html');
      assert.equal(save.attrs.text, texts['offline.save']);
      assert.equal(open.attrs.text, texts['offline.open']);
      assert.equal(open.attrs.href, save.attrs.href);
      const html = await get(save.attrs.href);
      assert.equal((html.match(/<article\b/g) || []).length, 12);
      assert.doesNotMatch(html, /<script|<link|\ssrc=/i);
    }
  }
});
