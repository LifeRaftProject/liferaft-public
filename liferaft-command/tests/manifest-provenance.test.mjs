import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fields } from '../src/check.mjs'
import { openStore } from '../src/store.mjs'
import { library } from '../src/content.mjs'
import { routes } from '../src/routes.mjs'

for (const approved of [false, true]) {
  test(`managed v1 omits local provenance after editing a ${approved ? 'public' : 'private'} row`, async t => {
    const now = () => 1800000000000
    const store = openStore(':memory:', now)
    t.after(() => store.db.close())
    const dirs = { import: 'fixture' }
    const lib = library(store, now, dirs, {})
    const table = routes({ store, now, dirs, lib })
    const admin = { name: 'Fixture', role: 'admin' }
    function call(path, body) {
      const route = table.get(path)
      return route.handler(fields(body, route.shape), admin)
    }
    const id = randomUUID(), origin = randomUUID(), sha256 = 'b'.repeat(64)
    store.run(`INSERT INTO files(id,path,bytes,mtime,sha256,kind,origin,added,public,license)
      VALUES(?,?,?,?,?,?,?,?,?,?)`, id, origin + '/atlas/guide.txt', 7, now(), sha256,
      'document', origin, now(), +approved, approved ? 'Fixture license' : '')
    const profile = call('profiles/save', { name: 'Atlas', files: [id] }).id
    const before = await lib.manifest(profile)
    const edit = { id, public: approved, may_share: approved, lang: '',
      license: 'CC BY 4.0, https://example.invalid/atlas, edition R7', expires: now() + 86400000 }
    for (const extra of [{ source_url: 'https://example.invalid' }, { revision: 'R7' }]) {
      assert.throws(() => call('content/details', { ...edit, ...extra }), { message: 'check_these_fields' })
    }
    call('content/details', edit)
    const [row] = lib.files()
    assert.equal(row.license, edit.license)
    assert.equal(row.expires, edit.expires)
    assert.equal(row.origin, origin)
    assert.equal(row.public, +approved)
    const after = await lib.manifest(profile)
    assert.deepEqual(after, before)
    assert.deepEqual(after, {
      schema: 'liferaft.content-manifest/1', profile, name: 'Atlas', version: 'Atlas 1',
      files: [{ id, path: 'atlas/guide.txt', bytes: 7, sha256, kind: 'document', lang: '', public: approved }]
    })
    assert.equal(store.all('SELECT id FROM actions').length, 0)
  })
}
