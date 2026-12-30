// Test-only contract. No file importer, export permission, transport or Hub route.
// Context and approvals below represent independent trusted state, never file fields.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { may, RECENT } from '../src/accounts.mjs'
import { openStore } from '../src/store.mjs'

const day = 86400000, limit = 32768, now = 1800000000000
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const encode = value => Buffer.from(JSON.stringify(value))
const check = ok => { if (!ok) throw Error('hold') }
const validTime = n => Number.isSafeInteger(n) && n > 0
const opaque = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
const schema = 'private-supplies-review/1'
function age(at, clock) {
  if (!validTime(at) || !validTime(clock) || at > clock) return 'unknown'
  return clock - at > 7 * day ? 'old' : 'dated'
}

// No free-form names, places, external IDs, notes, people or file paths.
// Keep distinct lines even for the same kind. These are never Hub item IDs.
function line(kind, unit, amount) {
  check(['water', 'food', 'medicine', 'gear', 'other'].includes(kind))
  check(['L', 'kg', 'count', 'packs'].includes(unit))
  check(Number.isFinite(amount) && amount >= 0 && amount <= 1000000)
  return { kind, unit, amount }
}
function pack({ recipient, revision, source, observed, rows }) {
  check(opaque(recipient) && opaque(revision) && ['manual', 'ferret'].includes(source))
  check(validTime(observed) && Array.isArray(rows) && rows.length > 0 && rows.length <= 256)
  const bytes = encode({ schema, recipient, revision, source, observed,
    rows: rows.map(r => line(r.kind, r.unit, r.amount)) })
  check(bytes.length <= limit)
  return bytes
}

function propose(db, ctx) {
  const { session, source, revision, recipient, selection, observed, clock } = ctx
  check(session.role === 'admin' && may(session, 'inventory.view') && may(session, 'integrations.manage'))
  // An admin role by itself does not establish the owner's identity.
  check(ctx.ownerVerified === true && ctx.csrfVerified === true && ctx.recipientEnrolled === true)
  check(validTime(session.auth) && clock >= session.auth && clock - session.auth < RECENT)
  check(ctx.currentSource === source && (source === 'manual' || source === 'ferret'))
  check(age(observed, clock) === 'dated' && ctx.currentRevision === revision)
  check(Array.isArray(selection) && selection.length > 0 && selection.length <= 256)
  check(new Set(selection).size === selection.length)
  // A future importer needs durable exact current membership. The existing
  // global snapshot time and item.external alone cannot establish membership.
  const rows = selection.map(id => {
    const item = db.get('SELECT * FROM items WHERE id=?', id)
    check(item && item.conflict === null && ctx.confirmed.get(id) === hash(encode([source, revision, observed, item])))
    if (source === 'ferret') {
      check(item.external !== null && item.external_quantity === item.quantity)
      check(ctx.imported.get(item.external) === hash(encode([source, revision, observed, item])))
    } else check(item.external === null)
    return line(item.category, item.unit, item.quantity)
  })
  return pack({ recipient, revision, source, observed, rows })
}

// Independent private, single-use approval. Neither the file hash nor a
// recipient label provides authentication or confidentiality by itself.
function review(bytes, grant, hub) {
  check(hub.ownerVerified === true && hub.privateChannel === true && hub.accepted === true)
  check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= limit)
  check(grant.active === true && hash(bytes) === grant.digest && grant.recipient === hub.identity)
  check(validTime(grant.at) && validTime(hub.clock) && grant.at <= hub.clock && hub.clock - grant.at < RECENT)
  const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  check(bytes.equals(pack(data)) && data.recipient === hub.identity && data.revision === grant.currentRevision)
  check(age(data.observed, hub.clock) === 'dated')
  check(hub.localEmpty === true || hub.conflictDecision === 'separate-review')
  grant.active = false
  return { status: 'private-review-only', observed: data.observed, rows: data.rows }
}

function approve(db, ctx, reviewed, selectedRecipient, confirmed) {
  check(confirmed === true && selectedRecipient === ctx.recipient && reviewed.equals(propose(db, ctx)))
  return { active: true, digest: hash(reviewed), recipient: selectedRecipient, currentRevision: ctx.currentRevision, at: ctx.clock }
}

