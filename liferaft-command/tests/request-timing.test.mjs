import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { may } from '../src/accounts.mjs'
import { fleet } from '../src/fleet.mjs'
import { routes } from '../src/routes.mjs'
import { openStore } from '../src/store.mjs'

test('device contact and request expiry have separate clocks in the device detail response', t => {
  const seen = 1800000000000, created = seen + 10000, next = seen + 60000, expires = created + 3600000
  let time = created
  const now = () => time
  const store = openStore(':memory:', now)
  t.after(() => store.db.close())
  const table = routes({ store, now, fleet: fleet(store, now, {}), dirs: { import: 'fixture' } })
  const detail = table.get('get device'), cancel = table.get('actions/cancel')
  const viewer = { role: 'household', all: true }
  assert.ok(may(viewer, detail.permission))
  assert.equal(may(viewer, cancel.permission), false)
  assert.ok(may({ role: 'operator' }, cancel.permission))
  const id = randomUUID(), request = randomUUID()
  const status = { supports: ['sync_content'], clock: {}, battery: { percent: null } }
  store.run('INSERT INTO devices(id,name,product,seen,next_at,status) VALUES(?,?,?,?,?,?)',
    id, 'Fixture', 'Pi', seen, next, JSON.stringify(status))
  store.run(`INSERT INTO actions(id,batch,device_id,type,params,created,created_by,expires,state,most)
    VALUES(?,?,?,'sync_content',?,?,'Fixture',?,'queued',5)`,
    request, randomUUID(), id, JSON.stringify({ profile_id: randomUUID() }), created, expires)

  store.db.exec('PRAGMA query_only = ON')
  const changes = () => store.get('SELECT total_changes() AS n').n
  const before = changes()
  for (const [at, contact] of [[created, 'online'], [next + 1, 'late'], [expires - 1, 'missed']]) {
    time = at
    const { device, actions } = detail.handler({ id }, viewer)
    assert.equal(device.contact, contact)
    assert.deepEqual([device.seen, device.next_at], [seen, next])
    assert.equal(actions.length, 1)
    const [row] = actions
    assert.deepEqual([row.id, row.state, row.created, row.expires], [request, 'queued', created, expires])
    assert.equal(row.sent_at, null)
  }
  assert.equal(changes(), before)
})
