'use strict';
/* Real browser, optional published manifest identity on the actual local catalog. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const crypto = require('node:crypto');
const { checker } = require('../../../liferaft-shared/js/load-schemas.js');
const { launch, wait, CONTRAST, LAYOUT, NAMES } = require('./browser');
const { start } = require('../tools/test-device'), { build } = require('../tools/build');
const { packages } = require('../demo/fixtures');
const oldLink = '#page a[href="#item=example-town/town-map"]', newLink = '#page a[href="#item=example-town/replacement-map"]';
const bootstrap = '/api/v1/public/bootstrap', indexPath = '/content/example-town/index.json';
test('Published manifest identity distinguishes otherwise identical catalog entries', { timeout: 120000 }, async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-guest-manifest-identity-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  build({ out: folder, version: fs.readFileSync(path.join(__dirname, '..', '..', 'VERSION'), 'utf8').trim() });
  const browser = await launch(); t.after(() => browser.close());
  const fixture = packages(), town = fixture.find(x => x.manifest.id === 'example-town');
  const replacement = JSON.parse(town.files['index.json'].body);
  const map = replacement.items.find(x => x.id === 'town-map');
  map.id = 'replacement-map'; map.title = { en: 'Replacement town map', es: 'Mapa actualizado del pueblo' };
  const replacementAnswer = { status: 200, body: JSON.stringify(replacement) };
  const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
  const replacementManifest = { ...town.manifest, files: town.manifest.files.map(f => f.path === 'index.json' ? { ...f, size: Buffer.byteLength(replacementAnswer.body), sha256: hash(replacementAnswer.body) } : f) };
  const replacementSha = hash(JSON.stringify(replacementManifest));
  assert.notEqual(replacementSha, town.sha256);
  const withIdentity = (catalog, sha) => ({ ...catalog, packages: catalog.packages.map(p => {
    const { manifest_sha256, ...entry } = p;
    return sha === undefined ? entry : { ...entry, manifest_sha256: sha };
  }) });
  const has = (page, selector) => page.eval(`!!document.querySelector(${JSON.stringify(selector)})`);
  const count = (device, at) => device.control.log.filter(x => x === 'guest GET ' + at).length;
  const online = async (page, device) => {
    const n = count(device, bootstrap);
    await page.eval("window.dispatchEvent(new Event('online'))");
    for (let i = 0; i < 250 && count(device, bootstrap) === n; i++) await wait(20);
    assert.ok(count(device, bootstrap) > n, 'actual new catalog request');
    await wait(200);
  };
  const open = async (sub, sha) => {
    const seed = await start(folder, { packages: fixture }), state = seed.backend.state(); seed.stop();
    state.approved = { 'example-town': town.sha256 };
    const device = await start(folder, { packages: fixture, state }); sub.after(() => device.stop());
    const actual = await (await fetch(device.guest + bootstrap)).json();
    const catalog = withIdentity(actual, sha);
    device.control.fault = r => r.path === bootstrap ? { status: 200, body: JSON.stringify(catalog) } : null;
    const page = await browser.tab(); page.origins = [device.guest]; await page.size(320, 568);
    await page.go(device.guest + '/#search=map');
    await page.until(`document.querySelector(${JSON.stringify(oldLink)})`, 'initial published map');
    return { page, device, catalog, actual };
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
  const changed = async (page, device, catalog, sha, reason) => {
    const before = count(device, indexPath), next = withIdentity(catalog, sha);
    device.control.fault = r => r.path === bootstrap ? { status: 200, body: JSON.stringify(next) } : r.path === indexPath ? replacementAnswer : null;
    await online(page, device);
    await page.until(`document.querySelector(${JSON.stringify(newLink)}) || document.querySelector(${JSON.stringify(oldLink)})`, 'publication settled');
    assert.equal(await has(page,newLink),true,reason);
    assert.equal(await has(page,oldLink),false,'prior map cannot survive a changed identity');
    assert.ok(count(device,indexPath)>before,'actual fresh index request');
    await checked(page,device);
  };
  await t.test('public catalog exposes exactly the already approved manifest digest; old catalog is valid', async sub => {
    const { actual, catalog, page, device } = await open(sub,undefined);
    assert.deepEqual(actual.packages.map(p=>p.id),['example-town']);
    assert.equal(actual.packages[0].manifest_sha256,town.sha256,'actual demo catalog exposes approved digest');
    assert.ok(checker().isValid('public-catalog.json',actual));
    assert.ok(checker().isValid('public-catalog.json',catalog),'legacy catalog without optional digest remains valid');
    assert.equal(checker().isValid('public-catalog.json',withIdentity(actual,'INVALID')),false,'malformed identity rejected');
    for(const one of fixture.filter(p=>p!==town)) assert.ok(!JSON.stringify(actual).includes(one.sha256),'unpublished digest absent');
    await checked(page,device);
  });
  await t.test('unobserved same-version replacement and identical metadata rechecks index',async sub=>{
    const {page,device,catalog}=await open(sub,town.sha256);
    await changed(page,device,catalog,replacementSha,'changed manifest digest must invalidate cached index without observed withdrawal');
    await page.eval("(location.hash = '#view=maps', 0)");
    await page.until(`document.querySelector(${JSON.stringify(newLink)})`,'replacement map discovered');
    assert.equal(await has(page,oldLink),false);
  });
  await t.test('older catalog gains manifest identity and must recheck',async sub=>{
    const {page,device,catalog}=await open(sub,undefined);
    await changed(page,device,catalog,replacementSha,'gained identity must invalidate unknown cached identity');
  });
  await t.test('catalog loses manifest identity and must recheck',async sub=>{
    const {page,device,catalog}=await open(sub,town.sha256);
    await changed(page,device,catalog,undefined,'lost identity must invalidate known cached identity');
  });
  await t.test('unchanged legacy and unchanged identified catalogs reuse index',async sub=>{
    for(const identity of [undefined,town.sha256]){
      const {page,device}=await open(sub,identity), before=count(device,indexPath);
      await online(page,device);
      assert.equal(await has(page,oldLink),true);
      assert.equal(count(device,indexPath),before,'unchanged identity did not refresh');
      await checked(page,device);
    }
  });
  await t.test('malformed live identity retains saved index; valid changed identity recovers',async sub=>{
    const {page,device,catalog}=await open(sub,town.sha256), before=count(device,indexPath);
    const bad=withIdentity(catalog,'bad');
    device.control.fault=r=>r.path===bootstrap?{status:200,body:JSON.stringify(bad)}:null;
    await online(page,device);
    await page.until("document.querySelector('#hotspot-led').dataset.state === 'saved'",'invalid catalog remains saved');
    assert.equal(await has(page,oldLink),true);
    assert.equal(count(device,indexPath),before,'invalid catalog did not discard current index');
    await changed(page,device,catalog,replacementSha,'valid changed identity after saved mode must refresh');
  });
});
