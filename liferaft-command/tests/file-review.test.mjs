import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { openStore } from '../src/store.mjs'
import { library } from '../src/content.mjs'
import { routes } from '../src/routes.mjs'
import { fields } from '../src/check.mjs'
import { may } from '../src/accounts.mjs'

test('collection version alone cannot establish current file sharing approval', async t => {
  const now = () => 1800000000000
  const store = openStore(':memory:', now)
  t.after(() => store.db.close())
  const dirs = { import: 'fixture' }
  const lib = library(store, now, dirs, {})
  const table = routes({ store, now, dirs, lib })
  const admin = { role: 'admin', name: 'Fixture' }
  let checks = 0
  function call(path, body) {
    const route = table.get(path)
    assert.equal(route.permission, 'content.manage')
    assert.ok(may(admin, route.permission))
    assert.equal(may({ role: 'operator' }, route.permission), false)
    return route.handler(fields(body, route.shape), admin, { recent() { checks++ } })
  }

  const id = randomUUID()
  store.run('INSERT INTO files(id,path,bytes,mtime,sha256,kind,added) VALUES(?,?,?,?,?,?,?)',
    id, randomUUID() + '/guide.txt', 7, now(), 'a'.repeat(64), 'document', now())
  const profile = call('profiles/save', { name: 'Reference', files: [id] })
  const initial = await lib.manifest(profile.id)
  assert.equal(initial.files[0].public, false)
  const details = { id, license: 'Example Press, Guide 1, CC BY 4.0', lang: 'en', expires: now() - 86400000 }
  const edit = (share, consent, license = details.license) =>
    call('content/details', { ...details, public: share, may_share: consent, license })
  edit(false, false)
  assert.equal(lib.files()[0].license, details.license)
  const reviewed = await lib.manifest(profile.id)
  assert.equal(reviewed.files[0].public, false)
  assert.equal(reviewed.files[0].lang, details.lang)
  assert.throws(() => edit(true, false), { message: 'license_needed_to_share' })
  assert.throws(() => edit(true, true, '  '), { message: 'license_needed_to_share' })
  assert.equal(lib.files(true).length, 0)

  checks = 0
  edit(true, true)
  assert.equal(checks, 1)
  const approved = await lib.manifest(profile.id)
  assert.equal(approved.version, initial.version)
  assert.equal(approved.files[0].public, true)
  assert.equal(approved.files[0].sha256, initial.files[0].sha256)
  assert.equal(lib.files(true)[0].expires, details.expires)
  for (const key of ['license', 'origin', 'expires']) assert.equal(Object.hasOwn(approved.files[0], key), false)

  edit(false, false)
  assert.equal(lib.files(true).length, 0)
  assert.deepEqual(await lib.manifest(profile.id), reviewed)
})
