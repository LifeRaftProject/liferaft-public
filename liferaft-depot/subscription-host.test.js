'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { ownerHost } = require('./subscription-host');

const now = Date.UTC(2026, 5, 2);
const hour = 3600000;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const policy = { enabled: true, onlineAllowed: true, paused: false, cadenceMs: hour,
  maxBytes: 2000000, reserveBytes: 200, timeoutMs: 30000, license: 'ODbL-1.0', termsHash: hash('terms') };
const selection = { provider: 'pmtiles', edition: 'example', language: 'es', region: 'example-area',
  directory: 'https://example.invalid/maps/' };
const data = revision => Buffer.from('fictional bytes ' + revision);
function item(revision, at) {
  return { ...selection, revision, version: String(revision), source: selection.directory + 'example.pmtiles',
    download_bytes: data(revision).length, media_hash: hash(data(revision)), indexBytes: 100,
    privateCopy: true, license: policy.license, termsHash: policy.termsHash,
    observedAt: at, expiresAt: at + 2 * hour };
}

// Test-only transport. Two local directories simulate distinct trust domains.
// SQLite transactions survive a process exit but provide no rollback protection.
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-fixture-'));
  const root = path.join(dir, 'state');
  fs.mkdirSync(root, { mode: 0o700 });
  const dbFile = path.join(dir, 'ledger.sqlite');
  const db = new DatabaseSync(dbFile);
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  db.exec('CREATE TABLE pins(id TEXT PRIMARY KEY, value BLOB NOT NULL)');
  const receipts = {
    read(id, max) {
      const row = db.prepare('SELECT value FROM pins WHERE id=?').get(id);
      if (!row) return null;
      assert.ok(row.value.length <= max);
      return Buffer.from(row.value);
    },
    compareExchange(id, old, next) {
      assert.ok(next.length <= 512);
      assert.doesNotMatch(next.toString(), /https|example-area|fictional bytes|terms|grant/);
      return (old === null ?
        db.prepare('INSERT OR IGNORE INTO pins VALUES(?,?)').run(id, next) :
        db.prepare('UPDATE pins SET value=? WHERE id=? AND value=?').run(next, id, old)).changes === 1;
    }
  };
  const owner = {};
  const settings = { root, receipts, selection, clock: () => now, online: () => true,
    authorize: grant => grant === owner, availableBytes: () => 4000000,
    verifyLocal: entry => hash(data(entry.revision)) === entry.media_hash,
    readStage: entry => data(entry.revision),
    inspectStage: entry => ({ indexedDigest: entry.media_hash, readbackDigest: hash(data(entry.revision)),
      currentTermsHash: policy.termsHash, privateCopy: true, license: policy.license }) };
  return { settings, dbFile, root, owner, receipts, host: overrides => ownerHost({ ...settings, ...overrides }) };
}

test('only a live owner can review, reserve, recover or confirm an operation', async t => {
  const { host, owner, root, receipts } = fixture(t);
  const h = host();
  assert.throws(() => h.restore({}), /owner-required/);
  assert.throws(() => h.recover({}), /owner-required/);
  await assert.rejects(h.checkpoint({}, policy, item(1, now)), /owner-required/);
  const revoked = host({ authorize: (grant, scope) => grant === owner && !scope.pending });
  await assert.rejects(revoked.checkpoint(owner, policy, item(1, now)), /owner-required/);
  assert.equal(receipts.read(h.id, 512), null);
  assert.deepEqual(fs.readdirSync(root), []);
});

test('private receipt is durable, disabled on reopen and rejects slot rollback', async t => {
  const { host, owner, root } = fixture(t);
  const result = await host().checkpoint(owner, policy, item(1, now));
  assert.equal(result.outcome, 'current');
  assert.equal(result.active || result.guestPublish, false);
  const reopened = host().restore(owner);
  assert.equal(reopened.history.current.revision, 1);
  assert.equal(reopened.active, false);
  assert.throws(() => host({ verifyLocal: () => false }).restore(owner), /local-readback/);
  const old = fs.readFileSync(path.join(root, 'snapshot-1'));
  await host({ clock: () => now + hour }).checkpoint(owner, policy, item(2, now + hour));
  fs.writeFileSync(path.join(root, 'snapshot-0'), old);
  assert.throws(() => host().restore(owner), /untrusted-state/);
});

test('bounded receipt parsing and lost compare-and-swap reject changes before slot write', async t => {
  const { host, root, owner, receipts } = fixture(t);
  for (const bytes of [Buffer.alloc(513), Buffer.from('{}'), Buffer.from('oops')]) {
    assert.throws(() => host({ receipts: { read: () => bytes } }).restore(owner), /receipt/);
  }
  const conflict = host({ receipts: { ...receipts, compareExchange: () => false } });
  await assert.rejects(conflict.checkpoint(owner, policy), /receipt-conflict/);
  const lost = host({ receipts: { ...receipts, compareExchange: () => true } });
  await assert.rejects(lost.checkpoint(owner, policy), /receipt-uncertain/);
  assert.deepEqual(fs.readdirSync(root), []);
});

