import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { existsSync, mkdirSync, readFileSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { command, PASS, job } from './pretend.mjs'
import { library } from '../src/content.mjs'

test('previously identified reserved copies remain private when their folder alias disappears', { skip: process.platform === 'win32' }, async t => {
  const c = await command(t)
  const root = join(c.dir, 'import'), target = join(root, 'ferret'), alias = join(root, 'old-source')
  mkdirSync(target)
  symlinkSync(target, alias, 'dir')
  // Fictional metadata left over from a previous importer. No real content.
  const id = randomUUID(), f = randomUUID(), profile = randomUUID()
  c.store.run('INSERT INTO sources(id,name,folder,quota) VALUES(?,?,?,?)', id, 'Former folder', 'old-source', 1000000)
  c.store.run("INSERT INTO files(id,path,bytes,mtime,sha256,kind,origin,added,public,license) VALUES(?,?,1,1,?,'other',?,1,1,'Fixture')", f, id + '/inventory.json', '0'.repeat(64), id)
  c.store.run('INSERT INTO profiles(id,name,version,changed) VALUES(?,?,1,?)', profile, 'Fixture', 1)
  c.store.run('INSERT INTO profile_files VALUES(?,?)', profile, f)
  const visible = async host => {
    const lib = library(host.store, host.now, { import: root }, {})
    return [(await host.owner.get('content')).files.length, lib.files(true).length, (await lib.manifest(profile)).files.length]
  }
  assert.deepEqual(await visible(c), [0, 0, 0])
  unlinkSync(alias)
  assert.deepEqual(await visible(c), [0, 0, 0])
  await c.stop()
  mkdirSync(join(root, 'ordinary'))
  symlinkSync(join(root, 'ordinary'), alias, 'dir')
  const reopened = await command(t, { dir: c.dir, old: true })
  await reopened.owner.post('login', { password: PASS })
  assert.deepEqual(await visible(reopened), [0, 0, 0])
  assert.equal(await reopened.owner.code('packages/build', { kind: 'gift', product: 'Pi', label: 'Fixture', profile_id: profile }), 'reserved_source')
  assert.equal(await reopened.owner.code('sources/preview', { id }), 'reserved_source')
  assert.equal(reopened.store.get('SELECT count(*) n FROM files').n, 1)
})

test('a relabeled legacy origin cannot grant access even before the first lookup, fresh copies survive offline', async t => {
  const c = await command(t)
  const root = join(c.dir, 'import'), dir = join(root, 'guides')
  mkdirSync(dir)
  writeFileSync(join(dir, 'guide.txt'), 'Fictional guidance')
  const id = randomUUID(), f = randomUUID()
  c.store.run('INSERT INTO sources(id,name,folder,quota) VALUES(?,?,?,?)', id, 'Old', 'guides', 1000000)
  c.store.run("INSERT INTO files(id,path,bytes,mtime,sha256,kind,origin,added,public) VALUES(?,?,1,1,?,'other',?,1,1)", f, id + '/old.json', '0'.repeat(64), id)
  const lib = library(c.store, c.now, { import: root, content: join(c.dir, 'content') }, {})
  assert.throws(() => lib.path(c.store.get('SELECT * FROM files WHERE id=?', f)), /reserved_source/)
  assert.equal(await c.owner.code('profiles/save', { name: 'Unverified', files: [f] }), 'file_unavailable')
  assert.equal(await c.owner.code('content/details', { id: f, public: true, license: 'Fixture', lang: '', expires: null, may_share: true }), 'reserved_source')
  assert.equal((await job(c, (await c.owner.post('sources/sync', { id }, 202)).job_id)).detail, 'reserved_source')
  const fresh = await c.owner.post('sources/save', { name: 'Reviewed', folder: 'guides', enabled: false, every_hours: null, quota_gb: 1 })
  assert.equal((await c.owner.post('sources/preview', fresh)).counts.added, 1)
  assert.equal((await job(c, (await c.owner.post('sources/sync', fresh, 202)).job_id)).state, 'done')
  unlinkSync(join(dir, 'guide.txt'))
  rmdirSync(dir)
  await c.stop()
  const reopened = await command(t, { dir: c.dir, old: true })
  await reopened.owner.post('login', { password: PASS })
  assert.deepEqual((await reopened.owner.get('content')).files.map(x => [x.path, x.public]), [['guide.txt', false]])
  assert.equal(reopened.store.get('SELECT count(*) n FROM files').n, 2)
})

test('an async gift rechecks approval at commit and discards its draft after withdrawal', async t => {
  const c = await command(t)
  const dirs = { data: c.dir }
  for (const name of ['import', 'content', 'packages', 'staging', 'previous']) dirs[name] = join(c.dir, name)
  const lib = library(c.store, c.now, dirs, { serverKeyOf: () => 'fixture-key-marker' })
  mkdirSync(join(dirs.import, 'guides'))
  writeFileSync(join(dirs.import, 'guides', 'a.txt'), 'Fictional text')
  const src = await c.owner.post('sources/save', { name: 'Guides', folder: 'guides', enabled: false, every_hours: null, quota_gb: 1 })
  await lib.sync(src.id).finished
  const [f] = lib.files()
  await c.owner.post('content/details', { id: f.id, public: true, license: 'Fixture', lang: '', expires: null, may_share: true })
  const profile = await c.owner.post('profiles/save', { name: 'Fixture', files: [f.id] })
  const build = lib.package({ kind: 'gift', product: 'Pi', profile_id: profile.id, label: 'Fixture' }, 'Fixture')
  c.store.run('UPDATE files SET public=0 WHERE id=?', f.id)
  await build.finished
  assert.equal(c.store.get('SELECT detail FROM jobs WHERE id=?', build.job_id).detail, 'file_changed')
  assert.equal(c.store.get('SELECT file FROM deployments WHERE id=?', build.id).file, null)
  for (const suffix of ['.zip', '.zip.part']) assert.equal(existsSync(join(dirs.packages, build.id + suffix)), false)
  c.store.run('UPDATE files SET public=1 WHERE id=?', f.id)
  const changed = lib.package({ kind: 'gift', product: 'Pi', profile_id: profile.id, label: 'Fixture' }, 'Fixture')
  c.store.run("UPDATE files SET license='Second fixture license' WHERE id=?", f.id)
  await changed.finished
  assert.equal(c.store.get('SELECT detail FROM jobs WHERE id=?', changed.job_id).detail, 'file_changed')
  assert.equal(c.store.get('SELECT file FROM deployments WHERE id=?', changed.id).file, null)
  for (const suffix of ['.zip', '.zip.part']) assert.equal(existsSync(join(dirs.packages, changed.id + suffix)), false)
  const retry = lib.package({ kind: 'gift', product: 'Pi', profile_id: profile.id, label: 'Fixture' }, 'Fixture')
  c.store.run('DELETE FROM file_provenance WHERE file_id=?', f.id)
  await retry.finished
  assert.equal(c.store.get('SELECT detail FROM jobs WHERE id=?', retry.job_id).detail, 'reserved_source')
  assert.equal(c.store.get('SELECT file FROM deployments WHERE id=?', retry.id).file, null)
  assert.throws(() => lib.path(f), /reserved_source/)
})

test('schema 4 upgrade retains bytes, pauses the unverified source and grants no new trust', async t => {
  const c = await command(t)
  const id = randomUUID(), f = randomUUID()
  const live = join(c.dir, 'content', id)
  mkdirSync(live)
  writeFileSync(join(live, 'old.txt'), 'x')
  c.store.run('INSERT INTO sources(id,name,folder,quota,enabled,every_hours) VALUES(?,?,?,?,1,24)', id, 'Legacy', 'offline', 1000000)
  c.store.run("INSERT INTO files(id,path,bytes,mtime,sha256,kind,origin,added,public) VALUES(?,?,1,1,?,'other',?,1,1)", f, id + '/old.txt', '0'.repeat(64), id)
  c.store.run('INSERT INTO removals VALUES(?,?,?)', id, 'old.txt', 1)
  // Reconstruct the prior schema only in this disposable fixture.
  c.store.db.exec('DROP VIEW verified_files; DROP TABLE file_provenance; DROP INDEX files_origin; PRAGMA user_version=4')
  await c.stop()
  const next = await command(t, { dir: c.dir, old: true })
  await next.owner.post('login', { password: PASS })
  const state = await next.owner.get('content')
  assert.equal(state.sources[0].enabled, 0)
  assert.deepEqual(state.files, [])
  assert.deepEqual(state.removals, [])
  assert.equal(next.store.get('SELECT count(*) n FROM file_provenance').n, 0)
  assert.equal(next.store.get('SELECT public FROM files WHERE id=?', f).public, 1)
  assert.equal(readFileSync(join(live, 'old.txt'), 'utf8'), 'x')
})
