// Acceptance contract only. No production table, handler, session, enrollment or transfer.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore, sha } from '../src/store.mjs'
import { may, RECENT } from '../src/accounts.mjs'
import { integrations } from '../src/system.mjs'
import { fleet } from '../src/fleet.mjs'

const hold = ok => { if (!ok) throw Error('hold') }
const hash = value => sha(JSON.stringify(value))
const stamp = Date.parse('2026-12-28T00:00:00Z')
const file = { exported_at: stamp, items: [
  { id: 'fixture-source', name: 'Fixture water', unit: 'L', category: 'water', quantity: 0.004 },
  { id: 'other-source', name: 'Other water', unit: 'L', category: 'water', quantity: 5 }
] }

// These are hypothetical positive attestations from a trusted host. They are
// absent today. The caller cannot assert owner identity in a request body.
function candidate(host, selection) {
  const { db, access, session: s, clock, links, devices } = host
  hold(access && access.ownerId === s.user && access.ordinaryLogin === true && access.currentSession === true)
  hold(access.originVerified === true && access.csrfVerified === true && access.secure === true)
  hold(Number.isSafeInteger(clock) && Number.isSafeInteger(s.auth) && clock >= s.auth && clock - s.auth < RECENT)
  hold(s.role === 'admin' && !s.must_change && may(s, 'devices.manage') && may(s, 'integrations.manage'))
  hold(db.get("SELECT 1 FROM users WHERE id=? AND role='admin' AND disabled IS NULL AND must_change=0", s.user))
  hold(Number.isSafeInteger(access.epoch) && access.epoch > 0 && access.continuity === true)
  const d = devices.mine(s, selection.device)
  hold(d.product === 'Pi' && d.revoked === null && d.fingerprint === selection.fingerprint)
  hold(/^[a-f0-9]{64}$/.test(d.fingerprint) && Number.isSafeInteger(d.enrolled) && d.enrolled <= clock)
  const ids = selection.ids
  hold(Array.isArray(ids) && ids.length > 0 && ids.length <= 256 && new Set(ids).size === ids.length)
  const rows = ids.map(id => {
    hold(links.matchesImportedSupply(id))
    const row = db.get('SELECT category AS kind, quantity AS amount, unit FROM items WHERE id=?', id)
    hold(['water', 'food', 'medicine', 'gear', 'other'].includes(row.kind))
    hold(['L', 'kg', 'count', 'packs'].includes(row.unit) && row.amount >= 0 && row.amount <= 1000000)
    return row
  })
  const { revision, membership, provider_at } = db.setting('ferret_snapshot')
  const projection = { schema: 'private-supplies-review/1', recipient: d.fingerprint,
    revision: hash(['ferret', revision, membership]), source: 'ferret', observed: provider_at, rows }
  hold(Buffer.byteLength(JSON.stringify(projection)) <= 32768)
  // Keep identity and review context out of the projected document.
  hold(typeof access.reviewNonce === 'string' && access.reviewNonce.length > 0)
  const binding = hash([access.reviewNonce, s.user, s.ref, access.epoch, d.id, d.enrolled, ids, projection])
  return { binding, projection }
}

