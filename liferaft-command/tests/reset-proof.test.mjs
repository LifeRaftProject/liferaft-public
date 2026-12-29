import test from 'node:test'
import assert from 'node:assert/strict'
import { integrations } from '../src/system.mjs'
import { openStore } from '../src/store.mjs'

test('saving resets the attempt and a retry can return the same old update time', async t => {
  let clock = Date.UTC(2026, 0, 10, 10)
  const now = () => clock
  const store = openStore(':memory:', now)
  t.after(() => store.db.close())
  let calls = 0
  const links = integrations(store, now, { hide: () => 'stored', show: () => 'marker' }, {}, async () => {
    calls++
    return Response.json({state: '71', attributes: {unit_of_measurement: '%'}, last_updated: '2026-01-10T08:00:00Z'})
  })
  const id = 'home_assistant', setup = {url:'https://fixture.invalid', entities:['sensor.fixture']}
  links.save(id, true, setup, 'marker')
  const [first] = await links.read(id)
  assert.equal(first.state, '71')
  assert.equal(first.unit, '%')
  assert.equal(now() - first.at, 7200000)
  assert.equal(links.shown(id).tested, clock)
  assert.equal(links.save(id, true, setup).tested, null)
  assert.equal(calls, 1)
  clock += 60000
  const [second] = await links.read(id)
  assert.equal(second.at, first.at)
  assert.equal(calls, 2)
  assert.equal(links.shown(id).tested, clock)
})