test('abort, late expiry, free-space loss and excess stage size prevent reservation', async t => {
  const { host, owner, root } = fixture(t);
  const controller = new AbortController();
  const aborted = host({ readStage() { controller.abort(); return data(1); } });
  await assert.rejects(aborted.checkpoint(owner, policy, item(1, now), controller.signal), /cancelled/);
  let time = now;
  const late = host({ clock: () => time, readStage() { time += policy.timeoutMs; return data(1); } });
  await assert.rejects(late.checkpoint(owner, policy, item(1, now)), /timeout/);
  let room = 4000000;
  const low = host({ availableBytes: () => room, readStage() { room = 200; return data(1); } });
  await assert.rejects(low.checkpoint(owner, policy, item(1, now)), /space/);
  await assert.rejects(host().checkpoint(owner, policy, { ...item(1, now), download_bytes: 1048577 }), /local-limit/);
  assert.deepEqual(fs.readdirSync(root), []);
});

test('failed staged bytes preserve prior reference and enforce the recorded retry floor', async t => {
  const { host, owner } = fixture(t);
  await host().checkpoint(owner, policy, item(1, now));
  const due = now + hour;
  const failed = await host({ clock: () => due, readStage: () => data(3) })
    .checkpoint(owner, policy, item(2, due));
  assert.equal(failed.outcome, 'verification-failed');
  assert.equal(failed.nextCheckAt, due + 300000);
  assert.equal(host().restore(owner).history.current.revision, 1);
  await assert.rejects(host({ clock: () => due + 1 }).checkpoint(owner, policy, item(2, due)), /not-due/);
  const ok = await host({ clock: () => failed.nextCheckAt }).checkpoint(owner, policy, item(2, due));
  assert.equal(ok.outcome, 'current');
  assert.equal(host().restore(owner).history.current.revision, 2);
});

test('offline or paused policy persists without reading staged content', async t => {
  const { host, owner } = fixture(t);
  let reads = 0;
  const h = host({ online: () => false, readStage() { reads++; } });
  assert.equal((await h.checkpoint(owner, policy, item(1, now))).outcome, 'offline');
  assert.equal((await h.checkpoint(owner, { ...policy, paused: true })).outcome, 'paused');
  assert.equal(reads, 0);
});

test('post-write authority loss requires new owner review, no silent retry', async t => {
  const { host, owner } = fixture(t);
  const h = host({ authorize: (grant, scope) => grant === owner && !scope.history });
  await assert.rejects(h.checkpoint(owner, policy, item(1, now)), /owner-required/);
  assert.throws(() => host().restore(owner), /reconciliation/);
  await assert.rejects(host().checkpoint(owner, policy), /reconciliation/);
  assert.throws(() => host({ verifyLocal: () => false }).recover(owner), /readback/);
  const recovered = host().recover(owner);
  assert.equal(recovered.active, false);
  assert.equal(host().restore(owner).history.current.revision, 1);
  assert.throws(() => host().recover(owner), /no-pending/);
});

test('interruption between reservation and save never promotes absent bytes', async t => {
  const { host, owner, receipts, root } = fixture(t);
  const stop = host({ receipts: { ...receipts, compareExchange(...args) {
    receipts.compareExchange(...args);
    throw Error('interrupted');
  } } });
  await assert.rejects(stop.checkpoint(owner, policy), /interrupted/);
  assert.deepEqual(fs.readdirSync(root), []);
  assert.throws(() => host().recover(owner), /untrusted-state/);
  assert.throws(() => host().restore(owner), /reconciliation/);
});

for (const point of ['before', 'after']) {
  test('real process exit ' + point + ' final receipt exchange, then independent restart', async t => {
    const { host, owner, root, dbFile } = fixture(t);
    const first = await host().checkpoint(owner, policy);
    const script = `
      const { ownerHost } = require('./subscription-host');
      const { DatabaseSync } = require('node:sqlite');
      const { root, dbFile, selection, policy, now, point } =
        JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
      const db = new DatabaseSync(dbFile);
      const owner = {};
      let count = 0;
      const h = ownerHost({ root, selection, authorize: grant => grant === owner,
        clock: () => now + 1, receipts: {
          read: id => Buffer.from(db.prepare('SELECT value FROM pins WHERE id=?').get(id).value),
          compareExchange(id, old, next) {
            count++;
            if (count === 2 && point === 'before') process.exit(77);
            const result = db.prepare('UPDATE pins SET value=? WHERE id=? AND value=?').run(next, id, old);
            if (result.changes !== 1) process.exit(62);
            if (count === 2 && point === 'after') process.exit(77);
            return true;
          }
        } });
      h.checkpoint(owner, { ...policy, paused: true }).catch(() => process.exit(63));
    `;
    const child = spawnSync(process.execPath, ['-e', script], { cwd: __dirname,
      input: JSON.stringify({ root, dbFile, selection, policy, now, point }), encoding: 'utf8' });
    assert.equal(child.status, 77, child.stderr);
    assert.equal(hash(fs.readFileSync(path.join(root, 'snapshot-1'))), first.confirmed.sha256);
    if (point === 'before') {
      assert.throws(() => host().restore(owner), /reconciliation/);
      assert.equal(host().recover(owner).confirmed.revision, 2);
    } else assert.throws(() => host().recover(owner), /no-pending/);
    const restored = host().restore(owner);
    assert.equal(restored.confirmed.revision, 2);
    assert.equal(restored.history.policy.paused, true);
    assert.equal(restored.active || restored.guestPublish, false);
  });
}
