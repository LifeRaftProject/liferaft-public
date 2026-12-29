import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { openStore } from '../src/store.mjs'
import { fleet } from '../src/fleet.mjs'
import { library } from '../src/content.mjs'
import { routes } from '../src/routes.mjs'
import { may } from '../src/accounts.mjs'
import { fields } from '../src/check.mjs'

function fixture(t) {
  let time = 1800000000000
  const now = () => time
  const store = openStore(':memory:', now)
  t.after(() => store.db.close())
  const devices = fleet(store, now, {})
  const lib = library(store, now, {}, devices)
  const table = routes({ store, lib, fleet: devices, dirs: { import: 'fixture-import', content: 'fixture-content' }, now })
  const actor = { name: 'Fixture', role: 'operator', all: true }
  const target = randomUUID()
  store.run('INSERT INTO devices(id,name,seen,next_at,status) VALUES(?,?,?,?,?)',
    target, 'Fixture', now(), now() + 60000, JSON.stringify({ battery: {}, supports: ['sync_content'] }))
  const call = (name, body, role = actor) => {
    const route = table.get(name)
    assert.ok(may(role, route.permission), name)
    return store.tx(() => route.handler(fields(body, route.shape ?? {}), role, {}))
  }
  const admin = { ...actor, role: 'admin' }
  const file = randomUUID()
  store.run('INSERT INTO files(id,path,bytes,mtime,sha256,kind,added) VALUES(?,?,?,?,?,?,?)',
    file, randomUUID() + '/fixture.txt', 1, 1, 'a'.repeat(64), 'other', now())
  const save = () => call('profiles/save', { name: 'Fixture', files: [file] }, admin).id
  const request = profile_id => ({ type: 'sync_content', device_ids: [target], params: { profile_id } })
  const queue = profile => call('actions/queue', { ...request(profile), hours: 1 }).items[0]
  const cancel = id => call('actions/cancel', { id }).action
  const history = () => call('get actions', {}).items
  return { store, lib, call, admin, save, request, queue, cancel, history, file, until: t => { time = t } }
}

test('a stale cancel cannot cancel a replacement after the collection was recreated', async t => {
  const f = fixture(t)
  const original = f.save()
  const first = f.queue(original)
  f.call('profiles/delete', { id: original }, f.admin)
  assert.equal(f.cancel(first.id).state, 'cancelled')
  const replacement = f.save()
  assert.notEqual(replacement, original)
  await assert.rejects(f.lib.manifest(original), { status: 404, message: 'profile_unavailable' })
  assert.throws(() => f.queue(original), { status: 404, message: 'profile_unavailable' })
  const next = f.queue(replacement)
  assert.throws(() => f.cancel(first.id), { status: 409, message: 'action_already_ended' })
  assert.deepEqual(f.history().map(a => [a.id, a.state, a.params.profile_id]),
    [[next.id, 'queued', replacement], [first.id, 'cancelled', original]])
})

for (const state of ['sent', 'accepted']) {
  test('a missing file during ' + state + ' leaves one pending sync until expiry and permits a fresh retry', async t => {
    const f = fixture(t)
    const profile = f.save()
    const first = f.queue(profile)
    // Seed the persisted state after an offer. No listener, receiver, keys or file transfer.
    f.store.run('UPDATE actions SET state=?, attempts=1, sent_at=? WHERE id=?', state, first.created, first.id)
    f.store.run('UPDATE files SET missing=? WHERE id=?', first.created, f.file)
    assert.deepEqual((await f.lib.manifest(profile)).files, [])
    assert.throws(() => f.cancel(first.id), { status: 409, message: 'device_already_has_it' })
    f.until(first.expires - 1)
    assert.equal(f.call('actions/preview', f.request(profile)).targets[0].why, 'already_waiting')
    assert.throws(() => f.queue(profile), { status: 409, message: 'not_possible_for_all' })
    assert.deepEqual(f.history().map(a => a.state), [state])
    f.until(first.expires)
    assert.equal(f.history()[0].detail, 'no_answer')
    // Model the metadata left by a successful integrity check after repair.
    f.store.run('UPDATE files SET missing=NULL WHERE id=?', f.file)
    const [entry] = (await f.lib.manifest(profile)).files
    assert.equal(entry.id, f.file)
    assert.equal(entry.public, false)
    const next = f.queue(profile)
    assert.notEqual(first.id, next.id)
    assert.throws(() => f.cancel(first.id), { status: 409, message: 'action_already_ended' })
    assert.deepEqual(f.history().map(a => [a.id, a.state, a.attempts]),
      [[next.id, 'queued', 0], [first.id, 'expired', 1]])
  })
}