// Atomic claim is local only. Never return a payload, even on success.
function decide(host, selection, receipt, step) {
  return host.db.tx(() => {
    const { clock, db } = host
    const { binding } = candidate(host, selection)
    hold(receipt.id === host.access.reviewNonce && receipt.reviewed === binding && receipt.explicit === true)
    const key = [receipt.id, selection.device, selection.fingerprint, binding]
    if (step === 'approve') {
      const until = Math.min(clock + 300000, host.session.auth + RECENT)
      hold(db.run('INSERT OR IGNORE INTO fixture_receipts VALUES(?,?,?,?,?,?,NULL)', ...key, clock, until).changes === 1)
      return 'approved-once'
    }
    hold(step === 'consume')
    hold(db.run('UPDATE fixture_receipts SET spent=? WHERE id=? AND device=? AND fingerprint=? AND binding=? AND issued<=? AND until>? AND spent IS NULL',
      clock, ...key, clock, clock).changes === 1)
    return 'spent-locally'
  })
}

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'supply-approval-'))
  mkdirSync(join(dir, 'ferret'))
  writeFileSync(join(dir, 'ferret', 'inventory.json'), JSON.stringify(file))
  const host = { clock: stamp, session: { user: 'fixture-a', ref: 'session-a', auth: stamp, role: 'admin', all: true } }
  host.replaceFile = data => writeFileSync(join(dir, 'ferret', 'inventory.json'), JSON.stringify(data))
  const now = () => host.clock
  const open = () => {
    host.db?.db.close()
    host.db = openStore(join(dir, 'fixture.sqlite'), now)
    host.devices = fleet(host.db, now, {})
    host.links = integrations(host.db, now, {}, { import: dir }, assert.fail,
      () => ({ session: host.session, ownerId: host.access?.ownerId }))
  }
  open()
  t.after(() => { host.db.db.close(); rmSync(dir, { recursive: true, force: true }) })
  const db = host.db
  db.db.exec(`CREATE TABLE fixture_receipts(
    id TEXT PRIMARY KEY NOT NULL, device TEXT NOT NULL, fingerprint TEXT NOT NULL,
    binding TEXT NOT NULL, issued INTEGER NOT NULL, until INTEGER NOT NULL CHECK(until>issued), spent INTEGER
  ) STRICT`)
  // Nonfunctional fixture rows. No real owner, device keys or login.
  for (const suffix of ['a', 'b']) {
    db.run("INSERT INTO users(id,name,role,salt,digest,created) VALUES(?,?,'admin','',X'',?)", 'fixture-' + suffix, 'Fixture ' + suffix, stamp)
    db.run("INSERT INTO devices(id,name,product,fingerprint,enrolled) VALUES(?,?,'Pi',?,?)", suffix, 'Fixture Hub', sha(suffix), stamp)
  }
  host.importReviewed = async revision => {
    const { review } = await host.links.read('ferret', revision, host.session)
    return host.links.importItems(revision, host.session, review)
  }
  const { revision } = host.links.save('ferret', true, { revision: 'legacy', source: 'ferret', categories: ['water'] })
  await host.importReviewed(revision)
  const ids = db.all('SELECT id FROM items ORDER BY quantity').map(i => i.id)
  const selection = { device: 'a', fingerprint: sha('a'), ids: [ids[0]] }
  const hypothetical = () => {
    host.access = { ownerId: 'fixture-a', ordinaryLogin: true, currentSession: true, originVerified: true,
      csrfVerified: true, secure: true, epoch: 1, continuity: true, reviewNonce: 'fixture-nonce' }
  }
  const review = () => ({ id: host.access.reviewNonce, reviewed: candidate(host, selection).binding, explicit: true })
  return { host, selection, hypothetical, review, open, ids }
}

test('no owner binding by default, no implicit admin, weaker role or recovered session approval', async t => {
  const { host, selection, hypothetical } = await fixture(t)
  const check = () => candidate(host, selection)
  assert.throws(check, /hold/)
  for (const override of [{ ownerId: 'fixture-b' }, { epoch: null }, { ordinaryLogin: false },
    { currentSession: false }, { originVerified: false }, { csrfVerified: false }, { secure: false }, { continuity: false }]) {
    hypothetical()
    Object.assign(host.access, override)
    assert.throws(check, /hold/)
  }
  hypothetical()
  for (const role of ['household', 'operator', 'support', 'guest']) {
    host.session.role = role
    assert.throws(check, /hold/)
  }
  host.session.role = 'admin'
  host.clock += RECENT
  assert.throws(check, /hold/)
})

test('review selects exact private rows, no rebinding to another enrolled Hub or silent approval', async t => {
  const { host, selection, hypothetical, review, ids } = await fixture(t)
  hypothetical()
  const receipt = review(), { projection } = candidate(host, selection)
  assert.equal(projection.rows.length, 1)
  assert.deepEqual(Object.keys(projection.rows[0]), ['kind', 'amount', 'unit'])
  assert.doesNotMatch(JSON.stringify(projection), /Fixture|fixture-source|session-a/)
  assert.throws(() => decide(host, selection, { ...receipt, explicit: false }, 'approve'))
  assert.throws(() => decide(host, selection, { ...receipt, id: 'other-nonce' }, 'approve'))
  assert.throws(() => decide(host, { ...selection, ids }, receipt, 'approve'))
  assert.equal(decide(host, selection, receipt, 'approve'), 'approved-once')
  for (const change of [{ device: 'b', fingerprint: sha('b') }, { fingerprint: sha('b') },
    { ids: [] }, { ids: [ids[0], ids[0]] }, { ids: [ids[1]] }])
    assert.throws(() => decide(host, { ...selection, ...change }, receipt, 'consume'))
  host.db.run("UPDATE devices SET revoked=? WHERE id='a'", stamp)
  assert.throws(() => decide(host, selection, receipt, 'consume'))
})

test('spent receipt cannot be consumed or reapproved after reopening the same database', async t => {
  const { host, selection, hypothetical, review, open } = await fixture(t)
  hypothetical()
  const receipt = review()
  decide(host, selection, receipt, 'approve')
  assert.equal(decide(host, selection, receipt, 'consume'), 'spent-locally')
  open()
  for (const step of ['consume', 'approve']) assert.throws(() => decide(host, selection, receipt, step))
  assert.equal(host.db.get('SELECT count(*) AS n FROM fixture_receipts WHERE spent IS NOT NULL').n, 1)
})

