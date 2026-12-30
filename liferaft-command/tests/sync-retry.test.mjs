import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { openStore } from '../src/store.mjs'
import { fleet } from '../src/fleet.mjs'
import { routes } from '../src/routes.mjs'
import { fields } from '../src/check.mjs'
import { may } from '../src/accounts.mjs'

function fixture(t) {
  let time = 1800000000000
  const now = () => time
  const store = openStore(':memory:', now)
  t.after(() => store.db.close())
  const table = routes({ store, now, fleet: fleet(store, now, {}), dirs: { import: 'fixture' } })
  const operator = { role: 'operator', name: 'Fixture', all: true }
  const first = randomUUID(), second = randomUUID(), atlas = randomUUID(), guide = randomUUID()
  for (const [id, name] of [[atlas, 'Atlas'], [guide, 'Guide']]) {
    store.run('INSERT INTO profiles(id,name,changed) VALUES(?,?,?)', id, name, time)
  }
  const report = JSON.stringify({ supports: ['sync_content'], battery: { percent: null, state: 'external' },
    clock: { quality: 'set', unix: time / 1000 } })
  for (const id of [first, second]) {
    store.run('INSERT INTO devices(id,name,product,enrolled,seen,next_at,status) VALUES(?,?,?,?,?,?,?)',
      id, id === first ? 'A' : 'B', 'Pi', time, time, time + 60000, report)
  }
  function call(path, body, session = operator) {
    const route = table.get(path)
    assert.ok(may(session, route.permission))
    return route.handler(route.shape ? fields(body, route.shape) : body, session)
  }
  const request = (device_ids = [first], profile_id = atlas) =>
    ({ device_ids, type: 'sync_content', params: { profile_id } })
  const history = () => call('get device', { id: first }).actions
  return { table, store, operator, first, second, guide, request, call, history,
    miss: () => { time += 3600000 }, now }
}

for (const state of ['queued', 'sent', 'accepted']) {
  test(`a missed device with copy state ${state} blocks another collection and a mixed queue`, t => {
    const { store, first, second, guide, request, call, history, miss, now } = fixture(t)
    const [original] = call('actions/queue', request()).items
    // Model stored outcomes only. No device check-in or file exchange.
    if (state !== 'queued') store.run('UPDATE actions SET state=?,attempts=1,sent_at=? WHERE id=?', state, now(), original.id)
    miss()
    const mixed = request([first, second], guide)
    const { targets } = call('actions/preview', mixed)
    assert.deepEqual(targets.map(d => [d.device_id, d.contact, d.possible, d.why]), [
      [first, 'missed', false, 'already_waiting'], [second, 'missed', true, null]
    ])
    assert.throws(() => call('actions/queue', mixed), { status: 409, message: 'not_possible_for_all' })
    assert.equal(store.all('SELECT id FROM actions').length, 1)
    assert.equal(history()[0].state, state)
    // The web confirmation sends just the eligible subset.
    const selected = targets.filter(d => d.possible).map(d => d.device_id)
    const queued = call('actions/queue', request(selected, guide)).items
    assert.deepEqual(queued.map(a => a.device_id), [second])
    assert.equal(history()[0].id, original.id)
  })
}

test('an old confirmation can create a second request after recorded completion', t => {
  const { store, call, history, request, miss, now } = fixture(t)
  const body = request()
  assert.equal(call('actions/preview', body).targets[0].possible, true)
  // An administrator acts while the operator's earlier preview remains open.
  const [original] = call('actions/queue', body, { role: 'admin', name: 'FixtureAdmin', all: true }).items
  store.run("UPDATE actions SET state='done',attempts=1,sent_at=?,ended=? WHERE id=?", now(), now(), original.id)
  miss()
  assert.equal(history()[0].state, 'done')
  const [again] = call('actions/queue', body).items
  assert.notEqual(again.id, original.id)
  assert.deepEqual(history().map(a => [a.id, a.state]), [[again.id, 'queued'], [original.id, 'done']])
})

test('retry depends on queue permission and current device scope', t => {
  const { table, operator, store, call, request } = fixture(t)
  for (const path of ['actions/preview', 'actions/queue']) {
    const { permission } = table.get(path)
    assert.equal(permission, 'actions.queue')
    for (const role of ['admin', 'operator', 'household', 'support']) {
      assert.equal(may({ role }, permission), ['admin', 'operator'].includes(role))
    }
    assert.throws(() => call(path, request(), { ...operator, all: false, user: randomUUID() }),
      { status: 404, message: 'device_unavailable' })
  }
  assert.equal(store.all('SELECT id FROM actions').length, 0)
})
