import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { library } from '../src/content.mjs'
import { openStore } from '../src/store.mjs'

const load = createRequire(import.meta.url)
const { readAll } = load('../../liferaft-shared/js/load-schemas.js')
const { create } = load('../../liferaft-shared/js/schema.js')
const schema = 'content-manifest.json'
const example = load('../../liferaft-shared/fixtures/examples.js')[schema].good[0]
const schemas = create(readAll())

test('the shared package identifier also occurs on an incompatible managed reply', async t => {
  const now = () => 1800000000000
  const store = openStore(':memory:', now)
  t.after(() => store.db.close())
  const profile = randomUUID(), file = randomUUID()
  store.run('INSERT INTO profiles(id,name,changed) VALUES(?,?,?)', profile, 'Atlas', now())
  store.run(`INSERT INTO files(id,path,bytes,mtime,sha256,kind,added)
    VALUES(?,?,?,?,?,?,?)`, file, randomUUID() + '/guide.txt', 7, now(), 'a'.repeat(64), 'document', now())
  store.run('INSERT INTO profile_files(profile_id,file_id) VALUES(?,?)', profile, file)
  const reply = await library(store, now, {}, {}).manifest(profile)
  assert.deepEqual(schemas.validate(schema, example), [])
  assert.equal(reply.schema, example.schema)
  assert.equal(reply.profile, profile)
  assert.equal(reply.files[0].bytes, 7)
  const missing = schemas.validate(schema, reply).filter(e => e.rule === 'required').map(e => e.path)
  for (const path of ['/id', '/publisher', '/compatibility', '/files/0/size']) {
    assert.ok(missing.includes(path), path)
  }
})

test('a valid package can also contain profile and bytes fields', () => {
  const mixed = structuredClone(example)
  mixed.profile = randomUUID()
  mixed.files[0].bytes = mixed.files[0].size + 1
  assert.notEqual(mixed.files[0].bytes, mixed.files[0].size)
  assert.deepEqual(schemas.validate(schema, mixed), [])
})
