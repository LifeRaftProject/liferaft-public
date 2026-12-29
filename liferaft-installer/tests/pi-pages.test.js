'use strict';
/* The Raspberry Pi pages in a real browser, with a pretend hub. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { launch, CONTRAST, LAYOUT, NAMES } = require('../../liferaft-mini/frontend/tests/browser');
const { pi } = require('../lib/pi'), { hub, updateFile } = require('./pretend-hub'), { server } = require('../server'), SHOTS = process.env.LR_SHOTS;
test('every Raspberry Pi page', { timeout: 110000 }, async (t) => {
  const { makeCertificate } = require('../../liferaft-shared/tests/tls-fixture');
  const h = await hub(makeCertificate({ name: 'test.invalid', ip: '192.168.51.1' })), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-pi-pages-'));
  const s = server({ tools: { ports: async () => [] }, mini: null, pack: null, packError: null, pi: pi({ backups: dir, incoming: path.join(dir, 'in'), connect: h.connect, pause: 20, patience: 10000 }) }); await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const browser = await launch(), page = await browser.tab(), url = `http://127.0.0.1:${s.address().port}/`; let n = 0;
  t.after(async () => { await browser.close(); s.close(); s.closeAllConnections(); h.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const at = async (x) => {
    await page.until(`document.querySelector('h1')?.textContent === ${JSON.stringify(x)}`, x, 15000); n++;
    for (const [w, mode] of [[320, 'light'], [1100, 'dark']]) {
      await page.size(w, 800, false); await page.media({ 'prefers-color-scheme': mode });
      assert.deepEqual((await page.eval(CONTRAST)).bad, [], x); const l = await page.eval(LAYOUT); assert.deepEqual(l.wide || [], [], x); assert.deepEqual((await page.eval(NAMES)).filter((y) => !y.includes('alt=""')), [], x);
      assert.ok(await page.eval('document.documentElement.scrollWidth <= innerWidth'), x); if (SHOTS) await page.shot(path.join(SHOTS, `pi-${String(n).padStart(2, '0')}-${w}.png`));
    }
  };
  const click = (x) => page.eval(`(() => { const e = [...document.querySelectorAll('main button')].find((q) => (q.querySelector('strong') || q).textContent === ${JSON.stringify(x)}); if (!e) throw new Error('no button ' + ${JSON.stringify(x)}); if (e.disabled) throw new Error('switched off'); e.click(); return true; })()`);
  const signIn = async (title, pw = h.password) => { await at(title); await click('Continue'); await at('Your Life Raft was found'); await page.type('input[type=password]', pw); await click('Sign in'); };
  await page.go(url + '#' + s.key); await at('What would you like to do?');
  await click('Raspberry Pi card availability'); await at('Install Life Raft on a Raspberry Pi'); await click('Update an existing Raspberry Pi Life Raft');
  await signIn('Update your Life Raft'); await at('Choose the update');
  await click('Continue');
  assert.equal(await page.eval("document.querySelector('#file-error').textContent"), 'Choose a .liferaft update file.');
  assert.equal(await page.eval("document.activeElement === document.querySelector('input[type=file]')"), true);
  assert.equal(await page.eval("document.querySelector('input[type=file]').getAttribute('aria-invalid')"), 'true');
  assert.equal(await page.eval("document.querySelector('input[type=file]').getAttribute('aria-describedby')"), 'file-error');
  await page.eval(`(() => { const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob(${JSON.stringify(updateFile('2.0.0-beta.5').toString('base64'))}), (c) => c.charCodeAt(0))], 'x.liferaft')); const input = document.querySelector('input[type=file]'); input.files = d.files; input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  assert.equal(await page.eval("document.querySelector('#file-error').textContent"), '');
  assert.equal(await page.eval("document.querySelector('input[type=file]').getAttribute('aria-invalid')"), null);
  assert.equal(await page.eval("document.querySelector('input[type=file]').getAttribute('aria-describedby')"), null);
  await click('Continue'); await at('Update to 2.0.0-beta.5?'); assert.equal(h.version, '2.0.0-beta.4'); assert.match(await page.eval('document.body.innerText'), /One new thing/); await assert.rejects(click('Update now'), /switched off/);
  await page.eval("document.querySelector('input[type=checkbox]').click()"); await click('Update now'); await at('Your Life Raft is up to date'); await click('Sign out and go back to the start'); await at('What would you like to do?');
  const pick = async (x) => { await click(x); await page.until("[...document.querySelectorAll('button')].some((e) => e.textContent === 'My device is a Raspberry Pi')", x); await click('My device is a Raspberry Pi'); };
  await pick('Check device health'); await signIn('Check your Life Raft'); await at('Your Life Raft'); await click('Sign out and go back to the start'); await at('What would you like to do?');
  h.modern = true; h.asleep = '2.0.0-beta.6'; await pick('Check device health'); await signIn('Check your Life Raft'); await at('Your Life Raft'); assert.match(await page.eval('document.body.innerText'), /left out version 2\.0\.0-beta\.6/); await click('Sign out and go back to the start'); await at('What would you like to do?'); h.modern = false; h.asleep = null;
  await pick('Restore a device'); await signIn('Restore your Life Raft'); await at('Which backup?'); await page.eval("document.querySelector('input[name=copy]').click()"); await page.type('input[type=password]', h.password); await click('Continue'); await at('Put the backup back?');
  await page.eval("document.querySelector('input[type=checkbox]').click()"); await click('Restore now'); await at('Your settings are back'); await click('Sign out and go back to the start'); await at('What would you like to do?');
  await pick('Back up a device'); await signIn('Back up your Life Raft'); await at('Your backup is saved'); await click('Sign out and go back to the start'); await at('What would you like to do?');
  await pick('Recover access'); await at('Recover your dashboard password'); { const said = await page.eval('document.body.innerText'); for (const x of ['recovery code on paper', 'Forgot the password.cmd', 'named MEDIA', 'only up to version 2.0.0-beta.4']) assert.ok(said.includes(x), x); } await click('Back to the start'); await at('What would you like to do?');
  await pick('Check device health'); await signIn('Check your Life Raft', 'nonsense'); await at('That password is not right.');
  assert.deepEqual(page.errors, []); assert.deepEqual(page.requests.filter((r) => !r.startsWith(url) && r !== 'about:blank'), []); console.log(`# ${n} pages, none external`);
});
