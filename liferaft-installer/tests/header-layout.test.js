'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { launch, CONTRAST, LAYOUT } = require('../../liferaft-mini/frontend/tests/browser');
const { server } = require('../server');

test('installer header keeps its development badge readable on narrow screens', { timeout: 30000 }, async (t) => {
  const s = server({ tools: { ports: async () => [] }, mini: null, pack: null, packError: null });
  await new Promise(resolve => s.listen(0, '127.0.0.1', resolve));
  t.after(() => { s.close(); s.closeAllConnections(); });
  const browser = await launch(); t.after(() => browser.close());
  const page = await browser.tab(), url = 'http://127.0.0.1:' + s.address().port + '/';
  await page.go(url + '#' + s.key);
  await page.until("document.querySelector('h1')?.textContent === 'What would you like to do?' && !document.getElementById('test').hidden", 'development badge ready');
  for (const [w,mode] of [[280,'light'],[320,'light'],[375,'dark'],[1100,'dark']]) {
    await page.size(w,800,false); await page.media({'prefers-color-scheme':mode});
    const header = await page.eval(`(() => { const badge=document.getElementById('test'), logo=document.querySelector('header img'), title=logo.nextElementSibling;
      const b=badge.getBoundingClientRect(), l=logo.getBoundingClientRect(), n=title.getBoundingClientRect();
      const hit=(a,c)=>!(a.bottom<=c.top || a.top>=c.bottom || a.right<=c.left || a.left>=c.right);
      return { label:badge.textContent, visible:!!badge.getClientRects().length, contained:[b,n,l].every(r=>r.left>=0 && r.right<=innerWidth+1),
        readable:[badge,title].every(e=>e.scrollWidth<=e.clientWidth+1 && e.scrollHeight<=e.clientHeight+1),
        logoWidth:l.width, logoHeight:l.height, overlap:hit(b,n)||hit(b,l)||hit(n,l) }; })()`);
    assert.equal(header.label,'Development version');
    assert.ok(header.visible && header.contained && header.readable, w+' badge and title readable');
    assert.equal(header.logoWidth,44); assert.equal(header.logoHeight,44);
    assert.equal(header.overlap,false,w+' no logo/title/badge overlap');
    assert.deepEqual((await page.eval(CONTRAST)).bad,[],w+' contrast');
    assert.deepEqual((await page.eval(LAYOUT)).wide||[],[],w+' layout');
    assert.ok(await page.eval('document.documentElement.scrollWidth <= innerWidth'),w+' page width');
  }
  assert.deepEqual(page.errors,[]);
  assert.deepEqual(page.requests.filter(r=>!r.startsWith(url)&&r!=='about:blank'),[]);
});
