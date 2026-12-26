/* Drives a local Edge or Chrome over its debugging port. No packages needed. */
'use strict';
const fs = require('fs'); const os = require('os'); const path = require('path'); const { spawn } = require('child_process');
const BROWSERS = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'];
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function launch() {
  const binary = process.env.LR_BROWSER || BROWSERS.find((b) => fs.existsSync(b)); if (!binary) throw new Error('No Edge or Chrome found');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-browser-'));
  const child = spawn(binary, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-sync', '--disable-extensions', '--disable-component-update', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  const file = path.join(profile, 'DevToolsActivePort'); for (let i = 0; i < 100 && !fs.existsSync(file); i += 1) await wait(150);
  await wait(200); const port = fs.readFileSync(file, 'utf8').split('\n')[0];
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  async function tab() {
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
    let next = 1; const waiting = new Map(); const page = { requests: [], errors: [], version: version.Browser };
    ws.onmessage = (event) => {
      const m = JSON.parse(event.data);
      if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w.no(new Error(m.error.message)); else w.ok(m.result); return; }
      if (m.method === 'Network.requestWillBeSent') page.requests.push(m.params.request.url);
      if (m.method === 'Runtime.exceptionThrown') page.errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      if (m.method === 'Log.entryAdded' && m.params.entry.source === 'security') page.errors.push(m.params.entry.text);
    };
    page.send = (method, params = {}) => new Promise((ok, no) => { const id = next++; waiting.set(id, { ok, no }); ws.send(JSON.stringify({ id, method, params })); });
    page.eval = async (expression) => { const r = await page.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(`${expression.slice(0, 90)}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`); return r.result.value; };
    page.until = async (expression, what, ms = 8000) => { const end = Date.now() + ms; let last = null; while (Date.now() < end) { try { if (await page.eval(expression)) return true; } catch (e) { last = e; } await wait(60); } throw new Error(`Waited for: ${what || expression}${last ? ` (${last.message})` : ''}`); };
    page.go = async (url) => { await page.send('Page.navigate', { url }); await page.until('document.readyState === "complete"', `load ${url}`); };
    page.size = (width, height, mobile = true) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    page.media = (features) => page.send('Emulation.setEmulatedMedia', { features: Object.entries(features).map(([name, value]) => ({ name, value })) });
    page.type = (selector, text) => page.eval(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); n.value = ${JSON.stringify(text)}; n.dispatchEvent(new Event('input', { bubbles: true })); n.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    page.click = (selector) => page.eval(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); if (!n) throw new Error('nothing to click: ' + ${JSON.stringify(selector)}); n.click(); })()`);
    page.key = async (key, code = key, extra = {}) => { await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: { Tab: 9, Enter: 13, Escape: 27 }[key], ...(key === 'Enter' ? { text: '\r' } : {}), ...extra }); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, ...extra }); };
    page.shot = async (file) => { const { data } = await page.send('Page.captureScreenshot', { format: 'png' }); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.from(data, 'base64')); };
    page.fresh = async () => { await page.send('Network.clearBrowserCache'); await page.send('Network.clearBrowserCookies'); for (const o of page.origins || []) await page.send('Storage.clearDataForOrigin', { origin: o, storageTypes: 'all' }); };
    for (const d of ['Page', 'Runtime', 'Network', 'Log', 'DOM']) await page.send(`${d}.enable`);
    await page.media({ 'prefers-color-scheme': 'light' }); /* not the theme of the computer that runs the tests */
    return page;
  }
  return { tab, close: async () => { const done = new Promise((ok) => child.once('exit', ok)); child.kill(); await Promise.race([done, wait(4000)]); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* the browser may still hold a file; the system clears its own temporary folder */ } } };
}
/* Text contrast of everything visible, measured on the rendered page. */
const CONTRAST = `(() => { const lum = (c) => { const f = c.map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; };
 const rgb = (s) => { const m = s.match(/[\\d.]+/g).map(Number); return { c: m.slice(0, 3), a: m[3] === undefined ? 1 : m[3] }; }; const bad = []; let n = 0;
 const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
 while (walk.nextNode()) { const e = walk.currentNode.parentElement; if (!walk.currentNode.data.trim() || e.closest('.visually-hidden,.skip,noscript,script,option,[disabled],[hidden]') || !e.getClientRects().length) continue;
  const s = getComputedStyle(e); if (s.visibility === 'hidden') continue; let b = e, back = null; while (b) { const x = rgb(getComputedStyle(b).backgroundColor); if (x.a === 1) { back = x.c; break; } b = b.parentElement; } back = back || [255, 255, 255];
  const p = lum(rgb(s.color).c), q = lum(back), r = (Math.max(p, q) + .05) / (Math.min(p, q) + .05), size = parseFloat(s.fontSize), large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700); n += 1;
  if (r < (large ? 3 : 4.5)) bad.push(e.tagName + '.' + e.className + ' "' + walk.currentNode.data.trim().slice(0, 24) + '" ' + r.toFixed(2)); } return { n, bad: [...new Set(bad)] }; })()`;
const LAYOUT = `(() => { const w = document.documentElement.clientWidth; const wide = [...document.querySelectorAll('body *')].filter((e) => e.getClientRects().length && !e.closest('.visually-hidden,.skip,.table-box,.map-frame') && e.getBoundingClientRect().right > w + 1).map((e) => e.tagName + '.' + (e.className.baseVal ?? e.className));
 const small = [...document.querySelectorAll('button,a.btn,a.tile,a.shortcut,a.link-card,.tabs a,input:not([type=radio]):not([type=checkbox]):not([type=file]),select')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 43.5).map((e) => e.tagName + ' ' + e.textContent.slice(0, 20)); return { wide: wide.slice(0, 5), small: small.slice(0, 5), scroll: document.documentElement.scrollWidth > w + 1 }; })()`;
const NAMES = `(() => [...document.querySelectorAll('button,a[href],input,select,textarea,img')].filter((e) => e.getClientRects().length).filter((e) => !(e.getAttribute('aria-label') || e.textContent.trim() || e.alt || [...e.querySelectorAll('img[alt]')].some((i) => i.alt) || (e.labels && e.labels.length))).map((e) => e.outerHTML.slice(0, 80)))()`;
module.exports = { launch, wait, CONTRAST, LAYOUT, NAMES };
