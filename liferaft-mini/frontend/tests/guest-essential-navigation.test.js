'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { build } = require('../tools/build'), { start } = require('../tools/test-device');

test('Saved essential guides have a round trip within each language without scripts', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-essential-nav-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  build({ out: folder, version: fs.readFileSync(path.join(__dirname, '../../VERSION'), 'utf8').trim() });
  const device = await start(folder, { packages: [] });
  t.after(() => device.stop());
  const get = async route => {
    const response = await fetch(device.guest + route, { redirect: 'error' });
    assert.equal(response.status, 200);
    return response.text();
  };
  assert.match(await get('/'), /href="offline.html"/);
  const html = await get('/offline.html');
  assert.doesNotMatch(html, /<script|<link|\ssrc=/i);
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [lang, label, back] of [['en', 'Essential guides', 'Back to guides'], ['es', 'Guías esenciales', 'Volver a las guías']]) {
    const section = html.split(`<section lang="${lang}"`)[1].split('</section>')[0];
    assert.ok(section.startsWith(` id="${lang}" tabindex="-1">`));
    const nav = section.match(/<nav [^>]+>([\s\S]*?)<\/nav>/)?.[0];
    assert.ok(nav?.includes(`aria-label="${label}"`));
    const links = [...nav.matchAll(/href="#([^"]+)"/g)].map(m => m[1]);
    const articles = [...section.matchAll(/<article id="([^"]+)" tabindex="-1">([\s\S]*?)<\/article>/g)];
    assert.equal(articles.length, 6);
    assert.deepEqual(links, articles.map(m => m[1]));
    for (const [, id, body] of articles) {
      assert.ok(id.startsWith(lang + '-'));
      assert.ok(body.includes(`href="#${lang}">${back}</a>`));
    }
  }
});
