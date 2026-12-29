import test from 'node:test'
import assert from 'node:assert/strict'
import { openStore } from '../src/store.mjs'
import { integrations } from '../src/system.mjs'
import { routes } from '../src/routes.mjs'

function fixture(t, entities) {
  let time = Date.UTC(2026, 0, 10)
  const now = () => time
  const store = openStore(':memory:', now)
  t.after(() => store.db.close())
  const replies = [], calls = []
  const fetcher = async url => {
    calls.push(url.split('/').pop())
    const reply = replies.shift()
    if (reply instanceof Error) throw reply
    return reply
  }
  const dirs = { import: 'fixture' }
  const links = integrations(store, now, { hide: () => 'stored', show: () => 'fixture' }, dirs, fetcher)
  const id = 'home_assistant'
  links.save(id, true, { url: 'https://fixture.invalid', entities }, 'fixture')
  const route = routes({ store, links, dirs, now }).get('integrations/read')
  assert.equal(route.free, true)
  return {
    calls, now, status: () => links.shown(id),
    read(...responses) {
      time += 60000
      replies.push(...responses)
      return route.handler({ id })
    }
  }
}

test('an empty selection can record an attempt without contacting a sensor', async t => {
  const f = fixture(t, [])
  assert.deepEqual(await f.read(), { items: [], count: 0 })
  assert.deepEqual(f.calls, [])
  t.diagnostic('Empty selection result: ' + f.status().result)
  assert.equal(f.status().tested, f.now())
})

test('a missing entity, unavailable state, unknown state and a valid zero remain distinct', async t => {
  const ids = ['sensor.absent', 'sensor.offline', 'sensor.unknown', 'sensor.zero']
  const f = fixture(t, ids)
  const { items } = await f.read(new Response(null, { status: 404 }),
    Response.json({ state: 'unavailable' }), Response.json({ state: 'unknown' }),
    Response.json({ state: '0', last_updated: 'unparseable' }))
  assert.deepEqual(f.calls, ids)
  assert.deepEqual(items.map(x => x.state), [null, 'unavailable', 'unknown', '0'])
  t.diagnostic('Mixed states result: ' + f.status().result)
  assert.equal(items[0].why, 'not_found')
  assert.equal(items[3].at, null)
})

test('a failed batch cannot reuse an old reading and a later retry fetches every entity again', async t => {
  const ids = ['sensor.first', 'sensor.second']
  const f = fixture(t, ids)
  const old = '2025-12-01T10:00:00Z'
  const previous = await f.read(Response.json({ state: '71', last_updated: old }), Response.json({ state: '42' }))
  assert.equal(previous.items[0].at, Date.parse(old))
  assert.ok(previous.items[0].at < f.status().tested)
  assert.equal(previous.items[1].at, null)
  await assert.rejects(f.read(Response.json({ state: '72' }), new Error('fictional outage')),
    { status: 502, message: 'home_assistant_unreachable' })
  const failed = f.status()
  assert.equal(failed.tested, f.now())
  assert.equal(failed.result, 'home_assistant_unreachable')
  assert.equal(Object.hasOwn(failed, 'items'), false)
  const updated = new Date(f.now()).toISOString()
  const retry = await f.read(Response.json({ state: '73', last_updated: updated }), Response.json({ state: '43' }))
  assert.deepEqual(f.calls, [...ids, ...ids, ...ids])
  assert.deepEqual(retry.items.map(x => x.state), ['73', '43'])
  assert.equal(retry.items[0].at, Date.parse(updated))
  assert.equal(f.status().result, 'good')
})
