import test from 'node:test'
import assert from 'node:assert/strict'
import { command, device } from './pretend.mjs'

const hour = 3600000
const state = (c, id) => ({ ...c.store.get('SELECT state,detail,ended FROM actions WHERE id=?', id) })
async function queue(c, d, type) {
  return (await c.owner.post('actions/queue', { device_ids: [d.id], type, params: {}, hours: 1 }, 202)).items[0]
}

test('late terminal acknowledgements cannot change expired sent or accepted actions before a sweep', async t => {
  const c = await command(t), d = await device(c)
  await d.checkin()
  const sent = await queue(c,d,'refresh_status'), accepted = await queue(c,d,'self_test')
  const answer = await d.checkin()
  assert.deepEqual(new Set(answer.actions.map(a=>a.id)),new Set([sent.id,accepted.id]))
  await d.checkin({acks:[{id:accepted.id,state:'accepted'}]})
  c.advance(hour)
  assert.equal(state(c,sent.id).state,'sent')
  assert.equal(state(c,accepted.id).state,'accepted')
  // The timer has not run since expiry. A signed check-in is valid, but old
  // action acknowledgements cannot manufacture a terminal outcome.
  const late = await d.checkin({acks:[{id:sent.id,state:'done',detail:'late result'},{id:accepted.id,state:'failed',detail:'late result'}]})
  assert.deepEqual(late.actions,[])
  for(const a of [sent,accepted]) {
    assert.deepEqual(state(c,a.id),{state:'expired',detail:'no_answer',ended:c.now()})
  }
  await d.checkin({acks:[{id:accepted.id,state:'done'}]})
  assert.equal(state(c,accepted.id).state,'expired')
})

test('acknowledgements just before expiry still record the outcome and later repeats are ignored', async t => {
  const c=await command(t), d=await device(c)
  await d.checkin()
  const a=await queue(c,d,'refresh_status')
  await d.checkin()
  c.advance(hour-1)
  await d.checkin({acks:[{id:a.id,state:'done',detail:'timely result'}]})
  assert.deepEqual(state(c,a.id),{state:'done',detail:'timely result',ended:c.now()})
  c.advance(1)
  await d.checkin({acks:[{id:a.id,state:'failed',detail:'late result'}]})
  assert.equal(state(c,a.id).state,'done')
  assert.equal(state(c,a.id).detail,'timely result')
})
