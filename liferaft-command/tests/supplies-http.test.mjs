import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { command, PASS } from './pretend.mjs'

const item = { name: 'Fixture stock', quantity: 7, category: 'water', unit: 'L', location: '', least: 1, expires: null, notes: '' }
const choose = (revision, source) => ({ source, revision, all: source !== 'ferret', categories: source === 'ferret' ? ['water'] : [] })
const setting = async owner => (await owner.get('integrations')).items.find(i => i.id === 'ferret')

test('private supply modes via HTTP enforce session, CSRF, origin, recent admin and existing inventory roles', async t => {
  const c = await command(t), admin = c.owner, path = 'integrations/supplies'
  const first = await setting(admin), off = choose(first.revision, 'off')
  assert.equal(first.source, 'manual')
  assert.equal(await c.person().code(path, off), 'sign_in_required')
  assert.equal((await admin.post(path, off, 403, { 'X-CSRF-Token': 'wrong' })).error.code, 'request_denied')
  assert.equal((await admin.post(path, off, 403, { Origin: 'https://fixture.invalid' })).error.code, 'invalid_origin')
  const { id } = await admin.post('inventory/save', item)
  const viewers = []
  for (const role of ['household', 'operator']) {
    const viewer = c.person()
    await admin.post('users/add', { name: role, role, password: PASS, all_groups: true, groups: [] }, 201)
    await viewer.post('login', { name: role, password: PASS })
    await viewer.post('account/password', { password: PASS, new_password: 'Synthetic replacement ' + role })
    assert.equal((await viewer.get('inventory')).items[0].id, id)
    assert.equal(await viewer.code(path, off), 'not_allowed')
    assert.equal(await viewer.code('integrations/import', {}), 'not_allowed')
    assert.equal(await viewer.code('integrations/read', { id: 'ferret' }), 'not_allowed')
    viewers.push(viewer)
  }
  const disabled = await admin.post(path, off)
  const js = readFileSync(new URL('../web/pages.js', import.meta.url), 'utf8')
  const inventory = js.slice(js.indexOf('async function inventory('), js.indexOf('async function maps('))
  for (const viewer of [admin, ...viewers]) {
    assert.deepEqual(await viewer.get('inventory'), { disabled: true, items: [] })
    const { permissions } = await viewer.get('session')
    const buttons = [], visited = []
    const render = runInNewContext(inventory + '\n;inventory', {
      me: { lang: 'en' }, can: key => permissions.includes(key), get: viewer.get, t: key => key,
      head: (...parts) => parts, button: (label, run) => buttons.push([label, run]), go: key => visited.push(key)
    })
    const page = JSON.stringify(await render())
    assert.match(page, /Inventory is off/)
    assert.doesNotMatch(page, /Fixture stock/)
    assert.deepEqual(buttons.map(([label]) => label), viewer === admin ? ['Integrations'] : [])
    if (viewer === admin) {
      buttons[0][1]()
      assert.deepEqual(visited, ['integrations'])
    }
  }
  assert.equal(await viewers[0].code('inventory/save', item), 'not_allowed')
  assert.equal(await viewers[1].code('inventory/save', item), 'integration_off')
  assert.equal(await admin.code('inventory/delete', { id }), 'integration_off')
  assert.equal(await admin.code('integrations/import', { revision: disabled.revision }), 'integration_off')
  assert.equal(await admin.code('integrations/ferret', { enabled: true }), 'supplies_changed')
  for (let i = 0; i < 2; i++) { c.advance(8 * 60000); await admin.get('inventory') }
  const manual = choose(disabled.revision, 'manual')
  assert.equal(await admin.code(path, manual), 'sign_in_again')
  await admin.post('account/reauth', { password: PASS })
  await admin.post(path, manual)
  assert.equal((await admin.get('inventory')).items[0].quantity, 7)
})

test('Ferret HTTP preview reports export time, retains stock on failures and creates no library file', async t => {
  const time = Date.parse('2026-12-28T00:00:00Z')
  const c = await command(t, { time }), admin = c.owner
  const { revision } = await admin.post('integrations/supplies', choose((await setting(admin)).revision, 'ferret'))
  const folder = join(c.dir, 'import', 'ferret'), path = join(folder, 'inventory.json')
  mkdirSync(folder)
  const preview = () => admin.post('integrations/read', { id: 'ferret', revision })
  const put = (exported_at, quantity) => writeFileSync(path, JSON.stringify({ exported_at, items: [
    { id: 1, name: item.name, quantity, category: 'water', unit: 'L', notes: 'private-marker' },
    { id: 2, name: 'Filtered', quantity: 1, category: 'food' }
  ] }))
  assert.equal((await setting(admin)).file_present, false)
  put(time - 1000, 0.004)
  const bytes = readFileSync(path), seen = await preview()
  assert.equal(seen.count, 1)
  assert.equal(seen.freshness, 'recent')
  assert.equal(seen.snapshot_at, time - 1000)
  assert.doesNotMatch(JSON.stringify(seen), /private-marker|Filtered|digest|membership/)
  assert.equal((await admin.post('integrations/import', { revision, review: seen.review })).added, 1)
  assert.deepEqual(readFileSync(path), bytes)
  const good = await admin.get('inventory')
  assert.equal(good.items[0].quantity, 0.004)
  assert.equal(c.store.setting('ferret_membership').members.length, 1)
  for (const [at, state] of [[null, 'unknown'], [time + 1, 'future'], [time - 8 * 86400000, 'old'], [time - 1000, 'changed']]) {
    put(at, 0)
    const check = await preview()
    assert.equal(check.freshness, state)
    assert.equal(await admin.code('integrations/import', { revision, review: check.review }), state === 'changed' ? 'snapshot_changed' : 'snapshot_stale')
    assert.deepEqual(await admin.get('inventory'), good)
  }
  put('2026-11-31T00:00:00Z', 0)
  assert.equal(await admin.code('integrations/read', { id: 'ferret', revision }), 'answer_not_understood')
  assert.equal((await setting(admin)).snapshot_at, time - 1000)
  await admin.post('integrations/supplies', choose(revision, 'ferret'))
  assert.equal(await admin.code('integrations/import', { revision }), 'supplies_changed')
  assert.equal((await admin.get('content')).files.length, 0)
  assert.equal((await admin.get('packages')).items.length, 0)
  assert.equal(await c.person().code('inventory'), 'sign_in_required')
})
