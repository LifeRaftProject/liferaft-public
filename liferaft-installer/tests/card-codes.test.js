'use strict';
/* The codes on the cards, read back from a picture of the finished card, the way a phone sees them. */
const test = require('node:test'), assert = require('node:assert/strict');
const { launch } = require('../../liferaft-mini/frontend/tests/browser'), { readPicture } = require('../../liferaft-shared/tests/read-qr'), cards = require('../cards');
const guest = { schema: 'liferaft.guest-access/1', ssid: 'Life Raft Guest', access: 'open', password: null, name_url: 'http://liferaft/', number_url: 'http://192.168.219.1/' };
test('every printed code leads where its card says', { timeout: 60000 }, async (t) => {
  const browser = await launch(), page = await browser.tab(); t.after(() => browser.close()); await page.go('about:blank'); const frame = (await page.send('Page.getFrameTree')).frameTree.frame.id;
  // At 96 points per inch, which is less than any printer has, and with the layout for paper.
  const codes = async (html, selector = 'svg') => {
    await page.send('Page.setDocumentContent', { frameId: frame, html }); await page.media({}); await page.send('Emulation.setEmulatedMedia', { media: 'print' }); await page.size(700, 900, false); const out = [];
    await page.until(`document.querySelector('${selector}')?.getBoundingClientRect().width > 0`, 'a code');
    for (const b of await page.eval(`[...document.querySelectorAll('${selector}')].map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })`)) out.push(readPicture(Buffer.from((await page.send('Page.captureScreenshot', { format: 'png', clip: { ...b, scale: 1 } })).data, 'base64')).text);
    return out;
  };
  const w = { ssid: 'Life Raft A1B2', password: 'only;for\\this:test"1', address: '192.168.219.1' };
  assert.deepEqual(await codes(cards.guest(guest)), ['WIFI:T:nopass;S:Life Raft Guest;;', 'http://liferaft/']);
  assert.deepEqual(await codes(cards.guest({ ...guest, access: 'password', password: 'ask the host' })), ['http://liferaft/'], 'a guest card never holds the password');
  assert.deepEqual(await codes(cards.gift(w)), ['WIFI:T:WPA;S:Life Raft A1B2;P:only\\;for\\\\this\\:test\\"1;;', 'http://192.168.219.1/']);
  assert.deepEqual(await codes(`<!doctype html><img src="${cards.wifiCode(w)}" width="180"><img src="${cards.pageCode('http://192.168.219.1/')}" width="180">`, 'img'), ['WIFI:T:WPA;S:Life Raft A1B2;P:only\\;for\\\\this\\:test\\"1;;', 'http://192.168.219.1/']);
  assert.deepEqual(await codes(cards.label('Kitchen', true)), ['http://liferaft/']);
  assert.deepEqual(await codes(cards.recovery()), ['http://192.168.219.1/admin']);
  for (const html of [cards.label('Kitchen'), cards.owner()]) assert.ok(!html.includes('<svg'), 'these cards have no code');
  for (const html of [cards.label('Kitchen', true), cards.recovery()]) assert.ok(!/password:|passphrase:/i.test(html.replace(/<style>[\s\S]*?<\/style>/, '')), 'no secret on a public card');
});
