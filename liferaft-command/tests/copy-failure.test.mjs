import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { command, PASS, job } from './pretend.mjs'
import { library } from '../src/content.mjs'

for (const rollback of [false, true]) test('failed metadata commit cannot grant old approval after ' + (rollback ? 'rollback' : 'replacement'), async t => {
  const c = await command(t)
  const folder = join(c.dir, 'import', 'guides')
  mkdirSync(folder)
  const write = s => writeFileSync(join(folder, 'guide.txt'), s)
  write('First edition')
  writeFileSync(join(folder, 'stable.txt'), 'Unchanged')
  const src = await c.owner.post('sources/save', { name: 'Guides', folder: 'guides', enabled: false, every_hours: null, quota_gb: 1 })
  const sync = async () => job(c, (await c.owner.post('sources/sync', src, 202)).job_id)
  assert.equal((await sync()).state, 'done')
  write('Newer edition for review')
  if (rollback) assert.equal((await sync()).state, 'done')
  const [f, stable] = (await c.owner.get('content')).files
  for (const file of [f, stable]) await c.owner.post('content/details', { id: file.id, public: true, license: 'Fixture', may_share: true, expires: null, lang: '' })
  const p = await c.owner.post('profiles/save', { name: 'Approved', files: [f.id, stable.id] })
  // Fail only the metadata write that follows a local file swap.
  c.store.db.exec("CREATE TEMP TRIGGER fail_receipt BEFORE INSERT ON file_provenance BEGIN SELECT RAISE(ABORT, 'fixture'); END")
  if (rollback) await c.owner.post('content/earlier', { id: f.id }, 500)
  else assert.equal((await sync()).state, 'failed')
  await c.stop()
  const next = await command(t, { dir: c.dir, old: true })
  await next.owner.post('login', { password: PASS })
  const lib = library(next.store, next.now, { content: join(c.dir, 'content') }, {})
  assert.equal(readFileSync(join(c.dir, 'previous', src.id, 'guide.txt'), 'utf8'), rollback ? 'Newer edition for review' : 'First edition')
  assert.deepEqual(lib.files(true).map(row => row.id), [stable.id])
  assert.deepEqual((await lib.manifest(p.id)).files.map(row => row.id), [stable.id])
  assert.equal(readFileSync(lib.path(lib.files(true)[0]), 'utf8'), 'Unchanged')
  assert.throws(() => lib.path(f), /reserved_source/)
  assert.equal(await next.owner.code('packages/build', { kind: 'gift', profile_id: p.id, product: 'Pi', label: 'Fixture' }), 'reserved_source')
})

test('failure to withdraw an old receipt leaves the original file and approval intact', async t => {
  const c = await command(t)
  const folder = join(c.dir, 'import', 'guides')
  mkdirSync(folder)
  const file = join(folder, 'guide.txt')
  writeFileSync(file, 'Original')
  const src = await c.owner.post('sources/save', { name: 'Guides', folder: 'guides', enabled: false, every_hours: null, quota_gb: 1 })
  const sync = async () => job(c, (await c.owner.post('sources/sync', src, 202)).job_id)
  assert.equal((await sync()).state, 'done')
  const [f] = (await c.owner.get('content')).files
  await c.owner.post('content/details', { id: f.id, public: true, license: 'Fixture', may_share: true, expires: null, lang: '' })
  writeFileSync(file, 'Replacement')
  c.store.db.exec("CREATE TEMP TRIGGER fail_withdraw BEFORE DELETE ON file_provenance BEGIN SELECT RAISE(ABORT, 'fixture'); END")
  assert.equal((await sync()).state, 'failed')
  assert.equal(readFileSync(join(c.dir, 'content', src.id, 'guide.txt'), 'utf8'), 'Original')
  const [kept] = (await c.owner.get('content')).files
  assert.equal(kept.public, true)
  assert.equal(kept.sha256, f.sha256)
})
