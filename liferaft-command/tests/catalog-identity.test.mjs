import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../src/store.mjs'
import { library } from '../src/content.mjs'
import { routes } from '../src/routes.mjs'
import { fields } from '../src/check.mjs'
import { may } from '../src/accounts.mjs'

function fixture(t) {
  const now = () => 1800000000000
  const store = openStore(':memory:', now)
  const root = mkdtempSync(join(tmpdir(), 'catalog-fixture-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  t.after(() => store.db.close())
  const dirs = { content: root, import: join(root, 'import'), previous: join(root, 'previous') }
  const lib = library(store, now, dirs, {})
  const table = routes({ store, dirs, lib, now })
  function add(filename, text) {
    const origin = randomUUID(), id = randomUUID(), path = origin + '/' + filename
    const sha256 = createHash('sha256').update(text).digest('hex')
    mkdirSync(join(root, origin))
    writeFileSync(join(root, path), text)
    store.run('INSERT INTO files(id,path,bytes,mtime,sha256,kind,origin,added) VALUES(?,?,?,?,?,?,?,?)',
      id, path, Buffer.byteLength(text), 1, sha256, 'other', origin, now())
    return { id, sha256 }
  }
  function save(name, body) {
    const route = table.get(name)
    const admin = { name: 'Fixture', role: 'admin' }
    assert.ok(may(admin, route.permission))
    return store.tx(() => route.handler(fields(body, route.shape), admin, {}))
  }
  return { add, lib, save, table }
}

test('equal catalog labels retain distinct file identities in a private collection', async t => {
  const { add, lib, save, table } = fixture(t)
  const a = add('example.apk', 'plain text A')
  const b = add('example.apk', 'plain text B')
  const catalog = table.get('get content')
  const { files } = catalog.handler()
  assert.equal(files.length, 2)
  for (const f of files) {
    assert.equal(f.path, 'example.apk')
    assert.equal(f.public, false)
    assert.equal(f.kind, 'other')
  }
  assert.equal(files[0].bytes, files[1].bytes)
  assert.notEqual(a.sha256, b.sha256)
  assert.equal(new Set(files.map(f => f.origin)).size, 2)
  const profile = save('profiles/save', { name: 'Fixture', files: [b.id] })
  const manifest = await lib.manifest(profile.id)
  assert.deepEqual(manifest.files.map(f => [f.id, f.sha256, f.public]), [[b.id, b.sha256, false]])
  assert.equal(may({ role: 'operator' }, catalog.permission), true)
  for (const role of ['household', 'support']) assert.equal(may({ role }, catalog.permission), false)
  for (const role of ['operator', 'household', 'support']) {
    assert.equal(may({ role }, table.get('content/details').permission), false)
    assert.equal(may({ role }, table.get('profiles/save').permission), false)
  }
})
