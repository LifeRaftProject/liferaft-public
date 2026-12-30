import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, symlinkSync, unlinkSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runInNewContext } from 'node:vm'
import { routes } from '../src/routes.mjs'
import { openStore } from '../src/store.mjs'
import { integrations } from '../src/system.mjs'
import { fields } from '../src/check.mjs'
import { may } from '../src/accounts.mjs'
import { ES, WORDS } from '../web/texts.js'

const time = Date.parse('2026-12-28T00:00:00Z')
const item = { id: 'a', name: 'Water', quantity: 5, category: 'water', unit: 'L' }
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'supplies-'))
  const now = () => time, store = openStore(':memory:', now)
  t.after(() => { store.db.close(); rmSync(dir, { recursive: true, force: true }) })
  mkdirSync(join(dir, 'ferret'))
  const file = join(dir, 'ferret', 'inventory.json')
  let blocked = false
  const dirs = { get import() { assert.ok(!blocked); return dir } }
  const watched = { ...store }
  for (const key of ['get', 'all', 'run']) watched[key] = (q, ...args) => {
    if (blocked) assert.doesNotMatch(q, /\bitems\b/i)
    return store[key](q, ...args)
  }
  const links = integrations(watched, now, {}, dirs, assert.fail)
  const table = routes({ store: watched, links, dirs, now })
  const session = { name: 'Fixture', role: 'admin', user: 'fixture' }
  const call = async (key, body = {}) => {
    const r = table.get(key)
    assert.ok(r, key)
    if (r.shape) fields(body, r.shape)
    return r.handler(body, session)
  }
  const state = () => links.shown('ferret')
  const set = (source, categories = [], revision = state().revision) =>
    call('integrations/supplies', { source, categories, all: !categories.length, revision })
  const put = (items = [item], exported_at = time) => writeFileSync(file, JSON.stringify({ items, exported_at }))
  const read = () => call('integrations/read', { id: 'ferret', revision: state().revision })
  const sync = async () => call('integrations/import', { revision: state().revision, review: (await read()).review })
  const inventory = () => call('get inventory')
  return { file, table, state, set, call, put, read, sync, inventory, store, block(value = true) { blocked = value } }
}

test('manual default, closed admin choice and explicit filter', async t => {
  const c = fixture(t), r = c.table.get('integrations/supplies')
  assert.equal(c.state().source, 'manual')
  assert.equal(r.recent, true)
  for (const role of ['admin', 'operator', 'household', 'support'])
    assert.equal(may({ role }, r.permission), role === 'admin')
  const valid = { source: 'ferret', categories: [], all: true, revision: 'legacy' }
  for (const change of [{ source: 'other' }, { url: 'https://invalid.test' }, { secret: 'fixture' },
    { categories: ['https://invalid.test'], all: false }, { all: false }, { categories: ['water'] }])
    await assert.rejects(c.call('integrations/supplies', { ...valid, ...change }), /check_these_fields|supplies_categories/)
  await assert.rejects(c.sync(), /integration_off/)
  assert.equal(c.state().source, 'manual')
  await c.call('inventory/save', { name: 'Water', quantity: 2, category: 'water', location: '', unit: 'L', least: 0, expires: null, notes: '' })
  assert.equal((await c.inventory()).items[0].quantity, 2)
  assert.equal(c.table.get('get inventory').permission, 'inventory.view')
  assert.equal(c.table.get('inventory/save').permission, 'inventory.edit')
})

test('upgraded data, conflicts and choices survive off with no file or item access', async t => {
  const c = fixture(t)
  await c.call('integrations/ferret', { enabled: true, categories: ['water'] })
  c.put()
  await c.call('integrations/import')
  const id = (await c.inventory()).items[0].id
  await c.call('inventory/save', { id, name: item.name, quantity: 9, category: 'water', location: '', unit: 'L', least: 0, expires: null, notes: '' })
  c.put([{ ...item, quantity: 3 }])
  assert.equal((await c.sync()).conflicts, 1)
  const before = await c.inventory()
  await c.set('off')
  c.block()
  assert.deepEqual(await c.inventory(), { items: [], disabled: true })
  assert.equal(c.state().file_present, undefined)
  await assert.rejects(c.read(), /integration_off/)
  await assert.rejects(c.sync(), /integration_off/)
  await assert.rejects(c.call('inventory/save', { id, name: 'Water', quantity: 0, category: 'water', location: '', unit: '', least: 0, expires: null, notes: '' }), /integration_off/)
  await assert.rejects(c.call('inventory/delete', { id }), /integration_off/)
  await assert.rejects(c.call('inventory/choose', { id, keep: 'here' }), /integration_off/)
  await assert.rejects(c.call('integrations/ferret', { enabled: true }), /supplies_changed/)
  await c.set('manual')
  c.block(false)
  assert.deepEqual(await c.inventory(), before)
  await c.call('inventory/choose', { id, keep: 'here' })
  assert.equal((await c.inventory()).items[0].quantity, 9)
  await c.set('ferret', ['water'])
  assert.equal((await c.sync()).conflicts, 0)
})

