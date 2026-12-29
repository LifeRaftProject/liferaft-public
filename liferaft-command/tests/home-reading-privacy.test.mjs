import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../src/store.mjs'
import { fleet } from '../src/fleet.mjs'
import { integrations } from '../src/system.mjs'
import { routes } from '../src/routes.mjs'
import { may } from '../src/accounts.mjs'

test('an old admin reading stays out of household summaries and support diagnostics across a failed retry', async t => {
  const data = mkdtempSync(join(tmpdir(), 'fixture-readings-'))
  t.after(() => rmSync(data, { recursive: true, force: true }))
  const dirs = { data, import: join(data, 'import') }
  let time = Date.UTC(2026, 0, 10)
  const now = () => time
  const store = openStore(':memory:', now)
  t.after(() => store.db.close())
  const entity = 'sensor.fixture_private', url = 'https://fixture.invalid'
  const updated = '2025-12-01T10:00:00Z'
  const reading = { entity_id: entity, state: 'fixture-reading', last_updated: updated,
    attributes: { friendly_name: 'Fixture sensor label', unit_of_measurement: 'fixture-unit' } }
  let attempts = 0
  const links = integrations(store, now, { hide: () => 'stored-marker', show: () => 'fixture-marker' }, dirs,
    async () => {
      if (++attempts === 1) return Response.json(reading)
      throw Error('fictional outage')
    })
  const table = routes({ store, now, dirs, links, fleet: fleet(store, now, {}), started: now() })
  const admin = { name: 'Fixture', role: 'admin', all: true }
  const id = 'home_assistant'
  const read = table.get('integrations/read')
  assert.ok(may(admin, read.permission))
  assert.equal(read.free, true)
  const save = table.get('integrations/home')
  assert.ok(may(admin, save.permission))
  store.tx(() => save.handler({ enabled: true, url, entities: [entity], secret: 'fixture-input' }, admin))
  assert.ok(store.get('SELECT count(*) n FROM audit').n > 0)
  const markers = [reading.state, ...Object.values(reading.attributes), updated, String(Date.parse(updated))]
  function excludes(value, forbidden, context) {
    const json = JSON.stringify(value)
    for (const marker of forbidden) assert.equal(json.includes(marker), false, context)
  }
  function checkSummaries() {
    const forbidden = [...markers, entity, url, 'fixture-input', 'stored-marker', 'fixture-marker']
    for (const role of ['household', 'operator', 'support']) {
      const actor = { role, all: true }
      assert.equal(may(actor, read.permission), false)
      assert.equal(may(actor, table.get('get integrations').permission), false)
      const names = role === 'support' ? ['diagnostics'] : ['readiness', 'devices', 'alerts', 'actions', 'inventory']
      if (role === 'operator') names.push('diagnostics')
      for (const name of names) {
        const route = table.get('get ' + name)
        assert.ok(may(actor, route.permission))
        excludes(route.handler({}, actor), forbidden, role + ' ' + name)
      }
    }
    excludes(table.get('get integrations').handler({}, admin), markers, 'admin overview')
    excludes(store.all('SELECT * FROM audit'), forbidden, 'activity log')
  }
  const response = await read.handler({ id }, admin)
  assert.equal(response.items[0].state, reading.state)
  assert.equal(response.items[0].at, Date.parse(updated))
  assert.ok(response.items[0].at < links.shown(id).tested)
  checkSummaries()
  time += 60000
  await assert.rejects(read.handler({ id }, admin), { message: 'home_assistant_unreachable' })
  assert.equal(links.shown(id).tested, time)
  assert.equal(links.shown(id).result, 'home_assistant_unreachable')
  checkSummaries()
  assert.equal(attempts, 2)
})
