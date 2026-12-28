'use strict';
/* Whole-minute battery estimates on a synthetic guest page, never hardware measurements. */
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { launch, LAYOUT, NAMES } = require('./browser');
const { start } = require('../tools/test-device'), { build } = require('../tools/build');
const battery = '[data-testid="battery-result"]';
const expected = {
  en: { zero: /^About 0 minutes \(/, minute: /^About 1 minute \(/, hour: /^About 1 hour \(/, seven: /^About 7 hours \(/, check: /^Check the numbers/ },
  es: { zero: /^Aproximadamente 0 minutos \(/, minute: /^Aproximadamente 1 minuto \(/, hour: /^Aproximadamente 1 hora \(/, seven: /^Aproximadamente 7 horas \(/, check: /^Revise los números/ }
};

function calculator(language) {
  const nodes = new Map(), context = vm.createContext({ window: {}, document: {} });
  for (const file of ['base.js', 'guest-tools.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), context);
  context.TEXT = Object.fromEntries(['en', 'es'].map(lang => [lang, Object.assign({}, ...['common', 'guest'].map(surface => JSON.parse(fs.readFileSync(path.join(__dirname, '../src/locales', `${surface}.${lang}.json`), 'utf8'))))]));
  context.language = language;
  context.el = (tag, attrs, children) => {
    const node = { tag, ...attrs, children, setAttribute(key, value) { this[key] = value; } };
    if (attrs.id) nodes.set(attrs.id, node);
    if (attrs['data-testid']) nodes.set(attrs['data-testid'], node);
    return node;
  };
  context.byId = id => nodes.get(id);
  const parts = context.calculators(), refresh = parts[2];
  const value = (id, input) => { nodes.get(id).value = String(input); };
  const set = (size, unit, load, share) => { value('battery-size', size); value('battery-unit', unit); value('battery-load', load); value('battery-share', share); refresh(); return nodes.get('battery-result').textContent; };
  return { set, nodes };
}

for (const lang of ['en', 'es']) test(`whole-minute estimates never round a short load up (${lang})`, () => {
  const c = calculator(lang), e = expected[lang];
  assert.match(c.set(1, 'wh', 60, 100), e.minute);
  assert.match(c.set(100, 'wh', 10, 70), e.seven);
  assert.match(c.set(10000, 'mah', 37, 100), e.hour);
  assert.match(c.set('', 'wh', 100, 100), e.check);
  assert.equal(c.nodes.get('battery-size')['aria-invalid'], 'true');
  assert.match(c.set(1, 'wh', 0, 100), e.check);
  assert.equal(c.nodes.get('battery-load')['aria-invalid'], 'true');
  assert.match(c.set(1, 'wh', 100, 100), e.zero, '0.6 theoretical minutes must be zero complete minutes');
  assert.equal(c.nodes.get('battery-size')['aria-invalid'], 'false');
  assert.equal(c.nodes.get('battery-load')['aria-invalid'], 'false');
  assert.match(c.set(100, 'mah', 100, 100), e.zero, 'mAh conversion also remains below one whole minute');
});

for (const lang of ['en', 'es']) test(`actual guest calculator: short estimates, units and input recovery (${lang})`, { timeout: 60000 }, async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-battery-runtime-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  build({ out: folder, version: fs.readFileSync(path.join(__dirname, '..', '..', 'VERSION'), 'utf8').trim() });
  const device = await start(folder); t.after(() => device.stop());
  const browser = await launch(); t.after(() => browser.close());
  const page = await browser.tab(); page.origins = [device.guest];
  await page.size(320, 568);
  await page.go(device.guest + '/#view=calculators');
  await page.until("document.querySelector('#battery-size') && document.querySelector('#battery-unit')", 'calculator loaded');
  if (lang === 'es') {
    await page.click('#lang-toggle');
    await page.until("document.documentElement.lang === 'es' && document.querySelector('#battery-size')", 'Spanish calculator');
  }
  const e = expected[lang];
  const text = () => page.eval(`document.querySelector(${JSON.stringify(battery)}).textContent`);
  const invalid = id => page.eval(`document.getElementById(${JSON.stringify(id)}).getAttribute('aria-invalid')`);
  async function set(size, unit, load, share) {
    for (const [id, value] of [['battery-size', size], ['battery-unit', unit], ['battery-load', load], ['battery-share', share]]) await page.type('#' + id, String(value));
    return text();
  }
  assert.match(await set(1, 'wh', 60, 100), e.minute);
  assert.match(await set(100, 'wh', 10, 70), e.seven);
  assert.match(await set(10000, 'mah', 37, 100), e.hour);
  assert.match(await set('', 'wh', 100, 100), e.check);
  assert.equal(await invalid('battery-size'), 'true');
  assert.match(await set(1, 'wh', 0, 100), e.check);
  assert.equal(await invalid('battery-load'), 'true');
  assert.match(await set(1, 'wh', 100, 101), e.check);
  assert.equal(await invalid('battery-share'), 'true');
  assert.match(await set(1, 'wh', 100, 100), e.zero, '0.6 theoretical minutes is zero complete minutes');
  for (const id of ['battery-size', 'battery-load', 'battery-share']) assert.equal(await invalid(id), 'false');
  assert.match(await set(100, 'mah', 100, 100), e.zero);
  assert.equal(await page.eval(`document.querySelector(${JSON.stringify(battery)}).getAttribute('role')`), 'status');
  const layout = await page.eval(LAYOUT); assert.deepEqual(layout.wide, []); assert.equal(layout.scroll, false);
  assert.deepEqual(await page.eval(NAMES), []);
  assert.deepEqual(page.errors, []);
  assert.deepEqual(page.requests.filter(url => !url.startsWith(device.guest + '/') && url !== 'about:blank'), []);
});
