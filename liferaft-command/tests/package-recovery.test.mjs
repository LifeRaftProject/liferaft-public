import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../src/store.mjs'
import { library } from '../src/content.mjs'
import { routes } from '../src/routes.mjs'
import { may } from '../src/accounts.mjs'

const sha = data => createHash('sha256').update(data).digest('hex')

for (const recorded of [false, true]) {
  test('restart ' + (recorded ? 'after' : 'before') + ' package metadata is recorded leaves a distinct retry', async t => {
    const data = mkdtempSync(join(tmpdir(), 'fixture-export-'))
    t.after(() => rmSync(data, { recursive: true, force: true }))
    const dirs = { data, import: join(data, 'import'), packages: join(data, 'packages'), content: join(data, 'content') }
    const now = () => 1800000000000
    const open = () => openStore(join(data, 'fixture.sqlite'), now)
    let store = open()
    t.after(() => store.db.close())
    const origin = randomUUID(), profile = randomUUID(), file = randomUUID()
    const path = origin + '/guide.txt', text = 'Fictional guide.'
    mkdirSync(join(dirs.content, origin), { recursive: true })
    writeFileSync(join(dirs.content, path), text)
    store.run('INSERT INTO files(id,path,bytes,mtime,sha256,kind,public,license,origin,added) VALUES(?,?,?,?,?,?,?,?,?,?)',
      file, path, text.length, 1, sha(text), 'document', 1, 'Fixture only', origin, now())
    store.run('INSERT INTO profiles(id,name,changed) VALUES(?,?,?)', profile, 'Fixture', now())
    store.run('INSERT INTO profile_files VALUES(?,?)', profile, file)
    const request = { kind: 'gift', product: 'Pi', label: 'Fixture', profile_id: profile }
    const fleet = { serverKeyOf: () => 'fixture-key-marker' }
    // Model a lost final job write in a disposable database. No process is killed.
    let interrupted = false, reachedMetadata = false
    const fault = { ...store, run(sql, ...args) {
      if (sql.startsWith('UPDATE deployments SET file=')) {
        reachedMetadata = true
        if (!recorded) throw Error('fictional interruption before recording metadata')
      }
      if (sql.startsWith('UPDATE jobs SET state=')) {
        interrupted = true
        throw Error('fictional interruption')
      }
      return store.run(sql, ...args)
    } }
    const first = library(fault, now, dirs, fleet).package(request, 'Fixture')
    await first.finished
    assert.ok(interrupted)
    assert.equal(store.get('SELECT state FROM jobs WHERE id=?', first.job_id).state, 'running')
    assert.ok(reachedMetadata)
    store.db.close()
    store = open()
    const lib = library(store, now, dirs, fleet)
    const table = routes({ store, dirs, now, lib, fleet })
    const lookup = id => table.get('get packages').handler().items.find(item => item.id === id)
    const download = table.get('get packages/file')
    for (const role of ['operator', 'household', 'support']) assert.equal(may({ role }, download.permission), false)
    const previous = lookup(first.id)
    assert.equal(previous.job.state, 'interrupted')
    if (recorded) {
      assert.equal(previous.report.clean, true)
      assert.equal(sha(readFileSync(download.handler({ id: first.id }).path)), previous.sha256)
    } else {
      assert.equal(previous.sha256, null)
      assert.throws(() => download.handler({ id: first.id }), { status: 404, message: 'package_unavailable' })
    }
    const retry = lib.package(request, 'Fixture')
    await retry.finished
    assert.notEqual(retry.id, first.id)
    const next = lookup(retry.id)
    assert.equal(next.job.state, 'done')
    assert.equal(next.report.clean, true)
    assert.equal(sha(readFileSync(download.handler({ id: retry.id }).path)), next.sha256)
    assert.equal(lookup(first.id).job.state, 'interrupted')
  })
}
