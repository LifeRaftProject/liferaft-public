import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { library } from '../src/content.mjs'
import { openStore } from '../src/store.mjs'
import { routes } from '../src/routes.mjs'
import { fields } from '../src/check.mjs'

test('local import classifies APK names as other and keeps same-name copies separate', async t => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-kind-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const now = () => 1800000000000
  const store = openStore(':memory:', now)
  t.after(() => store.db.close())
  const dirs = {}
  for (const key of ['import', 'content', 'staging', 'previous']) {
    dirs[key] = join(root, key)
    mkdirSync(dirs[key])
  }
  const lib = library(store, now, dirs, {})
  const table = routes({ store, dirs, lib, now })
  const save = table.get('sources/save')
  const sourceIds = []
  for (const folder of ['north', 'south']) {
    const dir = join(dirs.import, folder)
    mkdirSync(dir)
    const names = folder === 'north' ? ['guide.apk', 'sample.APK', 'guide.txt'] : ['guide.apk']
    // Identical inert text in every fixture. The importer assigns kind and identity.
    for (const name of names) writeFileSync(join(dir, name), 'Plain fictional text only.')
    const body = { name: folder, folder, enabled: false, every_hours: null, quota_gb: 1 }
    const { id } = await save.handler(fields(body, save.shape), { name: 'Fixture' })
    sourceIds.push(id)
    assert.equal((await lib.preview(id)).counts.added, names.length)
    const job = lib.sync(id)
    await job.finished
    assert.equal(store.get('SELECT state FROM jobs WHERE id=?', job.job_id).state, 'done')
  }
  const { files } = table.get('get content').handler()
  assert.deepEqual(files.map(f => [f.path, f.kind]).sort(), [
    ['guide.apk', 'other'], ['guide.apk', 'other'], ['guide.txt', 'document'], ['sample.APK', 'other']
  ])
  assert.equal(new Set(files.map(f => f.sha256)).size, 1)
  assert.ok(files.every(f => f.public === false))
  assert.equal(lib.files(true).length, 0)
  const copies = files.filter(f => f.path === 'guide.apk')
  assert.notEqual(copies[0].id, copies[1].id)
  assert.deepEqual(new Set(copies.map(f => f.origin)), new Set(sourceIds))
})
