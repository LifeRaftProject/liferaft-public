import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../src/store.mjs'
import { library } from '../src/content.mjs'
import { routes } from '../src/routes.mjs'
import { may } from '../src/accounts.mjs'

test('missing content retains its sharing decision when the original bytes return', async t => {
  const now = () => 1800000000000
  const root = mkdtempSync(join(tmpdir(), 'catalog-review-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dirs = { content: join(root, 'content'), previous: join(root, 'previous'), import: join(root, 'import') }
  const store = openStore(':memory:', now)
  t.after(() => store.db.close())
  const lib = library(store, now, dirs, { alarm() {} })
  const table = routes({ store, now, dirs, lib })
  const list = table.get('get content'), edit = table.get('content/details')
  const operator = { role: 'operator', all: false }
  assert.ok(may(operator, list.permission))
  assert.equal(may(operator, edit.permission), false)
  assert.ok(may({ role: 'admin' }, edit.permission))
  for (const role of ['household', 'support']) assert.equal(may({ role }, list.permission), false)

  const profile = randomUUID(), origin = randomUUID()
  const bytes = Buffer.from('fictional guide')
  const digest = createHash('sha256').update(bytes).digest('hex')
  store.run('INSERT INTO profiles(id,name,changed) VALUES(?,?,?)', profile, 'Atlas', now())
  for (const flag of [0, 1]) {
    const id = randomUUID()
    store.run(`INSERT INTO files(id,path,bytes,mtime,sha256,kind,added,public,license,expires)
      VALUES(?,?,?,?,?,?,?,?,?,?)`, id, origin + '/' + flag + '.txt', bytes.length, now(), digest,
      'document', now(), flag, 'Fixture edition', now() - 1)
    store.run('INSERT INTO file_provenance(file_id,origin,path,sha256,bytes) SELECT id,origin,path,sha256,bytes FROM files WHERE id=?', id)
    store.run('INSERT INTO profile_files VALUES(?,?)', profile, id)
  }
  async function check(missing) {
    const job = lib.check()
    await job.finished
    assert.equal(store.get('SELECT state FROM jobs WHERE id=?', job.job_id).state, 'done')
    const files = list.handler({}, operator).files
    assert.deepEqual(files.map(f => [f.path, f.public, Boolean(f.missing), f.license, f.expires < now()]), [
      ['0.txt', false, missing, 'Fixture edition', true],
      ['1.txt', true, missing, 'Fixture edition', true]
    ])
    const manifest = await lib.manifest(profile)
    assert.deepEqual(manifest.files.map(f => f.public), missing ? [] : [false, true])
  }
  await check(true)
  mkdirSync(join(dirs.content, origin), { recursive: true })
  for (const name of ['0.txt', '1.txt']) writeFileSync(join(dirs.content, origin, name), bytes)
  await check(false)
  assert.equal(store.all('SELECT id FROM actions').length, 0)
})
