import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../src/store.mjs'
import { integrations } from '../src/system.mjs'
import { routes } from '../src/routes.mjs'
import { fields } from '../src/check.mjs'
import { may, RECENT } from '../src/accounts.mjs'

const water = { id: 'supply-a', name: 'Synthetic item', category: 'water', unit: 'L', quantity: 4 }
const food = { ...water, id: 'supply-b', category: 'food' }
const stamp = Date.parse('2026-12-28T00:00:00Z')

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'membership-')), dirs = { import: root }
  mkdirSync(join(root, 'ferret'))
  let store, links, table, access, time = stamp
  const now = () => time
  const open = () => {
    store?.db.close()
    store = openStore(join(root, 'fictional.sqlite'), now)
    links = integrations(store, now, {}, dirs, assert.fail, () => access)
    table = routes({ store, links, dirs, now })
  }
  open()
  t.after(() => { store.db.close(); rmSync(root, { recursive: true, force: true }) })
  const session = { user: 'fixture-owner', role: 'admin', auth: stamp, name: 'Fixture' }
  const call = async (path, body = {}, s = session) => {
    const route = table.get(path)
    if (!may(s, route.permission)) throw Error('not_allowed')
    if (route.shape) fields(body, route.shape)
    return route.handler(body, s)
  }
  const configure = (source = 'ferret', categories = ['water']) => call('integrations/supplies',
    { source, categories, all: !categories.length, revision: links.supplies().revision })
  const put = (items, exported_at = stamp - 1000) => writeFileSync(join(root, 'ferret', 'inventory.json'),
    JSON.stringify({ items, exported_at }))
  const sync = async (revision = links.supplies().revision, s) => {
    const { review } = await call('integrations/read', { id: 'ferret', revision }, s)
    return call('integrations/import', { revision, review }, s)
  }
  const match = (id, s = session, owner = 'fixture-owner') => {
    access = { session: s, ownerId: owner }
    try { return links.matchesImportedSupply(id) } finally { access = null }
  }
  const rows = () => store.all('SELECT * FROM items ORDER BY id')
  const proof = () => store.setting('ferret_membership', null)
  const save = (quantity, id) => call('inventory/save', { id, quantity, name: water.name,
    category: 'water', unit: 'L', location: '', expires: null, least: 0, notes: '' })
  return { session, call, open, configure, put, sync, match, rows, proof, save, store, advance(ms) { time += ms } }
}

test('membership survives reopen and excludes same-name manual, filtered and missing stock', async t => {
  const c = fixture(t)
  const manual = await c.save(4)
  await c.configure()
  c.put([water, food])
  const result = await c.sync()
  const external = c.rows().find(i => i.external).id
  assert.equal(result.added, 1)
  assert.equal(c.match(external), true)
  assert.equal(c.match(manual.id), false)
  assert.equal(c.rows().length, 2)
  const proof = c.proof()
  assert.doesNotMatch(JSON.stringify(proof), /supply-a|Synthetic item|fixture-owner|water/)
  assert.equal(proof.members.length, 1)
  c.open()
  assert.equal(c.match(external), true)
  c.put([food], stamp)
  await c.sync()
  assert.equal(c.match(external), false)
  assert.equal(c.rows().length, 2)
  assert.equal(c.proof().members.length, 0)
})

test('stale settings, duplicate identities and timestamp collisions preserve last committed receipt', async t => {
  const c = fixture(t), { revision } = await c.configure()
  c.put([water])
  await c.sync()
  const before = c.proof(), rows = c.rows()
  assert.ok(before)
  c.put([{ ...water, quantity: 0 }])
  await assert.rejects(c.sync(), /snapshot_changed/)
  c.put([water, { ...food, id: water.id }], stamp)
  await assert.rejects(c.sync(), /answer_not_understood/)
  assert.deepEqual(c.proof(), before)
  assert.deepEqual(c.rows(), rows)
  await c.configure('ferret', ['food'])
  assert.equal(c.match(rows[0].id), false)
  await assert.rejects(c.sync(revision), /supplies_changed/)
  assert.deepEqual(c.proof(), before)
  await c.configure('off', [])
  assert.equal(c.match(rows[0].id), false)
  await c.configure('manual', [])
  assert.equal(c.match(rows[0].id), false)
})

