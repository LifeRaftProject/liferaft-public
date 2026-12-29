import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fields } from '../src/check.mjs'
import { openStore } from '../src/store.mjs'
import { fleet } from '../src/fleet.mjs'
import { library } from '../src/content.mjs'
import { routes } from '../src/routes.mjs'

function fixture(t) {
  let time = 1800000000000
  const now = () => time
  const store = openStore(':memory:', now)
  t.after(() => store.db.close())
  const devices = fleet(store, now, {})
  const dirs = { import: 'fixture' }
  const lib = library(store, now, dirs, devices)
  const table = routes({ store, fleet: devices, now, dirs, lib })
  const admin = { name: 'Fixture', role: 'admin', all: true }
  const call = (path, body = {}) => {
    const route = table.get(path)
    return route.handler(route.shape ? fields(body, route.shape) : body, admin)
  }
  const report = version => {
    const status = { content_version: version, battery: { percent: null, state: 'external' },
      clock: { quality: 'set', unix: time / 1000 } }
    store.run('INSERT INTO devices(id,name,product,enrolled,seen,next_at,status) VALUES(?,?,?,?,?,?,?)',
      randomUUID(), 'Fixture', 'Pi', time, time, time + 60000, JSON.stringify(status))
  }
  const check = (state, why) => {
    const content = call('get devices').items[0].checks.find(c => c.check === 'content')
    assert.equal(content.state, state)
    assert.equal(content.why, why)
    const summary = call('get readiness')
    assert.equal(summary.by_check.content[state], 1)
    assert.equal(summary.problems.some(p => p.check === 'content'), state !== 'good')
  }
  return { store, lib, call, report, check, advance: ms => { time += ms } }
}

test('withdrawing approval leaves a matching version in device and summary checks', async t => {
  const { store, lib, call, report, check, advance } = fixture(t)
  const id = randomUUID()
  store.run(`INSERT INTO files(id,path,bytes,mtime,sha256,kind,added,public,license)
    VALUES(?,?,?,?,?,?,?,1,?)`, id, randomUUID() + '/guide.txt', 7, 1, 'a'.repeat(64), 'document', 1, 'Fixture license')
  const profile = { name: 'Guide', files: [id] }
  const saved = call('profiles/save', profile)
  const offered = await lib.manifest(saved.id)
  assert.equal(offered.files[0].public, true)
  call('content/target', { version: offered.version })
  report(offered.version)
  check('good', 'current')

  advance(1000)
  call('content/details', { id, public: false, may_share: false, license: 'Fixture license', lang: '', expires: null })
  const current = await lib.manifest(saved.id)
  assert.equal(current.files[0].public, false)
  assert.equal(current.version, offered.version)
  assert.equal(lib.files(true).length, 0)
  check('good', 'current')

  // Even a new collection version leaves the separately configured target unchanged.
  call('profiles/save', { ...profile, id: saved.id })
  const revised = await lib.manifest(saved.id)
  assert.notEqual(revised.version, offered.version)
  check('good', 'current')
  call('content/target', { version: revised.version })
  check('attention', 'older')
  assert.equal(store.all('SELECT id FROM actions').length, 0)
})

test('version comparison has no ordering and a missed report loses its match', t => {
  const { call, report, check, advance } = fixture(t)
  report('Guide 2')
  check('unknown', 'no_target')
  call('content/target', { version: 'Guide 1' })
  check('attention', 'older')
  call('content/target', { version: 'Guide 2' })
  check('good', 'current')
  advance(3600000)
  check('unknown', 'out_of_date')
})
