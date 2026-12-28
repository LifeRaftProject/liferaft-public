import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { PASS, command, device, job } from './pretend.mjs'

async function fixture(t) {
  // The administrative listener's secure-facing policy in a loopback-only
  // fixture. No real device, reverse proxy, or external network is involved.
  const c = await command(t, { options: { secure: true } })
  c.door = c.origin
  const d = await device(c), from = join(c.dir, 'import', 'guides')
  mkdirSync(from, { recursive: true })
  writeFileSync(join(from, 'guide.txt'), 'Synthetic emergency guide.')
  const { id } = await c.owner.post('sources/save', { name: 'Example guides', folder: 'guides', enabled: false, every_hours: null, quota_gb: 1 })
  const imported = await job(c, (await c.owner.post('sources/sync', { id }, 202)).job_id)
  assert.equal(imported.state, 'done')
  const [f] = (await c.owner.get('content')).files
  await c.owner.post('content/details', { id: f.id, public: true, license: 'CC0', lang: 'en', expires: null, may_share: true })
  const { id: profile } = await c.owner.post('profiles/save', { name: 'Example collection', files: [f.id] })
  const wrong = (await c.owner.post('profiles/save', { name: 'Other collection', files: [f.id] })).id
  await d.checkin()
  const manifest = (profile_id = profile) => d.send('device/manifest', 'manifest', { profile_id })
  const file = (profile_id = profile, file_id = f.id) => d.send('device/file', 'file', { profile_id, file_id })
  const queue = async () => (await c.owner.post('actions/queue', { device_ids: [d.id], type: 'sync_content', params: { profile_id: profile }, hours: 1 }, 202)).items[0]
  const denied = async (work, status = 403, code = 'device_denied') => {
    const r = await work
    assert.equal(r.status, status)
    assert.equal(r.j.error.code, code)
  }
  return { c, d, f, profile, wrong, manifest, file, queue, denied }
}

test('a sent sync authorization ends exactly at expiry without waiting for a sweep', async t => {
  const x = await fixture(t)
  const action = await x.queue()
  await x.denied(x.manifest())
  await x.denied(x.file())
  const sent = await x.d.checkin()
  assert.equal(sent.actions[0].id, action.id)
  assert.equal((await x.manifest()).status, 200)
  assert.equal((await x.file()).bytes.toString(), 'Synthetic emergency guide.')
  await x.denied(x.manifest(x.wrong))
  await x.denied(x.file(x.wrong))
  await x.denied(x.file(x.profile, randomUUID()), 404, 'file_unavailable')
  x.c.advance(3600000 - 1)
  assert.equal((await x.manifest()).status, 200)
  assert.equal((await x.file()).status, 200)
  x.c.advance(1)
  // No check-in, timer or Admin sweep occurs before these requests.
  assert.equal(x.c.store.get('SELECT state FROM actions WHERE id=?', action.id).state, 'sent')
  await x.denied(x.manifest())
  await x.denied(x.file())
});

test('an accepted sync action also expires; finishing or revoking denies later reads', async t => {
  const x = await fixture(t), action = await x.queue()
  await x.d.checkin()
  await x.d.checkin({ acks: [{ id: action.id, state: 'accepted' }] })
  assert.equal((await x.manifest()).status, 200)
  x.c.advance(3600000)
  assert.equal(x.c.store.get('SELECT state FROM actions WHERE id=?', action.id).state, 'accepted')
  await x.denied(x.manifest())
  await x.denied(x.file())
  // An explicitly finished action cannot be used to get the same collection.
  await x.d.checkin()
  await x.c.owner.post('login', { password: PASS })
  const next = await x.queue()
  await x.d.checkin()
  await x.d.checkin({ acks: [{ id: next.id, state: 'done' }] })
  await x.denied(x.manifest())
  await x.denied(x.file())
  await x.queue()
  await x.d.checkin()
  await x.c.owner.post('devices/revoke', { device_id: x.d.id })
  await x.denied(x.manifest())
  await x.denied(x.file())
});
