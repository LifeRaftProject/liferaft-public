import test from 'node:test'
import assert from 'node:assert/strict'
import { command } from './pretend.mjs'

test('Command refuses oversized or malformed readings and keeps valid readings available', async t => {
  const requested = [], queue = []
  const c = await command(t, { options: { fetcher: async (url, options) => {
    requested.push([url, options.method ?? 'GET', options.redirect])
    return queue.shift()
  } } })
  await c.owner.post('integrations/home', { enabled: true, url: 'http://ha.test:8123', entities: ['sensor.example_battery'], secret: 'Synthetic example bearer' })
  const read = async r => { queue.push(r); return c.owner.code('integrations/read', { id: 'home_assistant' }) }

  // A different entity is not the owner's selected reading.
  assert.equal(await read(new Response(JSON.stringify({ entity_id: 'sensor.other', state: '71' }))), 'answer_not_understood')
  for (const invalid of ['null', '[]', '{}', '{"state": 71}', '{broken']) {
    assert.equal(await read(new Response(invalid)), 'answer_not_understood', invalid)
  }
  assert.equal(await read(new Response('', { status: 403 })), 'home_assistant_refused_token')

  // A long response: the byte limit must stop and cancel it on its third chunk.
  let sent = 0, cancelled = false
  const stream = new ReadableStream({
    pull(controller) {
      sent++
      if (sent > 10) { controller.close(); return }
      controller.enqueue(new Uint8Array(30_000).fill(120))
    },
    cancel() { cancelled = true }
  }, { highWaterMark: 0 })
  assert.equal(await read(new Response(stream)), 'answer_too_large')
  assert.equal(sent, 3)
  assert.ok(cancelled, 'discard an oversized answer rather than reading its tail')

  // Byte limits must not be bypassed by multibyte text.
  assert.equal(await read(new Response(JSON.stringify({ state: 'é'.repeat(33_000) }))), 'answer_too_large')
  assert.equal(await read(new Response(new Uint8Array([0xff, 0xfe]))), 'answer_not_understood')

  // Optional metadata is not allowed to break a valid selected reading.
  queue.push(new Response(JSON.stringify({ state: '71', attributes: { friendly_name: { toString: null }, unit_of_measurement: { toString: null } }, last_updated: { toString: null } })))
  const safe = (await c.owner.post('integrations/read', { id: 'home_assistant' })).items[0]
  assert.equal(safe.name, 'sensor.example_battery')
  assert.equal(safe.unit, '')
  assert.equal(safe.at, null)

  // Bad data does not prevent normal future reads.
  const valid = JSON.stringify({ entity_id: 'sensor.example_battery', state: '71', attributes: { unit_of_measurement: '%', friendly_name: 'Example battery' } })
  queue.push(new Response(valid))
  assert.equal((await c.owner.post('integrations/read', { id: 'home_assistant' })).items[0].state, '71')
  assert.ok(requested.every(r => r[0] === 'http://ha.test:8123/api/states/sensor.example_battery' && r[1] === 'GET' && r[2] === 'error'))
})
