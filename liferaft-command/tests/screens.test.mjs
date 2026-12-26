// Every screen in a real browser, with the real server and pretend devices. Uses the browser that is already on this computer.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { PASS, command, device, job } from './pretend.mjs'
const { launch, wait, CONTRAST, NAMES } = createRequire(import.meta.url)('../../liferaft-mini/frontend/tests/browser.js')
const SHOTS = process.env.LR_SHOTS, web = f => readFileSync(new URL('../web/' + f, import.meta.url), 'utf8')
const WIDE = `(() => { const w = document.documentElement.clientWidth; return [...document.querySelectorAll('body *')].filter(e => e.getClientRects().length && !e.closest('.table-wrap,.skip-link,.sr-only,.sidebar') && e.getBoundingClientRect().right > w + 1).slice(0, 5).map(e => e.tagName + '.' + (e.className.baseVal ?? e.className) + ' ' + e.textContent.slice(0, 40)) })()`
const SMALL = `[...document.querySelectorAll('main .btn, main select, main input:not([type=checkbox])')].filter(e => e.getClientRects().length && e.getBoundingClientRect().height < 43.5).map(e => e.outerHTML.slice(0, 90))`

test('every word the server uses has a text in both languages', async () => {
  const { WORDS } = await import('../web/texts.js'), src = ['../server.mjs', ...readdirSync(new URL('../src/', import.meta.url)).map(f => '../src/' + f)].map(f => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n'), gone = []
  // Answers that only a device or a wrong program can get are not shown to people.
  const quiet = new Set(['invalid_body', 'invalid_json', 'invalid_origin', 'invalid_request', 'method_denied', 'missing', 'request_id_required', 'unknown_action', 'invalid_profile', 'claim_denied', 'proof_denied', 'invalid_key_or_proof', 'too_many_claims', 'counter_already_used', 'device_denied'])
  for (const [, c] of src.matchAll(/refuse\(\d+, (?:b\.on \? )?'([a-z_]+)'/g)) if (!WORDS['e.' + c] && !quiet.has(c)) gone.push(c)
  for (const m of src.matchAll(/(?:note\(s|audit\([^,()]+(?:\([^)]*\))?[^,]*), ([^\n;]*)/g)) for (const [, c] of m[1].split(/, (?:b\.|r\.|d\.|u\.|a\.|t\.|i[,)]|''|j\.|g[,)])/)[0].matchAll(/'([A-Z][^']+)'/g)) if (!WORDS['log:' + c]) gone.push('log:' + c)
  for (const m of src.matchAll(/(?:add|say)\('[\w]+', [^\n]*/g)) for (const [, c] of m[0].matchAll(/[:?,] '([a-z_]+)'(?=[ );])/g)) if (!WORDS['why.' + c] && !WORDS[c]) gone.push('why.' + c)
  assert.deepEqual([...new Set(gone)], []); for (const [k, v] of Object.entries(WORDS)) assert.ok(v.length === 2 && v.every(Boolean), k)
})
test('all screens', { timeout: 170000 }, async t => {
  const c = await command(t, { old: true }), browser = await launch(); t.after(() => browser.close()); const p = await browser.tab(), seen = []
  const until = (x, what, ms) => p.until(x, what, ms), title = x => until(`document.querySelector('h1')?.textContent === ${JSON.stringify(x)}`, x)
  const press = async (x, root = 'body') => { await until(`[...document.querySelectorAll('${root} button')].some(b => b.textContent.trim() === ${JSON.stringify(x)})`, 'button ' + x); await p.eval(`[...document.querySelectorAll('${root} button')].find(b => b.textContent.trim() === ${JSON.stringify(x)}).click()`) }
  const type = (id, v) => p.type('#' + id, v), closed = () => until(`!document.querySelector('dialog[open]')`, 'dialog closed', 15000)
  await p.size(1280, 900, false); await p.go(c.origin + '/'); await title('Create the owner account')
  await type('s-code', c.setupCode); await type('s-name', 'Owner'); await type('s-password', PASS); await type('s-twice', PASS + 'x'); await press('Create the owner account'); await until(`document.querySelector('.error').textContent.includes('not the same')`, 'different passwords')
  await type('s-twice', PASS); await press('Create the owner account'); await until(`document.querySelectorAll('dialog[open] .codes code').length === 8`, 'recovery codes', 15000); assert.equal(await p.eval(`document.cookie`), ''); await press('Done', 'dialog'); await title('Dashboard')
  assert.ok(await p.eval(`document.body.textContent.includes('No Life Raft can connect to Command yet.')`))
  // Something of everything
  await c.owner.post('login', { password: PASS }); const d = await device(c, 'Kitchen Mini'), e = await device(c, 'Cabin Pi'), now = Math.floor(c.now() / 1000), full = { supports: ['self_test', 'restart', 'publish_notice', 'power_mode', 'stage_update', 'start_update'], battery: { percent: 12, state: 'discharging' }, storage: { free_bytes: 5e9, total_bytes: 32e9 }, selftest: { at: now, passed: false }, backup: { at: now, verified: true }, radio: { network: 'meshtastic', usb: true, firmware: true, messaging: false, transmits: null }, guest_wifi: true }
  await d.checkin({ status: full }); c.advance(11 * 60000); await d.checkin({ status: { ...full, battery: { percent: 10, state: 'discharging' } } }); await e.checkin({ sleeping: true, next_seconds: 7200 })
  const dir = join(c.dir, 'import', 'maps'); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'a map with a rather long name that somebody gave it without spaces_or_anything_like_it.pmtiles'), 'map'); writeFileSync(join(dir, 'guide.pdf'), 'guide'); mkdirSync(join(c.dir, 'import', 'releases')); writeFileSync(join(c.dir, 'import', 'releases', 'mini-1.bin'), 'program')
  const { id } = await c.owner.post('sources/save', { name: 'Maps', folder: 'maps', enabled: false, every_hours: 24, quota_gb: 1 }); await job(c, (await c.owner.post('sources/sync', { id }, 202)).job_id); const f = (await c.owner.get('content')).files; await c.owner.post('content/details', { id: f[1].id, public: true, license: 'CC0', lang: 'es', expires: 1, may_share: true })
  const { id: col } = await c.owner.post('profiles/save', { name: 'Books', files: [f[1].id] }); await job(c, (await c.owner.post('packages/build', { kind: 'gift', product: 'Mini', label: 'Note', profile_id: col }, 202)).job_id); await c.owner.post('releases/add', { product: 'Mini', version: '0.1.0', file: 'mini-1.bin', notes: 'Test' }, 201)
  await c.owner.post('groups/save', { name: 'Home', about: 'Everything here' }); await c.owner.post('inventory/save', { name: '<img src=x onerror="window.hurt=1">', category: 'water', location: 'Shelf', quantity: 1, unit: 'l', least: 5, expires: 1, notes: '' }); await c.owner.post('incidents/open', { title: 'Synthetic outage', kind: 'power', drill: false, summary: 'Test', tasks: ['Fill the bath'] }, 201); await c.owner.post('incidents/open', { title: 'Synthetic practice', kind: 'water', drill: true, summary: '', tasks: [] }, 201)
  await c.owner.post('actions/queue', { device_ids: [d.id], type: 'self_test', params: {} }, 202); await c.owner.post('users/add', { name: 'Helper', role: 'operator', password: 'Temporary synthetic 1', all_groups: true, groups: [] }, 201); await c.owner.post('backups/make', { passphrase: 'synthetic backup phrase' }, 201)
  const pages = [...web('pages.js').matchAll(/(\w+): \{ title: '([^']+)'/g)].map(m => [m[1], m[2]]).filter(([k]) => k !== 'device'); assert.equal(pages.length, 23); pages.push(['device/' + d.id, null])
  const { ES } = await import('../web/texts.js')
  for (const [lang, width, theme] of [['en', 1280, 'light'], ['es', 320, 'dark'], ['es', 1280, 'dark'], ['en', 390, 'light']]) {
    await p.size(width, 850, width < 900); await p.eval(`localStorage.setItem('lr.lang','${lang}'); localStorage.setItem('lr.theme','${theme}'); localStorage.setItem('lr.text','${width === 320 ? 'large' : 'normal'}')`); await p.go(c.origin + '/#about'); await p.eval('location.reload()'); await until(`document.querySelector('.main-view h1')`, 'signed in after a reload')
    for (const [page, name] of pages) {
      const want = name ? lang === 'es' ? ES[name] : name : 'Kitchen Mini'; await p.eval(`document.querySelector('.main-view h1').textContent = ''; location.hash === '#${page}' ? dispatchEvent(new Event('hashchange')) : location.hash = '${page}'`); await title(want)
      const at = `${page} ${lang} ${width} ${theme}`, k = await p.eval(CONTRAST), names = await p.eval(NAMES), wide = await p.eval(WIDE)
      seen.push(at); assert.ok(!await p.eval(`!!document.querySelector('.state-box')`), at + ' is unavailable'); assert.ok(k.n > 5, at)
      if (k.bad.length) console.log(at, 'contrast', k.bad); if (wide.length) console.log(at, 'too wide', wide); if (names.filter(x => !x.includes('alt=""')).length) console.log(at, 'no name', names)
      const small = width < 900 ? await p.eval(SMALL) : []; if (small.length) console.log(at, 'small', small); t.problems = (t.problems ?? 0) + k.bad.length + wide.length + small.length + names.filter(x => !x.includes('alt=""')).length
      if (SHOTS) await p.shot(join(SHOTS, `${page.split('/')[0]}-${lang}-${width}.png`))
    }
    assert.deepEqual(await p.eval('[...window.LifeRaftTest.missing]'), [])
  }
  assert.equal(t.problems, 0); assert.equal(await p.eval('window.hurt ?? null'), null); assert.equal(seen.length, 96)
  // The main ways through, by hand
  await p.size(1280, 900, false); await p.eval(`localStorage.setItem('lr.theme','light')`); await p.go(c.origin + '/#inventory'); await p.eval('location.reload()'); await title('Inventory'); await press('New supply'); await press('Save', 'dialog'); await until(`document.querySelector('#f-name-e').textContent && document.activeElement.id === 'f-name'`, 'the empty field is named')
  await type('f-name', 'Batteries'); await type('f-category', 'power'); await press('Save', 'dialog'); await closed(); await until(`document.querySelector('main').textContent.includes('Batteries')`, 'saved')
  await p.eval(`location.hash = 'device/${d.id}'`); await title('Kitchen Mini'); await press('Ask it for something'); await until(`document.querySelector('#f-type')`, 'choice'); await type('f-type', 'restart'); await press('Continue', 'dialog'); await press('Ask 1 devices', 'dialog'); await closed(); await until(`document.querySelector('main').textContent.includes('Restart')`, 'waiting'); assert.equal((await c.owner.get('actions')).items[0].state, 'queued')
  // A code for a new device, on a small phone too
  // The codes, read back from a picture of what is shown and of what goes to the printer
  const require = createRequire(import.meta.url), { readPicture } = require('../../liferaft-shared/tests/read-qr.js')
  const code = async where => { const clip = await p.eval(`(() => { const e = document.querySelector('${where}'); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height, scale: 1 } })()`); return readPicture(Buffer.from((await p.send('Page.captureScreenshot', { format: 'png', clip })).data, 'base64')).text }
  await p.eval(`window.print = () => { document.getElementById('kept')?.remove(); const k = document.querySelector('.print-this').cloneNode(true); k.id = 'kept'; k.style = 'position:fixed;inset:0;z-index:99;background:#fff'; document.body.append(k) }`)
  const printed = async () => { await until(`document.querySelector('#kept svg.qr')`, 'the page for the printer'); const text = await code('#kept svg.qr'), words = await p.eval(`document.getElementById('kept').innerText`); await p.eval(`document.getElementById('kept').remove()`); return [text, words] }
  await p.eval(`location.hash = 'device/${d.id}'`); await title('Kitchen Mini'); await press('Label'); assert.equal((await printed())[0], 'http://liferaft/')
  await p.eval(`location.hash = 'deployment'`); await title('Clean and gift packages'); await press('Print a welcome card'); let [text, words] = await printed(); assert.equal(text, 'http://liferaft/'); assert.match(words, /Created by Robel/); assert.ok(!words.includes('127.0.0.1'))
  await p.eval(`location.hash = 'devices'`); await title('Devices'); await press('Add a device'); await p.size(320, 850, true); await press('Make the code', 'dialog'); await until(`document.querySelector('dialog[open] #pair-text')`, 'pairing code')
  const paired = JSON.parse(await p.eval(`document.querySelector('#pair-text').value`)); assert.deepEqual(Object.keys(paired), ['id', 'code', 'server']); assert.match(paired.server, /^[0-9a-f]{64}$/); assert.ok(await p.eval(`!!document.querySelector('dialog[open] svg')`)); assert.deepEqual([await p.eval(WIDE), (await p.eval(CONTRAST)).bad], [[], []])
  assert.deepEqual(JSON.parse(await code('dialog[open] svg.qr')), paired, 'a phone that reads the code gets the same text')
  await press('Done', 'dialog'); await closed(); await title('Devices'); await press('Cancel', 'main'); await until(`!document.querySelector('main').textContent.includes('Waiting for the device')`, 'code cancelled'); await p.size(1280, 900, false)
  // After a while an important change asks for the password, and goes on by itself
  for (let i = 0; i < 2; i++) { c.advance(8 * 60000); await p.eval(`fetch('/api/v1/settings').then(r => r.status)`) }
  await p.eval(`location.hash = 'dashboard'`); await title('Dashboard'); await press('Emergency mode…'); await press('Turn on', 'dialog'); await until(`document.querySelector('dialog[open] #f-password')`, 'password'); await type('f-password', PASS); await press('Continue', 'dialog'); await closed(); await until(`!document.getElementById('emergency').hidden`, 'banner'); await press('End it'); await press('End it', 'dialog'); await closed(); await until(`document.getElementById('emergency').hidden`, 'no banner')
  // Half an answer, no answer, and a late answer
  await p.eval(`window.real = fetch; window.fetch = async (u, o) => String(u).endsWith('/devices') ? new Response('{}', { status: 200 }) : real(u, o); location.hash = 'devices'`); await title('Devices'); await until(`document.querySelector('.state-box')?.textContent.includes('not complete')`, 'half an answer')
  await p.eval(`window.fetch = async (u, o) => { if (String(u).endsWith('/alerts')) await new Promise(r => setTimeout(r, 700)); return real(u, o) }; location.hash = 'alerts'; setTimeout(() => { location.hash = 'about' }, 100)`); await title('About'); await wait(900); assert.equal(await p.eval(`document.querySelector('h1').textContent`), 'About')
  await p.eval(`window.fetch = async () => { throw new TypeError('no network') }; location.hash = 'power'`); await until(`document.querySelector('.state-box')?.textContent.includes('does not answer')`, 'no answer'); await p.eval('window.fetch = window.real')
  // Somebody with a smaller role has fewer screens, and the server agrees
  await press('Sign out'); await title('Sign in'); await type('s-name', 'Helper'); await type('s-password', 'Temporary synthetic 1'); await press('Sign in'); await until(`document.querySelector('#f-new_password')`, 'own password', 15000); await type('f-password', 'Temporary synthetic 1'); await type('f-new_password', 'My own synthetic one 2'); await press('Save', 'dialog'); await until(`document.querySelector('.sidebar')`, 'in', 15000)
  assert.deepEqual(await p.eval(`['users','backups','audit','integrations','deployment'].filter(x => document.querySelector('.sidebar [data-page=' + x + ']'))`), []); await p.eval(`location.hash = 'users'`); await title('Dashboard')
  assert.deepEqual(p.requests.filter(u => !u.startsWith(c.origin) && !u.startsWith('about:') && !u.startsWith('data:')), []); assert.deepEqual(p.errors, [])
})
