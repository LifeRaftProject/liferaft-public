#!/usr/bin/env node
/* node browser-focus-wrap.js [--build FOLDER]     Two accessibility regressions, in Edge or Chrome, against the pretend Mini:
   the "Are you OK?" line on the guest home page shows its whole text at every width, in English and Spanish,
   and every part of the owner's time boxes shows a focus outline, with normal and with forced colors. */
'use strict';
const fs = require('fs'); const os = require('os'); const path = require('path');
const { launch, wait } = require('./browser.js'); const { start } = require('../tools/test-device.js'); const { build } = require('../tools/build.js');
const arg = (n) => { const i = process.argv.indexOf(n); return i === -1 ? null : path.resolve(process.argv[i + 1]); };
const PASS = 'synthetic canary passphrase 7Q';
const SIZES = [[320, 568], [390, 844], [1280, 800]];
const TEXT = { en: JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'locales', 'guest.en.json'), 'utf8'))['safety.home'], es: JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'locales', 'guest.es.json'), 'utf8'))['safety.home'] };
/* The line, its text and what would hide part of it. */
const LINE = `(() => { const a = document.querySelector('#safety-line'); const s = a.querySelector('span'); const st = getComputedStyle(s); const r = a.getBoundingClientRect();
  return { shown: !a.hidden && r.height > 0, text: s.textContent, clipped: s.scrollWidth > s.clientWidth + 1 || s.scrollHeight > s.clientHeight + 1, ellipsis: st.textOverflow === 'ellipsis' && st.whiteSpace === 'nowrap',
    height: r.height, inside: r.right <= document.documentElement.clientWidth + 1, scroll: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 }; })()`;
/* The focused element and whether an outline is drawn around it. */
const FOCUS = `(() => { const e = document.activeElement; const s = getComputedStyle(e); return { id: e.id, type: e.type, outline: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2, style: s.outlineStyle + ' ' + s.outlineWidth }; })()`;

(async () => {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-focus-wrap-')); const folder = arg('--build') || path.join(made, 'web');
  if (!arg('--build')) build({ out: folder, version: fs.readFileSync(path.join(__dirname, '..', '..', 'VERSION'), 'utf8').trim() });
  const browser = await launch(); let device = await start(folder); const results = []; const failures = [];
  const test = async (name, work) => { try { const d = await work(); results.push(name); console.log(`[ok] ${name}${d ? ': ' + d : ''}`); } catch (e) { failures.push(name); console.log(`[FAIL] ${name}: ${e.message}`); } };
  const must = (ok, why) => { if (!ok) throw new Error(why); };
  const state = device.backend.state(); state.provisioned = true; state.passphrase = PASS; state.recovery = 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF'; state.approved = {};
  state.region = { country: 'US', emergency_number: '911' }; device.stop(); device = await start(folder, { state });
  const page = await browser.tab(); page.origins = [device.guest, device.owner];

  /* ---- A-1: the "Are you OK?" line ---- */
  for (const lang of ['en', 'es']) for (const [w, h] of SIZES) {
    await test(`guest ${lang} ${w} px: the "Are you OK?" line shows its whole text`, async () => {
      await page.size(w, h, w < 800); await page.go('about:blank'); await page.go(`${device.guest}/`);
      await page.eval(`localStorage.setItem('lrm_prefs', JSON.stringify({ theme: 'light', contrast: 'normal', text: 'normal', lang: '${lang}' }))`);
      await page.go('about:blank'); await page.go(`${device.guest}/`); await page.until(`document.querySelectorAll('.shortcut').length === 6 && !document.querySelector('#safety-line').hidden`, 'home page with the line');
      for (const size of ['normal', 'large']) {
        await page.eval(`localStorage.setItem('lrm_prefs', JSON.stringify({ theme: 'light', contrast: 'normal', text: '${size}', lang: '${lang}' }))`); await page.send('Page.reload'); await page.until(`!document.querySelector('#safety-line').hidden && document.querySelector('#safety-line span')`); await wait(150);
        must(await page.eval("document.documentElement.lang") === lang, 'wrong language');
        must(await page.eval("document.documentElement.dataset.text") === size, 'wrong text preference');
        const l = await page.eval(LINE);
        must(l.shown, 'the line is hidden'); must(l.text === TEXT[lang], `text is "${l.text}"`); must(!l.clipped, l.ellipsis ? 'part of the text is cut off with "…"' : 'part of the text is cut off');
        must(l.height >= 43.5, `only ${l.height.toFixed(1)} px tall`); must(l.inside && !l.scroll, 'wider than the screen');
      }
      return '';
    });
  }

  /* ---- A-2 and A-3: every part of the owner's time boxes ---- */
  await page.size(390, 844); await page.go(`${device.owner}/admin`); await page.until(`document.querySelector('#sign-in-form') || document.querySelector('.tabs a')`);
  if (await page.eval(`Boolean(document.querySelector('#sign-in-form'))`)) { await page.type('#sign-in-pass', PASS); await page.click('#sign-in-form [type=submit]'); }
  await page.until(`document.querySelector('.tabs a')`); await page.eval(`(location.hash = '#hotspot', 0)`); await page.until(`document.querySelector('#power-from')`, 'the time boxes');
  for (const forced of [false, true]) {
    await page.media({ 'forced-colors': forced ? 'active' : 'none', 'prefers-color-scheme': 'light' }); await wait(100);
    must(await page.eval("matchMedia('(forced-colors: active)').matches") === forced, 'browser did not apply forced-colors mode');
    console.log('Forced colors active: ' + forced);
    for (const id of ['power-from', 'power-to', 'power-maintenance']) {
      await test(`owner ${forced ? 'forced colors' : 'normal colors'}: every part of #${id} shows a focus outline`, async () => {
        /* Start on the control before the box, then Tab through each part of it, as a keyboard does. */
        await page.eval(`(() => { const all = [...document.querySelectorAll('a[href],button,input,select,textarea')].filter((e) => e.getClientRects().length && !e.disabled); const box = document.getElementById('${id}'); box.scrollIntoView({ block: 'center' }); all[all.indexOf(box) - 1].focus(); return 0; })()`);
        const seen = [];
        for (let i = 0; i < 8; i += 1) {
          await page.key('Tab', 'Tab'); await wait(60); const f = await page.eval(FOCUS);
          if (f.id !== id) { if (seen.length) break; continue; }
          seen.push(f); must(f.outline, `part ${seen.length} has outline ${f.style}`);
        }
        must(seen.length === 4, `focus visited ${seen.length} part(s), expected four Chromium stops`);
        return `${seen.length} parts, outline ${seen[seen.length - 1].style}`;
      });
    }
  }
  await page.media({ 'forced-colors': 'none', 'prefers-color-scheme': 'light' });
  await test('no request left the pretend Mini', async () => { const out = page.requests.filter((u) => !/^(http:\/\/127\.0\.0\.1|data:|blob:|about:)/.test(u)); must(!out.length, out.join(', ')); return `${page.requests.length} requests`; });
  device.stop(); await browser.close(); fs.rmSync(made, { recursive: true, force: true });
  console.log(`Focus and wrapping (${page.version}): ${results.length} passed, ${failures.length} failed.`);
  process.exitCode = failures.length ? 1 : 0;
})().catch((e) => { console.error(e.stack || e.message); process.exitCode = 2; });