function fixture(t) {
  const db = openStore(':memory:', () => now)
  t.after(() => db.db.close())
  for (const [id, external] of [['a', 'private-source'], ['b', null]]) {
    db.run('INSERT INTO items(id,name,category,quantity,unit,changed,external,external_quantity,notes,location) VALUES(?,?,?,?,?,?,?,?,?,?)',
      id, 'private-name', 'water', 0.004, 'L', now, external, external ? 0.004 : null, 'private-note', 'private-place')
  }
  const revision = 'a'.repeat(64), recipient = 'b'.repeat(64), observed = now - day
  const ctx = { session: { role: 'admin', auth: now }, clock: now, ownerVerified: true, csrfVerified: true,
    source: 'ferret', currentSource: 'ferret', revision, currentRevision: revision, recipient, recipientEnrolled: true,
    observed, selection: ['a'], imported: new Map(), confirmed: new Map() }
  for (const item of db.all('SELECT * FROM items')) {
    const source = item.external ? 'ferret' : 'manual'
    const digest = hash(encode([source, revision, observed, item]))
    ctx.confirmed.set(item.id, digest)
    if (item.external) ctx.imported.set(item.external, digest)
  }
  const bytes = propose(db, ctx)
  const hub = { identity: recipient, clock: now, ownerVerified: true, privateChannel: true, accepted: true, localEmpty: true }
  const grant = approve(db, ctx, bytes, recipient, true)
  return { db, ctx, bytes, hub, grant }
}

test('only explicitly selected sanitized rows reach a separate private review', t => {
  const { db, ctx, bytes, hub, grant } = fixture(t)
  assert.throws(() => approve(db, ctx, bytes, ctx.recipient, false))
  assert.throws(() => approve(db, ctx, bytes, 'c'.repeat(64), true))
  assert.throws(() => approve(db, ctx, Buffer.from('changed'), ctx.recipient, true))
  assert.doesNotMatch(bytes.toString(), /private-(name|source|note|place)/)
  assert.deepEqual(review(bytes, grant, hub).rows, [line('water', 'L', 0.004)])
  assert.throws(() => review(bytes, grant, hub))
  assert.equal(JSON.parse(propose(db, { ...ctx, source: 'manual', currentSource: 'manual', selection: ['b'] })).source, 'manual')
})

test('current owner, source membership, revision and explicit conflict resolution required', t => {
  const { db, ctx } = fixture(t)
  for (const role of ['household', 'operator', 'support'])
    assert.throws(() => propose(db, { ...ctx, session: { role, auth: now } }))
  for (const change of [{ ownerVerified: false }, { csrfVerified: false }, { recipientEnrolled: false },
    { source: 'off' }, { source: 'manual' }, { selection: ['a', 'b'] }, { selection: ['a', 'a'] },
    { session: { role: 'admin', auth: now - RECENT } }, { currentRevision: 'c'.repeat(64) },
    { imported: new Map() }, { confirmed: new Map() }, { clock: null }, { clock: now - day * 2 }])
    assert.throws(() => propose(db, { ...ctx, ...change }))
  db.run("UPDATE items SET conflict=1 WHERE id='a'")
  assert.throws(() => propose(db, ctx))
  db.run("UPDATE items SET conflict=NULL,quantity=0 WHERE id='a'")
  assert.throws(() => propose(db, ctx))
})

test('recipient, expiry, local conflicts and replay fail closed without replacing inventory', t => {
  const { bytes, grant, hub } = fixture(t)
  for (const change of [{ identity: 'c'.repeat(64) }, { clock: now + RECENT }, { clock: null },
    { privateChannel: false }, { ownerVerified: false }, { accepted: false }, { localEmpty: false }])
    assert.throws(() => review(bytes, grant, { ...hub, ...change }))
  assert.throws(() => review(bytes, { ...grant, currentRevision: 'c'.repeat(64) }, hub))
  assert.throws(() => review(bytes, { ...grant, active: false }, hub))
  assert.throws(() => review(Buffer.concat([bytes, Buffer.from(' ')]), grant, hub))
  const saved = review(bytes, grant, { ...hub, localEmpty: false, conflictDecision: 'separate-review' })
  assert.equal(saved.status, 'private-review-only')
  assert.equal(age(saved.observed, null), 'unknown')
  assert.equal(age(saved.observed, now + day * 8), 'old')
  assert.equal(age(saved.observed, now - day * 2), 'unknown')
})

test('bounded canonical file rejects extra fields, duplicate keys, invalid bytes and unsupported units', t => {
  const { bytes, grant, hub } = fixture(t), data = JSON.parse(bytes)
  for (const bad of [Buffer.alloc(limit + 1), Buffer.from([255]), encode({ ...data, guest: true }),
    Buffer.from('{"schema":"unexpected",' + bytes.toString().slice(1)), encode({ ...data, rows: [] }),
    encode({ ...data, rows: Array(257).fill(data.rows[0]) }), ...[{ amount: -1 }, { amount: 1000001 },
      { unit: 'private-note' }, { kind: 'private-place' }, { name: 'private-name' }].map(change =>
      encode({ ...data, rows: [{ ...data.rows[0], ...change }] }))])
    assert.throws(() => review(bad, { ...grant, digest: hash(bad) }, hub))
})
