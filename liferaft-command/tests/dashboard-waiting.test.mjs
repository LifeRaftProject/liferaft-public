import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { may } from '../src/accounts.mjs'
import { fleet } from '../src/fleet.mjs'
import { routes } from '../src/routes.mjs'
import { openStore } from '../src/store.mjs'

function fixture(t) {
  const at = 1800000000000, now = () => at
  const store = openStore(':memory:', now)
  t.after(() => store.db.close())
  const table = routes({ store, now, fleet: fleet(store, now, {}), dirs: { import: 'fixture' } })
  const admin = { role: 'admin', all: true }
  const household = { role: 'household', user: randomUUID(), all: false }
  const local = randomUUID(), other = randomUUID(), group = randomUUID()
  for (const id of [local, other]) store.run('INSERT INTO devices(id) VALUES(?)', id)
  store.run(`INSERT INTO users(id,name,role,salt,digest,created,all_groups)
    VALUES(?,'Fixture','household','',X'',?,0)`, household.user, at)
  store.run("INSERT INTO groups(id,name) VALUES(?,'Fixture')", group)
  store.run('INSERT INTO user_groups VALUES(?,?)', household.user, group)
  store.run('INSERT INTO group_devices VALUES(?,?)', group, local)

  function add(device, state, type, created = at - 1000, expires = at + 60000) {
    const id = randomUUID()
    store.run(`INSERT INTO actions(id,batch,device_id,type,params,created,created_by,expires,state,most)
      VALUES(?,?,?,?,'{}',?,'Fixture',?,?,5)`, id, randomUUID(), device, type, created, expires, state)
    return id
  }
  function read(path, session, query = {}) {
    const route = table.get(path)
    assert.equal(route.permission, 'view')
    assert.ok(may(session, route.permission))
    return route.handler(query, session)
  }
  return { at, store, admin, household, local, other, add, read }
}

for (const outside of [false, true]) {
  test(`dashboard counts open requests behind 301 newer ${outside ? 'out-of-scope' : 'local'} completions`, t => {
    const { at, admin, household, local, other, add, read } = fixture(t)
    add(local, 'queued', 'self_test')
    add(local, 'sent', 'save_backup')
    add(local, 'accepted', 'restart')
    add(other, 'queued', 'refresh_status')
    const recent = outside ? other : local
    for (let i = 0; i < 301; i++) add(recent, 'done', 'refresh_status', at - 500 + i)

    const scoped = read('get readiness', household)
    const global = read('get readiness', admin)
    assert.deepEqual([scoped.devices, scoped.actions_waiting], [1, 3])
    assert.deepEqual([global.devices, global.actions_waiting], [2, 4])
    assert.equal(read('get actions', admin).items.length, 300)
    assert.equal(read('get device', admin, { id: recent }).actions.length, 100)
    assert.equal(read('get device', household, { id: local }).device.waiting, 3)
  })
}

test('dashboard sweeps the exact deadline and excludes revoked devices', t => {
  const { at, store, admin, household, local, other, add, read } = fixture(t)
  const due = add(local, 'sent', 'refresh_status', at - 1000, at)
  add(local, 'accepted', 'self_test', at - 1000, at + 1)
  add(other, 'queued', 'save_backup')
  // A stale open row must not count once its device is revoked.
  store.run('UPDATE devices SET revoked=? WHERE id=?', at, other)
  const result = read('get readiness', admin)
  assert.equal(store.get('SELECT state FROM actions WHERE id=?', due).state, 'expired')
  assert.deepEqual([result.devices, result.actions_waiting], [1, 1])
  assert.equal(read('get readiness', household).actions_waiting, 1)
})
