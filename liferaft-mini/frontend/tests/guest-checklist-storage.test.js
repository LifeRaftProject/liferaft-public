'use strict';
/* Actual browser with only fictional checklist storage on a synthetic Mini. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { launch, wait, LAYOUT, NAMES, CONTRAST } = require('./browser');
const { start } = require('../tools/test-device'), { build } = require('../tools/build');
const route = '#guide=check-power', box = '.checklist input', retry = '[data-testid="tick-retry"]', status = '[data-testid="tick-persistence"] [role="status"]';
const faultScript = `(() => {
  const get = Storage.prototype.getItem, set = Storage.prototype.setItem;
  const fixture = window.checklistFixture = { read: false, write: false, attempts: 0, raw: () => get.call(localStorage, 'lrm_ticks'), store: value => set.call(localStorage, 'lrm_ticks', value) };
  Storage.prototype.getItem = function(key) { if (key === 'lrm_ticks' && fixture.read) throw new DOMException('fictional read denied', 'SecurityError'); return get.call(this, key); };
  Storage.prototype.setItem = function(key, value) { if (key === 'lrm_ticks') { fixture.attempts++; if (fixture.write) throw new DOMException('fictional write denied', 'QuotaExceededError'); } return set.call(this, key, value); };
})()`;
const checks = page => page.eval(`[...document.querySelectorAll(${JSON.stringify(box)})].map(n => n.checked ? 1 : 0).join('')`);
const visible = (page, selector) => page.eval(`!!document.querySelector(${JSON.stringify(selector)})?.getClientRects().length`);
const words = (page, selector) => page.eval(`document.querySelector(${JSON.stringify(selector)})?.textContent || ''`);
async function openList(page) {
  await page.eval(`(location.hash = ${JSON.stringify(route)}, 0)`);
  await page.until(`document.querySelectorAll(${JSON.stringify(box)}).length > 10`, 'checklist steps');
}
async function reload(page) { await page.send('Page.reload'); await page.until(`document.querySelectorAll(${JSON.stringify(box)}).length > 10`, 'reopened checklist'); }
async function checkPage(page, device) {
  for (const [width, height, theme] of [[320,568,'light'], [390,844,'dark']]) {
    await page.size(width,height); await page.media({'prefers-color-scheme':theme}); await wait(250);
    const layout=await page.eval(LAYOUT); assert.deepEqual(layout.wide, []); assert.deepEqual(layout.small, []); assert.equal(layout.scroll,false);
    assert.deepEqual(await page.eval(NAMES), []); assert.deepEqual((await page.eval(CONTRAST)).bad, []);
  }
  assert.deepEqual(page.errors, []);
  assert.deepEqual(page.requests.filter(x => !x.startsWith(device.guest + '/') && x !== 'about:blank'), []);
}

test('Mini checklist storage is honest and does not overwrite uncertain earlier marks', {timeout:120000}, async t => {
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'lr-checklist-storage-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  build({out:folder,version:fs.readFileSync(path.join(__dirname,'..','..','VERSION'),'utf8').trim()});
  const browser=await launch(); t.after(()=>browser.close());
  async function open(sub) {
    const device=await start(folder); sub.after(()=>device.stop());
    const page=await browser.tab(); page.origins=[device.guest]; await page.size(320,568);
    await page.go(device.guest+'/' + route); await openList(page);
    return {page,device};
  }
  await t.test('failed clear warns that earlier marks may return, survives navigation, and retries explicitly', async sub=>{
    const {page,device}=await open(sub);
    await page.click(box); const earlier=await checks(page); assert.ok(earlier.startsWith('1'));
    const disk=await page.eval("localStorage.getItem('lrm_ticks')"); assert.ok(disk && disk.includes('check-power/'));
    await page.eval(faultScript); await page.eval('checklistFixture.write=true');
    await page.click('[data-testid="clear-ticks"]');
    assert.ok(/^0+$/.test(await checks(page))); assert.equal(await page.eval('checklistFixture.raw()'),disk);
    assert.match(await words(page,status), /weren't saved.*Earlier marks may return/i);
    assert.ok(await visible(page,retry));
    await page.eval("(location.hash='#view=water',0)"); await page.until("location.hash==='#view=water' && document.querySelector('#page-title') && !document.querySelector('.checklist input')",'other page');
    await openList(page); assert.ok(/^0+$/.test(await checks(page))); assert.match(await words(page,status), /weren't saved/i);
    await page.click('#lang-toggle'); await page.until("document.documentElement.lang==='es'",'Spanish');
    await page.until(`document.querySelector(${JSON.stringify(status)})?.textContent.includes('No se guardaron')`,'translated warning');
    assert.match(await words(page,retry),/Intentar guardar/); await checkPage(page,device);
    await page.eval('checklistFixture.write=false'); await page.eval(`document.querySelector(${JSON.stringify(retry)}).focus()`); await page.key('Enter');
    await page.until(`(document.querySelector(${JSON.stringify(status)})?.textContent || '').includes('Marcas guardadas')`,'confirmed save');
    assert.equal(await page.eval(`document.activeElement===document.querySelector(${JSON.stringify(status)})`),true,'focus moves to confirmation');
    assert.equal(await visible(page,retry),false); assert.equal(await page.eval('checklistFixture.raw()'),'{}');
    await reload(page); assert.ok(/^0+$/.test(await checks(page))); await checkPage(page,device);
  });
  await t.test('unreadable earlier marks never get overwritten even if storage recovers during this session', async sub=>{
    const {page,device}=await open(sub); await page.click(box); const earlier=await checks(page);
    const saved=await page.eval("localStorage.getItem('lrm_ticks')"); assert.ok(saved);
    const injection=await page.send('Page.addScriptToEvaluateOnNewDocument',{source:faultScript+'; checklistFixture.read=true;'});
    await reload(page); assert.ok(/^0+$/.test(await checks(page)));
    await page.click('.checklist li:nth-child(2) input');
    assert.equal(await page.eval('checklistFixture.raw()'),saved,'unknown earlier record is never replaced');
    assert.equal(await page.eval('checklistFixture.attempts'),0,'no write over unreadable marks');
    assert.match(await words(page,status), /Earlier saved marks couldn't be confirmed/i); assert.equal(await visible(page,retry),false);
    await page.eval('checklistFixture.read=false'); await page.click('.checklist li:nth-child(3) input');
    assert.equal(await page.eval('checklistFixture.attempts'),0); assert.equal(await page.eval('checklistFixture.raw()'),saved);
    await checkPage(page,device);
    await page.send('Page.removeScriptToEvaluateOnNewDocument',{identifier:injection.identifier}); await reload(page);
    assert.equal(await checks(page),earlier,'earlier record remains intact');
  });
  await t.test('malformed saved marks are not treated as empty or replaced', async sub=>{
    const {page,device}=await open(sub); await page.eval("localStorage.setItem('lrm_ticks','[invalid fictional marks')");
    await reload(page); assert.ok(/^0+$/.test(await checks(page)));
    await page.click(box); assert.equal(await page.eval("localStorage.getItem('lrm_ticks')"),'[invalid fictional marks','unknown malformed record is preserved');
    assert.match(await words(page,status), /Earlier saved marks couldn't be confirmed/i);
    assert.equal(await visible(page,retry),false); await checkPage(page,device);
  });
  await t.test('newer marks in storage are preserved instead of overwritten by an old open page', async sub=>{
    const {page,device}=await open(sub); await page.click(box);
    const newer=JSON.stringify({'check-power/fictional-other-step':1});
    await page.eval(`localStorage.setItem('lrm_ticks',${JSON.stringify(newer)})`);
    await page.click('.checklist li:nth-child(2) input');
    assert.equal(await page.eval("localStorage.getItem('lrm_ticks')"),newer,'other saved record is retained');
    assert.match(await words(page,status), /Earlier saved marks couldn't be confirmed/i); assert.equal(await visible(page,retry),false);
    await checkPage(page,device);
  });
  await t.test('another same-origin tab clears saved marks without leaving a false saved status', async sub=>{
    const {page,device}=await open(sub); await page.click(box);
    const earlier=await checks(page); assert.ok(earlier.startsWith('1'));
    assert.match(await words(page,status), /Marks saved in this browser/i);
    // Wait for actual cross-tab browser storage delivery, not an arbitrary timer.
    await page.eval("window.checklistEvents=0; window.addEventListener('storage',e=>{if(e.key==='lrm_ticks') window.checklistEvents++})");
    const other=await browser.tab(); other.origins=[device.guest]; await other.size(320,568);
    await other.go(device.guest+'/' + route); await openList(other);
    assert.equal(await checks(other),earlier);
    await other.click('[data-testid="clear-ticks"]');
    assert.equal(await other.eval("localStorage.getItem('lrm_ticks')"),'{}');
    await page.until('window.checklistEvents===1','cross-tab storage event');
    assert.equal(await checks(page),earlier,'keep in-session choices');
    assert.match(await words(page,status),/Earlier saved marks couldn't be confirmed/i);
    assert.equal(await visible(page,retry),false);
    await page.click('.checklist li:nth-child(2) input');
    assert.equal(await other.eval("localStorage.getItem('lrm_ticks')"),'{}','do not overwrite the newer clear');
    await checkPage(page,device); await checkPage(other,device);
  });
  await t.test('reopening a view rechecks a potentially changed or unreadable saved record', async sub=>{
    const {page,device}=await open(sub); await page.click(box);
    const earlier=await checks(page); assert.match(await words(page,status), /Marks saved in this browser/i);
    await page.eval("(location.hash='#view=water',0)"); await page.until("location.hash==='#view=water' && !document.querySelector('.checklist input')",'other page');
    await page.eval(faultScript); await page.eval('checklistFixture.read=true');
    await openList(page);
    assert.equal(await checks(page),earlier,'keep in-session choices');
    assert.match(await words(page,status),/Earlier saved marks couldn't be confirmed/i);
    assert.equal(await visible(page,retry),false);
    await page.eval('checklistFixture.read=false');
    await page.click('.checklist li:nth-child(2) input');
    assert.equal(await page.eval('checklistFixture.attempts'),0);
    await checkPage(page,device);
  });
});