test('current role, owner epoch, session, recipient enrollment and exact review expire independently', async t => {
  const { host, selection, hypothetical, review } = await fixture(t)
  hypothetical()
  const receipt = review()
  decide(host, selection, receipt, 'approve')
  const use = () => decide(host, selection, receipt, 'consume')
  host.db.run("UPDATE users SET role='operator' WHERE id='fixture-a'")
  assert.throws(use)
  host.db.run("UPDATE users SET role='admin' WHERE id='fixture-a'")
  host.access.epoch++
  assert.throws(use)
  // Independent negative cases against the original fixture. No real epoch rollback.
  hypothetical()
  host.session.ref = 'new-session'
  assert.throws(use)
  host.session.ref = 'session-a'
  host.db.run("UPDATE devices SET enrolled=enrolled-1 WHERE id='a'")
  assert.throws(use)
  host.db.run("UPDATE devices SET enrolled=enrolled+1 WHERE id='a'")
  host.clock += 300000
  assert.throws(use)
  assert.equal(host.db.get('SELECT spent FROM fixture_receipts').spent, null)
})

test('local edits or source revision change invalidate even a previously reviewed quantity', async t => {
  const { host, selection, hypothetical, review } = await fixture(t)
  hypothetical()
  const receipt = review()
  decide(host, selection, receipt, 'approve')
  host.db.run('UPDATE items SET quantity=9 WHERE id=?', selection.ids[0])
  assert.throws(() => decide(host, selection, receipt, 'consume'))
  const old = host.links.supplies()
  const next = host.links.save('ferret', true, { ...old, categories: ['water'] })
  host.db.run('UPDATE items SET quantity=external_quantity WHERE id=?', selection.ids[0])
  await host.importReviewed(next.revision)
  assert.throws(() => decide(host, selection, receipt, 'consume'))
})

test('same label across sources cannot revive an approval, and only a reviewed zero displays zero', async t => {
  const { host, selection, hypothetical, review } = await fixture(t)
  hypothetical()
  const receipt = review()
  decide(host, selection, receipt, 'approve')
  const db = host.db, manual = 'manual-row'
  db.run("INSERT INTO items(id,name,category,quantity,unit,changed) VALUES(?,'Fixture water','water',7,'L',?)", manual, stamp)
  const switchTo = source => host.links.save('ferret', source === 'ferret', {
    source, revision: host.links.supplies().revision, categories: source === 'ferret' ? ['water'] : []
  })
  const useOld = () => decide(host, selection, receipt, 'consume')
  const manualSelection = { ...selection, ids: [manual] }
  for (const source of ['manual', 'off']) {
    switchTo(source)
    assert.throws(useOld)
    assert.throws(() => candidate(host, manualSelection))
  }
  const { revision } = switchTo('ferret')
  assert.throws(useOld)
  await host.importReviewed(revision)
  assert.throws(useOld)
  assert.throws(() => candidate(host, manualSelection))
  assert.notEqual(review().reviewed, receipt.reviewed)
  switchTo('manual')
  assert.throws(useOld)
  assert.equal(db.get('SELECT quantity FROM items WHERE id=?', manual).quantity, 7)
  assert.equal(db.get('SELECT quantity FROM items WHERE id=?', selection.ids[0]).quantity, 0.004)
  assert.equal(db.get('SELECT spent FROM fixture_receipts').spent, null)

  // A different export and a new private review, never a guest listing.
  host.clock += 1
  const next = switchTo('ferret')
  host.replaceFile({ exported_at: host.clock, items: [{ ...file.items[0], quantity: 0 }] })
  await host.importReviewed(next.revision)
  assert.throws(useOld)
  host.access.reviewNonce = 'second-fixture-nonce'
  const fresh = review()
  decide(host, selection, fresh, 'approve')
  const localReview = () => {
    try {
      const current = candidate(host, selection)
      const approved = db.get('SELECT 1 FROM fixture_receipts WHERE id=? AND binding=? AND issued<=? AND until>? AND spent IS NULL',
        fresh.id, current.binding, host.clock, host.clock)
      return approved ? current.projection.rows : null
    } catch { return null }
  }
  assert.equal(localReview()[0].amount, 0)
  const known = host.clock
  host.clock = null
  assert.equal(localReview(), null)
  host.clock = known
  switchTo('off')
  assert.equal(localReview(), null)
  assert.equal(db.get('SELECT quantity FROM items WHERE id=?', manual).quantity, 7)
  assert.equal(db.get('SELECT quantity FROM items WHERE id=?', selection.ids[0]).quantity, 0)
})

test('fresh owner authentication cannot turn a stale observation into stock', async t => {
  const { host, selection, hypothetical } = await fixture(t)
  hypothetical()
  host.clock += 7 * 86400000 + 1
  host.session.auth = host.clock
  assert.throws(() => candidate(host, selection), /hold/)
  assert.equal(host.db.get('SELECT quantity FROM items WHERE id=?', selection.ids[0]).quantity, 0.004)
  assert.equal(host.db.get('SELECT count(*) AS n FROM fixture_receipts').n, 0)
})
