import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { command, PASS, job } from './pretend.mjs'

async function upgraded(t) {
  const c = await command(t)
  const src = randomUUID(), file = randomUUID(), profile = randomUUID(), path = src + '/fictional-stock.json'
  c.store.run('INSERT INTO sources(id,name,folder,quota) VALUES(?,?,?,?)', src, 'Legacy', 'former', 1000000)
  c.store.run("INSERT INTO files(id,path,bytes,mtime,sha256,kind,origin,added,public) VALUES(?,?,1,1,?,'other',?,1,1)", file, path, '0'.repeat(64), src)
  c.store.run('INSERT INTO profiles(id,name,changed) VALUES(?,?,?)', profile, 'Fixture', 1)
  c.store.run('INSERT INTO profile_files VALUES(?,?)', profile, file)
  c.store.run("INSERT INTO jobs(id,kind,ref,state,started,report) VALUES(?,'integrity','library','done',1,?)", randomUUID(), JSON.stringify({ files: 1, bad: [path] }))
  c.store.run("INSERT INTO jobs(id,kind,ref,state,started,report) VALUES(?,'package',?,'failed',2,?)", randomUUID(), randomUUID(), JSON.stringify({ fields: { 'fictional-stock.json': 'damaged' } }))
  c.store.set('integrity', { at: c.now(), files: 1, bad: 0 })
  await c.stop()
  const next = await command(t, { dir: c.dir, old: true })
  await next.owner.post('login', { password: PASS })
  return { next, file }
}

test('the library response omits withheld IDs and historical filenames but retains underlying history', async t => {
  const { next, file } = await upgraded(t)
  const operator = next.person()
  await next.owner.post('users/add', { name: 'Operator', role: 'operator', password: 'Temporary synthetic 1', all_groups: true, groups: [] }, 201)
  await operator.post('login', { name: 'Operator', password: 'Temporary synthetic 1' })
  await operator.post('account/password', { password: 'Temporary synthetic 1', new_password: 'Changed synthetic credential 2' })
  assert.equal(await next.person().code('content'), 'sign_in_required')
  assert.equal(await operator.code('packages'), 'not_allowed')
  for (const viewer of [operator, next.owner]) {
    const data = await viewer.get('content')
    assert.deepEqual(data.files, [])
    assert.deepEqual(data.profiles[0].files, [])
    assert.ok(!JSON.stringify(data).includes('fictional-stock.json'))
    assert.equal(data.withheld, 1)
  }
  assert.equal(next.store.get('SELECT file_id FROM profile_files').file_id, file)
  assert.match(next.store.get("SELECT report FROM jobs WHERE kind='integrity'").report, /fictional-stock/)
})

test('an older good result or a new check of zero eligible copies cannot verify a withheld library', async t => {
  const { next } = await upgraded(t)
  const state = async () => (await next.owner.get('readiness')).own.find(item => item.check === 'library')
  assert.equal((await state()).state, 'attention')
  const result = await job(next, (await next.owner.post('content/check', {}, 202)).job_id)
  assert.equal(result.report.files, 0)
  assert.equal((await state()).why, 'unverified_copies')
  next.store.set('integrity', { at: next.now(), files: 1, bad: 1 })
  assert.equal((await state()).state, 'bad')
})

test('equal receipt counts cannot hide a mismatched origin, path, digest or size from readiness', async t => {
  const { next, file } = await upgraded(t)
  const state = async () => (await next.owner.get('readiness')).own.find(item => item.check === 'library')
  const { run, get } = next.store
  const restore = () => run('INSERT OR REPLACE INTO file_provenance(file_id,origin,path,sha256,bytes) SELECT id,origin,path,sha256,bytes FROM files WHERE id=?', file)
  restore()
  assert.equal((await state()).state, 'good')
  for (const [field, value] of [['origin', randomUUID()], ['path', 'other.txt'], ['sha256', '1'.repeat(64)], ['bytes', 2]]) {
    run(`UPDATE file_provenance SET ${field}=? WHERE file_id=?`, value, file)
    assert.equal(get('SELECT count(*) n FROM files').n, get('SELECT count(*) n FROM file_provenance').n)
    assert.equal((await next.owner.get('content')).withheld, 1)
    const check = await state()
    assert.equal(check.state, 'attention', field)
    assert.equal(check.why, 'unverified_copies')
    restore()
  }
})

test('checking an empty library provides no verified copy', async t => {
  const c = await command(t)
  const result = await job(c, (await c.owner.post('content/check', {}, 202)).job_id)
  assert.equal(result.report.files, 0)
  const check = (await c.owner.get('readiness')).own.find(item => item.check === 'library')
  assert.equal(check.state, 'unknown')
})
