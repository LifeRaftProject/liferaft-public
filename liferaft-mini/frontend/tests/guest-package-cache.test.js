'use strict';
/* Real browser, synthetic loopback catalog and indexes using the same version. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { launch, wait, CONTRAST, LAYOUT, NAMES } = require('./browser');
const { start } = require('../tools/test-device'), { build } = require('../tools/build');
const { packages } = require('../demo/fixtures');
const oldLink = '#page a[href="#item=example-town/town-map"]', newLink = '#page a[href="#item=example-town/replacement-map"]';
const bootstrap = '/api/v1/public/bootstrap', indexPath = '/content/example-town/index.json', newPath = '/content/example-town/replacement-index.json';
const notRead = { status: 503, body: '{"schema":"liferaft.error/1","error":"storage","field":null,"retry_after":null}' };
test('Authoritative package changes cannot revive a stale same-version index', { timeout: 120000 }, async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-guest-package-cache-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  build({ out: folder, version: fs.readFileSync(path.join(__dirname, '..', '..', 'VERSION'), 'utf8').trim() });
  const browser = await launch(); t.after(() => browser.close());
  const fixture = packages(), town = fixture.find(x => x.manifest.id === 'example-town');
  const replacement = JSON.parse(town.files['index.json'].body);
  const map = replacement.items.find(x => x.id === 'town-map');
  map.id = 'replacement-map'; map.title = { en: 'Replacement town map', es: 'Mapa actualizado del pueblo' };
  const replacementAnswer = { status: 200, body: JSON.stringify(replacement) };
  const has = (page, selector) => page.eval(`!!document.querySelector(${JSON.stringify(selector)})`);
  const count = (device, at) => device.control.log.filter(x => x === 'guest GET ' + at).length;
  const online = async (page, device) => {
    const n = count(device, bootstrap);
    await page.eval("window.dispatchEvent(new Event('online'))");
    for (let i = 0; i < 250 && count(device, bootstrap) === n; i++) await wait(20);
    assert.ok(count(device, bootstrap) > n, 'actual new catalog request');
    await wait(200);
  };
  const open = async sub => {
    const seed = await start(folder, { packages: fixture }), state = seed.backend.state(); seed.stop();
    state.approved = { 'example-town': town.sha256 };
    const device = await start(folder, { packages: fixture, state }); sub.after(() => device.stop());
    const page = await browser.tab(); page.origins = [device.guest]; await page.size(320, 568);
    await page.go(device.guest + '/#search=map');
    await page.until(`document.querySelector(${JSON.stringify(oldLink)})`, 'initial published map');
    const catalog = await (await fetch(device.guest + bootstrap)).json();
    return { page, device, catalog };
  };
  const checked = async (page, device) => {
    for (const [w,h,mode] of [[320,568,'light'],[390,844,'dark']]) {
      await page.size(w,h); await page.media({ 'prefers-color-scheme': mode }); await wait(350);
      const l = await page.eval(LAYOUT); assert.deepEqual(l.wide, []); assert.deepEqual(l.small, []); assert.equal(l.scroll,false);
      assert.deepEqual((await page.eval(CONTRAST)).bad, []); assert.deepEqual(await page.eval(NAMES), []);
    }
    assert.deepEqual(page.errors, []);
    assert.deepEqual(page.requests.filter(x => !x.startsWith(device.guest + '/') && x !== 'about:blank'), []);
  };
  await t.test('saved catalog keeps known listings and unchanged live recovery reuses them', async sub => {
    const { page, device } = await open(sub); const before = count(device, indexPath);
    device.control.fault = r => r.path === bootstrap ? notRead : null;
    await online(page, device);
    await page.until("document.querySelector('#hotspot-led').dataset.state === 'saved'", 'saved catalog');
    assert.equal(await has(page, oldLink), true);
    device.control.fault = null; await online(page, device);
    await page.until("document.querySelector('#hotspot-led').dataset.state === 'live'", 'reconnected same publication');
    assert.equal(await has(page, oldLink), true);
    assert.equal(count(device, indexPath), before, 'unchanged publication did not re-fetch unnecessarily');
    await checked(page, device);
  });
  await t.test('withdrawal then same-version reapproval reads the new real index', async sub => {
    const { page, device, catalog } = await open(sub); const before = count(device, indexPath);
    const withdrawn = { ...catalog, packages: [] };
    device.control.fault = r => r.path === bootstrap ? { status: 200, body: JSON.stringify(withdrawn) } : null;
    await online(page, device);
    assert.equal(await has(page, oldLink), false, 'current live catalog withdrew the old listing');
    device.control.fault = r => r.path === bootstrap ? { status: 200, body: JSON.stringify(catalog) } : r.path === indexPath ? replacementAnswer : null;
    await online(page, device);
    await page.until(`document.querySelector(${JSON.stringify(newLink)}) || document.querySelector(${JSON.stringify(oldLink)})`, 'reapproval visible');
    assert.equal(await has(page, newLink), true, 'same-version reapproval must read a fresh index');
    assert.equal(await has(page, oldLink), false, 'retired map must not revive');
    assert.ok(count(device, indexPath) > before, 'actual new index request after reapproval');
    await page.eval("(location.hash = '#view=maps', 0)");
    await page.until(`document.querySelector(${JSON.stringify(newLink)})`, 'new map in Maps');
    assert.equal(await has(page, oldLink), false);
    await page.eval("(location.hash = '#item=example-town/town-map', 0)");
    await page.until("document.querySelector('#page-title').textContent === 'Not on this Mini'", 'old bookmark definitely absent');
    await page.eval("(location.hash = '#item=example-town/replacement-map', 0)");
    await page.until("document.querySelector('.map-sheet img')?.naturalWidth > 0", 'replacement map opens');
    await checked(page, device);
  });
  await t.test('same-version replacement with a changed index path cannot reuse old bytes', async sub => {
    const { page, device, catalog } = await open(sub);
    const changed = { ...catalog, packages: catalog.packages.map(x => ({ ...x, index: 'replacement-index.json' })) };
    device.control.fault = r => r.path === bootstrap ? { status: 200, body: JSON.stringify(changed) } : r.path === newPath ? replacementAnswer : null;
    await online(page, device);
    assert.equal(await has(page, newLink), true, 'changed index path must load the replacement');
    assert.equal(await has(page, oldLink), false);
    assert.ok(count(device, newPath) > 0, 'actual changed index path requested');
    await checked(page, device);
  });
  await t.test('a changed Mini boot rechecks same-version indexes', async sub => {
    const { page, device, catalog } = await open(sub); const before = count(device, indexPath);
    const restarted = { ...catalog, boot: catalog.boot === '00000000' ? '11111111' : '00000000' };
    device.control.fault = r => r.path === bootstrap ? { status: 200, body: JSON.stringify(restarted) } : r.path === indexPath ? replacementAnswer : null;
    await online(page, device);
    assert.equal(await has(page, newLink), true, 'new boot cannot assume previous index is current');
    assert.equal(await has(page, oldLink), false);
    assert.ok(count(device,indexPath) > before);
    await checked(page,device);
  });
  await t.test('unreadable card recovery rechecks the returning same-version publication', async sub => {
    const { page, device } = await open(sub); const before = count(device, indexPath);
    device.backend.setStorage('error'); await online(page, device);
    assert.equal(await has(page, oldLink), false, 'unreadable card has no current published listing');
    device.backend.setStorage('ok');
    device.control.fault = r => r.path === indexPath ? replacementAnswer : null;
    await online(page, device);
    assert.equal(await has(page, newLink), true, 'returning card publication must be rechecked');
    assert.equal(await has(page, oldLink), false);
    assert.ok(count(device,indexPath) > before);
    await checked(page,device);
  });
});
