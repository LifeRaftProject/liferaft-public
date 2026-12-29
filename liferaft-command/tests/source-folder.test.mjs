import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../src/store.mjs'
import { library } from '../src/content.mjs'
import { routes } from '../src/routes.mjs'
import { fields } from '../src/check.mjs'
import { may } from '../src/accounts.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'source-folder-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dirs = { import: join(root, 'import'), content: join(root, 'content') }
  for (const path of [dirs.content, join(dirs.import, 'reference'), join(dirs.import, 'other')]) {
    mkdirSync(path, { recursive: true })
  }
  for (const path of ['root.txt', 'reference/guide.txt', 'other/sibling.txt']) {
    writeFileSync(join(dirs.import, path), 'fixture')
  }
  const now = () => 1800000000000
  const store = openStore(':memory:', now)
  t.after(() => store.db.close())
  const lib = library(store, now, dirs, {})
  const table = routes({ store, now, dirs, lib })
  const session = { role: 'admin', name: 'Fixture' }
  function call(path, body) {
    const route = table.get(path)
    assert.equal(route.permission, 'content.manage')
    assert.equal(may(session, route.permission), true)
    assert.equal(may({ role: 'operator' }, route.permission), false)
    return route.handler(fields(body, route.shape), session)
  }
  return {
    store,
    save: (folder, id) => call('sources/save', {
      name: 'Reference', folder, enabled: false, every_hours: 24, quota_gb: 1, ...(id ? { id } : {})
    }),
    preview: id => call('sources/preview', { id })
  }
}

test('blank and missing folders fail before creating a source', async t => {
  const { store, save } = fixture(t)
  await assert.rejects(save(''), { status: 400, message: 'invalid_path' })
  await assert.rejects(save('missing'), { status: 409, message: 'folder_unavailable' })
  assert.equal(store.all('SELECT id FROM sources').length, 0)
})

test('a blank edit leaves the selected folder and its preview intact', async t => {
  const { store, save, preview } = fixture(t)
  const { id } = await save('reference')
  const before = store.get('SELECT * FROM sources WHERE id=?', id)
  assert.equal(before.folder, 'reference')
  assert.equal(before.enabled, 0)
  await assert.rejects(save('', id), { status: 400, message: 'invalid_path' })
  assert.deepEqual(store.get('SELECT * FROM sources WHERE id=?', id), before)
  const plan = await preview(id)
  assert.equal(plan.counts.added, 1)
  assert.deepEqual(plan.added.map(file => file.path), ['guide.txt'])
  assert.equal(store.all('SELECT id FROM jobs').length, 0)
  assert.equal(store.all('SELECT id FROM files').length, 0)
})
