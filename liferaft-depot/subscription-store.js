'use strict';

// One dedicated, trusted local POSIX directory per resource. Only cooperating
// writers. The host anchors receipts outside the rollback domain of this store.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { subscription } = require('./subscription-plan');
const { O_RDONLY, O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
const schema = 'liferaft.private-subscription-store/1';
const limit = 8192;
const encode = value => Buffer.from(JSON.stringify(value) + '\n');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const whole = n => Number.isSafeInteger(n) && n >= 0;
const digest = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const freeze = Object.freeze;

function check(ok, message = 'invalid-state') {
  if (!ok) throw Error(message);
}

function privateNode(stat, directory) {
  check(stat.uid === process.geteuid() && (stat.mode & 0o7777) === (directory ? 0o700 : 0o600) &&
    (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1 && stat.size <= limit), 'unsafe-store');
}

function locked(root, operation) {
  check(O_NOFOLLOW && O_DIRECTORY && O_NONBLOCK && path.isAbsolute(root) &&
    fs.realpathSync(root) === root, 'unsafe-store');
  privateNode(fs.lstatSync(root), true);
  const lock = path.join(root, 'writer.lock');
  try { fs.mkdirSync(lock, { mode: 0o700 }); }
  catch (e) { throw Error(e.code === 'EEXIST' ? 'busy' : 'lock-failed'); }
  let dir;
  try {
    dir = fs.openSync(root, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    privateNode(fs.fstatSync(dir), true);
    return operation(dir);
  } finally {
    try { if (dir !== undefined) fs.closeSync(dir); }
    finally { fs.rmdirSync(lock); }
  }
}

function read(file) {
  let stat;
  try { stat = fs.lstatSync(file); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  privateNode(stat, false);
  const fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const actual = fs.fstatSync(fd);
    privateNode(actual, false);
    check(actual.dev === stat.dev && actual.ino === stat.ino, 'unsafe-store');
    const data = Buffer.alloc(actual.size);
    let offset = 0;
    while (offset < data.length) {
      const n = fs.readSync(fd, data, offset, data.length - offset, offset);
      check(n > 0);
      offset += n;
    }
    check(data.length && fs.fstatSync(fd).size === data.length);
    return data;
  } finally { fs.closeSync(fd); }
}

// Encode only normalized planner fields. Do not retain URLs, catalog text,
// language, region, search terms, pending payloads or session authority.
function reference(item) {
  if (item === null) return null;
  const { version, revision, download_bytes, media_hash, indexBytes, license,
    termsHash, observedAt, expiresAt } = item;
  return { version, revision, download_bytes, media_hash, indexBytes, license,
    termsHash, observedAt, expiresAt };
}

function project(snapshot) {
  const { lastTime, policy, current, failures, nextCheckAt } = snapshot;
  return { lastTime, policy, current: reference(current), failures,
    nextCheckAt: snapshot.pending ? null : nextCheckAt };
}

function restore(target, saved) {
  const { lastTime, policy, current, failures, nextCheckAt } = saved;
  check(whole(lastTime) && whole(failures) && failures <= 10 &&
    (nextCheckAt === null || (whole(nextCheckAt) && nextCheckAt >= lastTime)));
  const validator = subscription(target);
  const normalized = policy.maxBytes === 0 ? validator.snapshot().policy :
    validator.configure(policy, lastTime).policy;
  let item = null;
  if (current !== null) {
    const { provider, edition, language, region, directory } = target;
    const name = provider === 'kiwix' ? edition + '_' + current.version + '.zim' :
      provider === 'pmtiles' ? edition + '.pmtiles' : edition;
    item = { ...current, provider, edition, language, region, source: directory + name, privateCopy: true };
    check(current.observedAt <= lastTime);
  }
  const planner = subscription(target, { ...validator.snapshot(), lastTime, current: item });
  const history = freeze({ lastTime, policy: normalized, current: planner.snapshot().current, failures, nextCheckAt });
  check(encode(project(history)).equals(encode(saved)));
  return { planner, history };
}

function receipt(id, pin) {
  if (pin === null) return null;
  check(pin && pin.id === id && whole(pin.revision) && pin.revision > 0 && digest(pin.sha256), 'pin');
  return freeze({ id, revision: pin.revision, sha256: pin.sha256 });
}

function record(id, revision, previous, saved) {
  return encode({ schema, id, revision, previous, active: false, guestPublish: false, saved });
}

function store(root, selection, trustedPin, verifyLocal, recoveryOnly) {
  const target = subscription(selection).snapshot().target;
  const id = hash(encode(target));
  const slot = revision => path.join(root, 'snapshot-' + (revision % 2));
  let pin = receipt(id, trustedPin);
  const file = path.join(root, 'writing.tmp');

  function load() {
    if (!pin) return null;
    const data = read(slot(pin.revision));
    check(data && hash(data) === pin.sha256, 'untrusted-state');
    let decoded;
    try { decoded = JSON.parse(data.toString('utf8')); } catch { throw Error('invalid-state'); }
    const { previous, saved } = decoded;
    check(pin.revision === 1 ? previous === null : digest(previous));
    check(data.equals(record(id, pin.revision, previous, saved)));
    return { previous, saved };
  }

  function writable(prior) {
    const other = read(slot((pin?.revision ?? 0) + 1));
    if (!pin) check(!other && !read(slot(0)), 'revision-conflict');
    else check(prior.previous === null ? !other :
      other && hash(other) === prior.previous, 'revision-conflict');
  }

  if (recoveryOnly) return reconcile;
  const loaded = locked(root, () => {
    const prior = load();
    if (!pin) writable(prior);
    return prior ? restore(target, prior.saved) : { planner: subscription(target), history: null };
  });
  const { planner, history } = loaded;
  if (history?.current) check(verifyLocal?.(history.current) === true, 'local-readback');
  let outstanding = null;

  // The returned receipt still needs independent durable anchoring. Until the
  // host confirms it, a second save cannot overwrite the last confirmed slot.
  function proposal() {
    check(!outstanding, 'confirmation-required');
    const revision = (pin?.revision ?? 0) + 1;
    check(whole(revision), 'revision-limit');
    const data = record(id, revision, pin?.sha256 ?? null, project(planner.snapshot()));
    check(data.length <= limit, 'size');
    const candidate = freeze({ id, revision, sha256: hash(data) });
    return { candidate, data };
  }

  function propose() {
    return proposal().candidate;
  }

  function save(expected) {
    const { candidate, data } = proposal();
    const { revision } = candidate;
    // Matching bytes do not prove registration. The host must durably
    // reserve this exact proposal independently before calling save.
    check(expected && Object.getPrototypeOf(expected) === Object.prototype &&
      Object.keys(expected).length === 3 && ['id', 'revision', 'sha256'].every(key =>
        Object.hasOwn(expected, key) && expected[key] === candidate[key]), 'proposal-changed');
    let renamed = false;
    try {
      locked(root, dir => {
        writable(load());
        const fd = fs.openSync(file, 'wx', 0o600);
        try {
          try {
            privateNode(fs.fstatSync(fd), false);
            let offset = 0;
            while (offset < data.length) {
              const n = fs.writeSync(fd, data, offset, data.length - offset, offset);
              check(n > 0, 'write-no-progress');
              offset += n;
            }
            fs.fsyncSync(fd);
          } finally { fs.closeSync(fd); }
          fs.renameSync(file, slot(revision));
          renamed = true;
          fs.fsyncSync(dir);
          check(read(slot(revision)).equals(data));
        } finally { if (!renamed) fs.unlinkSync(file); }
      });
    } catch (error) {
      if (!renamed) throw error;
      outstanding = candidate;
      return freeze({ state: 'uncertain', candidate, confirmed: pin });
    }
    outstanding = candidate;
    return freeze({ state: 'settled', candidate, confirmed: pin });
  }

  // Recheck an exact operation receipt before external settlement after an
  // uncertain return. Never discover a new trust root by scanning the slots.
  function reconcile(operationPin) {
    const candidate = receipt(id, operationPin);
    check(candidate && candidate.revision === (pin?.revision ?? 0) + 1, 'revision-conflict');
    return locked(root, dir => {
      load();
      if (!pin) check(!read(slot(0)), 'revision-conflict');
      const data = read(slot(candidate.revision));
      check(data && hash(data) === candidate.sha256, 'untrusted-state');
      const { saved } = JSON.parse(data.toString('utf8'));
      check(data.equals(record(id, candidate.revision, pin?.sha256 ?? null, saved)));
      restore(target, saved);
      fs.fsyncSync(dir);
      return freeze({ state: 'settled', candidate, confirmed: pin });
    });
  }

  function confirm(anchoredPin) {
    const accepted = receipt(id, anchoredPin);
    check(outstanding && accepted && outstanding.sha256 === accepted.sha256 &&
      outstanding.revision === accepted.revision, 'pin');
    reconcile(accepted);
    pin = accepted;
    outstanding = null;
  }

  return freeze({ id, planner, history, propose, save, reconcile, confirm });
}

function openStore(root, selection, trustedPin, verifyLocal) {
  return store(root, selection, trustedPin, verifyLocal, false);
}

function settle(root, selection, trustedPin, operationPin) {
  return store(root, selection, trustedPin, null, true)(operationPin);
}

module.exports = { openStore, settle };
