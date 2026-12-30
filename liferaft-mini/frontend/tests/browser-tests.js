#!/usr/bin/env node
/* node browser-tests.js [--build FOLDER] [--shots FOLDER]     Production pages in a real browser, against the pretend Mini. */
'use strict';
const fs = require('fs'); const os = require('os'); const path = require('path');
const { launch, wait, CONTRAST, LAYOUT, NAMES } = require('./browser.js'); const { start } = require('../tools/test-device.js'); const { build } = require('../tools/build.js');
const { firmware, request, phonePackage } = require('./contract.js'); const { readPicture } = require('../../../liferaft-shared/tests/read-qr.js');
const arg = (n) => { const i = process.argv.indexOf(n); return i === -1 ? null : path.resolve(process.argv[i + 1]); };
const PASS = 'synthetic canary passphrase 7Q';
(async () => {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-pages-')); const folder = arg('--build') || made;
  if (folder === made) build({ out: made, version: fs.readFileSync(path.join(__dirname, '..', '..', 'VERSION'), 'utf8').trim() });
  const shots = arg('--shots'); const results = []; let page; const failures = [];
  const browser = await launch(); let device = await start(folder);
  const test = async (name, work) => { try { const d = await work(); results.push({ name, ok: true, detail: d || '' }); } catch (e) { results.push({ name, ok: false, detail: e.message }); failures.push(name); console.log(`[FAIL] ${name}: ${e.message}`); } };
  const must = (ok, why) => { if (!ok) throw new Error(why); };
  const shot = (n) => (shots ? page.shot(path.join(shots, `${n}.png`)) : null);
  const text = (s) => page.eval(`(document.querySelector(${JSON.stringify(s)}) || {}).textContent || ''`);
  const all = [];
  /* The text of each code on the screen, read back from a picture of it, as a phone would. */
  const codes = async (selector) => { const out = []; for (const b of await page.eval(`[...document.querySelectorAll('${selector}')].map((e) => { e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }; })`)) out.push(readPicture(Buffer.from((await page.send('Page.captureScreenshot', { format: 'png', clip: { ...b, scale: 2 }, captureBeyondViewport: true })).data, 'base64')).text); return out; };
  const open = async (url) => { page = await browser.tab(); all.push(page); page.origins = [device.guest, device.owner]; await page.size(390, 844); if (url) await page.go(url); };
  const inView = (s) => page.eval(`(() => { const r = document.querySelector(${JSON.stringify(s)}).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`);
  const own = { stop: () => 0 };
  const seed = (change) => { const s = device.backend.state(); change(s); return s; };
  const restartWith = async (change) => { const state = seed(change); device.stop(); device = await start(folder, { state }); };
  const notice = (n, level, extra = {}) => ({ id: `n-0000000${n}`, level, title: { en: `Example ${n}`, es: `Ejemplo ${n}` }, message: { en: `Text ${n} `.repeat(30), es: `Texto ${n}` }, posted: null, expires: null, ...extra });

  /* ---- Guest page ---- */
  await open(`${device.guest}/`); await page.until(`document.querySelector('#hotspot-led').dataset.state === 'live' && document.querySelectorAll('.shortcut').length === 6`, 'live state and six shortcuts');
  await test('MINI-01: the page asks the Mini by itself, without any switch', async () => must(device.control.log.includes('guest GET /api/v1/public/bootstrap'), 'no request'));
  await test('MINI-04: without a region there is no invented number', async () => must(await page.eval(`document.querySelector('#sos-call').hidden && !document.body.textContent.includes('911')`), 'a number is shown'));
  await restartWith((s) => { s.region = { country: 'US', emergency_number: '911' }; s.notices = [notice(1, 'urgent'), notice(2, 'info'), notice(3, 'urgent')]; s.provisioned = true; s.passphrase = PASS; s.recovery = 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF'; s.approved = {}; });
  await open(`${device.guest}/`); await page.until(`document.querySelector('.notice.urgent') && document.querySelectorAll('.shortcut').length === 6`);
  await shot('guest-390-light-urgent');
  await test('MINI-04: call button, urgent notice, search and all shortcuts on the first screen at 390 × 844', async () => { for (const s of ['#sos-call', '.notice.urgent', '#search-input', '.shortcut:last-child']) must(await inView(s), `${s} is below the first screen`); });
  await test('MINI-04: nonurgent notices come after the shortcuts', async () => must(await page.eval(`document.querySelector('#info-line').getBoundingClientRect().top > document.querySelector('.shortcut:last-child').getBoundingClientRect().bottom - 1`), 'wrong order'));
  await page.size(320, 568); await wait(150);
  await test('MINI-04: search is on the first screen even at 320 × 568 with an urgent notice', async () => must(await inView('#search-input'), 'below'));
  await page.size(390, 844);
  await test('the emergency button uses the owner\'s number', async () => must(await page.eval(`document.querySelector('#sos-call').getAttribute('href')`) === 'tel:911', 'wrong'));
  await test('notices are text, never code', async () => { device.backend.handle; await restartWith((s) => { s.notices = [notice(4, 'info', { title: { en: '<img src=x onerror="window.hacked=1">' } })]; }); await open(`${device.guest}/#view=notices`); await page.until(`document.querySelector('.notice')`); must(await page.eval(`!window.hacked && !document.querySelector('.notice img')`), 'it ran'); });
  await test('expired notices disappear', async () => { const t = Math.floor(Date.now() / 1000); await restartWith((s) => { s.notices = [notice(5, 'info', { expires: t + 3 }), notice(6, 'info')]; }); device.backend.setClock(t); await open(`${device.guest}/#view=notices`); await page.until(`document.querySelectorAll('.notice').length === 2`); await wait(3500); await page.eval(`(location.hash = '#view=water', 0)`); await page.until(`document.querySelector('#page-title').textContent === 'Water'`); await page.eval(`(location.hash = '#view=notices', 0)`); await page.until(`document.querySelectorAll('.notice').length === 1`, 'only one notice left'); });
  await test('all 16 topic pages open with a heading and content', async () => { for (const v of ['first_aid', 'checklists', 'water', 'food', 'power', 'shelter', 'comms', 'meet', 'maps', 'guides', 'calculators', 'reference', 'downloads', 'games', 'bookmark', 'notices']) { await page.eval(`(location.hash = '#view=${v}', 0)`); await page.until(`!document.querySelector('#page').hidden && document.querySelector('#page-title') && document.querySelector('#page').textContent.length > document.querySelector('#page-title').textContent.length + 15`, v); must(await page.eval(`document.querySelector('#page-title').textContent !== 'Not on this Mini'`), v); } });
  await test('all 61 guides and checklists open, with sources and without leftovers', async () => { const ids = await page.eval(`fetch(performance.getEntriesByType('resource').map((r) => r.name).find((n) => n.includes('guides-en'))).then((r) => r.json()).then((d) => d.guides.map((g) => g.id))`); must(ids.length === 61, `${ids.length} guides`); for (const id of ids) { await page.eval(`(location.hash = '#guide=${id}', 0)`); await page.until(`document.querySelector('.guide') && document.querySelector('.sources li') && decodeURIComponent(location.hash) === '#guide=${id}'`, id); must(!(await page.eval(`/[{}]|undefined|null|NaN/.test(document.querySelector('#page').textContent)`)), `${id} has a leftover`); } });
  await test('checklists: ticks stay on this phone through other pages and a reload, and can be cleared', async () => {
    const ticked = () => page.eval(`[...document.querySelectorAll('.checklist input')].map((b) => (b.checked ? 1 : 0)).join('')`);
    const openList = async () => { await page.eval(`(location.hash = '#view=water', 0)`); await page.until(`document.querySelector('#page-title').textContent === 'Water'`); await page.eval(`(location.hash = '#guide=check-power', 0)`); await page.until(`document.querySelectorAll('.checklist input').length > 10`, 'the steps'); };
    await openList(); await page.click('.checklist input'); await page.click('.checklist li:nth-child(3) label');
    const two = await ticked(); must(two.startsWith('101') && two.split('1').length === 3, two);
    await openList(); must(await ticked() === two, 'gone after another page');
    await page.send('Page.reload'); await page.until(`document.querySelectorAll('.checklist input').length > 10`); must(await ticked() === two, 'gone after a reload');
    await page.click('[data-testid="clear-ticks"]'); must(!(await ticked()).includes('1'), 'not cleared');
    await openList(); must(!(await ticked()).includes('1'), 'ticks came back');
  });
  await test('the phone\'s back button works', async () => { await page.go(`${device.guest}/`); await page.until(`document.querySelector('.shortcut')`); await page.click('[data-shortcut="burns"]'); await page.until(`(document.querySelector('#page-title') || {}).textContent === 'Burns'`); await page.eval('history.back()'); await page.until(`!document.querySelector('#home').hidden`, 'home again'); });
  await test('steps with a drawing show it, described, inside the page width, and the moving one can be paused', async () => { await page.media({ 'prefers-reduced-motion': 'no-preference' }); await page.eval(`(location.hash = '#guide=cpr-adult', 0)`); await page.until(`document.querySelector('#page-title').textContent.includes('CPR') && document.querySelectorAll('.step-picture svg').length === 4`); must(await page.eval(`[...document.querySelectorAll('.step-picture svg')].every((s) => s.getAttribute('role') === 'img' && s.getAttribute('aria-label').length > 30 && s.getBoundingClientRect().width > 150 && s.getBoundingClientRect().height > 90 && s.getBoundingClientRect().right <= innerWidth)`), 'a drawing is missing its description or size'); must(await page.eval(`[...document.querySelectorAll('.guide ol.steps > li')].every((li) => li.firstChild.nodeType === 3 && li.firstChild.textContent.length > 10)`), 'a step lost its words'); must(await page.eval(`document.querySelectorAll('.step-picture button').length === 2 && !document.querySelector('.step-picture button').parentElement.querySelector('svg .wj')`), 'only the moving drawings have a button'); await wait(700); const clock = `document.querySelector('.step-picture button').parentElement.querySelector('svg')`; must(await page.eval(`${clock}.getCurrentTime() > 0.3 && !${clock}.animationsPaused()`), 'not moving'); await page.click('.step-picture button'); must(await page.eval(`${clock}.animationsPaused() && document.querySelector('.step-picture button').textContent === 'Play'`), 'not paused'); await page.click('.step-picture button'); must(await page.eval(`!${clock}.animationsPaused()`), 'not resumed'); await shot('guide-drawings'); for (const id of ['cpr-child', 'choking', 'choking-baby', 'bleeding', 'shock']) { await page.eval(`(location.hash = '#guide=${id}', 0)`); await page.until(`decodeURIComponent(location.hash) === '#guide=${id}' && document.querySelectorAll('.step-picture svg').length > 1`, id); } await page.media({}); });
  await test('an illustrated emergency step keeps its words and drawing on reconnect', async () => {
    await page.eval(`(location.hash = '#guide=stroke', 0)`);
    await page.until(`document.querySelector('#page-title').textContent === 'Stroke' && document.querySelectorAll('.steps .step-picture svg').length === 4`);
    const template = require('../../content/guides-first-aid.js').find(g => g.id === 'stroke').blocks.find(b => b[0] === 'steps').slice(1);
    const number = await page.eval(`document.querySelector('#sos-call').getAttribute('href').slice(4)`);
    const expected = template.map(item => item[0].replace('{emergency}', number));
    const words = `[...document.querySelectorAll('.guide ol.steps > li')].map(li => li.firstChild.nodeValue)`;
    must(JSON.stringify(await page.eval(words)) === JSON.stringify(expected), 'incomplete step text');
    await page.eval(`window.beforeRefresh = { title: document.querySelector('#sos-title').firstChild, drawing: document.querySelector('.steps li:last-child svg') };
      window.dispatchEvent(new Event('online'))`);
    await page.until(`!window.beforeRefresh.title.isConnected`, 'emergency strip refresh');
    must(await page.eval(`window.beforeRefresh.drawing === document.querySelector('.steps li:last-child svg') && window.beforeRefresh.drawing.getAttribute('aria-label').length > 0`), 'drawing replaced or lost its description');
    must(JSON.stringify(await page.eval(words)) === JSON.stringify(expected), 'step words changed on reconnect');
    await page.eval('delete window.beforeRefresh');
  });
  await test('search finds a guide by a word and opens the guide itself', async () => { await page.type('#search-input', 'choking baby'); await page.click('#search-form button'); await page.until(`document.querySelector('[data-testid="search-results-list"] a')`); must((await text('[data-testid="search-results-list"] a strong')).includes('Choking: baby'), await text('[data-testid="search-results-list"]')); await page.click('[data-testid="search-results-list"] a'); await page.until(`location.hash === '#guide=choking-baby'`); });
  await test('search without a hit says so, and shows typed code as text', async () => { await page.eval(`(location.hash = '#search=' + encodeURIComponent('<b>zzqq</b>'), 0)`); await page.until(`(document.querySelector('[data-testid="search-count"]') || {}).textContent.includes('zzqq')`); must(!(await page.eval(`document.querySelector('#page b')`)), 'markup got in'); });
  await test('calculators: right results, and a refusal of nonsense', async () => { await page.eval(`(location.hash = '#view=calculators', 0)`); await page.until(`document.querySelector('#water-people')`); await page.type('#water-people', '3'); await page.type('#water-days', '3'); must((await text('[data-testid="water-result"]')) === '9 gallons (35 liters)', await text('[data-testid="water-result"]')); await page.type('#water-people', '-1'); must((await text('[data-testid="water-result"]')).startsWith('Check'), 'accepted -1'); await page.type('#battery-size', '100'); await page.type('#battery-unit', 'wh'); await page.type('#battery-load', '10'); must((await text('[data-testid="battery-result"]')).startsWith('About 7 hours'), await text('[data-testid="battery-result"]')); });
  await test('games: three in a row can be won', async () => { await page.eval(`(location.hash = '#view=games', 0)`); await page.until(`document.querySelectorAll('.game-cell').length === 9`); for (const i of [0, 3, 1, 4, 2]) await page.eval(`document.querySelectorAll('.game-cell')[${i}].click()`); must((await text('[data-testid="line-status"]')) === 'X wins', await text('[data-testid="line-status"]')); });
  await test('games: a refresh doesn\'t take the game away', async () => { await page.eval(`window.dispatchEvent(new Event('online'))`); await wait(500); must((await text('[data-testid="line-status"]')) === 'X wins', 'reset'); });
  await test('Spanish: page, guides and page language change, and stay after a reload', async () => { await page.go(`${device.guest}/`); await page.until(`document.querySelector('.shortcut')`); await page.click('#lang-toggle'); await page.until(`document.querySelector('[data-topic="water"] strong').textContent === 'Agua' && document.querySelector('.shortcut span').textContent === 'RCP'`); must(await page.eval(`document.documentElement.lang`) === 'es', 'lang'); await page.send('Page.reload'); await page.until(`document.querySelector('[data-topic="water"]') && document.querySelector('[data-topic="water"] strong').textContent === 'Agua'`); await shot('guest-390-spanish'); await page.click('#lang-toggle'); });

  /* ---- Failures ---- */
  const failing = async (name, fault, state, prepare) => test(`MINI-01: ${name}`, async () => { await open(); if (prepare !== 'keep') { page.origins = [device.guest]; await page.fresh(); } device.control.fault = (r) => (r.path.endsWith('/bootstrap') ? fault : null); await page.go(`${device.guest}/`); await page.until(`document.querySelector('#hotspot-led').dataset.state === '${state}' && !document.querySelector('#state').hidden`, `state ${state}`, 15000); await page.until(`document.querySelectorAll('.shortcut').length === 6`, 'guides'); must(!(await page.eval(`document.querySelector('.notice')`)) || state === 'saved', 'notices from nowhere'); device.control.fault = null; await page.click('#state-retry'); await page.until(`document.querySelector('#hotspot-led').dataset.state === 'live' && document.querySelector('#state').hidden`, 'recovery'); });
  await failing('HTTP 503 shows a clear degraded state, guides still work, and it recovers', { status: 503, body: '{}' }, 'none');
  await failing('valid JSON with missing fields is not accepted', { status: 200, body: '{"schema":"liferaft.public-catalog/1"}' }, 'none');
  await failing('something other than JSON is not accepted', { status: 200, type: 'text/html', body: '<h1>Router login</h1>' }, 'none');
  await failing('a dropped connection is reported', 'drop', 'none');
  await failing('no answer at all is reported after 8 seconds', 'hang', 'none');
  await failing('with a saved catalog, its age is shown', 'drop', 'saved', 'keep');
  await test('MINI-01: keyboard Retry keeps focus when the warning changes', async () => {
    await open();
    page.origins = [device.guest];
    await page.fresh();
    const words = require('../src/locales/guest.en.json');
    let fault = 'drop';
    device.control.fault = r => r.path.endsWith('/bootstrap') ? fault : null;
    try {
      await page.go(`${device.guest}/`);
      await page.until(`document.querySelector('#state p').textContent === ${JSON.stringify(words['state.none.text'])}`);
      await page.eval(`document.querySelector('#state-retry').focus()`);
      fault = { status: 200, body: '{}' };
      await page.key('Enter');
      await page.until(`document.querySelector('#state p').textContent === ${JSON.stringify(words['state.invalid.text'])}`);
      must(await page.eval(`document.activeElement.matches('#state-retry') && !document.querySelector('#state').hidden`), 'Retry lost focus');
      fault = null;
      await page.key('Enter');
      await page.until(`document.querySelector('#state').hidden && document.querySelector('#hotspot-led').dataset.state === 'live'`);
    } finally { device.control.fault = null; }
  });
  await test('MINI-01: a late old answer never replaces a newer one', async () => {
    // The old request must actually start before the new refresh. A client
    // may defer fetch to a microtask and cancel it before the wire otherwise.
    for (const legacy of [false, true]) {
      await open();
      const old = JSON.parse(JSON.stringify(await (await fetch(`${device.guest}/api/v1/public/bootstrap`)).json()));
      const newer = JSON.parse(JSON.stringify(old));
      old.announcements = [notice(9, 'urgent')];
      newer.announcements = [notice(8, 'info')];
      // Capture the actual refresh promise returned by the registered online
      // event listener. This preserves event dispatch, including cancellation,
      // while allowing the test to wait for the full request/read/render chain.
      await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
        const add = window.addEventListener;
        window.addEventListener = function (type, listener, options) {
          if (type !== 'online' || typeof listener !== 'function') return add.call(this, type, listener, options);
          return add.call(this, type, function (event) {
            const promise = listener.call(this, event);
            const fixture = window.staleFixture;
            if (fixture && promise && typeof promise.then === 'function') {
              const call = { settled: false, failed: false };
              fixture.refreshes.push(call);
              promise.then(() => { call.settled = true; }, () => { call.failed = true; call.settled = true; });
            }
            return promise;
          }, options);
        };
      })()` });
      await page.go(`${device.guest}/`);
      await page.until(`document.querySelector('#hotspot-led').dataset.state === 'live'`);
      await page.eval(`(() => {
        if (${legacy}) window.AbortController = undefined;
        const real = window.fetch;
        window.staleFixture = { started: 0, released: false, oldBodyReads: 0, oldBodyRead: false, refreshes: [] };
        window.fetch = (p, o) => {
          if (!String(p).endsWith('bootstrap')) return real(p, o);
          const fixture = window.staleFixture;
          fixture.started += 1;
          if (fixture.started === 1) {
            fixture.oldSignal = o && o.signal;
            return new Promise(ok => {
              fixture.release = () => {
                fixture.released = true;
                const response = new Response(${JSON.stringify(JSON.stringify(old))}, { status: 200 });
                const text = response.text.bind(response);
                response.text = () => {
                  fixture.oldBodyReads += 1;
                  return text().then(body => { fixture.oldBodyRead = true; return body; });
                };
                ok(response);
              };
            });
          }
          return Promise.resolve(new Response(${JSON.stringify(JSON.stringify(newer))}, { status: 200 }));
        };
        window.dispatchEvent(new Event('online'));
      })()`);
      await page.until(`window.staleFixture.started === 1 && window.staleFixture.refreshes.length === 1 && typeof window.staleFixture.release === 'function'`, 'old request actually started');
      await page.eval(`window.dispatchEvent(new Event('online'))`);
      const newest = `document.querySelector('#hotspot-led').dataset.state === 'live' && !document.querySelector('#info-line').hidden && document.querySelector('#info-line').textContent.includes('Example 8') && !document.querySelector('.notice.urgent')`;
      await page.until(`window.staleFixture.started === 2 && window.staleFixture.refreshes.length === 2 && window.staleFixture.refreshes[1].settled && !window.staleFixture.refreshes[1].failed && (${newest})`, 'newer catalog applied before old response');
      const settledBeforeRelease = await page.eval(`window.staleFixture.refreshes[0].settled`);
      if (legacy) must(!settledBeforeRelease, 'legacy old refresh must be held until its response arrives');
      await page.eval(`window.staleFixture.release()`);
      await page.until(`window.staleFixture.refreshes[0].settled`, 'actual old refresh promise settled after release');
      const evidence = await page.eval(`(() => {
        const f = window.staleFixture;
        return { released: f.released, read: f.oldBodyRead, reads: f.oldBodyReads, failed: f.refreshes[0].failed,
          aborted: !!(f.oldSignal && f.oldSignal.aborted), started: f.started };
      })()`);
      must(evidence.released && !evidence.failed && evidence.started === 2, 'both refreshes actually completed');
      if (legacy) must(evidence.read && evidence.reads === 1, 'legacy old response body was read before refresh settlement');
      else must((evidence.read && evidence.reads === 1) || (settledBeforeRelease && evidence.aborted && evidence.reads === 0), 'native old refresh settled after read or cancellation');
      must(await page.eval(`(${newest}) && !document.querySelector('.notice.urgent')`), 'the old answer won' + (legacy ? ' without AbortController' : ''));
    }
  });
  await test('hotspot lost while reading: the open guide stays, the state is honest', async () => { await open(`${device.guest}/#guide=bleeding`); await page.until(`document.querySelector('.guide') && document.querySelector('#hotspot-led').dataset.state === 'live'`); device.control.down.guest = true; await page.eval(`window.dispatchEvent(new Event('online'))`); await page.until(`document.querySelector('#hotspot-led').dataset.state === 'saved'`); await page.eval(`(location.hash = '#guide=burns', 0)`); await page.until(`document.querySelector('#page-title').textContent === 'Burns' && document.querySelector('.guide')`); device.control.down.guest = false; });
  await test('cold start with a reachable Mini and no internet', async () => { await open(); await page.send('Network.setBlockedURLs', { urls: ['https://*'] }); await page.go(`${device.guest}/`); await page.until(`document.querySelectorAll('.shortcut').length === 6`); });
  await test('missing guide file: says so and offers the essentials', async () => { await open(); await page.fresh(); device.control.fault = (r) => (r.path.includes('guides-') ? { status: 404, body: '{}' } : null); await page.go(`${device.guest}/`); await page.until(`document.querySelector('#shortcuts [role="alert"] a[href="offline.html"]')`); device.control.fault = null; await page.click('#shortcuts button'); await page.until(`document.querySelectorAll('.shortcut').length === 6`); });
  await test('a slow Mini (400 ms for every file) still gets there', async () => { await open(); await page.fresh(); device.control.delay = 400; await page.go(`${device.guest}/`); await page.until(`document.querySelectorAll('.shortcut').length === 6 && document.querySelector('#hotspot-led').dataset.state === 'live'`, 'loaded', 15000); device.control.delay = 0; });
  await test('new Mini software: the page asks for a reload', async () => { device.backend.setVersion('0.1.1'); await open(`${device.guest}/`); await page.until(`document.querySelector('#state').textContent.includes('Reload')`); device.backend.setVersion('0.1.0-alpha.1'); });
  await test('the guides around the home show their drawings inside the page width', async () => { for (const [guide, count] of [['water-safe', 3], ['fire', 3], ['flood', 2], ['generator-co', 2]]) { await page.eval(`(location.hash = '#guide=${guide}', 0)`); await page.until(`document.querySelectorAll('.step-picture svg').length === ${count}`); must(await page.eval(`[...document.querySelectorAll('.step-picture svg')].every((s) => s.getAttribute('aria-label').length > 20 && s.getBoundingClientRect().width > 150 && s.getBoundingClientRect().right <= innerWidth)`), `a drawing in ${guide} is missing its description or size`); } });
  await test('essential guides work without scripts and as a saved file', async () => { await open(); await page.send('Emulation.setScriptExecutionDisabled', { value: true }); const r = await fetch(`${device.guest}/offline.html`); const html = await r.text(); must(!/<script|src=|<link/.test(html), 'needs other files'); await page.send('Page.navigate', { url: `${device.guest}/offline.html` }); await wait(600); await page.send('Emulation.setScriptExecutionDisabled', { value: false }); must(await page.eval(`document.querySelectorAll('article li svg.pic[aria-label]').length >= 12 && !document.querySelector('animate, animateTransform')`), 'the drawings on the one-page guides'); must(await page.eval(`document.querySelectorAll('article').length === 12 && getComputedStyle(document.querySelector('header')).backgroundColor === 'rgb(8, 63, 66)'`), 'content or style missing'); });

  /* ---- Message board ---- */
  const post = (text, extra = {}) => request(device.guest, 'POST', '/api/v1/public/messages', { headers: { 'Content-Type': 'application/json', 'X-Life-Raft': '1' }, body: { schema: 'liferaft.message-post/1', name: 'Nutria Azul', text, category: 'general', reply_to: null, ...extra } });
  const send = async (words) => { await page.type('#board-text', words); await page.click('[data-testid="board-send"]'); await page.until(`!document.querySelector('[data-testid="board-send"]').disabled`); return text('#board-status'); };
  await test('board: off at first, with no link on the home page', async () => { await open(`${device.guest}/`); await page.until(`document.querySelector('#hotspot-led').dataset.state === 'live'`); must(await page.eval(`document.querySelector('#board-line').hidden`), 'a link shows'); await page.eval(`(location.hash = '#view=messages', 0)`); await page.until(`document.querySelector('[data-testid="board-off"]')`, 'says it is off'); });
  await test('are you OK: the home page asks, a guest answers, and the phone keeps what it sent', async () => {
    await open(`${device.guest}/`); await page.until(`document.querySelector('#safety-line') && !document.querySelector('#safety-line').hidden`, 'link'); await page.click('#safety-line'); await page.until(`document.querySelector('#safety-form')`);
    await page.click('[data-testid="safety-ok"]'); must((await text('#safety-status')).includes('name'), 'sent without a name');
    await page.type('#safety-name', 'Amber Otter'); await page.type('#safety-note', '<b>Fictional</b> at the back door');
    await page.click('[data-testid="safety-help"]'); await page.until(`(document.querySelector('#safety-status') || {}).textContent.includes('you need help')`, 'sent');
    await page.click('[data-testid="safety-ok"]'); await page.until(`document.querySelector('#safety-status').textContent.includes('you’re OK')`, 'changed');
    must(device.backend.state().safety.answers.length === 1, 'one phone, one answer');
    await page.send('Page.reload'); await page.until(`document.querySelector('#safety-name')`); must(await page.eval(`document.querySelector('#safety-name').value === 'Amber Otter' && !document.querySelector('#safety-status').hidden`), 'forgotten');
    await shot('guest-390-safety');
  });
  await test('find each other: the card stays on the phone and nothing is sent', async () => {
    await open(`${device.guest}/#view=meet`); await page.until(`document.querySelector('#meet-card')`);
    const before = device.control.log.length;
    await page.type('#meet-where', 'Fictional: the library steps'); await page.send('Page.reload'); await page.until(`(document.querySelector('#meet-where') || {}).value === 'Fictional: the library steps'`, 'kept');
    must(!device.control.log.slice(before).some((line) => line.includes('POST')), 'something was sent');
    await page.click('[data-testid="meet-clear"]'); must(await page.eval(`document.querySelector('#meet-where').value === '' && localStorage.getItem('lrm_meet') === null`), 'not cleared');
  });
  await restartWith((s) => { s.board = { mode: 'on', approve: false, hours: 48, letters: 280 }; s.version = device.table.version; });
  await test('board: a guest writes and sees it, and typed code stays text', async () => {
    await open(`${device.guest}/`); await page.until(`!document.querySelector('#board-line').hidden`, 'link'); await page.click('#board-line'); await page.until(`document.querySelector('#board-compose') && document.querySelector('[data-testid="board-empty"]')`, 'empty board');
    await page.click('[data-testid="board-send"]'); must((await text('#board-status')).includes('name'), 'sent without a name');
    await page.click('[data-testid="board-nickname"]'); const nick = await page.eval(`document.querySelector('#board-name').value`); must(/^\S+ \S+$/.test(nick), 'nickname ' + nick);
    await page.type('#board-name', 'Amber Otter'); const said = await send('<img src=x onerror="window.hacked=1"> Fictional: water at the gym'); must(said === 'Posted.', said);
    await page.until(`document.querySelector('.post .post-text')`, 'listed');
    must(await page.eval(`!window.hacked && !document.querySelector('.post img') && document.querySelector('.post .post-text').textContent.includes('<img') && document.querySelector('#board-text').value === ''`), 'ran, or the draft stayed');
    await shot('guest-390-board');
  });
  await test('board: reply and report; the phone keeps the name, never the messages', async () => {
    await page.click('[data-testid="board-reply"]'); await page.until(`document.querySelector('[data-testid="board-replying"]')`); await send('Fictional: thank you'); await page.until(`document.querySelector('.replies .post')`, 'reply under it');
    await page.click('[data-testid="board-report"]'); await page.until(`document.querySelector('.post-actions').textContent.includes('Reported')`, 'reported'); must(device.backend.state().messages.some((m) => m.reports === 1), 'not counted');
    const kept = await page.eval(`JSON.stringify(localStorage)`); must(kept.includes('Amber Otter') && !kept.includes('Fictional'), kept.slice(0, 200));
  });
  await test('board: news arrives without taking away what is being typed', async () => {
    await page.eval(`(document.querySelector('#board-text').focus(), 0)`); await page.type('#board-text', 'half written'); must((await post('Fictional: from another phone ' + 'x'.repeat(200), { name: 'W'.repeat(24) })).status === 200, 'post');
    await page.eval(`window.dispatchEvent(new Event('online'))`); await page.until(`document.querySelector('#board-list').textContent.includes('another phone')`, 'new message');
    must(await page.eval(`document.querySelector('#board-text').value === 'half written' && document.activeElement.id === 'board-text'`), 'typing lost');
  });
  await test('board: posting too fast says how long to wait, and keeps the words', async () => {
    let said = ''; for (let i = 0; i < 6 && !said.includes('too fast'); i += 1) said = await send(`Fictional ${i}`);
    must(said.includes('too fast') && said.includes('Try again in') && (await page.eval(`document.querySelector('#board-text').value.startsWith('Fictional')`)), said);
  });

  await test('the bottom of the page names the version and links to what changed; without a card, maps say why', async () => {
    const version = fs.readFileSync(path.join(__dirname, '..', '..', 'VERSION'), 'utf8').trim();
    await restartWith((s) => { s.storage = 'none'; });
    await open(`${device.guest}/#view=maps`); await page.until(`(document.querySelector('#page') || {}).textContent.includes('memory card')`, 'why there are no maps');
    must((await text('footer')).includes(`Life Raft Mini ${version}`), await text('footer'));
    await page.click('footer a[href="changes.html"]'); await page.until(`location.pathname === '/changes.html' && document.querySelectorAll('h3').length > 3`, 'the changes');
    const shown = await text('main'); must(shown.includes(version) && shown.includes('Novedades') && shown.includes('liferaft.page/'), 'changes missing');
    const c = await page.eval(CONTRAST); must(!c.bad.length, c.bad.join('; '));
    must(await page.eval(`document.querySelector('header img').naturalWidth > 0`), 'no logo');
    await page.size(320, 568); const l = await page.eval(LAYOUT); must(!l.wide.length, l.wide.join()); await page.size(390, 844);
    await restartWith((s) => { s.storage = 'ok'; });
  });

  /* ---- Look and access ---- */
  const looks = [['light', 'normal'], ['dark', 'normal'], ['light', 'high'], ['dark', 'high']];
  const sweep = async (label, views, go) => { let measured = 0; for (const [theme, contrast] of looks) for (const lang of ['en', 'es']) { await page.eval(`localStorage.setItem('lrm_prefs', JSON.stringify({ theme: '${theme}', contrast: '${contrast}', text: 'normal', lang: '${lang}' }))`); await page.send('Page.reload'); await wait(250); for (const v of views) { await go(v); const c = await page.eval(CONTRAST); measured += c.n; must(!c.bad.length, `${label} ${v} ${theme} ${contrast} ${lang}: ${c.bad.slice(0, 4).join('; ')}`); must(!(await page.eval(NAMES)).length, `${v}: control without a name ${(await page.eval(NAMES))[0]}`); } } return `${measured} texts measured`; };
  await open(`${device.guest}/`); const guestView = async (v) => { await page.eval(`(location.hash = '${v}', 0)`); await page.until(v ? `!document.querySelector('#page').hidden && document.querySelector('#page-title') && document.querySelector('#page').textContent.length > document.querySelector('#page-title').textContent.length + 15` : `document.querySelectorAll('.shortcut').length === 6`, v); };
  const GUEST_VIEWS = ['', '#view=first_aid', '#view=checklists', '#guide=check-storm', '#guide=cpr-adult', '#guide=burns', '#guide=water-safe', '#guide=units', '#view=calculators', '#view=games', '#view=bookmark', '#view=downloads', '#view=notices', '#view=messages', '#view=safety', '#view=meet', '#search=water', '#view=maps'];
  await test('contrast of every guest text in light, dark and high contrast, both languages', () => sweep('guest', GUEST_VIEWS, guestView));
  await test('a dark phone never flashes light before the script runs', async () => { const p = await browser.tab(); await p.media({ 'prefers-color-scheme': 'dark' }); await p.send('Emulation.setScriptExecutionDisabled', { value: true }); await p.send('Page.navigate', { url: `${device.guest}/` }); await wait(700); await p.send('Emulation.setScriptExecutionDisabled', { value: false }); const c = await p.eval(`getComputedStyle(document.body).backgroundColor`); must(c === 'rgb(11, 19, 24)', c); });
  await test('high contrast works with an automatic dark theme', async () => { await page.media({ 'prefers-color-scheme': 'dark' }); await page.eval(`localStorage.setItem('lrm_prefs', JSON.stringify({ theme: 'auto', contrast: 'high', text: 'normal', lang: 'en' }))`); await page.go('about:blank'); await page.go(`${device.guest}/`); await page.until(`document.querySelectorAll('.shortcut').length === 6`); must(await page.eval(`getComputedStyle(document.body).backgroundColor`) === 'rgb(0, 0, 0)', 'not applied'); await page.media({ 'prefers-color-scheme': 'light' }); });
  await test('no page is too wide and no button too small, 320 to 1280 px, normal and large text', async () => { for (const size of ['normal', 'large']) for (const [w, h] of [[320, 568], [375, 667], [390, 844], [430, 932], [844, 390], [768, 1024], [1280, 800]]) { await page.size(w, h, w < 1000); await page.eval(`localStorage.setItem('lrm_prefs', JSON.stringify({ theme: 'light', contrast: 'normal', text: '${size}', lang: 'es' }))`); await page.send('Page.reload'); await wait(200); for (const v of GUEST_VIEWS) { await guestView(v); const l = await page.eval(LAYOUT); must(!l.wide.length && !l.scroll && !l.small.length, `${v} ${w} px ${size}: ${JSON.stringify(l)}`); } } });
  // Another tab was opened for the no-flash test. Foreground this tab so keyboard focus
  // and animation clocks are measured in the page a guest is actually viewing.
  await page.send('Page.bringToFront');
  await test('keyboard: skip link first, visible focus, Enter opens a guide', async () => { await page.size(390, 844); await page.eval(`localStorage.removeItem('lrm_prefs')`); await page.go('about:blank'); await page.go(`${device.guest}/`); await page.until(`document.querySelectorAll('.shortcut').length === 6`); await page.key('Tab'); must(await page.eval(`document.activeElement.id`) === 'skip', await page.eval(`document.activeElement.outerHTML.slice(0,80)`)); for (let i = 0; i < 25 && !(await page.eval(`document.activeElement.matches('.shortcut')`)); i += 1) { await page.key('Tab'); const s = await page.eval(`getComputedStyle(document.activeElement).outlineStyle`); must(s === 'solid' || s === 'auto', `no focus ring: ${await page.eval('document.activeElement.outerHTML.slice(0,90)')}`); } await page.key('Enter'); await page.until(`document.querySelector('.guide')`); must(await page.eval(`document.activeElement.id`) === 'page-title', 'focus did not move to the title'); });
  await test('reduced motion is respected', async () => {
    await page.send('Page.bringToFront');
    await page.media({ 'prefers-reduced-motion': 'no-preference' });
    const motion = `[...document.querySelectorAll('.step-picture button')].map((b) => { const svg = b.parentElement.querySelector('svg'); return { label: b.textContent, paused: svg.animationsPaused(), time: svg.getCurrentTime() }; })`;
    const still = async () => {
      const states = await page.eval(motion);
      must(states.length === 2 && states.every((s) => s.label === 'Play' && s.paused && s.time === 0), 'a drawing moves unasked: ' + JSON.stringify(states));
    };
    // Start with a fresh normal-motion guide, then change the preference while it stays open.
    await page.eval(`(location.hash = '', 0)`);
    await page.until(`!document.querySelector('#home').hidden && document.querySelectorAll('.shortcut').length === 6`);
    await page.eval(`(location.hash = '#guide=cpr-adult', 0)`);
    await page.until(`!document.querySelector('#page').hidden && document.querySelectorAll('.step-picture svg').length === 4`);
    await wait(600);
    const normal = await page.eval(motion);
    must(normal.length === 2 && normal.every((s) => s.label === 'Pause' && !s.paused && s.time > 0.3), 'normal-motion guide did not autoplay: ' + JSON.stringify(normal));
    await page.media({ 'prefers-reduced-motion': 'reduce' });
    must(await page.eval(`getComputedStyle(document.querySelector('#lang-toggle')).transitionDuration`) === '0s', 'moves');
    await wait(600);
    await still();
    await page.click('.step-picture button');
    await wait(600);
    const playing = await page.eval(motion);
    must(playing[0].label === 'Pause' && !playing[0].paused && playing[0].time > 0.3, 'opt-in Play did not start the clock');
    must(playing[1].label === 'Play' && playing[1].paused && playing[1].time === 0, 'a second drawing started unasked');
    await page.click('.step-picture button');
    const paused = (await page.eval(motion))[0];
    await wait(300);
    must(paused.label === 'Play' && paused.paused && (await page.eval(motion))[0].time === paused.time, 'opt-in Pause did not freeze the clock');
    await page.eval(`(location.hash = '', 0)`);
    await page.until(`!document.querySelector('#home').hidden && document.querySelectorAll('.shortcut').length === 6`);
    await page.eval(`(location.hash = '#guide=cpr-adult', 0)`);
    await page.until(`!document.querySelector('#page').hidden && document.querySelectorAll('.step-picture svg').length === 4`);
    await wait(600);
    await still();
    await page.eval(`(location.hash = '', 0)`);
    await page.until(`!document.querySelector('#home').hidden && document.querySelectorAll('.shortcut').length === 6`);
    await page.media({ 'prefers-color-scheme': 'light' });
  });
  await page.eval(`localStorage.setItem('lrm_prefs', JSON.stringify({ theme: 'dark', contrast: 'normal', text: 'normal', lang: 'en' }))`); await page.go('about:blank'); await page.go(`${device.guest}/`); await page.until(`document.querySelectorAll('.shortcut').length === 6`); await shot('guest-390-dark'); await page.size(1280, 800, false); await wait(200); await shot('guest-1280-dark');
  await test('MINI-02: the guest page names no owner address, and guests can\'t load owner files', async () => { const names = device.table.files.filter((f) => !f.surfaces.includes('guest')); for (const f of names) for (const at of f.served_at) must((await fetch(device.guest + at)).status === 404, at); for (const f of device.table.files.filter((x) => x.surfaces.includes('guest') && /\.(html|js|css)$/.test(x.path))) { const body = await (await fetch(device.guest + f.served_at[0])).text(); must(!/api\/v1\/(admin|setup)|['"]\/?(admin|setup)['"]|\bpassphrase\b|\brecovery_code\b|setup-main|admin-main/.test(body), `${f.path} names something private`); } return `${names.length} owner files refused`; });
  await test('unchanged files are not sent again, changed names never collide', async () => { for (const f of device.table.files) { const base = f.surfaces.includes('guest') ? device.guest : null; if (!base) continue; const a = await fetch(base + f.served_at[0]); const b = await fetch(base + f.served_at[0], { headers: { 'If-None-Match': a.headers.get('etag') } }); must(b.status === 304, f.path); must(/immutable/.test(a.headers.get('cache-control')) === /\.[0-9a-f]{10}\./.test(f.path), `${f.path}: ${a.headers.get('cache-control')}`); } });

  /* ---- The home page as the owner arranged it ---- */
  const later = Math.floor(Date.now() / 1000) + 3600;
  const arranged = { theme: 'forest', name: 'Example <i>Hall</i>', welcome: { en: 'Welcome <b>friends</b>', es: 'Bienvenidos' }, hidden: ['water', 'games'], featured: ['guide:water-safe'] };
  await restartWith((s) => { s.home = arranged; s.notices = [notice(1, 'urgent'), notice(2, 'important', { category: 'safety' }), notice(3, 'info', { pinned: true }), notice(4, 'info', { starts: later })]; });
  device.backend.setClock(later - 3600);
  await open(`${device.guest}/`); await page.until(`document.querySelector('#home-title').textContent.includes('Hall')`, 'the hub name');
  await page.eval(`localStorage.setItem('lrm_prefs', JSON.stringify({ theme: 'light', contrast: 'normal', text: 'normal', lang: 'en' }))`); await page.send('Page.reload'); await page.until(`document.querySelectorAll('.shortcut').length === 6 && document.querySelector('#home-title').textContent.includes('Hall')`);
  await test('home: the name and welcome show as written, in the chosen colors', async () => { const seen = await page.eval(`({ name: document.querySelector('#home-title').textContent, welcome: document.querySelector('#welcome-text').textContent, tags: document.querySelectorAll('#home-title *, #welcome-text *').length, palette: document.documentElement.dataset.palette, title: document.title })`); must(seen.name === 'Example <i>Hall</i>' && seen.welcome === 'Welcome <b>friends</b>' && seen.tags === 0 && seen.palette === 'forest' && seen.title.includes('Hall'), JSON.stringify(seen)); });
  await shot('guest-390-home-arranged');
  await test('home: what is featured and important comes first, and a later notice waits', async () => { const seen = await page.eval(`({ urgent: document.querySelector('#urgent .notice.urgent') !== null, short: [...document.querySelectorAll('#pinned [data-notice]')].map((n) => n.dataset.notice).join(), featured: [...document.querySelectorAll('#featured-list a')].map((a) => a.getAttribute('href')).join(), later: document.body.textContent.includes('Example 4') })`); must(seen.urgent && seen.short === 'n-00000003,n-00000002' && seen.featured === '#guide=water-safe' && !seen.later, JSON.stringify(seen)); });
  await test('home: a hidden topic leaves the page, and search still finds its guides', async () => { must(await page.eval(`!document.querySelector('[data-topic="water"], [data-topic="games"]') && document.querySelector('[data-topic="food"]') !== null`), 'tiles'); await page.type('#search-input', 'water'); await page.click('#search-form button'); await page.until(`document.querySelector('#page a[href="#guide=water-safe"]')`, 'found'); });
  await test('urgent notices stand above other pages, and once on the list of notices', async () => { await page.eval(`(location.hash = '#view=food', 0)`); await page.until(`document.querySelector('#page-title') && document.querySelector('#urgent .notice.urgent')`, 'above the food page'); await page.eval(`(location.hash = '#view=notices', 0)`); await page.until(`document.querySelectorAll('#page .notice').length === 3`, 'three notices'); must(await page.eval(`!document.querySelector('#urgent .notice') && document.querySelectorAll('.notice.urgent').length === 1 && [...document.querySelectorAll('#page .notice')].map((n) => n.dataset.notice).join() === 'n-00000001,n-00000003,n-00000002'`), 'order or twice'); await shot('guest-390-notices'); });
  for (const theme of ['forest', 'indigo']) {
    await restartWith((s) => { s.home = { ...arranged, theme }; });
    await open(`${device.guest}/`); await page.until(`document.documentElement.dataset.palette === '${theme}'`, theme);
    await test(`contrast with the ${theme} colors in light, dark and high contrast`, () => sweep(theme, ['', '#view=notices', '#guide=water-safe', '#view=calculators'], async (v) => { await guestView(v); await page.until(`document.documentElement.dataset.palette === '${theme}'`, theme); }));
  }
  await page.eval(`localStorage.removeItem('lrm_prefs')`);

  /* ---- Setup ---- */
  device.stop(); device = await start(folder); await open(`${device.owner}/`);
  await test('setup: the owner network leads to the setup page', async () => page.until(`location.pathname === '/setup' && document.querySelector('#setup-form')`));
  const next = () => page.click('#setup-next'); const step = (n) => page.until(`document.querySelector('.stepper li:nth-child(${n}).now')`, `step ${n}`);
  await shot('setup-390-start');
  await test('setup: imports a minimal YAML profile and generates distinct secrets without saving', async () => {
    await page.click('details summary');
    await page.eval("(() => {const dt=new DataTransfer();dt.items.add(new File(['x'.repeat(8193)],'too-big.yaml'));const f=document.querySelector('#setup-profile-file');f.files=dt.files;f.dispatchEvent(new Event('change'));})()");
    must(await page.eval("document.querySelector('#setup-profile').value === ''"), 'oversize profile loaded');
    await page.eval("(() => {const dt=new DataTransfer();dt.items.add(new File(['schema_version: 1'],'example.yaml'));const f=document.querySelector('#setup-profile-file');f.files=dt.files;f.dispatchEvent(new Event('change'));})()");
    await page.until("document.querySelector('#setup-profile').value === 'schema_version: 1'");
    await page.type('#setup-profile', 'schema_version: 1');
    await page.click('#setup-import'); await step(2);
    must(await page.eval("document.querySelector('#wiz-pass').value.length === 35 && document.querySelector('#wiz-pass').value === document.querySelector('#wiz-pass2').value"), 'generated passphrase missing');
    await page.click('#setup-generate');
    must(await page.eval("document.querySelector('#wiz-pass').type === 'text'"), 'generated value cannot be saved');
    await page.click('#setup-reveal');
    must(await page.eval("document.querySelector('#wiz-pass').type === 'password'"), 'passphrase still visible');
    must(device.backend.surface('owner') === 'setup', 'profile saved too soon');
    await page.click('#setup-back'); await step(1);
  });
  await test('setup: secure defaults are a single action and still need final confirmation', async () => {
    await page.click('details summary'); await page.click('#setup-default-profile'); await step(2);
    must(await page.eval("document.querySelector('#wiz-pass').value.length === 35"), 'no generated passphrase');
    must(device.backend.surface('owner') === 'setup', 'defaults committed too soon');
    await page.click('#setup-back'); await step(1);
  });
  await test('setup: a profile with faults says which lines, and nothing is taken', async () => {
    await page.click('details summary'); await page.type('#setup-profile', 'schema_version: 2\ndevice:\n  hardware: esp32-classic-4mb\nguest:\n  max_guests: 99'); await page.click('#setup-import');
    await page.until('document.querySelectorAll("#setup-profile-faults li").length > 0');
    const said = await text('#setup-profile-faults'); must(said.includes('guest.max_guests') && /5/.test(said), said);
    must(await page.eval('!!document.querySelector("#setup-profile")'), 'moved on');
  });
  await test('setup: named secrets come from their own file and fill the passwords', async () => {
    await page.eval('(() => {const dt=new DataTransfer();dt.items.add(new File(["owner_passphrase: \\"fictional owner words 7\\""],"secrets.yaml"));const f=document.querySelector("#setup-secrets-file");f.files=dt.files;f.dispatchEvent(new Event("change"));})()');
    await page.until('document.querySelector("#setup-secrets").value.length > 10');
    await page.type('#setup-profile', 'schema_version: 2\nowner:\n  password: !secret owner_passphrase'); await page.click('#setup-import'); await step(2);
    must(await page.eval('document.querySelector("#wiz-pass").value === "fictional owner words 7"'), 'secret not used');
    await page.click('#setup-back'); await step(1);
  });
  await test('setup: weak and different passphrases are refused in the page', async () => { await next(); await step(2); await page.type('#wiz-pass', 'short'); await next(); must((await text('#wiz-pass-problem')).includes('12'), 'no reason'); await page.type('#wiz-pass', PASS); await page.type('#wiz-pass2', 'different one 123'); await next(); must((await text('#wiz-pass2-problem')).length > 5, 'no reason'); await page.type('#wiz-pass2', PASS); await next(); await step(3); });
  await test('setup: going back keeps what was typed', async () => { await page.type('#wiz-ssid', 'Example Raft'); await page.type('#wiz-hotspot-password', 'CANARY-guest-9'); await page.click('#setup-back'); await step(2); must(await page.eval(`document.querySelector('#wiz-pass').value`) === PASS, 'lost'); await next(); await step(3); must(await page.eval(`document.querySelector('#wiz-ssid').value`) === 'Example Raft', 'lost'); await next(); await step(4); });
  await test('setup: nothing is stored before the last step', async () => { await page.type('#wiz-country', 'US'); must(await page.eval(`document.querySelector('#wiz-number').value`) === '911', 'number'); await next(); await step(5); must(device.backend.surface('owner') === 'setup', 'already owned'); must(!(await text('#setup-review')).includes(PASS), 'shows the passphrase'); });
  await test('setup: a refused store is an error, not a success', async () => { device.control.fault = (r) => (r.path.endsWith('/commit') ? { status: 503, body: '{"schema":"liferaft.error/1","error":"not_stored"}' } : null); await next(); await page.until(`(document.querySelector('#setup-problem') || {}).className === 'message bad'`); device.control.fault = null; must(!(await page.eval(`document.querySelector('#recovery-code')`)), 'shows a code'); });
  await test('setup: finishes, shows the code once and asks to prove the note', async () => { await next(); await page.until(`document.querySelector('#recovery-code')`); const code = await text('#recovery-code'); must(await page.eval(`document.querySelector('#setup-after').hidden`), 'skips the proof'); await page.type('#wiz-proof', code.slice(-4)); must(!(await page.eval(`document.querySelector('#setup-after').hidden`)), 'stays closed'); must(device.backend.state().hotspot.ssid === 'Example Raft', 'not stored'); await shot('setup-390-done'); return ''; });
  await test('setup: private owner network QR exists only while explicitly opened', async () => {
    must(await page.eval("!document.querySelector('#setup-owner-qr svg')"), 'private QR visible before request');
    await page.click('#setup-owner-qr summary');
    await page.until("document.querySelector('#setup-owner-qr svg')");
    const [join] = await codes('#setup-owner-qr svg'); must(/^WIFI:T:WPA;S:Life Raft [^;]+;P:[^;]+;;$/.test(join), 'owner Wi-Fi code reads ' + join);
    await page.click('#setup-owner-qr summary');
    await page.until("!document.querySelector('#setup-owner-qr svg')");
  });
  await test('setup: closed afterwards, also for a second visit', async () => { must((await fetch(`${device.owner}/setup`)).status === 404, 'page still there'); must((await fetch(`${device.owner}/api/v1/setup/status`)).status === 404, 'status still there'); });

  /* ---- Owner page ---- */
  const tab = async (n) => { await page.eval(`(location.hash = '#${n}', 0)`); await page.until(`(document.querySelector('.tabs [aria-current]') || { dataset: {} }).dataset.tab === '${n}'`, n); };
  const good = (form) => page.until(`(document.querySelector('${form} .message') || {}).className === 'message good'`, `${form} saved`);
  await test('owner: a wrong passphrase stays out, the right one gets in', async () => { await page.send('Network.clearBrowserCookies'); await page.go(`${device.owner}/admin`); await page.until(`document.querySelector('#sign-in-form')`); await shot('owner-390-signin'); await page.type('#sign-in-pass', 'wrong wrong wrong'); await page.click('#sign-in-form [type=submit]'); await page.until(`(document.querySelector('.message') || {}).className === 'message bad'`); await page.type('#sign-in-pass', PASS); await page.click('#sign-in-form [type=submit]'); await page.until(`document.querySelector('[data-tab="overview"]')`); await shot('owner-390-overview'); });
  await test('owner: hotspot change is stored on the Mini and survives reload and restart', async () => { await tab('hotspot'); await page.type('#hotspot-ssid', 'Example Two'); await page.type('#hotspot-session', '60'); await page.click('#hotspot-form [type=submit]'); await good('#hotspot-form'); must(device.backend.state().hotspot.ssid === 'Example Two' && device.backend.state().password === 'CANARY-guest-9', 'not stored'); await page.send('Page.reload'); await page.until(`(document.querySelector('#hotspot-ssid') || {}).value === 'Example Two'`); });
  await test('owner: undo brings back the stored value and sends nothing', async () => { const n = device.control.log.length; await page.type('#hotspot-ssid', 'Never saved'); await page.click('#hotspot-form [data-undo]'); must(await page.eval(`document.querySelector('#hotspot-ssid').value`) === 'Example Two', 'kept'); must(device.control.log.length === n, 'sent'); });
  await test('owner: a failed save is shown as failed', async () => { device.control.fault = (r) => (r.method === 'PUT' ? { status: 503, body: '{"schema":"liferaft.error/1","error":"not_stored"}' } : null); await page.type('#hotspot-ssid', 'Not stored'); await page.click('#hotspot-form [type=submit]'); await page.until(`document.querySelector('#hotspot-form .message').className === 'message bad'`); device.control.fault = null; must(device.backend.state().hotspot.ssid === 'Example Two', 'stored'); });
  await test('owner: notice added, changed, cancelled and removed, and guests see it', async () => { await tab('notices'); await page.click('#notice-form [type=submit]'); must((await text('#notice-title-en-problem')).length > 3, 'empty accepted'); await page.type('#notice-title-en', 'Example title'); await page.type('#notice-message-en', 'Example text'); await page.click('#notice-form [type=submit]'); await page.until(`document.querySelector('#notice-list article')`); must((await (await fetch(`${device.guest}/api/v1/public/bootstrap`)).json()).announcements.length === 1, 'guests'); await page.click('[data-edit]'); await page.type('#notice-title-en', 'Changed title'); await page.click('#notice-form [type=submit]'); await page.until(`document.querySelector('#notice-list h2').textContent === 'Changed title'`); await page.click('[data-remove]'); await page.click('[data-testid="confirm-no"]'); must(device.backend.state().notices.length === 1, 'removed anyway'); await page.click('[data-remove]'); await page.click('[data-testid="confirm-yes"]'); await page.until(`!document.querySelector('#notice-list article')`); });
  await test('owner: a notice with a start, a topic and a preview, kept on the home page', async () => { await tab('notices'); await page.type('#notice-title-en', 'Example later'); await page.type('#notice-message-en', 'Fictional: the gym opens'); await page.click('#notice-form input[name="level"][value="important"]'); await page.type('#notice-category', 'safety'); await page.type('#notice-starts', '3600'); await page.click('#notice-pinned'); await page.click('#notice-show-preview'); await page.until(`document.querySelector('#notice-preview .notice.important h3')`, 'preview'); must((await text('#notice-preview .notice h3')) === 'Example later', 'preview title'); await shot('owner-390-notice-preview'); await page.click('#notice-form [type=submit]'); await page.until(`document.querySelector('#notice-list article')`); const one = device.backend.state().notices[0]; must(one.level === 'important' && one.category === 'safety' && one.pinned === true && one.starts > Math.floor(Date.now() / 1000) + 3000, JSON.stringify(one)); must(!(await (await fetch(`${device.guest}/api/v1/public/bootstrap`)).text()).includes('the gym opens'), 'guests see it early'); await page.click('[data-remove]'); await page.click('[data-testid="confirm-yes"]'); await page.until(`!document.querySelector('#notice-list article')`); });
  await test('owner: the home page choices are saved, and guests see them', async () => { await tab('home'); await page.until(`document.querySelector('#home-featured-0 option[value="guide:burns"]')`, 'guide titles'); await page.type('#home-name', 'Example Street'); await page.type('#home-welcome-en', 'Fictional welcome'); await page.click('#home-form input[name="theme"][value="indigo"]'); await page.click('#home-form input[name="topic"][value="games"]'); await page.type('#home-featured-0', 'guide:burns'); await page.click('#home-form [type=submit]'); await page.until(`(document.querySelector('#home-message') || {}).className === 'message good'`, 'saved'); const h = device.backend.state().home; must(h.name === 'Example Street' && h.theme === 'indigo' && h.hidden.join() === 'games' && h.featured.join() === 'guide:burns' && h.welcome.en === 'Fictional welcome', JSON.stringify(h)); must((await (await fetch(`${device.guest}/api/v1/public/bootstrap`)).json()).home.name === 'Example Street', 'guests'); must(await page.eval(`document.querySelector('#home-name').value === 'Example Street' && !document.querySelector('#home-form input[value="games"]').checked`), 'form lost it'); await shot('owner-390-home'); });
  await test('owner: answers to "Are you OK?" put who needs help first, and can be removed', async () => {
    const answer = (name, status, token) => request(device.guest, 'POST', '/api/v1/public/safety', { headers: { 'Content-Type': 'application/json', 'X-Life-Raft': '1' }, body: { schema: 'liferaft.safety-post/1', token: token.repeat(16), name, status, note: 'Fictional: <i>note</i>' } });
    must((await answer('Blue Heron', 'help', 'ab')).status === 200 && (await answer('Calm Fox', 'ok', 'cd')).status === 200, 'not taken');
    await page.send('Page.reload'); await page.until(`document.querySelector('.tabs a')`); await tab('overview'); await page.until(`(document.querySelector('.callout.warning a[href="#messages"]') || {}).textContent === '1 person says they need help'`, 'overview says so');
    await tab('messages'); await page.until(`document.querySelectorAll('#safety-items [data-answer]').length === 2`, 'listed');
    must(await page.eval(`document.querySelector('#safety-items [data-answer]').dataset.status === 'help' && !document.querySelector('#safety-items i') && document.querySelector('.tabs [data-tab="messages"]').textContent.includes('(1)')`), 'order or code ran');
    await shot('owner-390-safety');
    await page.click('#safety-items [data-status="help"] [data-action="remove"]'); await page.until(`document.querySelectorAll('#safety-items [data-answer]').length === 1`, 'removed');
    await page.click('#safety-clear'); await page.click('[data-testid="confirm-yes"]'); await page.until(`document.querySelector('#safety-items').textContent.includes('Nobody has answered yet.')`, 'emptied');
    await page.click('#safety-rules input[value="no"]'); await page.click('#safety-rules [type=submit]'); await page.until(`(document.querySelector('#safety-message') || {}).textContent === 'Saved on the Mini.'`, 'saved');
    must(device.backend.state().safety.on === false, 'still on');
    const off = await answer('Calm Fox', 'ok', 'cd'); must(off.status === 409, off.text);
    await page.click('#safety-rules input[value="yes"]'); await page.click('#safety-rules [type=submit]'); await page.until(`(document.querySelector('#safety-message') || {}).textContent === 'Saved on the Mini.'`, 'saved again');
    device.control.delay = 300; await page.click('#safety-rules [type=submit]'); await tab('overview'); await new Promise((done) => setTimeout(done, 1500)); device.control.delay = 0;
    must(await page.eval(`document.querySelector('.tabs [aria-current]').dataset.tab === 'overview' && location.hash === '#overview'`), 'a late reply pulled the owner back');
  });
  await test('owner: supplies are counted and notes kept, only for the owner', async () => {
    await tab('plan'); await page.until(`document.querySelector('#supply-new') && document.querySelector('#supply-items').textContent.includes('Nothing counted yet.')`);
    await page.click('[data-idea="plan.idea.water"]'); await page.type('#supply-new-have', '12.5'); await page.type('#supply-new-use', '3'); await page.click('#supply-new [type=submit]');
    await page.until(`document.querySelector('#supply-items [data-supply]')`, 'listed');
    await page.until(`Array.from(document.querySelectorAll('#supply-new .message')).every((one) => one.hidden)`, 'still working');
    const row = () => page.eval(`document.querySelector('#supply-items [data-supply]').textContent`);
    must((await row()).includes('12.5 gallons') && (await row()).includes('3 a day') && (await row()).includes('Lasts about 4.1 days.'), await row());
    await page.click('#supply-items [data-action="more"]'); await page.until(`document.querySelector('#supply-items [data-supply]').textContent.includes('13.5 gallons')`, 'one more');
    await page.type('#note-text', 'Fictional: <b>gate</b> closed'); await page.click('#note-form [type=submit]'); await page.until(`document.querySelector('#note-items [data-note]')`, 'noted');
    must(await page.eval(`!document.querySelector('#note-items b') && document.querySelector('#note-items .notice-text').textContent.includes('<b>gate</b>') && document.querySelector('#note-text').value === ''`), 'code ran, or the box stayed');
    await shot('owner-390-plan');
    await page.send('Page.reload'); await page.until(`document.querySelector('.tabs a')`); await tab('plan'); await page.until(`document.querySelector('#supply-items [data-supply]') && document.querySelector('#note-items [data-note]')`, 'kept');
    await page.click('#note-items [data-action="remove"]'); await page.click('[data-testid="confirm-yes"]'); await page.until(`document.querySelector('#note-items').textContent.includes('No notes yet.')`, 'deleted');
    const guest = await request(device.guest, 'GET', '/api/v1/public/bootstrap'); must(!guest.text.includes('gallons'), 'guests see it');
  });
  await test('owner: the board rules, approval, hiding, deleting and a saved copy', async () => {
    await tab('messages'); await page.until(`document.querySelector('#board-form')`);
    await page.click('#board-form input[name="approve"][value="yes"]'); await page.click('#board-form input[name="mode"][value="on"]'); await page.click('#board-form [type=submit]'); await page.until(`(document.querySelector('#board-message') || {}).className === 'message good'`, 'saved');
    must(device.backend.state().board.approve === true && device.backend.state().board.mode === 'on', 'not stored');
    const sent = await post('Fictional: please check this'); must(sent.status === 200 && sent.json.state === 'waiting', sent.text);
    await page.click('#board-refresh'); await page.until(`document.querySelector('#board-items [data-state="waiting"]') && document.querySelector('.tabs [data-tab="messages"]').textContent.includes('(1)')`, 'waiting');
    await page.send('Page.reload'); await page.until(`document.querySelector('.tabs a')`); await tab('overview'); await page.until(`(document.querySelector('.callout a[href="#messages"]') || {}).textContent === '1 message is waiting for you'`, 'overview says so');
    await tab('messages'); await page.until(`document.querySelector('[data-action="show"]')`); await page.click('[data-action="show"]'); await page.until(`document.querySelector('#board-items [data-state="visible"]')`, 'shown');
    const guests = async () => (await request(device.guest, 'GET', '/api/v1/public/messages')).text;
    must((await guests()).includes('please check this'), 'guests');
    await page.click('[data-action="hide"]'); await page.until(`document.querySelector('#board-items [data-state="hidden"]')`, 'hidden'); must(!(await guests()).includes('please check this'), 'still shown');
    await page.click('[data-action="delete"]'); await page.click('[data-testid="confirm-yes"]'); await page.until(`document.querySelector('#board-items').textContent.includes('No messages')`, 'deleted');
    await post('Fictional: kept for the look tests'); await post('Fictional: a second one', { name: 'Blue Heron', category: 'safety' }); await post('x'.repeat(250), { name: 'W'.repeat(24) }); await page.click('#board-refresh'); await page.until(`document.querySelectorAll('#board-items article').length === 3`, 'three listed');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-board-file-')); try { await page.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dir }); await page.click('#board-export'); const saved = path.join(dir, 'life-raft-mini-messages.json'); for (let i = 0; i < 50 && !fs.existsSync(saved); i++) await wait(100); const body = JSON.parse(fs.readFileSync(saved, 'utf8')); must(body.messages.length === 3 && body.messages.every((m) => m.state === 'waiting'), JSON.stringify(body).slice(0, 200)); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    await shot('owner-390-messages');
  });
  await test('owner: publishing a package waits for the check, then guests get the map', async () => { await tab('content'); await page.click('[data-publish="example-town"]'); await page.until(`document.querySelector('[data-package="example-town"]').dataset.state === 'public'`, 'public', 12000); must(!(await page.eval(`document.querySelector('[data-publish="example-private"]') || document.querySelector('[data-publish="example-damaged"]')`)), 'offers a private or damaged one'); await shot('owner-390-content'); const mine = page; await open(`${device.guest}/#item=example-town/town-map`); await page.until(`document.querySelector('.map-sheet img') && document.querySelector('.map-sheet img').naturalWidth > 0`, 'map picture'); await page.click('.places button'); must(await page.eval(`!document.querySelector('.map-marker').hidden && document.querySelector('.map-marker').style.left === '25%'`), 'marker'); await shot('guest-390-map'); await page.eval(`(location.hash = '#item=example-town/meeting', 0)`); await page.until(`document.querySelector('.guide li')`); page = mine; });
  await test('owner: what each package holds, and the space on the card', async () => { await tab('content'); await page.until(`document.querySelector('[data-package="example-town"] [data-details]').textContent.includes('Licences')`, 'lists read'); const town = await text('[data-package="example-town"]'); for (const words of ['Languages: English, Spanish', 'Maps: Example Town map', 'Contains: 1 guide, 1 map, 1 download', 'From Example publisher']) must(town.includes(words), words); await page.until(`document.querySelector('#storage-summary progress')`, 'bar'); const card = await text('#storage-summary'); for (const words of ['Used by packages', 'Languages', 'Example Town map']) must(card.includes(words), words); await page.size(390, 1900, true); await shot('owner-390-content-details'); await page.size(390, 844); });
  await test('owner: deleting a package asks first, and then it is gone from the card', async () => { await page.click('[data-delete="example-notes"]'); must((await text('[data-package="example-notes"] [role="alertdialog"]')).includes("can't be undone"), 'no warning'); await page.click('[data-testid="confirm-no"]'); must(await page.eval(`!document.querySelector('[role="alertdialog"]') && !!document.querySelector('[data-package="example-notes"]')`), 'cancel'); must(!device.backend.state().deleted['example-notes'], 'deleted without a yes'); await page.click('[data-delete="example-notes"]'); await page.click('[data-testid="confirm-yes"]'); await page.until(`!document.querySelector('[data-package="example-notes"]')`, 'gone'); must((await text('#content-message')) === 'Deleted from the card.', 'no word'); must(device.backend.state().deleted['example-notes'] === true, 'still there'); });
  await test('owner: a package file from this phone arrives in pieces, pauses, and stays private until published', async () => {
    await tab('content'); await page.until(`document.querySelector('#upload-file')`, 'the card');
    const give = async (file) => { const { root } = await page.send('DOM.getDocument'); const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#upload-file' }); await page.send('DOM.setFileInputFiles', { nodeId, files: [file] }); };
    const look = () => page.eval(`document.querySelector('#incoming').closest('section, .card, div').scrollIntoView()`);
    const speed = (bytes) => page.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: bytes });
    const junk = path.join(made, 'junk.lrpack'); fs.writeFileSync(junk, 'this is not a package'); await give(junk);
    await page.until(`(document.querySelector('#upload-message') || {}).textContent.includes('package file')`, 'refused');
    must(await page.eval(`document.querySelector('#upload-send').disabled`), 'would send it');
    const good = path.join(made, 'trail.lrpack'); fs.writeFileSync(good, phonePackage('1.0.0', { 'big.bin': Buffer.alloc(2000000, 7) }).data);
    await speed(400 * 1024); await give(good);
    await page.until(`!document.querySelector('#upload-send').disabled`, 'read'); must((await text('#upload-chosen')).includes('Phone trail 1.0.0'), await text('#upload-chosen'));
    await page.click('#upload-send'); await page.until(`(document.querySelector('#upload-bar') || {}).value > 0`, 'moving', 10000); must((await text('#upload-progress')).includes('Time left'), await text('#upload-progress')); await look(); await shot('owner-390-content-sending');
    await page.click('#upload-pause'); await page.until(`document.querySelector('#upload-unfinished')`, 'paused', 10000);
    must((await text('#upload-message')).startsWith('Paused'), await text('#upload-message'));
    must((await text('#upload-send')) === 'Continue sending', await text('#upload-send')); await look(); await shot('owner-390-content-paused');
    await speed(-1); await page.click('#upload-send'); await page.until(`document.querySelector('#upload-added') && document.querySelector('[data-package="phone-trail"][data-state="private"]')`, 'added', 20000); await look(); await shot('owner-390-content-added');
    must(!device.backend.state().approved['phone-trail'], 'published by itself');
    await page.click('[data-publish="phone-trail"]'); await page.until(`document.querySelector('[data-package="phone-trail"]').dataset.state === 'public'`, 'public', 12000);
    const r = await request(device.guest, 'GET', '/content/phone-trail/maps/area.svg'); must(r.status === 200, String(r.status));
  });
  await test('owner: a wrong update file is refused, a right one asks for the passphrase before it starts', async () => { await tab('update'); const file = path.join(made, 'u.bin'); const give = async (b) => { fs.writeFileSync(file, b); const { root } = await page.send('DOM.getDocument'); const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#update-file' }); await page.send('DOM.setFileInputFiles', { nodeId, files: [file] }); await page.click('#update-form [type=submit]'); }; await give(Buffer.from('nonsense')); await page.until(`document.querySelector('#update-form .message').className === 'message bad'`); await give(firmware('0.2.0')); await page.until(`document.querySelector('#activate-form')`); must(device.backend.state().version === device.table.version, 'started by itself'); await page.type('#activate-pass', PASS); await page.click('#activate-form [type=submit]'); await page.until(`(document.querySelector('#restart-state') || { textContent: '' }).textContent.includes('0.2.0')`, 'new version answers', 15000); });
  const signIn = async () => { await page.go('about:blank'); await page.go(`${device.owner}/admin`); await page.until(`document.querySelector('#sign-in-form') || document.querySelector('.tabs a')`); if (await page.eval(`Boolean(document.querySelector('#sign-in-form'))`)) { await page.type('#sign-in-pass', PASS); await page.click('#sign-in-form [type=submit]'); } await page.until(`document.querySelector('.tabs a')`); };
  await test('owner: guest card shows exactly the stored Wi-Fi, and nothing of the owner', async () => { await signIn(); await tab('overview'); await page.click('#show-card'); await page.until(`document.querySelector('.guest-card')`); const c = await text('.guest-card'); must(c.includes('Example Two') && c.includes('CANARY-guest-9') && c.includes('Created by Robel'), c); must(!c.includes(PASS) && !/Owner/.test(c), 'too much'); const read = await codes('.guest-card svg'); must(read.length === 2 && read[0] === 'WIFI:T:WPA;S:Example Two;P:CANARY-guest-9;;' && /^http:\/\/[0-9.]+\/$/.test(read[1]), 'codes read ' + read.join(' | ')); });
  await test('owner: self-test, log and new recovery code', async () => { await tab('diagnostics'); await page.click('#run-selftest'); await page.until(`document.querySelectorAll('#selftest-results dt').length === 11`); await page.click('#show-log'); await page.until(`document.querySelectorAll('#log tbody tr').length > 3`); await tab('security'); await page.type('#code-pass', PASS); await page.click('#code-form [type=submit]'); await page.until(`document.querySelector('#new-recovery-code')`); });
  await test('owner: a new owner Wi-Fi password is shown once, and the session ends', async () => { await tab('security'); await page.type('#owner-wifi-pass', PASS); await page.click('#owner-wifi-form [type=submit]'); await page.until(`document.querySelector('#new-owner-key')`); must(/[a-z2-9]{4}/.test(await text('#new-owner-key')), 'no password'); must(!(await page.eval(`Boolean(document.querySelector('.tabs a'))`)) || !(await page.eval(`document.querySelector('#restart-state')`)), 'waits for a Wi-Fi that has another password'); await shot('owner-390-new-wifi'); await wait(500); await signIn(); });
  await test('owner: contrast and names of every tab, all displays, both languages', () => sweep('owner', ['overview', 'hotspot', 'notices', 'home', 'messages', 'content', 'update', 'security', 'diagnostics'], async (v) => { await page.until(`document.querySelector('.tabs a')`); await tab(v); }));
  await test('owner: every tab fits from 320 to 1280 px, also with large text', async () => { for (const size of ['normal', 'large']) for (const [w, h] of [[320, 568], [390, 844], [768, 1024], [1280, 800]]) { await page.size(w, h, w < 1000); await page.eval(`localStorage.setItem('lrm_prefs', JSON.stringify({ theme: 'light', contrast: 'normal', text: '${size}', lang: 'es' }))`); await page.send('Page.reload'); await page.until(`document.querySelector('.tabs a')`); for (const v of ['overview', 'hotspot', 'notices', 'home', 'messages', 'content', 'update', 'security', 'diagnostics']) { await tab(v); const l = await page.eval(LAYOUT); must(!l.wide.length && !l.scroll && !l.small.length, `${v} ${w} ${size}: ${JSON.stringify(l)}`); } } await page.size(1280, 800, false); await page.eval(`localStorage.removeItem('lrm_prefs')`); await page.send('Page.reload'); await page.until(`document.querySelector('.tabs a')`); await tab('hotspot'); await shot('owner-1280-wifi'); });
  await test('owner: an ended session leads back to sign-in', async () => { device.backend.restart(); await page.eval(`(location.hash = '#content', 0)`); await page.until(`document.querySelector('#sign-in-form') || document.querySelector('#scan')`, 'the tab'); await page.eval(`(document.querySelector('#scan') || { click() {} }).click()`); await page.until(`document.querySelector('#sign-in-form')`, 'sign in'); });
  await test('owner: the settings save as a setup file without a password', async () => { await signIn(); await tab('security'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-setup-file-')); try { await page.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dir }); await page.click('#save-setup-file'); const file = path.join(dir, 'liferaft-mini.yaml'); for (let i = 0; i < 50 && !fs.existsSync(file); i++) await wait(100); const body = fs.readFileSync(file, 'utf8'); must(/^schema_version: 2$/m.test(body) && /password_mode: generate/.test(body) && !body.includes(PASS) && !/ password: /.test(body), body); } finally { fs.rmSync(dir, { recursive: true, force: true }); } });
  await test('owner: erase needs the word, the passphrase and a second yes', async () => { await signIn(); await tab('security'); await page.type('#reset-word', 'erase'); await page.type('#reset-pass', PASS); await page.click('#reset-form [type=submit]'); must((await text('#reset-word-problem')).includes('ERASE'), 'accepted'); await page.type('#reset-word', 'ERASE'); await page.click('#reset-form [type=submit]'); await page.click('[data-testid="confirm-no"]'); must(device.backend.surface('owner') === 'admin', 'erased'); await page.click('#reset-form [type=submit]'); await page.click('[data-testid="confirm-yes"]'); await page.until(`document.querySelector('#next-owner-key')`); await wait(200); must(device.backend.surface('owner') === 'setup', 'not erased'); });

  /* ---- Everything together ---- */
  const origins = new Set(); all.forEach((p) => p.requests.forEach((u) => { if (/^https?:/.test(u)) origins.add(new URL(u).hostname); }));
  const total = all.reduce((n, p) => n + p.requests.length, 0);
  await test('no request to anything but the Mini', async () => { must([...origins].join() === '127.0.0.1', [...origins].join()); return `${total} requests, 0 external`; });
  await test('no script error and no blocked content', async () => { const e = all.flatMap((p) => p.errors); must(!e.length, e.slice(0, 3).join(' | ')); });
  const version = page.version; device.stop(); await browser.close(); fs.rmSync(made, { recursive: true, force: true });
  const ok = results.filter((r) => r.ok).length; console.log(`Browser (${version}): ${ok} passed, ${results.length - ok} failed. ${total} requests.`);
  results.filter((r) => r.ok && r.detail).forEach((r) => console.log(`  ${r.name}: ${r.detail}`)); process.exit(ok === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
