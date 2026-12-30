// The database: versioned migrations, one transaction per change, and an activity log that shows when somebody edited it.
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'

const sha = text => createHash('sha256').update(text).digest('hex')

// Never change one that was given out. Add the next one.
const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS owner(id INTEGER PRIMARY KEY CHECK(id=1), salt TEXT, digest BLOB);
   CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, name TEXT, product TEXT, fingerprint TEXT UNIQUE, public_key TEXT, enrolled INTEGER, revoked INTEGER);
   CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, at INTEGER, action TEXT, ref TEXT);`,
  `CREATE TABLE users(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, role TEXT NOT NULL CHECK(role IN ('admin','operator','household')),
     salt TEXT NOT NULL, digest BLOB NOT NULL, created INTEGER NOT NULL, disabled INTEGER, must_change INTEGER NOT NULL DEFAULT 0, all_groups INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE recovery(id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, digest TEXT NOT NULL UNIQUE, used INTEGER);
   CREATE TABLE groups(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, about TEXT NOT NULL DEFAULT '');
   CREATE TABLE group_devices(group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE, device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE, PRIMARY KEY(group_id, device_id));
   CREATE TABLE user_groups(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE, PRIMARY KEY(user_id, group_id));
   ALTER TABLE devices ADD COLUMN counter INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE devices ADD COLUMN seen INTEGER;
   ALTER TABLE devices ADD COLUMN next_at INTEGER;
   ALTER TABLE devices ADD COLUMN sleeping INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE devices ADD COLUMN status TEXT;
   ALTER TABLE devices ADD COLUMN token TEXT;
   ALTER TABLE devices ADD COLUMN notes TEXT NOT NULL DEFAULT '';
   CREATE TABLE samples(device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE, at INTEGER NOT NULL, percent INTEGER, state TEXT NOT NULL, undervoltage INTEGER);
   CREATE INDEX samples_by_device ON samples(device_id, at);
   CREATE TABLE actions(id TEXT PRIMARY KEY, batch TEXT NOT NULL, device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE, type TEXT NOT NULL, params TEXT NOT NULL,
     created INTEGER NOT NULL, created_by TEXT NOT NULL, expires INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('queued','sent','accepted','done','failed','refused','cancelled','expired')),
     attempts INTEGER NOT NULL DEFAULT 0, most INTEGER NOT NULL, sent_at INTEGER, ended INTEGER, detail TEXT NOT NULL DEFAULT '');
   CREATE INDEX actions_open ON actions(device_id, state);
   CREATE TABLE alerts(id TEXT PRIMARY KEY, device_id TEXT REFERENCES devices(id) ON DELETE CASCADE, kind TEXT NOT NULL, level TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', opened INTEGER NOT NULL, closed INTEGER, acked INTEGER, acked_by TEXT);
   CREATE TABLE requests(key TEXT NOT NULL, user_id TEXT NOT NULL, digest TEXT NOT NULL, status INTEGER NOT NULL, result TEXT NOT NULL, until INTEGER NOT NULL, PRIMARY KEY(key, user_id));
   CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE audit(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, ref TEXT NOT NULL, detail TEXT NOT NULL, sum TEXT NOT NULL);
   CREATE TRIGGER audit_stays BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'the activity log is only added to'); END;
   CREATE TRIGGER audit_keeps BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'the activity log is only added to'); END;`,
  `CREATE TABLE files(id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, bytes INTEGER NOT NULL, mtime INTEGER NOT NULL, sha256 TEXT NOT NULL, kind TEXT NOT NULL, lang TEXT NOT NULL DEFAULT '',
     public INTEGER NOT NULL DEFAULT 0, license TEXT NOT NULL DEFAULT '', origin TEXT NOT NULL DEFAULT '', added INTEGER NOT NULL, missing INTEGER, expires INTEGER);
   CREATE TABLE profiles(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, version INTEGER NOT NULL DEFAULT 1, changed INTEGER NOT NULL);
   CREATE TABLE profile_files(profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE, file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE, PRIMARY KEY(profile_id, file_id));
   CREATE TABLE sources(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, folder TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0, every_hours INTEGER, quota INTEGER NOT NULL, last_run INTEGER);
   CREATE TABLE jobs(id TEXT PRIMARY KEY, kind TEXT NOT NULL, ref TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('running','done','failed','interrupted','cancelled')), started INTEGER NOT NULL, ended INTEGER,
     done INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0, detail TEXT NOT NULL DEFAULT '', report TEXT NOT NULL DEFAULT '{}');
   CREATE TABLE removals(source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE, path TEXT NOT NULL, noticed INTEGER NOT NULL, PRIMARY KEY(source_id, path));
   CREATE TABLE deployments(id TEXT PRIMARY KEY, kind TEXT NOT NULL, product TEXT NOT NULL, label TEXT NOT NULL, profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL, created INTEGER NOT NULL, created_by TEXT NOT NULL, file TEXT, bytes INTEGER, sha256 TEXT, report TEXT);
   CREATE TABLE releases(id TEXT PRIMARY KEY, product TEXT NOT NULL, version TEXT NOT NULL, file TEXT NOT NULL, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL UNIQUE, notes TEXT NOT NULL DEFAULT '', added INTEGER NOT NULL, UNIQUE(product, version));`,
  `CREATE TABLE items(id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, location TEXT NOT NULL DEFAULT '', quantity REAL NOT NULL, unit TEXT NOT NULL DEFAULT '', least REAL NOT NULL DEFAULT 0,
     expires INTEGER, notes TEXT NOT NULL DEFAULT '', changed INTEGER NOT NULL, external TEXT UNIQUE, external_quantity REAL, conflict REAL);
   CREATE TABLE incidents(id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL, drill INTEGER NOT NULL, summary TEXT NOT NULL DEFAULT '', opened INTEGER NOT NULL, opened_by TEXT NOT NULL, closed INTEGER, outcome TEXT NOT NULL DEFAULT '');
   CREATE TABLE incident_log(id TEXT PRIMARY KEY, incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE, at INTEGER NOT NULL, by TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('note','task','checkin')), text TEXT NOT NULL, done INTEGER);
   CREATE TABLE integrations(id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0, config TEXT NOT NULL DEFAULT '{}', secret TEXT, tested INTEGER, result TEXT NOT NULL DEFAULT '');
   CREATE TABLE backups(id TEXT PRIMARY KEY, file TEXT NOT NULL UNIQUE, made INTEGER NOT NULL, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, verified INTEGER, result TEXT NOT NULL DEFAULT '');`,
  // No backfill. A source's current folder cannot establish what was copied earlier.
  `CREATE TABLE file_provenance(file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
     origin TEXT NOT NULL, path TEXT NOT NULL, sha256 TEXT NOT NULL, bytes INTEGER NOT NULL, previous_sha256 TEXT);
   CREATE INDEX files_origin ON files(origin);
   CREATE VIEW verified_files AS SELECT f.* FROM files f JOIN file_provenance v
     ON v.file_id=f.id AND v.origin=f.origin AND v.path=f.path AND v.sha256=f.sha256 AND v.bytes=f.bytes;
   UPDATE sources SET enabled=0 WHERE id IN (SELECT origin FROM files);`
]

export function openStore(filename, now) {
  const fresh = filename === ':memory:' || !existsSync(filename)
  const db = new DatabaseSync(filename)
  db.exec('PRAGMA busy_timeout=2000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON')
  const version = () => db.prepare('PRAGMA user_version').get().user_version
  if (version() > MIGRATIONS.length) { db.close(); throw Error('This database belongs to a newer version of Life Raft Command. Nothing was changed.') }
  let depth = 0
  // Everything in it happens, or nothing. Handlers never wait for anything inside one.
  const tx = work => {
    if (depth) return work()
    db.exec('BEGIN IMMEDIATE'); depth++
    try { const result = work(); db.exec('COMMIT'); return result }
    catch (e) { db.exec('ROLLBACK'); throw e }
    finally { depth-- }
  }
  if (!fresh && version() < MIGRATIONS.length) {
    const copy = `${filename}.before-${MIGRATIONS.length}`
    if (!existsSync(copy)) db.prepare('VACUUM INTO ?').run(copy)
  }
  while (version() < MIGRATIONS.length) {
    const n = version()
    tx(() => { db.exec(MIGRATIONS[n]); db.exec(`PRAGMA user_version=${n + 1}`) })
  }
  const all = (sql, ...a) => db.prepare(sql).all(...a), get = (sql, ...a) => db.prepare(sql).get(...a), run = (sql, ...a) => db.prepare(sql).run(...a)
  const line = (prev, e) => sha([prev, e.at, e.actor, e.action, e.ref, e.detail].join('\u0000'))
  const audit = (actor, action, ref = '', detail = '') => {
    const e = { at: now(), actor, action, ref: String(ref), detail: String(detail) }
    run('INSERT INTO audit(at,actor,action,ref,detail,sum) VALUES(?,?,?,?,?,?)', e.at, e.actor, e.action, e.ref, e.detail, line(get('SELECT sum FROM audit ORDER BY id DESC LIMIT 1')?.sum ?? '', e))
  }
  // Finds entries that were changed or taken out in the middle. Nothing on the same computer can prove that none are missing at the end.
  const auditProblem = () => {
    let prev = '', next = 1
    for (const e of db.prepare('SELECT * FROM audit ORDER BY id').iterate()) { if (e.id !== next || e.sum !== line(prev, e)) return e.id; prev = e.sum; next++ }
    return null
  }
  const setting = (key, fallback) => { const r = get('SELECT value FROM settings WHERE key=?', key); return r ? JSON.parse(r.value) : fallback }
  const set = (key, value) => run('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, JSON.stringify(value))
  // The single owner of the first preview becomes the first administrator, with the same password.
  tx(() => {
    const old = get('SELECT * FROM owner')
    if (old && !get('SELECT 1 FROM users')) run("INSERT INTO users(id,name,role,salt,digest,created) VALUES(?,'Owner','admin',?,?,?)", randomUUID(), old.salt, old.digest, now())
    if (old) run('DELETE FROM owner')
    if (!get('SELECT 1 FROM audit')) for (const e of all('SELECT * FROM events ORDER BY id')) audit('before', e.action, e.ref ?? '', new Date(e.at).toISOString())
    run('DELETE FROM events')
    run("UPDATE jobs SET state='interrupted', ended=? WHERE state='running'", now())
  })
  return { db, all, get, run, tx, audit, auditProblem, setting, set, version: MIGRATIONS.length, filename }
}
export { sha }
