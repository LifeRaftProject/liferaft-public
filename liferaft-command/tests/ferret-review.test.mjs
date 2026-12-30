import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, utimesSync, symlinkSync, linkSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { library } from '../src/content.mjs'
import { command, job, PASS } from './pretend.mjs'

const at = Date.parse('2026-12-28T00:00:00Z')
async function setup(t, source = 'ferret') {
  const c = await command(t, { time: at })
  const root = join(c.dir, 'import'), dir = join(root, 'ferret'), file = join(dir, 'inventory.json')
  mkdirSync(dir)
  const choose = revision => c.owner.post('integrations/supplies', { source, revision, categories: [], all: true })
  const { revision } = await choose('legacy')
  const put = (quantity, exported_at = at - 1000) => {
    writeFileSync(file, JSON.stringify({ exported_at, items: [{ id: 1, name: 'Fixture', quantity }] }))
    utimesSync(file, at / 1000, at / 1000)
  }
  const preview = () => c.owner.post('integrations/read', { id: 'ferret', revision })
  const commit = (review, code = 200, person = c.owner) => person.post('integrations/import', { revision, review }, code)
  return { ...c, root, file, put, preview, commit, revision, choose }
}

for (const prior of [false, true]) test('same-size replacement after preview with prior import ' + prior, async t => {
  const c = await setup(t)
  if (prior) {
    c.put(4, at - 2000)
    await c.commit((await c.preview()).review)
  }
  const before = await c.owner.get('inventory'), receipt = c.store.setting('ferret_snapshot', null)
  const membership = c.store.setting('ferret_membership', null)
  c.put(6)
  const seen = await c.preview()
  assert.equal(seen.items[0].quantity, 6)
  c.put(7)
  assert.equal((await c.commit(seen.review, 409)).error.code, 'preview_again')
  assert.deepEqual(await c.owner.get('inventory'), before)
  assert.deepEqual(c.store.setting('ferret_snapshot', null), receipt)
  assert.deepEqual(c.store.setting('ferret_membership', null), membership)
  c.put(6)
  await c.commit(seen.review, 409)
  const fresh = await c.preview()
  await c.commit(fresh.review)
  assert.equal((await c.owner.get('inventory')).items[0].quantity, 6)
  await c.commit(fresh.review, 409)
})

test('managed confirmation belongs to one session, revision, latest preview and deadline', async t => {
  const c = await setup(t)
  c.put(6)
  const second = c.person()
  await second.post('login', { password: PASS })
  await c.commit(undefined, 409)
  const first = await c.preview()
  await c.commit(first.review, 409, second)
  const replacement = await c.preview()
  await c.commit(first.review, 409)
  await c.commit(replacement.review)
  const expired = await c.preview()
  c.advance(300000)
  await c.commit(expired.review, 409)
  const changed = await c.preview()
  const next = await c.choose(c.revision)
  await c.commit(changed.review, 409)
  await c.owner.post('integrations/import', { revision: next.revision, review: changed.review }, 409)
  assert.equal(await c.owner.code('integrations/ferret', { enabled: true }), 'supplies_changed')
})

test('reserved folders stay outside the library even when inventory is off', async t => {
  const c = await setup(t, 'off')
  c.put(6)
  mkdirSync(join(c.dir, 'import', 'ferret', 'nested'))
  const save = (folder, status = 409) => c.owner.post('sources/save', { folder, enabled: false, every_hours: null, quota_gb: 1, name: 'Fixture' }, status)
  for (const path of ['ferret', 'ferret/nested', 'ferret\\nested', 'other/../ferret']) assert.equal((await save(path)).error.code, 'reserved_source')
  if (process.platform !== 'win32') {
    symlinkSync(c.dir + '/import/ferret', join(c.root, 'alias'))
    await save('alias/nested')
    const links = join(c.root, 'links')
    mkdirSync(links)
    linkSync(c.file, join(links, 'copy.json'))
    const id = randomUUID()
    c.store.run('INSERT INTO sources(id,name,folder,quota) VALUES(?,?,?,?)', id, 'Links', 'links', 1000000)
    await c.owner.post('sources/preview', { id }, 409)
  }
  const ordinary = join(c.root, 'ferret-guides')
  mkdirSync(ordinary)
  writeFileSync(join(ordinary, 'ordinary.txt'), 'Fixture')
  const { id } = await save('ferret-guides', 200)
  assert.equal((await c.owner.post('sources/preview', { id })).added.length, 1)
  assert.equal((await job(c, (await c.owner.post('sources/sync', { id }, 202)).job_id)).state, 'done')
})

test('old reserved sources cannot copy, be relabeled or contribute to gifts', async t => {
  const c = await setup(t, 'off')
  c.put(6)
  const id = randomUUID(), f = randomUUID(), profile = randomUUID()
  c.store.run('INSERT INTO sources(id,name,folder,quota) VALUES(?,?,?,?)', id, 'Previous', 'ferret', 1000000)
  c.store.run("INSERT INTO files(id,path,bytes,mtime,sha256,kind,origin,added,public,license) VALUES(?,?,1,1,?,'other',?,1,1,'CC0')", f, id + '/inventory.json', '0'.repeat(64), id)
  c.store.run('INSERT INTO profiles(id,name,version,changed) VALUES(?,?,1,?)', profile, 'Fixture', at)
  c.store.run('INSERT INTO profile_files VALUES(?,?)', profile, f)
  await c.owner.post('sources/preview', { id }, 409)
  const result = await job(c, (await c.owner.post('sources/sync', { id }, 202)).job_id)
  assert.equal(result.state, 'failed')
  assert.equal(result.detail, 'reserved_source')
  assert.equal((await c.owner.get('content')).files.length, 0)
  const lib = library(c.store, c.now, { import: c.root }, {})
  assert.deepEqual((await lib.manifest(profile)).files, [])
  await c.owner.post('content/details', { id: f, public: true, license: 'CC0', lang: 'en', expires: null, may_share: true }, 409)
  mkdirSync(join(c.root, 'guides'))
  await c.owner.post('sources/save', { id, name: 'Previous', folder: 'guides', enabled: false, every_hours: null, quota_gb: 1 }, 409)
  await c.owner.post('packages/build', { kind: 'gift', product: 'Mini', label: 'Fixture', profile_id: profile }, 409)
  assert.equal((await c.owner.get('packages')).items.length, 0)
})

test('future preview cannot mature into a valid approval while the dialog is open', async t => {
  const c = await setup(t)
  c.put(6, at + 1000)
  const pending = await c.preview()
  assert.equal(pending.freshness, 'future')
  c.advance(1000)
  await c.commit(pending.review, 409)
  assert.equal((await c.owner.get('inventory')).items.length, 0)
  await c.commit((await c.preview()).review)
})
