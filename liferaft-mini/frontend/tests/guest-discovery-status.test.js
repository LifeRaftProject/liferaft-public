'use strict';
/* Actual production guest page and local synthetic Mini. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { launch, wait, CONTRAST, LAYOUT, NAMES } = require('./browser');
const { start } = require('../tools/test-device'), { build } = require('../tools/build');
const { packages } = require('../demo/fixtures');
const item = '#item=example-town/town-map', index = '/content/example-town/index.json', image = '/content/example-town/maps/town.svg';
const retryItem = '[data-testid="item-retry"]', retrySearch = '[data-testid="search-retry"]', searchStatus = '[data-testid="search-status"]';
const mapLink = '#page a[href="#item=example-town/town-map"]', toolLink = '#page a[href="#view=maps"]';
const notRead = { status: 503, body: '{"schema":"liferaft.error/1","error":"storage","field":null,"retry_after":null}' };
test('Bookmarked items and search distinguish unavailability from actual absence', { timeout: 180000 }, async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-guest-discovery-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  build({ out: folder, version: fs.readFileSync(path.join(__dirname, '..', '..', 'VERSION'), 'utf8').trim() });
  const browser = await launch(); t.after(() => browser.close());
  const fixture = packages();
  const open = async (sub, ids, route, fault = null, delay = 0) => {
    const seed = await start(folder, { packages: fixture });
    const state = seed.backend.state(); seed.stop();
    state.approved = Object.fromEntries(fixture.filter(x => ids.includes(x.manifest.id)).map(x => [x.manifest.id, x.sha256]));
    const device = await start(folder, { packages: fixture, state }); sub.after(() => device.stop());
    device.control.fault = fault; device.control.delay = delay;
    const page = await browser.tab(); page.origins = [device.guest]; await page.size(320, 568);
    await page.go(device.guest + '/' + route);
    return { device, page };
  };
  const live = page => page.until("document.querySelector('#hotspot-led')?.dataset.state === 'live'", 'valid live catalog');
  const words = page => page.eval("document.querySelector('#page')?.innerText || ''");
  const title = page => page.eval("document.querySelector('#page-title')?.textContent || ''");
  const has = (page, selector) => page.eval(`!!document.querySelector(${JSON.stringify(selector)})`);
  const online = page => page.eval("window.dispatchEvent(new Event('online'))");
  const requested = async (device, at) => {
    for (let i = 0; i < 250 && !device.control.log.includes('guest GET ' + at); i++) await wait(20);
    assert.ok(device.control.log.includes('guest GET ' + at), 'actual local request: ' + at); await wait(150);
  };
  const checked = async (page, device) => {
    for (const [w, h, theme] of [[320, 568, 'light'], [390, 844, 'dark']]) {
      await page.size(w, h); await page.media({ 'prefers-color-scheme': theme }); await wait(350);
      const l = await page.eval(LAYOUT); assert.deepEqual(l.wide, []); assert.deepEqual(l.small, []); assert.equal(l.scroll, false);
      assert.deepEqual((await page.eval(CONTRAST)).bad, []); assert.deepEqual(await page.eval(NAMES), []);
    }
    assert.deepEqual(page.errors, []);
    assert.deepEqual(page.requests.filter(url => !url.startsWith(device.guest + '/') && url !== 'about:blank'), []);
  };
  await t.test('bookmark waits with a spoken status while an actual index request is pending', async sub => {
    const { page, device } = await open(sub, ['example-town'], item, r => r.path === index ? 'hang' : null);
    await live(page); await requested(device, index);
    assert.match(await words(page), /Checking the Mini for this item/);
    assert.equal(await has(page, '[data-testid="item-availability"] [role="status"]'), true);
    await checked(page, device);
  });
  await t.test('live catalog without a package resolves bookmark to definite absence', async sub => {
    const { page, device } = await open(sub, [], item);
    await live(page);
    assert.match(await words(page), /not in the Mini.s current published list/);
    assert.equal(await title(page), 'Not on this Mini');
    assert.equal(await has(page, retryItem), false);
    await checked(page, device);
  });
  await t.test('failed published index offers an honest retry and recovers the actual map', async sub => {
    const { page, device } = await open(sub, ['example-town'], item, r => r.path === index ? notRead : null);
    await live(page); await requested(device, index);
    await page.until("['Item availability unknown', 'Not on this Mini'].includes(document.querySelector('#page-title')?.textContent)", 'index outcome');
    assert.equal(await title(page), 'Item availability unknown');
    assert.equal(await has(page, '[data-testid="item-availability"] [role="alert"]'), true);
    await page.click('#lang-toggle'); await page.until("document.documentElement.lang === 'es'", 'Spanish');
    assert.match(await words(page), /No se pudo consultar este recurso/);
    assert.match(await page.eval(`document.querySelector(${JSON.stringify(retryItem)}).textContent`), /Volver a buscar este recurso/);
    await checked(page, device);
    device.control.fault = null;
    await page.eval(`document.querySelector(${JSON.stringify(retryItem)}).focus()`); await page.key('Enter');
    await page.until("document.querySelector('.map-sheet img')?.naturalWidth > 0", 'recovered actual map');
    assert.equal(await page.eval("document.activeElement.id"), 'page-title');
    assert.match(await title(page), /Mapa del Pueblo de Ejemplo/);
    await checked(page, device);
  });
  await t.test('cold unreachable bookmark is unavailable, not withdrawn or stuck loading', async sub => {
    const { page, device } = await open(sub, [], item, r => r.path.endsWith('/bootstrap') ? notRead : null);
    await page.until("document.querySelector('#hotspot-led')?.dataset.state === 'none'", 'no valid catalog');
    assert.equal(await title(page), 'Item availability unknown');
    assert.equal(await has(page, retryItem), true);
    await checked(page, device);
  });
  await t.test('open valid map stays during uncertainty but leaves on authoritative withdrawal', async sub => {
    const { page, device } = await open(sub, ['example-town'], item);
    await page.until("document.querySelector('.map-sheet img')?.naturalWidth > 0", 'initial map');
    const catalog = await (await fetch(device.guest + '/api/v1/public/bootstrap')).json();
    const count = page.requests.filter(x => x === device.guest + image).length;
    device.control.fault = r => r.path.endsWith('/bootstrap') ? notRead : null;
    await online(page);
    await page.until("document.querySelector('#hotspot-led')?.dataset.state === 'saved'", 'saved catalog');
    assert.equal(await page.eval("document.querySelector('.map-sheet img')?.naturalWidth > 0"), true, 'open reader remains');
    assert.equal(page.requests.filter(x => x === device.guest + image).length, count, 'reader did not reload');
    catalog.packages = []; // a new valid synthetic live catalog no longer lists the package
    device.control.fault = r => r.path.endsWith('/bootstrap') ? { status: 200, body: JSON.stringify(catalog) } : null;
    await online(page); await live(page); await wait(150);
    assert.equal(await title(page), 'Not on this Mini');
    assert.equal(await has(page, '.map-sheet img'), false, 'withdrawn item not kept listed');
    await checked(page, device);
  });
  await t.test('search with no hits yet labels pending content instead of asserting zero', async sub => {
    const { page, device } = await open(sub, ['example-town'], '#search=zzqvnoresult', r => r.path === index ? 'hang' : null);
    await live(page); await requested(device, index);
    assert.match(await words(page), /No matches for "zzqvnoresult" in the content checked so far/);
    assert.match(await words(page), /Still checking available content/);
    assert.equal(await has(page, searchStatus + ' [role="status"]'), true);
    await checked(page, device);
  });
  await t.test('reading filters collapse fully and stay legible when open in both languages', async sub => {
    const { page, device } = await open(sub, ['example-town'], '#search=map');
    await live(page);
    const closed = `document.querySelector('#reading-summary').getClientRects().length > 0 &&
      ['reading-format', 'reading-collection', 'reading-clear'].every(id => !document.getElementById(id).getClientRects().length)`;
    for (const [lang, label] of [['en', 'Clear filters'], ['es', 'Quitar filtros']]) {
      if (lang === 'es') await page.click('#lang-toggle');
      await page.until(`document.documentElement.lang === '${lang}' && document.querySelector('#reading-controls:not([hidden])')`, 'available reading filters');
      assert.equal(await page.eval(closed), true);
      await checked(page, device);
      await page.click('#reading-summary');
      await page.until("document.querySelector('#reading-clear').getClientRects().length > 0", 'visible clear button');
      assert.equal(await page.eval("document.querySelector('#reading-clear').textContent"), label);
      await page.eval(`for (const id of ['reading-format', 'reading-collection']) {
        const select = document.getElementById(id);
        select.selectedIndex = 1;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }`);
      assert.equal(await page.eval("document.querySelector('#reading-collection').value"), 'example-town');
      await checked(page, device);
      await page.click('#reading-clear');
      assert.deepEqual(await page.eval("[document.activeElement.id, document.querySelector('#reading-format').value, document.querySelector('#reading-collection').value]"), ['reading-format', '', '']);
      await page.click('#reading-summary');
      assert.equal(await page.eval(closed), true);
    }
  });
  await t.test('search after a failed index labels incomplete results and retries in Spanish', async sub => {
    const { page, device } = await open(sub, ['example-town'], '#search=zzqvnoresult', r => r.path === index ? notRead : null);
    await live(page); await requested(device, index);
    await page.until(`document.querySelector(${JSON.stringify(searchStatus)})?.dataset.state === 'incomplete' || (document.querySelector('[data-testid="search-count"]')?.textContent || '').includes('Nothing found')`, 'failed index search outcome');
    assert.match(await words(page), /These results may be incomplete/);
    assert.equal(await has(page, searchStatus + ' [role="alert"]'), true);
    await page.click('#lang-toggle'); await page.until("document.documentElement.lang === 'es'", 'Spanish');
    assert.match(await words(page), /Los resultados pueden estar incompletos/);
    assert.equal(await has(page, retrySearch), true);
    await checked(page, device);
    device.control.fault = null; await page.click(retrySearch);
    await page.until(`!document.querySelector(${JSON.stringify(searchStatus)})`, 'complete current search after retry');
    assert.equal(await has(page, retrySearch), false);
    assert.match(await page.eval("document.querySelector('[data-testid=search-count]').textContent"), /No hay resultados para/);
    await checked(page, device);
  });
  await t.test('incremental search recovery preserves new input and available results, then removes withdrawn result', async sub => {
    const { page, device } = await open(sub, ['example-town'], '#search=map', r => r.path === index ? notRead : null);
    await live(page); await requested(device, index);
    assert.equal(await has(page, toolLink), true, 'known Maps tool remains');
    await page.type('#search-input', 'new draft words');
    await page.eval("document.querySelector('#search-input').focus()");
    device.control.fault = null; await online(page);
    await page.until(`document.querySelector(${JSON.stringify(mapLink)})`, 'recovered map search hit');
    assert.equal(await page.eval("document.querySelector('#search-input').value"), 'new draft words', 'unsubmitted text survives incremental results');
    assert.equal(await page.eval("document.activeElement.id"), 'search-input');
    assert.equal(await has(page, toolLink), true);
    const catalog = await (await fetch(device.guest + '/api/v1/public/bootstrap')).json();
    catalog.packages = [];
    await page.eval(`document.querySelector(${JSON.stringify(toolLink)}).focus()`);
    device.control.fault = r => r.path.endsWith('/bootstrap') ? { status: 200, body: JSON.stringify(catalog) } : null;
    await online(page); await wait(150);
    assert.equal(await has(page, mapLink), false, 'withdrawn result not shown');
    assert.equal(await page.eval("document.activeElement.getAttribute('href')"), '#view=maps', 'focus on surviving result');
    assert.equal(await page.eval("document.querySelector('#search-input').value"), 'new draft words');
    await checked(page, device);
  });
});
