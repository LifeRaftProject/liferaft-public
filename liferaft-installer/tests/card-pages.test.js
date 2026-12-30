'use strict';
/* Browser coverage for the information-only page. */
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path');
const { launch, CONTRAST, LAYOUT, NAMES } = require('../../liferaft-mini/frontend/tests/browser');
const { server } = require('../server'), SHOTS = process.env.LR_SHOTS;
test('the card hold has no selection or write controls', { timeout: 80000 }, async (t) => {
  const s = server({ tools: { ports: async () => [] }, mini: null }); await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const browser = await launch(), page = await browser.tab(), url = `http://127.0.0.1:${s.address().port}/`; let n = 0;
  t.after(async () => { await browser.close(); s.close(); s.closeAllConnections(); });
  const at = async (x, more = 'true') => { await page.until(`document.querySelector('h1')?.textContent === ${JSON.stringify(x)} && ${more}`, x, 15000); n++; for (const [w, mode] of [[320, 'light'], [1100, 'dark']]) { await page.size(w, 800, false); await page.media({ 'prefers-color-scheme': mode }); assert.deepEqual((await page.eval(CONTRAST)).bad, [], x); assert.deepEqual((await page.eval(LAYOUT)).wide || [], [], x); assert.deepEqual((await page.eval(NAMES)).filter((y) => !y.includes('alt=""')), [], x); assert.ok(await page.eval('document.documentElement.scrollWidth <= innerWidth'), x); if (SHOTS) await page.shot(path.join(SHOTS, `card-${n}-${w}.png`)); } };
  const click = (x) => page.eval(`(() => { const e = [...document.querySelectorAll('main button')].find((q) => (q.querySelector('strong') || q).textContent === ${JSON.stringify(x)}); if (!e) throw new Error('no button ' + ${JSON.stringify(x)}); e.click(); return true; })()`);
  await page.go(url + '#' + s.key); await at('What would you like to do?');
  await click('Mini memory card availability'); await at('Memory card for a Mini');
  assert.match(await page.eval('document.body.innerText'), /writing is paused/);
  assert.equal(await page.eval("document.querySelectorAll('main input, main select, main a').length"), 0);
  assert.deepEqual(await page.eval("Array.from(document.querySelectorAll('main button'), b => b.textContent)"), ['Back to the start']);
  await click('Back to the start'); await at('What would you like to do?');
});
