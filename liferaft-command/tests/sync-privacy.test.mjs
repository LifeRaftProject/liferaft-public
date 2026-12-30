// Run from liferaft-command. No listener, device, actual package or user account.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const load = name => import(pathToFileURL(resolve('src', name + '.mjs')))
const { openStore } = await load('store')
const { library } = await load('content')
const { fleet } = await load('fleet')
const { routes } = await load('routes')
const { may } = await load('accounts')
const { fields } = await load('check')

test('operator collection sync keeps the file private', async t => {
  const root = mkdtempSync(join(tmpdir(), 'fictional-sync-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const now = () => 1700000000000
  const store = openStore(':memory:', now)
  t.after(() => store.db.close())
  const dirs = { import: join(root, 'import'), content: join(root, 'content'), previous: join(root, 'previous') }
  const devices = fleet(store, now, {})
  const lib = library(store, now, dirs, devices)
  const table = routes({ store, lib, fleet: devices, dirs, now })
  const admin = { name: 'Fixture admin', role: 'admin', all: true }
  const operator = { name: 'Fixture operator', role: 'operator', all: true }
  const id = randomUUID(), origin = randomUUID(), target = randomUUID()
  const data = 'Plain fictional text'
  const sha256 = createHash('sha256').update(data).digest('hex')
  const path = origin + '/example.apk'
  mkdirSync(join(dirs.content, origin), { recursive: true })
  writeFileSync(join(dirs.content, path), data)
  store.run('INSERT INTO files(id,path,bytes,mtime,sha256,kind,origin,added) VALUES(?,?,?,?,?,?,?,?)',
    id, path, data.length, 1, sha256, 'other', origin, now())
  store.run('INSERT INTO file_provenance(file_id,origin,path,sha256,bytes) SELECT id,origin,path,sha256,bytes FROM files WHERE id=?', id)
  store.run('INSERT INTO devices(id,name,seen,next_at,status) VALUES(?,?,?,?,?)',
    target, 'Fictional target', now(), now() + 60000, JSON.stringify({ battery: {}, supports: ['sync_content'] }))
  function call(actor, name, body, context = {}) {
    const route = table.get(name)
    assert.ok(may(actor, route.permission))
    return store.tx(() => route.handler(fields(body, route.shape), actor, context))
  }
  assert.equal(table.has('get apps'), false)
  assert.equal(table.has('apps/save'), false)
  for (const key of ['profiles/save', 'content/details', 'packages/build', 'get packages/file']) {
    assert.equal(may(operator, table.get(key).permission), false, key)
  }
  let checked = 0
  const details = { id, public: true, may_share: false, license: '', lang: '', expires: null }
  for (const change of [{ may_share: true }, { license: 'Fixture only' }]) {
    assert.throws(() => call(admin, 'content/details', { ...details, ...change }, { recent: () => checked++ }),
      { message: 'license_needed_to_share' })
  }
  assert.equal(checked, 2)
  const { id: profile_id } = call(admin, 'profiles/save', { name: 'Example', files: [id] })
  const action = { type: 'sync_content', device_ids: [target], params: { profile_id } }
  const [queued] = call(operator, 'actions/queue', action).items
  assert.equal(queued.state, 'queued')
  assert.deepEqual(queued.params, { profile_id })
  const manifest = await lib.manifest(profile_id)
  assert.equal(manifest.files.length, 1)
  assert.equal(manifest.files[0].public, false)
  assert.equal(manifest.files[0].sha256, sha256)
  assert.throws(() => lib.package({ profile_id }, admin.name), { message: 'files_not_approved' })
  assert.equal(store.get('SELECT public FROM files WHERE id=?', id).public, 0)
  for (const tableName of ['jobs', 'deployments']) assert.equal(store.get('SELECT count(*) n FROM ' + tableName).n, 0)
})
