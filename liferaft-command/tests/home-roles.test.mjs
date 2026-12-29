import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { may } from '../src/accounts.mjs'
import { fields } from '../src/check.mjs'
import { routes } from '../src/routes.mjs'
import { openStore } from '../src/store.mjs'
import { integrations } from '../src/system.mjs'

const homeRoutes = ['get integrations', 'integrations/home', 'integrations/read']
for (const role of ['admin', 'operator', 'household', 'support']) {
  test('Home Assistant route permissions for ' + role, () => {
    const table = routes({ store: {}, dirs: { import: 'fixture' } })
    for (const name of homeRoutes) {
      const route = table.get(name)
      assert.equal(route.permission, 'integrations.manage', name)
      assert.equal(may({ role }, route.permission), role === 'admin', name)
    }
  })
}

test('the admin save and overview show presence without returning either fixture marker', t => {
  const now = () => 1800000000000
  const store = openStore(':memory:', now)
  t.after(() => store.db.close())
  const dirs = { import: mkdtempSync(join(tmpdir(), 'fixture-home-')) }
  t.after(() => rmSync(dirs.import, { recursive: true, force: true }))
  const keys = { hide: () => 'fixture-stored', show: () => assert.fail('unexpected read') }
  const links = integrations(store, now, keys, dirs, () => assert.fail('unexpected fetch'))
  const table = routes({ store, dirs, links, now })
  const save = table.get('integrations/home')
  assert.equal(save.recent, true)
  assert.equal(save.secret, true)
  const actor = { role: 'admin', name: 'Fixture' }
  const body = { enabled: true, url: 'https://fixture.invalid', entities: ['sensor.fixture'], secret: 'fixture-input' }
  const saved = store.tx(() => save.handler(fields(body, save.shape), actor))
  const overview = table.get('get integrations').handler({}, actor)
  assert.equal(saved.has_secret, true)
  assert.equal(overview.items.find(i => i.id === 'home_assistant').has_secret, true)
  for (const result of [saved, overview, store.all('SELECT * FROM audit')]) {
    assert.equal(/fixture-input|fixture-stored/.test(JSON.stringify(result)), false)
  }
})
