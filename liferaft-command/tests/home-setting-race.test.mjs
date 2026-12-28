import test from 'node:test'
import assert from 'node:assert/strict'
import { command } from './pretend.mjs'

const reading = (state, status = 200) => new Response(JSON.stringify({ state }), { status })
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }

test('saving Home Assistant settings retires waiting reads without touching the current status', async t => {
  const entered = deferred(), reply = deferred(), requests = []
  let hold = true
  const c = await command(t, { options: { fetcher: async (url, options) => {
    requests.push({ url, signal: options.signal })
    if (hold) { hold = false; entered.resolve(); return reply.promise }
    return reading('new')
  } } })
  const home = o => c.owner.post('integrations/home', {
    enabled: true, url: 'http://old.test:8123', entities: ['sensor.old_one', 'sensor.old_two'],
    secret: 'Synthetic test bearer', ...o
  })
  const status = async () => (await c.owner.get('integrations')).items.find(i => i.id === 'home_assistant')
  const read = () => c.owner.post('integrations/read', { id: 'home_assistant' })
  await home({})
  const retired = c.owner.code('integrations/read', { id: 'home_assistant' })
  await entered.promise
  await home({ url: 'http://new.test:8123', entities: ['sensor.new_one'], secret: 'Replacement test bearer' })
  const current = await read()
  assert.equal(current.items[0].state, 'new')
  const last = await status()
  assert.equal(last.result, 'good')
  c.advance(1000)
  reply.resolve(reading('retired'))
  assert.equal(await retired, 'integration_changed')
  assert.ok(requests[0].signal.aborted)
  assert.deepEqual(requests.map(r => r.url), ['http://old.test:8123/api/states/sensor.old_one', 'http://new.test:8123/api/states/sensor.new_one'])
  assert.deepEqual(await status(), last)
})

test('disabling Home Assistant retires a waiting error and a later read uses the current token and selection', async t => {
  const entered = deferred(), reply = deferred(), requests = []
  let hold = true
  const c = await command(t, { options: { fetcher: async (url, options) => {
    requests.push({ url, bearer: options.headers.Authorization, signal: options.signal })
    if (hold) { hold = false; entered.resolve(); return reply.promise }
    return reading('ready')
  } } })
  const home = o => c.owner.post('integrations/home', {
    enabled: true, url: 'http://ha.test:8123', entities: ['sensor.old_one', 'sensor.old_two'],
    secret: 'Synthetic test bearer', ...o
  })
  await home({})
  const retired = c.owner.code('integrations/read', { id: 'home_assistant' })
  await entered.promise
  await home({ enabled: false, entities: ['sensor.new_one'] })
  reply.resolve(reading('refused', 403))
  assert.equal(await retired, 'integration_changed')
  assert.ok(requests[0].signal.aborted)
  const disabled = (await c.owner.get('integrations')).items.find(i => i.id === 'home_assistant')
  assert.equal(disabled.enabled, false)
  assert.equal(disabled.tested, null)
  assert.equal(disabled.result, '')
  assert.equal(await c.owner.code('integrations/read', { id: 'home_assistant' }), 'integration_off')
  await home({ entities: ['sensor.new_one'], secret: 'Replacement test bearer' })
  assert.equal((await c.owner.post('integrations/read', { id: 'home_assistant' })).items[0].state, 'ready')
  assert.deepEqual(requests.map(r => [r.url, r.bearer]), [
    ['http://ha.test:8123/api/states/sensor.old_one', 'Bearer Synthetic test bearer'],
    ['http://ha.test:8123/api/states/sensor.new_one', 'Bearer Replacement test bearer']
  ])
})

test('a rejected setting change leaves an in-progress selected reading intact', async t => {
  const entered = deferred(), reply = deferred()
  let signal
  const c = await command(t, { options: { fetcher: async (_url, options) => {
    signal = options.signal; entered.resolve(); return reply.promise
  } } })
  const home = o => c.owner.post('integrations/home', {
    enabled: true, url: 'http://ha.test:8123', entities: ['sensor.example'], secret: 'Synthetic test bearer', ...o
  })
  await home({})
  const pending = c.owner.post('integrations/read', { id: 'home_assistant' })
  await entered.promise
  const invalid = await c.owner.code('integrations/home', { enabled: true, url: 'invalid', entities: ['sensor.example'] })
  assert.equal(invalid, 'check_these_fields')
  assert.equal(signal.aborted, false)
  reply.resolve(reading('available'))
  assert.equal((await pending).items[0].state, 'available')
})
