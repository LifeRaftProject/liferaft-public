import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { openStore } from '../src/store.mjs'
import { library } from '../src/content.mjs'
import { fleet } from '../src/fleet.mjs'
import { routes } from '../src/routes.mjs'
import { fields } from '../src/check.mjs'
import { may } from '../src/accounts.mjs'

test('local library integrity, sharing approval and package completion are separate', async t => {
  const data = mkdtempSync(join(tmpdir(), 'fixture-visibility-'))
  t.after(() => rmSync(data, { recursive: true, force: true }))
  const dirs = { data }
  for (const name of ['content', 'import', 'previous', 'packages', 'staging']) {
    dirs[name] = join(data, name)
    mkdirSync(dirs[name])
  }
  const now = () => 1800000000000
  const store = openStore(':memory:', now)
  t.after(() => store.db.close())
  const devices = fleet(store, now, {})
  const lib = library(store, now, dirs, { ...devices, serverKeyOf: () => 'fixture-key-marker' })
  let build
  const table = routes({ store, now, dirs, fleet: devices, lib: {
    ...lib, package: (...args) => (build = lib.package(...args))
  } })
  const admin = { role: 'admin', all: true, name: 'Fixture' }
  for (const name of ['content/details', 'profiles/save', 'packages/build', 'get packages', 'get packages/file']) {
    const { permission } = table.get(name)
    assert.ok(may(admin, permission), name)
    for (const role of ['operator', 'household', 'support']) assert.equal(may({ role }, permission), false, name)
  }
  assert.equal(table.get('packages/build').recent, true)
  let confirmations = 0
  function call(name, body = {}) {
    const r = table.get(name)
    assert.ok(may(admin, r.permission))
    return r.handler(r.shape ? fields(body, r.shape) : body, admin, { recent: () => confirmations++ })
  }
  const summary = () => table.get('get readiness').handler({}, { role: 'household', all: true })
  const state = () => summary().own.find(c => c.check === 'library').state
  const count = () => call('get packages').items.length
  mkdirSync(join(dirs.import, 'sample'))
  writeFileSync(join(dirs.import, 'sample', 'guide.txt'), 'A fictional reference sheet.')
  const source = await call('sources/save', { name: 'Reference', folder: 'sample', enabled: false, every_hours: null, quota_gb: 1 })
  const preview = await call('sources/preview', { id: source.id })
  assert.equal(preview.counts.added, 1)
  assert.equal(lib.files().length, 0)
  assert.equal(count(), 0)
  await lib.sync(source.id).finished
  const [file] = call('get content').files
  assert.equal(file.public, false)
  const profile = call('profiles/save', { name: 'Reading', files: [file.id] })
  const request = { kind: 'gift', product: 'Pi', label: 'Local build', profile_id: profile.id }
  assert.equal(state(), 'unknown')
  await lib.check().finished
  assert.equal(state(), 'good')
  const before = summary()
  assert.equal(before.devices, 0)
  await assert.rejects(call('packages/build', request), { status: 409, message: 'files_not_approved' })
  const details = { id: file.id, public: true, license: 'Fixture only', may_share: true, lang: '', expires: null }
  for (const invalid of [{ license: '' }, { may_share: false }]) {
    assert.throws(() => call('content/details', { ...details, ...invalid }), { message: 'license_needed_to_share' })
    assert.equal(lib.files(true).length, 0)
  }
  call('content/details', details)
  assert.equal(confirmations, 3)
  assert.equal(lib.files(true).length, 1)
  assert.equal(count(), 0)
  const { id } = await call('packages/build', request)
  await build.finished
  const [entry] = call('get packages').items
  assert.equal(entry.id, id)
  assert.equal(entry.job.state, 'done')
  assert.equal(entry.report.clean, true)
  assert.equal(call('get packages/file', { id }).type, 'application/zip')
  assert.deepEqual(summary(), before)
  assert.equal(store.get('SELECT count(*) n FROM actions').n, 0)

  call('content/details', { ...details, public: false, may_share: false })
  assert.equal(lib.files(true).length, 0)
  await assert.rejects(call('packages/build', request), { message: 'files_not_approved' })
  assert.equal(count(), 1)
  let oldDescriptor
  try { oldDescriptor = call('get packages/file', { id }) }
  catch (error) { assert.equal(error.message, 'package_unavailable') }
  t.diagnostic('Earlier ZIP descriptor available to admin after returning the file to private: ' + Boolean(oldDescriptor))
  assert.deepEqual(summary(), before)
})