test('preview allowlist, whole-file validation, missing rows and outdated settings', async t => {
  const c = fixture(t), prior = await c.set('ferret', ['Water'])
  c.put([{ ...item, token: 'fixture', location: 'fixture', notes: 'fixture' }, { ...item, id: 'b', category: 'fuel' }], time - 1)
  assert.deepEqual((await c.read()).items, [{ name: 'Water', category: 'water', quantity: 5, unit: 'L', expires_ms: null }])
  await c.sync()
  const before = await c.inventory()
  assert.equal(before.items.length, 1)
  assert.ok(!JSON.stringify(before).includes('fixture'))
  c.put([item, { ...item, category: 'fuel' }])
  await assert.rejects(c.sync(), /answer_not_understood/)
  c.put([])
  await c.sync()
  assert.deepEqual(await c.inventory(), before)
  await c.set('ferret', ['fuel'])
  assert.equal(c.state().snapshot_at, null)
  await assert.rejects(c.call('integrations/import', { revision: prior.revision }), /supplies_changed/)
  await assert.rejects(c.set('manual', [], prior.revision), /supplies_changed/)
  await assert.rejects(c.call('integrations/import'), /supplies_changed/)
})

test('unknown, stale, reversed and future export times cannot replace last good', async t => {
  const c = fixture(t)
  await c.set('ferret')
  c.put()
  await c.sync()
  const before = await c.inventory()
  for (const at of [null, time - 864000000, time - 1, time + 1]) {
    c.put([{ ...item, quantity: 0 }], at)
    await assert.rejects(c.sync(), /snapshot_stale/)
    assert.equal(c.state().snapshot_at, time)
    assert.deepEqual(await c.inventory(), before)
  }
  unlinkSync(c.file)
  await assert.rejects(c.sync(), /snapshot_missing/)
  assert.equal(c.state().file_present, false)
  assert.deepEqual(await c.inventory(), before)
})

test('bounded regular file, strict UTF-8 and malformed saved provider fail closed', async t => {
  const c = fixture(t)
  await c.set('ferret')
  writeFileSync(c.file, Buffer.concat([Buffer.from('{"items":[],"x":"'), Buffer.from([255]), Buffer.from('"}')]))
  await assert.rejects(c.read(), /answer_not_understood/)
  writeFileSync(c.file, Buffer.alloc(5 * 2 ** 20 + 1))
  await assert.rejects(c.sync(), /answer_too_large/)
  unlinkSync(c.file)
  if (process.platform !== 'win32') {
    writeFileSync(c.file + '.other', '{"items":[]}')
    symlinkSync(c.file + '.other', c.file)
    await assert.rejects(c.read(), /snapshot_missing/)
  }
  c.block()
  for (const config of ['{', '{"source":"other"}', '{"categories":"water"}']) {
    c.store.run("UPDATE integrations SET config=? WHERE id='ferret'", config)
    assert.equal(c.state().source, 'off')
    await assert.rejects(c.sync(), /integration_off/)
    assert.equal((await c.inventory()).disabled, true)
  }
})

for (const lang of ['en', 'es']) test('inventory and integration views use the selected source in ' + lang, async t => {
  const c = fixture(t)
  const js = readFileSync(new URL('../web/pages.js', import.meta.url), 'utf8')
  const section = (a, b) => js.slice(js.indexOf('async function ' + a + '('), js.indexOf('async function ' + b + '('))
  const tr = key => lang === 'es' ? ES[key] ?? key : key
  const ui = (...args) => args
  const buttons = new Map()
  let form, dialog
  const view = runInNewContext(section('inventory', 'maps') + section('integrationsPage', 'usersPage') + '\n;({inventory, integrationsPage})', {
    me: { lang }, can: () => true, word: k => WORDS[k]?.[lang === 'es' ? 1 : 0] ?? k, t: tr,
    sure: async (title, intro) => { dialog = JSON.stringify(intro); return true },
    tell: async (...parts) => { dialog = JSON.stringify(parts) }, show() {}, num: String, when: String, badge: ui, line: ui, head: ui, h: ui, facts: ui, card: ui,
    get: key => c.call('get ' + key), post: c.call, done() {},
    button(label, action) { buttons.set(label, action) },
    ask: async (options, submit) => { form = { options, submit } }
  })
  await c.set('off')
  assert.ok(JSON.stringify(await view.inventory()).includes(tr('Inventory is off. Saved supplies are kept.')))
  assert.ok(!buttons.has(tr('New supply')))
  await view.integrationsPage()
  assert.ok(!buttons.has(tr('Look first')))
  await buttons.get(tr('Change'))()
  const selector = form.options.fields.find(x => x.key === 'source')
  assert.equal(selector.value, 'off')
  assert.deepEqual(Array.from(selector.options, x => x[0]), ['manual', 'ferret', 'off'])
  await form.submit({ source: 'ferret', all: false, categories: 'water' })
  c.put()
  await view.integrationsPage()
  for (const [at, status] of [[null, 'unknown'], [time + 1, 'future'], [time - 8 * 86400000, 'old'], [time, 'recent']]) {
    c.put([item], at)
    await buttons.get(tr('Look first'))()
    assert.ok(dialog.includes(WORDS['e.snapshot_' + status][lang === 'es' ? 1 : 0]))
    if (at) assert.ok(dialog.includes(String(at)))
  }
  assert.ok(!buttons.has(tr('Read the file now')))
  assert.equal((await c.inventory()).items[0].quantity, 5)
})

