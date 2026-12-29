'use strict';
/* The memory card pages in a real browser, with a folder as the card. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { launch, CONTRAST, LAYOUT, NAMES } = require('../../liferaft-mini/frontend/tests/browser');
const { memory } = require('../lib/memory'), { server } = require('../server'), SHOTS = process.env.LR_SHOTS;
test('every memory card page', { timeout: 80000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-card-pages-')), root = path.join(dir, 'card'); fs.mkdirSync(root); let drives = [];
  const s = server({ tools: { ports: async () => [] }, mini: null, memory: memory({ incoming: dir, drives: async () => drives }) }); await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const browser = await launch(), page = await browser.tab(), url = `http://127.0.0.1:${s.address().port}/`; let n = 0;
  t.after(async () => { await browser.close(); s.close(); s.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); });
  const at = async (x, more = 'true') => { await page.until(`document.querySelector('h1')?.textContent === ${JSON.stringify(x)} && ${more}`, x, 15000); n++; for (const [w, mode] of [[320, 'light'], [1100, 'dark']]) { await page.size(w, 800, false); await page.media({ 'prefers-color-scheme': mode }); assert.deepEqual((await page.eval(CONTRAST)).bad, [], x); assert.deepEqual((await page.eval(LAYOUT)).wide || [], [], x); assert.deepEqual((await page.eval(NAMES)).filter((y) => !y.includes('alt=""')), [], x); assert.ok(await page.eval('document.documentElement.scrollWidth <= innerWidth'), x); if (SHOTS) await page.shot(path.join(SHOTS, `card-${n}-${w}.png`)); } };
  const click = (x) => page.eval(`(() => { const e = [...document.querySelectorAll('main button')].find((q) => (q.querySelector('strong') || q).textContent === ${JSON.stringify(x)}); if (!e) throw new Error('no button ' + ${JSON.stringify(x)}); e.click(); return true; })()`);
  await page.go(url + '#' + s.key); await at('What would you like to do?'); await click('Prepare an optional memory card'); await at('Memory card for a Mini', "document.body.innerText.includes('No memory card was found')");
  drives = [{ id: 'X:', root, system: 'FAT32', size: 16e9, free: 9e9, name: 'GOOD' }, { id: 'Y:', root, system: 'exFAT', size: 64e9, free: 9e9, name: 'OTHER' }]; await click('Look again'); await at('Memory card for a Mini', "!!document.querySelector('input[type=file]')");
  assert.equal(await page.eval("document.querySelectorAll('input[name=drive]').length"), 1); assert.equal(await page.eval("!!document.querySelector('input[name=drive]:checked')"), false, 'the card is never chosen for the person');
  await click('Write to the card'); assert.deepEqual(fs.readdirSync(root), []);
  assert.equal(await page.eval("document.getElementById('card-warning').textContent"), 'Choose a memory card.');
  assert.equal(await page.eval("document.activeElement === document.querySelector('input[name=drive]')"), true);
  assert.equal(await page.eval("document.activeElement.getAttribute('aria-invalid')"), 'true');
  assert.equal(await page.eval("document.activeElement.getAttribute('aria-describedby')"), 'card-warning');
  await page.eval("document.querySelector('input[name=drive]').click()");
  assert.equal(await page.eval("document.getElementById('card-warning').textContent"), '');
  assert.equal(await page.eval("document.querySelector('input[name=drive]').matches('[aria-invalid], [aria-describedby]')"), false);
  await page.eval("(() => { const d = new DataTransfer(); d.items.add(new File(['%PDF-1.4 a'], 'Karte für Gäste.pdf')); d.items.add(new File(['hello'], 'Phone list.txt')); document.querySelector('input[type=file]').files = d.files; })()");
  await click('Write to the card'); assert.deepEqual(fs.readdirSync(root), [], 'not without the yes'); await page.eval("document.querySelector('input[type=checkbox]').click()"); await click('Write to the card'); await at('The card is ready');
  const id = fs.readdirSync(path.join(root, 'liferaft', 'packages'))[0], index = JSON.parse(fs.readFileSync(path.join(root, 'liferaft', 'packages', id, 'index.json'), 'utf8')); assert.deepEqual(index.items.map((i) => i.title.en), ['Karte für Gäste', 'Phone list']);
  assert.deepEqual(page.errors, []); assert.deepEqual(page.requests.filter((r) => !r.startsWith(url) && r !== 'about:blank'), []); console.log(`# ${n} pages, none external`);
});
