import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openStore } from '../src/store.mjs'
import { library } from '../src/content.mjs'
import { routes } from '../src/routes.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')

for (const change of ['same length', 'shortened', 'missing']) {
  test('recorded package checksum and current bytes after local change: ' + change, async t => {
    const data = mkdtempSync(join(tmpdir(), 'fixture-package-'))
    t.after(() => rmSync(data, { recursive: true, force: true }))
    const now = () => 1800000000000
    const store = openStore(':memory:', now)
    t.after(() => store.db.close())
    const dirs = { data, import: join(data, 'import'), packages: join(data, 'packages') }
    const fleet = { serverKeyOf: () => 'fixture-marker' }
    const lib = library(store, now, dirs, fleet)
    const table = routes({ store, now, lib, dirs, fleet })
    const row = id => table.get('get packages').handler().items.find(item => item.id === id)
    const descriptor = id => table.get('get packages/file').handler({ id })
    async function build() {
      const job = lib.package({ kind: 'gift', product: 'Pi', label: 'Fixture', profile_id: null }, 'Fixture')
      await job.finished
      const saved = row(job.id)
      assert.equal(saved.job.state, 'done')
      assert.equal(saved.report.clean, true)
      assert.equal(saved.report.sha256, saved.sha256)
      const path = descriptor(job.id).path
      assert.equal(path, join(dirs.packages, job.id + '.zip'))
      const bytes = readFileSync(path)
      assert.equal(bytes.length, saved.bytes)
      assert.equal(sha(bytes), saved.sha256)
      return { saved, path, bytes }
    }
    const { saved, path, bytes } = await build()
    if (change === 'missing') {
      rmSync(path)
      assert.throws(() => statSync(path), { code: 'ENOENT' })
    } else {
      if (change === 'same length') bytes[0] ^= 1
      writeFileSync(path, change === 'shortened' ? bytes.subarray(0, -1) : bytes)
      const current = readFileSync(path)
      assert.equal(current.length === saved.bytes, change === 'same length')
      assert.notEqual(sha(current), saved.sha256)
    }
    // Observe the route without requiring future implementations to offer a changed ZIP.
    const listed = row(saved.id)
    let resolved = false
    try { resolved = descriptor(saved.id).path === path }
    catch (error) { assert.equal(error.message, 'package_unavailable') }
    t.diagnostic(JSON.stringify({ change, listedState: listed.job.state,
      listedBuildHash: listed.sha256 === saved.sha256, routeReturnedPath: resolved }))
    const retry = await build()
    assert.notEqual(retry.saved.id, saved.id)
    assert.equal(store.get('SELECT sha256 FROM deployments WHERE id=?', saved.id).sha256, saved.sha256)
  })
}