test('local choice is preserved and cannot be mistaken for provider confirmation', async t => {
  const c = fixture(t)
  await c.configure()
  c.put([water])
  await c.sync()
  const id = c.rows()[0].id
  await c.save(9, id)
  assert.equal(c.match(id), false)
  c.put([{ ...water, quantity: 3 }], stamp - 500)
  assert.equal((await c.sync()).conflicts, 1)
  assert.equal(c.match(id), false)
  await c.call('inventory/choose', { id, keep: 'here' })
  assert.equal((await c.sync()).conflicts, 0)
  assert.equal(c.rows()[0].quantity, 9)
  assert.equal(c.match(id), false)
  c.put([{ ...water, quantity: 2 }], stamp)
  assert.equal((await c.sync()).conflicts, 1)
  await c.call('inventory/choose', { id, keep: 'ferret' })
  assert.equal(c.match(id), true)
})

test('private check requires independently identified owner and recent admin scope', async t => {
  const c = fixture(t)
  await c.configure()
  c.put([water])
  await c.sync()
  const id = c.rows()[0].id, owner = c.session
  assert.equal(c.match(id), true)
  assert.equal(c.match(id, owner, null), false)
  assert.equal(c.match(id, { ...owner, user: 'other-admin' }), false)
  for (const role of ['operator', 'household', 'support']) {
    const other = { ...owner, role }
    assert.equal(c.match(id, other), false)
    await assert.rejects(c.sync(undefined, other), /not_allowed/)
  }
  assert.equal(c.match(id, { ...owner, must_change: true }), false)
  assert.doesNotMatch(JSON.stringify(await c.call('get inventory')), /membership|digest|revision/)
  assert.doesNotMatch(JSON.stringify(await c.call('get integrations')), /members|digest/)
  c.advance(RECENT)
  assert.equal(c.match(id), false)
  c.advance(8 * 86400000)
  assert.equal(c.match(id, { ...owner, auth: stamp + RECENT + 8 * 86400000 }), false)
})

test('failed membership persistence rolls back item, snapshot and success status together', async t => {
  const c = fixture(t)
  await c.configure()
  c.put([water])
  await c.sync()
  const before = c.proof(), rows = c.rows(), snapshot = c.store.setting('ferret_snapshot')
  c.store.db.exec("CREATE TRIGGER reject_proof BEFORE UPDATE ON settings WHEN NEW.key='ferret_membership' BEGIN SELECT RAISE(ABORT,'fictional write failure'); END")
  c.put([{ ...water, quantity: 0 }], stamp)
  await assert.rejects(c.sync(), /fictional write failure/)
  assert.deepEqual(c.proof(), before)
  assert.deepEqual(c.rows(), rows)
  assert.deepEqual(c.store.setting('ferret_snapshot'), snapshot)
  assert.notEqual(c.store.get("SELECT result FROM integrations WHERE id='ferret'").result, 'good')
})

test('unbound host, legacy imports and old snapshots cannot authorize membership', async t => {
  const c = fixture(t)
  await c.call('integrations/ferret', { enabled: true })
  c.put([water])
  await c.call('integrations/import')
  const id = c.rows()[0].id
  assert.equal(c.proof(), null)
  assert.equal(c.match(id), false)
  await c.configure()
  assert.equal(c.match(id), false)
  await c.sync()
  assert.equal(c.match(id), true)
  const unbound = integrations(c.store, () => stamp, {}, {}, assert.fail)
  assert.equal(unbound.matchesImportedSupply(id), false)
  c.store.run("DELETE FROM settings WHERE key='ferret_membership'")
  assert.equal(c.match(id), false)
})

test('substituting a digest, row, proof or filter invalidates the private match', async t => {
  const c = fixture(t)
  await c.configure()
  c.put([water])
  await c.sync()
  const id = c.rows()[0].id, proof = c.proof(), snap = c.store.setting('ferret_snapshot')
  c.store.set('ferret_snapshot', { ...snap, digest: 'a'.repeat(64) })
  assert.equal(c.match(id), false)
  c.store.set('ferret_snapshot', snap)
  c.store.set('ferret_membership', { ...proof, members: ['0'.repeat(64)] })
  assert.equal(c.match(id), false)
  c.store.set('ferret_membership', proof)
  assert.equal(c.match(id), true)
  c.store.run("UPDATE items SET external='another-source-id' WHERE id=?", id)
  assert.equal(c.match(id), false)
  c.store.run('UPDATE items SET external=? WHERE id=?', water.id, id)
  const config = JSON.parse(c.store.get("SELECT config FROM integrations WHERE id='ferret'").config)
  c.store.run("UPDATE integrations SET config=? WHERE id='ferret'", JSON.stringify({ ...config, categories: ['food'] }))
  assert.equal(c.match(id), false)
})
