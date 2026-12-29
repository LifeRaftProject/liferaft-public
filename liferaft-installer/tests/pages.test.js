'use strict';
/* The installer's pages in a real browser, from the first page to every end, with a pretend board. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { launch, CONTRAST, LAYOUT, NAMES } = require('../../liferaft-mini/frontend/tests/browser');
const { mini } = require('../lib/mini'), firmware = require('../lib/firmware'), { server } = require('../server'), { board, descriptor, table } = require('./pretend-board');
const PACK = process.env.LR_FIRMWARE || path.join(os.homedir(), '.liferaft-build/installer/firmware');
/* Without a firmware package there is nothing to install. A package that is there and damaged still fails. */
if (!fs.existsSync(PACK)) return test('the installer pages need a Mini firmware package', { skip: 'none at ' + PACK }, () => {});
const pack = firmware.load(PACK), CLASSIC = pack.boards.find((b) => b.id === 'esp32-classic-4mb'), SHOTS = process.env.LR_SHOTS;
test('every page', { timeout: 110000 }, async (t) => {
  const backups = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-pages-')), b = board();
  table(0x10000).copy(b.flash, 0x8000); descriptor('esphome', '2026.1.0').copy(b.flash, 0x10000);
  const s = server({ memory: require('../lib/memory').memory({ incoming: backups, drives: async () => [] }), tools: b.tools, pack, mini: mini({ tools: b.tools, pack, backups, wait: 5 }) }); await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const browser = await launch(), page = await browser.tab(), url = `http://127.0.0.1:${s.address().port}/`;
  t.after(async () => { await browser.close(); s.close(); s.closeAllConnections(); fs.rmSync(backups, { recursive: true, force: true }); });
  let n = 0;
  const title = (x) => page.until(`document.querySelector('h1')?.textContent === ${JSON.stringify(x)}`, x, 15000);
  const click = (x) => page.eval(`(() => { const e = [...document.querySelectorAll('main button')].find((q) => (q.querySelector('strong') || q).textContent === ${JSON.stringify(x)}); if (!e) throw new Error('no button ' + ${JSON.stringify(x)}); if (e.disabled) throw new Error('switched off: ' + ${JSON.stringify(x)}); e.click(); return true; })()`);
  const at = async (x) => {
    await title(x); n++;
    for (const [w, mode] of [[320, 'light'], [1100, 'dark']]) {
      await page.size(w, 800, false); await page.media({ 'prefers-color-scheme': mode });
      const c = await page.eval(CONTRAST), l = await page.eval(LAYOUT), names = (await page.eval(NAMES)).filter((x) => !x.includes('alt=""'));
      assert.deepEqual(c.bad, [], `${x}: contrast, ${mode}`); assert.ok(c.n > 3); assert.deepEqual(l.wide || l, l.wide ? [] : l, `${x}: too wide at ${w}`); assert.deepEqual(names, [], `${x}: names`);
      assert.ok(await page.eval('document.documentElement.scrollWidth <= innerWidth'), `${x}: scrolls sideways at ${w}`);
      if (SHOTS) await page.shot(path.join(SHOTS, `${String(n).padStart(2, '0')}-${w}.png`));
    }
  };
  const check = (sel) => page.eval(`document.querySelector(${JSON.stringify(sel)}).click()`);
  await page.go(url + '#' + s.key); await at('What would you like to do?');
  assert.equal(await page.eval('location.hash'), ''); assert.equal(await page.eval("document.querySelectorAll('.choices button').length"), 11);
  /* install */
  await click('Install Life Raft Mini'); await page.until("[...document.querySelectorAll('button')].some((e) => e.textContent === 'Continue')", 'ports'); await at('Install Life Raft Mini');
  await click('Continue'); await at('Is this your board?'); assert.match(await page.eval('document.querySelector("main").innerText'), /esphome 2026\.1\.0/);
  assert.equal(await page.eval("!!document.querySelector('input[name=board]:checked')"), false, 'the board is never chosen for the person');
  await click('Save its software and continue');
  assert.equal(await page.eval("document.querySelector('#board-error').textContent"), 'Select a board to continue.');
  assert.equal(await page.eval("document.activeElement === document.querySelector('input[name=board]')"), true);
  await check('input[name=board]');
  assert.equal(await page.eval("document.querySelector('#board-error').textContent"), '');
  await click('Save its software and continue'); await at('Ready to install'); assert.equal(b.writes, 0);
  await assert.rejects(click('Install now'), /switched off/); await check('input[type=checkbox]'); await click('Install now'); await at('Your device is ready for its owner.');
  await click('Show the first Wi-Fi password'); await at('Connect your phone'); await click('I finished the setup on my phone'); await at('The setup is not finished yet');
  b.flash[b.settings] = 1; await click('Check again'); await at('Your Mini has its owner'); await click('Print cards'); await at('Print cards'); await click('Back to the start'); await title('What would you like to do?');
  /* the others */
  await click('Manage an existing Mini'); await page.until("[...document.querySelectorAll('button')].some((e) => e.textContent === 'Continue')", 'ports'); await click('Continue'); await at('Your Mini'); await click('Back to the start'); await title('What would you like to do?');
  await click('Restore a device'); await page.until("[...document.querySelectorAll('button')].some((e) => e.textContent === 'Continue')", 'ports'); await click('Continue'); await at('Which backup?'); await check('input[name=copy]'); await click('Continue'); await at('Put the backup back?'); await check('input[type=checkbox]'); await click('Restore now'); await at('The backup is back on the board');
  await click('Back to the start'); await title('What would you like to do?'); firmware.whole(CLASSIC).copy(b.flash); b.flash[b.settings] = 1;
  await click('Recover access'); await page.until("[...document.querySelectorAll('button')].some((e) => e.textContent === 'Continue')", 'ports'); await click('Continue'); await at('Recover access'); await click('Save a copy and continue'); await at('Erase the owner and the settings?'); await check('input[type=checkbox]'); await click('Erase settings'); await at('Ready for a new owner'); await click('Back to the start');
  /* for somebody else: a clean board and a card, and no choice to keep anything */
  await title('What would you like to do?'); await click('Set up a device for somebody else'); await at('A device for somebody else'); await click('Continue with a Mini'); await page.until("[...document.querySelectorAll('button')].some((e) => e.textContent === 'Continue')", 'ports'); await click('Continue'); await at('Is this your board?');
  b.label = 'C3D4'; await check('input[name=board]'); await click('Save its software and continue'); await at('Ready to install'); assert.equal(await page.eval("!!document.querySelector('input[value=keep]')"), false);
  await check('input[type=checkbox]'); await click('Install now'); await at('Ready to give away'); await click('Print the card for the first start'); await page.until("[...document.querySelectorAll('iframe')].some((f) => f.contentDocument && f.contentDocument.body.innerText.includes('first-password'))", 'the card'); await at('Ready to give away');
  assert.ok(await page.eval("(() => { const d = [...document.querySelectorAll('iframe')].at(-1).contentDocument; return d.querySelectorAll('svg').length === 2 && d.querySelectorAll('script').length === 0 && d.defaultView.getComputedStyle(d.querySelector('section')).display === 'flex' })()"), 'the card has its layout');
  await click('Back to the start');
  for (const [x, y] of [['Prepare an optional memory card', 'Memory card for a Mini'], ['Set up a device for somebody else', 'A device for somebody else'], ['Raspberry Pi card availability', null], ['Update an existing Raspberry Pi Life Raft', null]]) { await title('What would you like to do?'); await click(x); if (y) await at(y); await page.until("[...document.querySelectorAll('button')].some((e) => e.textContent === 'Back to the start')", x); await click('Back to the start'); }
  /* a cable that loses data: the page says that nothing was written, and at which step it stopped */
  const slow = b.tools.esptool; await title('What would you like to do?'); await click('Install Life Raft Mini'); await page.until("[...document.querySelectorAll('button')].some((e) => e.textContent === 'Continue')", 'ports'); await click('Continue'); await title('Is this your board?');
  b.loses = (verb) => verb === 'read-flash'; b.tools.esptool = async (...a) => { await new Promise((r) => setTimeout(r, 700)); return slow(...a); };
  await page.eval("document.querySelector('input[name=board]').click()"); await click('Save its software and continue'); await page.until("document.body.innerText.includes('more slowly')", 'the note'); await at('Saving what is on the board'); await at('The board stopped answering.');
  const said = await page.eval("document.querySelector('main').innerText"); assert.match(said, /Nothing was written to the board/); assert.match(said, /It stopped at this step: Saving your existing software\./); assert.match(await page.eval("document.querySelector('footer').innerText"), /Installer 0\.\d+\.\d+/);
  b.loses = null; b.tools.esptool = slow; await click('Back to the start');
  /* nothing connected, and an error */
  await title('What would you like to do?'); b.connected = false; await click('Check device health'); await page.until("document.body.innerText.includes('No device found')", 'none'); await at('Check device health');
  b.connected = true; await click('Look again'); await page.until("[...document.querySelectorAll('button')].some((e) => e.textContent === 'Continue')", 'ports'); b.connected = false; await click('Continue'); await at('The device is no longer connected.');
  assert.deepEqual(page.errors, []); assert.deepEqual(page.requests.filter((r) => !r.startsWith(url) && !r.startsWith('data:') && !r.startsWith('blob:') && r !== 'about:blank'), []);
  console.log(`# ${n} pages, ${page.requests.length} requests, none external`);
});
