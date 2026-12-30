import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fields } from '../src/check.mjs'
import { fleet } from '../src/fleet.mjs'
import { routes } from '../src/routes.mjs'
import { openStore } from '../src/store.mjs'

const minute = 60000
for (const sleeping of [false, true]) {
  test(`sync preview retains the last capability after a missed ${sleeping ? 'sleep' : 'regular'} interval`, t => {
    const seen = 1800000000000, next = seen + 20 * minute
    let time = seen
    const now = () => time
    const store = openStore(':memory:', now)
    t.after(() => store.db.close())
    const table = routes({ store, now, fleet: fleet(store, now, {}), dirs: { import: 'fixture' } })
    const operator = { role: 'operator', all: true }
    const id = randomUUID(), profile = randomUUID()
    const status = supports => JSON.stringify({ supports, content_version: 'Atlas 1',
      battery: { state: 'external', percent: null }, clock: { quality: 'set', unix: now() / 1000 } })
    store.run('INSERT INTO profiles(id,name,changed) VALUES(?,?,?)', profile, 'Atlas', seen)
    store.set('content_version', 'Atlas 1')
    store.run(`INSERT INTO devices(id,name,product,enrolled,seen,next_at,sleeping,status)
      VALUES(?,?,?,?,?,?,?,?)`, id, 'Fixture', 'Pi', seen, seen, next, +sleeping, status(['sync_content']))
    const route = table.get('actions/preview')
    const body = fields({ device_ids: [id], type: 'sync_content', params: { profile_id: profile } }, route.shape)
    function check(contact, state, reason, possible = true) {
      const [target] = route.handler(body, operator).targets
      const [device] = table.get('get devices').handler({}, operator).items
      const content = device.checks.find(c => c.check === 'content')
      assert.equal(device.contact, contact)
      assert.equal(target.contact, contact)
      assert.equal(target.possible, possible)
      assert.equal(target.why, possible ? null : 'not_supported')
      assert.deepEqual([content.state, content.why], [state, reason])
    }
    time = next
    check(sleeping ? 'sleeping' : 'online', 'good', 'current')
    time += (sleeping ? 5 : 30) * minute
    check(sleeping ? 'sleeping' : 'late', 'good', 'current')
    time++
    check('missed', 'unknown', 'out_of_date')

    // A newer fictional report withdraws the earlier capability.
    store.run('UPDATE devices SET seen=?,next_at=?,sleeping=0,status=? WHERE id=?',
      time, time + minute, status(['refresh_status']), id)
    check('online', 'good', 'current', false)
    assert.equal(store.all('SELECT id FROM actions').length, 0)
  })
}
