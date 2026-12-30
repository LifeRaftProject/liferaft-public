import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { command, PASS, job } from './pretend.mjs'

const time = Date.parse('2026-12-28T00:00:00Z')
const select = (owner, revision, source) => owner.post('integrations/supplies', { revision, source, all: true, categories: [] })
const preview = (owner, revision) => owner.post('integrations/read', { revision, id: 'ferret' })
const apply = (owner, revision, review) => owner.code('integrations/import', { revision, review })

test('expiry, source switch, logout and actual Command reopen require fresh review', async t => {
  const c = await command(t, { time })
  const folder = join(c.dir, 'import', 'ferret')
  mkdirSync(folder)
  const write = (quantity, exported_at) => writeFileSync(join(folder, 'inventory.json'),
    JSON.stringify({ exported_at, items: [{ id: 1, name: 'Fictional stock', quantity }] }))
  write(4, time - 1000)
  const { revision } = await select(c.owner, 'legacy', 'ferret')
  const first = await preview(c.owner, revision)
  await c.owner.post('integrations/import', { revision, review: first.review })
  const original = await c.owner.get('inventory')
  write(0, time)
  const expiring = await preview(c.owner, revision)
  c.advance(300000)
  assert.equal(await apply(c.owner, revision, expiring.review), 'preview_again')
  const earlier = await preview(c.owner, revision)
  const manual = await select(c.owner, revision, 'manual')
  assert.deepEqual(await c.owner.get('inventory'), original)
  assert.equal(await apply(c.owner, revision, earlier.review), 'integration_off')
  const off = await select(c.owner, manual.revision, 'off')
  assert.deepEqual(await c.owner.get('inventory'), { disabled: true, items: [] })
  const next = (await select(c.owner, off.revision, 'ferret')).revision
  assert.equal(await apply(c.owner, next, earlier.review), 'preview_again')
  const signedOut = await preview(c.owner, next)
  await c.owner.post('logout', {})
  await c.owner.post('login', { password: PASS })
  assert.equal(await apply(c.owner, next, signedOut.review), 'preview_again')
  const latest = await preview(c.owner, next)
  await c.stop()
  const reopened = await command(t, { time: c.now(), dir: c.dir, old: true })
  await reopened.owner.post('login', { password: PASS })
  assert.equal(await apply(reopened.owner, next, latest.review), 'preview_again')
  assert.deepEqual(await reopened.owner.get('inventory'), original)
  const fresh = await preview(reopened.owner, next)
  await reopened.owner.post('integrations/import', { revision: next, review: fresh.review })
  assert.equal((await reopened.owner.get('inventory')).items[0].quantity, 0)
  assert.equal(reopened.store.get('SELECT count(*) n FROM actions').n, 0)
})

test('an existing ordinary package is historical, no new package or transfer on mode changes', async t => {
  const c = await command(t, { time })
  const dir = join(c.dir, 'import', 'guides')
  mkdirSync(dir)
  writeFileSync(join(dir, 'readme.txt'), 'Fictional instructions')
  const { id } = await c.owner.post('sources/save', { name: 'Reference', folder: 'guides', enabled: false, every_hours: null, quota_gb: 1 })
  const sync = await c.owner.post('sources/sync', { id }, 202)
  assert.equal((await job(c, sync.job_id)).state, 'done')
  const [file] = (await c.owner.get('content')).files
  const details = { id: file.id, public: true, license: 'Fixture only', may_share: true, lang: '', expires: null }
  await c.owner.post('content/details', details)
  const profile = await c.owner.post('profiles/save', { name: 'Fixture', files: [file.id] })
  const request = { kind: 'gift', product: 'Pi', label: 'Fixture', profile_id: profile.id }
  const build = await c.owner.post('packages/build', request, 202)
  assert.equal((await job(c, build.job_id)).state, 'done')
  const before = await c.owner.get('packages')
  await c.owner.post('content/details', { ...details, public: false, may_share: false })
  const ferret = await select(c.owner, 'legacy', 'ferret')
  await select(c.owner, ferret.revision, 'off')
  assert.equal(await c.owner.code('packages/build', request), 'files_not_approved')
  assert.deepEqual(await c.owner.get('packages'), before)
  assert.equal(await c.person().code('packages/file?id=' + build.id), 'sign_in_required')
  assert.equal(c.store.get('SELECT count(*) n FROM actions').n, 0)
})
