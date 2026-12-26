#!/usr/bin/env node
/* node test-demo.js DEMO_FOLDER      The demonstration, opened straight from its folder. */
'use strict';
const path = require('path'); const { pathToFileURL } = require('url'); const { launch } = require('./browser.js'); const { verify } = require('./verify-build.js');
(async () => {
  const root = path.resolve(process.argv[2], 'www'); const b = await launch(); const p = await b.tab(); await p.size(390, 844); const results = [];
  const test = async (name, work) => { try { await work(); results.push(true); } catch (e) { results.push(false); console.log(`[FAIL] ${name}: ${e.message}`); } }; const must = (ok, why) => { if (!ok) throw new Error(why); };
  const go = (f) => p.go(pathToFileURL(path.join(root, f)).href);
  await test('guest page opens from the folder and is labeled', async () => { await go('index.html'); await p.until(`document.querySelectorAll('.shortcut').length === 6 && document.querySelector('.notice.urgent')`); must(await p.eval(`document.querySelector('.demo-ribbon').textContent.includes('Demonstration') && document.querySelector('.demo-ribbon').getBoundingClientRect().height > 20`), 'no label'); });
  await test('owner page signs in and a change reaches the guest page', async () => { await go('admin.html'); await p.until(`document.querySelector('#sign-in-form')`); await p.type('#sign-in-pass', 'demonstration only'); await p.click('#sign-in-form [type=submit]'); await p.until(`document.querySelector('[data-tab="notices"]')`); await p.eval(`(location.hash = '#notices', 0)`); await p.until(`document.querySelector('#notice-title-en')`); await p.type('#notice-title-en', 'From the test'); await p.type('#notice-message-en', 'Text'); await p.eval(`document.querySelector('#notice-form input[value="urgent"]').click()`); await p.click('#notice-form [type=submit]'); await p.until(`document.querySelectorAll('#notice-list article').length === 3`); await go('index.html'); await p.until(`document.body.textContent.includes('2 more urgent') || document.body.textContent.includes('1 more urgent')`); });
  await test('start again brings back the beginning', async () => { await p.click('#demo-reset'); await p.until(`document.querySelectorAll('.shortcut').length === 6 && !document.body.textContent.includes('more urgent')`); });
  await test('no error and no request outside the folder', async () => { must(!p.errors.length, p.errors[0]); must(p.requests.every((u) => /^(file|data|blob|about):/.test(u)), p.requests.find((u) => /^http/.test(u))); });
  await test('the production check refuses the demonstration', async () => must(verify(path.resolve(process.argv[2])).problems.length > 3, 'accepted'));
  await b.close(); const ok = results.filter(Boolean).length; console.log(`Demonstration: ${ok} passed, ${results.length - ok} failed`); process.exit(ok === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