test('legacy preview projects only display fields and never uses file time as export time', async t => {
  const c = fixture(t)
  await c.call('integrations/ferret', { enabled: true })
  c.put([{ ...item, token: 'fixture', notes: 'fixture', location: 'fixture' }], null)
  const preview = await c.call('integrations/read', { id: 'ferret' })
  assert.deepEqual(Object.keys(preview.items[0]).sort(), ['category', 'expires_ms', 'name', 'quantity', 'unit'])
  await c.call('integrations/import')
  const status = c.state()
  assert.ok(status.file_at > 0)
  assert.equal(status.imported_at, time)
  assert.equal(status.snapshot_at, null)
  assert.equal(status.stale, null)
})

test('preview distinguishes source time, unknown age and clock skew, including legacy', async t => {
  const c = fixture(t)
  await c.call('integrations/ferret', { enabled: true })
  for (const mode of ['legacy', 'managed']) {
    if (mode === 'managed') await c.set('ferret')
    for (const [at, freshness] of [[null, 'unknown'], [time + 1, 'future'], [time - 604800001, 'old'], [time - 604800000, 'recent']]) {
      c.put([item], at)
      const result = await c.read()
      assert.equal(result.snapshot_at, at)
      assert.equal(result.freshness, freshness)
      assert.equal(c.state().result, freshness === 'recent' ? 'good' : 'snapshot_' + freshness)
      assert.equal(c.state().imported_at, null)
    }
  }
})

test('reject impossible calendar dates and time offsets before preview or import', async t => {
  const c = fixture(t)
  await c.set('ferret')
  c.put()
  await c.sync()
  const before = await c.inventory(), prior = c.store.setting('ferret_snapshot')
  for (const stamp of ['2026-11-31T01:00:00Z', '2024-02-30T01:00:00Z', '2025-02-29T01:00:00Z',
    '2026-00-01T00:00:00Z', '2026-13-01T00:00:00Z', '2026-12-00T00:00:00Z', '2026-12-27T24:00:00Z',
    '2026-12-27T01:60:00Z', '2026-12-27T01:00:60Z', '2026-12-27T01:00:00+14:01', '2026-12-27T01:00:00-05:60']) {
    c.put([{ ...item, quantity: 0 }], stamp)
    await assert.rejects(c.read(), /answer_not_understood/)
    await assert.rejects(c.sync(), /answer_not_understood/)
    assert.deepEqual(c.store.setting('ferret_snapshot'), prior)
    assert.deepEqual(await c.inventory(), before)
  }
  for (const stamp of ['2024-02-29T23:59:59Z', '2000-02-29T23:59:59.123-05:30', '2026-12-28T14:00:00+14:00']) {
    c.put([item], stamp)
    assert.equal((await c.read()).snapshot_at, Date.parse(stamp))
  }
  c.put([{ ...item, expires: '2026-11-31' }])
  await assert.rejects(c.sync(), /answer_not_understood/)
})

test('same provider timestamp and changed bytes require a new export', async t => {
  const c = fixture(t)
  await c.set('ferret')
  c.put()
  await c.sync()
  assert.equal((await c.sync()).same, 1)
  const before = await c.inventory(), prior = c.store.setting('ferret_snapshot')
  c.put([{ ...item, quantity: 0 }])
  assert.equal((await c.read()).freshness, 'changed')
  await assert.rejects(c.sync(), /snapshot_changed/)
  assert.deepEqual(c.store.setting('ferret_snapshot'), prior)
  assert.deepEqual(await c.inventory(), before)
})
