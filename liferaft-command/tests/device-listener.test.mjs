import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { command, device, job } from './pretend.mjs'

for (const secure of [false, true]) {
  test(`the device-only HTTP door remains public-only (secure main: ${secure})`, async t => {
    // Both listeners are ephemeral, bound only to loopback. The secure flag
    // simulates the administrative listener's HTTPS-facing policy.
    const c = await command(t, { options: { secure } })
    const d = await device(c), folder = join(c.dir, 'import', 'guides')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'public.txt'), 'Public fixture')
    writeFileSync(join(folder, 'private.txt'), 'Private fixture')
    const source = await c.owner.post('sources/save', { name: 'Example guides', folder: 'guides', enabled: false, every_hours: null, quota_gb: 1 })
    const imported = await job(c, (await c.owner.post('sources/sync', { id: source.id }, 202)).job_id)
    assert.equal(imported.state, 'done')
    const files = (await c.owner.get('content')).files
    assert.equal(files.length, 2)
    const publicFile = files.find(f => f.path === 'public.txt'), privateFile = files.find(f => f.path === 'private.txt')
    assert.equal(privateFile.public, false)
    await c.owner.post('content/details', { id: publicFile.id, public: true, license: 'CC0', lang: 'en', expires: null, may_share: true })
    const { id: profile_id } = await c.owner.post('profiles/save', { name: 'Mixed collection', files: [publicFile.id, privateFile.id] })
    await d.checkin()
    await c.owner.post('actions/queue', { device_ids: [d.id], type: 'sync_content', params: { profile_id }, hours: 1 }, 202)
    await d.checkin()
    const manifest = () => d.send('device/manifest', 'manifest', { profile_id })
    const file = file_id => d.send('device/file', 'file', { profile_id, file_id })
    const publicManifest = await manifest()
    assert.equal(publicManifest.status, 200)
    assert.deepEqual(publicManifest.j.files.map(f => f.id), [publicFile.id])
    const published = await file(publicFile.id)
    assert.equal(published.status, 200)
    assert.equal(published.bytes.toString(), 'Public fixture')
    const denied = await file(privateFile.id)
    assert.equal(denied.status, 404)
    assert.equal(denied.j.error.code, 'file_unavailable')
    if (secure) {
      // The same signed device action still permits the full collection on
      // the separately configured secure-facing main listener.
      c.door = c.origin
      const fullManifest = await manifest()
      assert.equal(fullManifest.status, 200)
      assert.deepEqual(new Set(fullManifest.j.files.map(f => f.id)), new Set([privateFile.id, publicFile.id]))
      const privateDownload = await file(privateFile.id)
      assert.equal(privateDownload.status, 200)
      assert.equal(privateDownload.bytes.toString(), 'Private fixture')
    }
  })
}
