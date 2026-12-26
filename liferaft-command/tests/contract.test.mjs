// The check-in as the shared schemas describe it, which the Pi and the Mini are built from, against what the server really takes and says.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import * as pretend from './pretend.mjs'
const need = createRequire(import.meta.url), { readAll } = need('../../liferaft-shared/js/load-schemas.js'), { create } = need('../../liferaft-shared/js/schema.js'), examples = need('../../liferaft-shared/fixtures/examples.js')
const schemas = create(readAll()), copy = v => JSON.parse(JSON.stringify(v))

test('the server and the shared schemas agree about a check-in', async t => {
  const c = await pretend.command(t)
  const d = await pretend.device(c), set = examples['check-in.json']
  let counter = 1000
  const send = b => d.send('device/checkin', 'checkin', { ...b, counter: b.counter && ++counter })
  assert.deepEqual(schemas.validate('check-in.json', d.body()), [])
  for (const good of set.good) {
    const r = await send({ ...copy(good), acks: [] })
    assert.equal(r.status, 200, r.bytes.toString()); assert.deepEqual(schemas.validate('check-in-answer.json', r.j), [])
  }
  for (const [what, change] of set.broken) { const b = copy(set.good[0]); change(b); assert.equal((await send(b)).status, 400, what) }
  // Every kind of action as it leaves the server, a few at a time as it hands them out
  const all = { refresh_status: {}, self_test: {}, save_backup: {}, restart: {}, sync_content: null, publish_notice: { title: 'Water', message: 'Boil it first.', hours: 24 }, power_mode: { mode: 'saver' }, guest_wifi: { on: true }, stage_update: null, start_update: null }
  const supports = Object.keys(all); assert.equal((await send(d.body({ status: { supports } }))).status, 200)
  const seen = new Set(), note = a => { assert.deepEqual(schemas.validate('check-in-answer.json', a), []); return a.actions }
  for (const type of supports.filter(x => all[x])) {
    const made = await c.owner.post('actions/queue', { device_ids: [d.id], type, params: all[type] }, 202); assert.equal(made.items.length, 1, type)
    const r = await send(d.body({ status: { supports } })); assert.equal(r.status, 200, r.bytes.toString())
    const got = note(r.j).find(a => a.type === type); assert.ok(got, type); seen.add(type)
    assert.equal((await send(d.body({ status: { supports }, acks: [{ id: got.id, state: 'done' }] }))).status, 200)
  }
  assert.equal(seen.size, 7)
})
