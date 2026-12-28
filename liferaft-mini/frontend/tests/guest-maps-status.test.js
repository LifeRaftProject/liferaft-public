'use strict';
/* Real guest page against a synthetic Mini. No device or external requests. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { launch, wait, CONTRAST, LAYOUT, NAMES } = require('./browser');
const { start } = require('../tools/test-device'), { build } = require('../tools/build');
const { packages } = require('../demo/fixtures');
const status = '[data-testid="maps-status"]', retry = '[data-testid="maps-retry"]', link = 'a[href="#item=example-town/town-map"]';
const notRead = { status: 503, body: '{"schema":"liferaft.error/1","error":"storage","field":null,"retry_after":null}' };
test('Maps separates missing indexes from a known empty list', { timeout: 180000 }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-guest-maps-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  build({ out: folder, version: fs.readFileSync(path.join(__dirname, '..', '..', 'VERSION'), 'utf8').trim() });
  const browser = await launch(); t.after(() => browser.close());
  const fixture = packages();
  const open = async (sub, ids, fault = null, delay = 0) => {
    const seed = await start(folder, { packages: fixture });
    const state = seed.backend.state(); seed.stop();
    state.approved = Object.fromEntries(fixture.filter(x => ids.includes(x.manifest.id)).map(x => [x.manifest.id, x.sha256]));
    const device = await start(folder, { packages: fixture, state });
    sub.after(() => device.stop());
    device.control.fault = fault ? request => fault(request, device) : null; device.control.delay = delay;
    const page = await browser.tab(); page.origins = [device.guest];
    await page.size(320, 568);
    await page.go(device.guest + '/#view=maps');
    return { device, page };
  };
  const live = page => page.until("document.querySelector('#hotspot-led')?.dataset.state === 'live'", 'valid live catalog');
  const words = page => page.eval("document.querySelector('#page')?.innerText || ''");
  const statusIs = (page, value) => page.eval(`document.querySelector(${JSON.stringify(status)})?.dataset.state === ${JSON.stringify(value)}`);
  const has = (page, selector) => page.eval(`!!document.querySelector(${JSON.stringify(selector)})`);
  // The production script has a private closure. Observe real server requests
  // and rendered outcomes, not internal variables or substituted fetch/DOM.
  const requested = async (device, at) => {
    for (let i = 0; i < 200 && !device.control.log.includes('guest GET ' + at); i++) await wait(20);
    assert.ok(device.control.log.includes('guest GET ' + at), 'actual request: ' + at);
    await wait(120);
  };
  const outcome = (page, value, oldText) => page.until(`document.querySelector(${JSON.stringify(status)})?.dataset.state === ${JSON.stringify(value)} || (${JSON.stringify(oldText)} && (document.querySelector('#page')?.innerText || '').includes(${JSON.stringify(oldText)}))`, value);
  const online = page => page.eval("window.dispatchEvent(new Event('online'))");
  const checked = async (page, device) => {
    for (const [w, h, theme] of [[320, 568, 'light'], [390, 844, 'dark']]) {
      await page.size(w, h); await page.media({ 'prefers-color-scheme': theme }); await wait(350);
      const l = await page.eval(LAYOUT);
      assert.deepEqual(l.wide, [], 'no sideways overflow'); assert.deepEqual(l.small, [], 'touch-sized controls'); assert.equal(l.scroll, false);
      assert.deepEqual((await page.eval(CONTRAST)).bad, [], 'visible text contrast'); assert.deepEqual(await page.eval(NAMES), [], 'named controls');
    }
    assert.deepEqual(page.errors, []);
    assert.deepEqual(page.requests.filter(url => !url.startsWith(device.guest + '/') && url !== 'about:blank'), []);
  };
  await t.test('a requested but unfinished index is not "no maps"', async sub => {
    const { page, device } = await open(sub, ['example-town'], r => r.path === '/content/example-town/index.json' ? 'hang' : null);
    await live(page);
    await requested(device, '/content/example-town/index.json');
    assert.match(await words(page), /Checking published content for maps/);
    assert.equal(await statusIs(page, 'loading'), true);
    assert.equal(await has(page, status + ' [role="status"]'), true);
    assert.equal(await has(page, link), false);
    await checked(page, device);
  });
  await t.test('failed map index offers retry, which discovers the real map', async sub => {
    const { page, device } = await open(sub, ['example-town'], r => r.path === '/content/example-town/index.json' ? notRead : null);
    await live(page);
    await requested(device, '/content/example-town/index.json');
    await outcome(page, 'incomplete', "hasn't published any maps");
    assert.match(await words(page), /Maps may be missing from this list/);
    assert.equal(await statusIs(page, 'incomplete'), true);
    assert.equal(await has(page, status + ' [role="alert"]'), true);
    assert.match(await page.eval(`document.querySelector(${JSON.stringify(retry)}).textContent`), /Check for maps again/);
    await checked(page, device);
    device.control.fault = null; device.control.delay = 500;
    await page.eval(`document.querySelector(${JSON.stringify(retry)}).focus()`);
    await page.key('Enter');
    await outcome(page, 'loading', '');
    await page.until(`document.querySelector(${JSON.stringify(link)}) && !document.querySelector(${JSON.stringify(status)})`, 'map recovered after retry');
    assert.equal(await page.eval("document.activeElement.id"), 'page-title');
    await page.click(link);
    await page.until("document.querySelector('.map-sheet img')?.naturalWidth > 0", 'the actual local map opens');
    await checked(page, device);
  });
  await t.test('a failed other index keeps available map and keyboard focus', async sub => {
    const { page, device } = await open(sub, ['example-town', 'example-notes'], r => r.path === '/content/example-notes/index.json' ? notRead : null, 1000);
    await live(page);
    await page.until(`document.querySelector(${JSON.stringify(link)})`, 'first local map while second index is pending', 16000);
    await page.eval(`document.querySelector(${JSON.stringify(link)}).focus()`);
    await requested(device, '/content/example-notes/index.json');
    await page.until(`document.querySelector(${JSON.stringify(status)})?.dataset.state === 'incomplete' || (!document.querySelector(${JSON.stringify(status)}) && document.querySelector(${JSON.stringify(link)}))`, 'second index outcome');
    assert.match(await words(page), /Maps may be missing from this list/);
    assert.equal(await statusIs(page, 'incomplete'), true);
    assert.equal(await has(page, link), true);
    assert.equal(await page.eval("document.activeElement.getAttribute('href')"), '#item=example-town/town-map');
    await checked(page, device);
    device.control.delay = 0; device.control.fault = null;
    await page.click(retry);
    await page.until(`document.querySelector(${JSON.stringify(link)}) && !document.querySelector(${JSON.stringify(status)})`, 'all indexes recovered');
    await checked(page, device);
  });
  await t.test('saved catalog is uncertain, available listings remain, and retry works in Spanish', async sub => {
    const { page, device } = await open(sub, ['example-town']);
    await page.until(`document.querySelector(${JSON.stringify(link)})`, 'initial map');
    device.control.fault = r => r.path.endsWith('/bootstrap') ? notRead : null;
    await online(page);
    await page.until("document.querySelector('#hotspot-led')?.dataset.state === 'saved'", 'saved catalog');
    assert.match(await words(page), /map listings shown are from the last check/);
    assert.equal(await has(page, link), true, 'in-memory available map stays listed');
    assert.equal(await statusIs(page, 'saved'), true);
    const beforeReload = device.control.log.filter(x => x === 'guest GET /api/v1/public/bootstrap').length;
    await page.send('Page.reload');
    for (let i = 0; i < 200 && device.control.log.filter(x => x === 'guest GET /api/v1/public/bootstrap').length <= beforeReload; i++) await wait(20);
    assert.ok(device.control.log.filter(x => x === 'guest GET /api/v1/public/bootstrap').length > beforeReload, 'reload asked for the catalog');
    await page.until(`document.querySelector('#hotspot-led')?.dataset.state === 'saved' && !document.querySelector(${JSON.stringify(link)})`, 'saved catalog after reload');
    assert.match(await words(page), /map listings shown are from the last check/);
    assert.equal(await has(page, link), false, 'catalog cache is not invented index content');
    await page.click('#lang-toggle');
    await page.until("document.documentElement.lang === 'es'", 'Spanish');
    assert.match(await words(page), /Los mapas que figuran en la lista son de la última consulta/);
    assert.match(await page.eval(`document.querySelector(${JSON.stringify(retry)}).textContent`), /Volver a buscar mapas/);
    await checked(page, device);
    device.control.fault = null;
    await page.click(retry);
    await page.until(`document.querySelector(${JSON.stringify(link)}) && !document.querySelector(${JSON.stringify(status)})`, 'Spanish map recovery');
    assert.match(await words(page), /Mapa del Pueblo de Ejemplo/);
    await checked(page, device);
  });
  // Hold the first index at the real local HTTP server while a newer online
  // refresh reads the same package. The second response is then deliberately
  // older (failed or a valid index without the map), not a mocked browser fetch.
  const oldIndex = JSON.parse(fixture.find(x => x.manifest.id === 'example-town').files['index.json'].body);
  oldIndex.items = oldIndex.items.filter(item => item.kind !== 'map');
  for (const [label, stale] of [
    ['failed', notRead],
    ['successful but obsolete', { status: 200, body: JSON.stringify(oldIndex) }]
  ]) {
    await t.test('a late ' + label + ' index cannot replace a newer map result', async sub => {
      let bootstraps = 0, indexAnswers = 0;
      const indexPath = '/content/example-town/index.json';
      const { page, device } = await open(sub, ['example-town'], (request, d) => {
        if (request.path.endsWith('/bootstrap') && ++bootstraps === 1) { d.control.delay = 6000; }
        if (request.path === indexPath && ++indexAnswers === 2) { return stale; }
        return null;
      });
      await live(page);
      for (let i = 0; i < 200 && !page.requests.includes(device.guest + indexPath); i++) await wait(20);
      assert.ok(page.requests.includes(device.guest + indexPath), 'old browser request started');
      await wait(250); // the loopback server has scheduled its delayed response
      assert.equal(indexAnswers, 0, 'old response still held');
      device.control.delay = 0;
      await online(page);
      await page.until(`document.querySelector(${JSON.stringify(link)})`, 'newer map from the newer catalog');
      assert.equal(indexAnswers, 1, 'newer response completed before old response');
      for (let i = 0; i < 400 && indexAnswers < 2; i++) await wait(20);
      assert.equal(indexAnswers, 2, 'old response actually delivered');
      await page.until(`performance.getEntriesByName(${JSON.stringify(device.guest + indexPath)}, 'resource').length >= 2`, 'both actual HTTP responses completed in browser');
      await wait(150);
      assert.equal(await has(page, link), true, 'late index must not remove the recovered map');
      assert.equal(await has(page, status), false, 'late index must not replace ready state');
      await checked(page, device);
    });
  }
  await t.test('only a read index can prove empty; no card and storage errors are distinct', async sub => {
    const { page, device } = await open(sub, ['example-notes']);
    await live(page);
    await requested(device, '/content/example-notes/index.json');
    await outcome(page, 'none', "hasn't published any maps");
    assert.match(await words(page), /No maps are currently listed in the published content/);
    assert.equal(await statusIs(page, 'none'), true);
    assert.equal(await has(page, retry), false);
    await checked(page, device);
    device.backend.setStorage('none'); await online(page);
    await outcome(page, 'nocard', 'memory card');
    assert.equal(await statusIs(page, 'nocard'), true);
    assert.match(await words(page), /memory card/);
    device.backend.setStorage('error'); await online(page);
    await outcome(page, 'storage', '');
    assert.equal(await statusIs(page, 'storage'), true);
    assert.match(await words(page), /cannot read its memory card/);
    assert.equal(await has(page, retry), true);
    await checked(page, device);
    device.backend.setStorage('ok'); device.control.delay = 500;
    await page.click(retry);
    await outcome(page, 'loading', '');
    await outcome(page, 'none', '');
    await checked(page, device);
  });
});
