import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { command } from './pretend.mjs'
import { openStore } from '../src/store.mjs'
import { routes } from '../src/routes.mjs'

function seed(store) {
  const origin = randomUUID(), profile = randomUUID()
  const first = randomUUID(), second = randomUUID(), hidden = randomUUID()
  for (const id of [first, second, hidden]) {
    store.run("INSERT INTO files(id,path,bytes,mtime,sha256,kind,origin,added) VALUES(?,?,1,1,?,'other',?,1)", id, origin + '/' + id, '0'.repeat(64), origin)
    if (id !== hidden) store.run('INSERT INTO file_provenance(file_id,origin,path,sha256,bytes) SELECT id,origin,path,sha256,bytes FROM files WHERE id=?', id)
  }
  store.run("INSERT INTO profiles(id,name,version,changed) VALUES(?,'Original',4,1)", profile)
  for (const f of [first, hidden]) store.run('INSERT INTO profile_files VALUES(?,?)', profile, f)
  const snapshot = () => [store.all('SELECT * FROM profiles ORDER BY id'), store.all('SELECT * FROM profile_files ORDER BY file_id')]
  return { profile, first, second, hidden, snapshot }
}

function direct(t) {
  const now = () => 100
  const store = openStore(':memory:', now)
  t.after(() => store.db.close())
  const save = routes({ store, now, dirs: { import: 'fixture' } }).get('profiles/save')
  assert.equal(save.permission, 'content.manage')
  return { ...seed(store), store, submit: body => save.handler(body, { role: 'admin', name: 'Fixture' }) }
}

for (const existing of [true, false]) test('a hidden selection leaves ' + (existing ? 'the original collection intact' : 'no new collection'), t => {
  const { submit, snapshot, profile, second, hidden } = direct(t)
  const before = snapshot()
  assert.throws(() => submit({ ...(existing ? { id: profile } : {}), name: 'Changed', files: [second, second, hidden] }), /file_unavailable/)
  assert.deepEqual(snapshot(), before)
})

test('a failed link write rolls back all changes, then valid duplicates save once', t => {
  const { submit, snapshot, store, profile, second } = direct(t)
  const body = { id: profile, name: 'Changed', files: [second, second] }
  const before = snapshot()
  store.db.exec("CREATE TEMP TRIGGER fail_link BEFORE INSERT ON profile_files BEGIN SELECT RAISE(ABORT, 'fixture'); END")
  assert.throws(() => submit(body), /fixture/)
  assert.deepEqual(snapshot(), before)
  store.db.exec('DROP TRIGGER fail_link')
  assert.equal(submit(body).id, profile)
  assert.equal(snapshot()[0][0].version, 5)
  assert.deepEqual(snapshot()[1].map(x => x.file_id), [second])
})

test('ordinary Command HTTP requests preserve collections on rejected saves', async t => {
  const c = await command(t)
  const { snapshot, profile, second, hidden } = seed(c.store)
  const before = snapshot()
  for (const identity of [{ id: profile }, {}]) {
    assert.equal(await c.owner.code('profiles/save', { ...identity, name: 'Changed', files: [second, hidden] }), 'file_unavailable')
    assert.deepEqual(snapshot(), before)
  }
  await c.owner.post('profiles/save', { id: profile, name: 'Approved', files: [second, second] })
  assert.deepEqual(snapshot()[1].map(x => x.file_id), [second])
})
