// Backups, connections to other programs in the house, and what the server says about itself.
import { randomBytes, randomUUID, scryptSync, createCipheriv, createDecipheriv, generateKeyPairSync, createPrivateKey, createPublicKey, createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, statSync, statfsSync, renameSync, openSync, fsyncSync, closeSync } from 'node:fs'
import { join } from 'node:path'
import { refuse, text } from './check.mjs'
import { may, RECENT } from './accounts.mjs'
import { selection, fileInfo, snapshotFile } from './supplies.mjs'

const MAGIC = Buffer.from('LRCB1\n')
const stretch = (phrase, salt) => scryptSync(phrase.normalize('NFC'), salt, 32, { N: 131072, r: 8, p: 1, maxmem: 256 * 2 ** 20 })
const write = (file, bytes) => { const f = openSync(file, 'wx', 0o600); try { writeFileSync(f, bytes); fsyncSync(f) } finally { closeSync(f) } }

// The key that signs answers to devices, and the one that hides saved passwords in the database.
export function serverKeys(dir) {
  const a = dir && join(dir, 'server-key.pem'), b = dir && join(dir, 'secrets.key')
  if (a && !existsSync(a)) write(a, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }))
  if (b && !existsSync(b)) write(b, randomBytes(32))
  const privateKey = a ? createPrivateKey(readFileSync(a)) : generateKeyPairSync('ed25519').privateKey, box = b ? readFileSync(b) : randomBytes(32)
  return {
    privateKey, publicKey: createPublicKey(privateKey),
    hide(text) { const n = randomBytes(12), c = createCipheriv('aes-256-gcm', box, n); return Buffer.concat([n, c.update(text, 'utf8'), c.final(), c.getAuthTag()]).toString('base64') },
    show(text) { const b = Buffer.from(text, 'base64'), d = createDecipheriv('aes-256-gcm', box, b.subarray(0, 12)); d.setAuthTag(b.subarray(-16)); return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8') }
  }
}

function unpack(bytes, phrase) {
  if (bytes.length < 60 || !bytes.subarray(0, 6).equals(MAGIC)) refuse(409, 'not_a_backup')
  try { const d = createDecipheriv('aes-256-gcm', stretch(phrase, bytes.subarray(6, 22)), bytes.subarray(22, 34)); d.setAAD(MAGIC); d.setAuthTag(bytes.subarray(-16)); return JSON.parse(Buffer.concat([d.update(bytes.subarray(34, -16)), d.final()])) }
  catch { refuse(409, 'wrong_passphrase_or_damaged') }
}
function examine(pack, dir) {
  if (pack.schema !== 'liferaft.command-backup/1' || !pack.database) refuse(409, 'not_a_backup')
  const file = join(dir, `check-${randomUUID()}.sqlite`)
  write(file, Buffer.from(pack.database, 'base64'))
  try {
    const db = new DatabaseSync(file, { readOnly: true })
    try { if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') refuse(409, 'backup_database_damaged'); return { users: db.prepare('SELECT count(*) n FROM users').get().n, devices: db.prepare('SELECT count(*) n FROM devices').get().n } } finally { db.close() }
  } catch (e) { if (e.status) throw e; refuse(409, 'backup_database_damaged') } finally { for (const x of ['', '-wal', '-shm']) rmSync(file + x, { force: true }) }
}

export function backups(store, now, dirs) {
  const { get, run } = store
  return {
    make(phrase) {
      mkdirSync(dirs.backups, { recursive: true, mode: 0o700 })
      const copy = join(dirs.backups, `part-${randomUUID()}.sqlite`)
      try {
        store.db.prepare('VACUUM INTO ?').run(copy)
        const pack = { schema: 'liferaft.command-backup/1', made: now(), database: readFileSync(copy).toString('base64'), keys: Object.fromEntries(['server-key.pem', 'secrets.key'].filter(f => existsSync(join(dirs.data, f))).map(f => [f, readFileSync(join(dirs.data, f)).toString('base64')])) }
        const salt = randomBytes(16), nonce = randomBytes(12), c = createCipheriv('aes-256-gcm', stretch(phrase, salt), nonce); c.setAAD(MAGIC)
        const bytes = Buffer.concat([MAGIC, salt, nonce, c.update(JSON.stringify(pack)), c.final(), c.getAuthTag()]), id = randomUUID(), file = `command-${new Date(now()).toISOString().replace(/[-:]/g, '').slice(0, 15)}-${id.slice(0, 4)}.lrbackup`
        write(join(dirs.backups, file), bytes)
        run('INSERT INTO backups(id,file,made,bytes,sha256) VALUES(?,?,?,?,?)', id, file, now(), bytes.length, createHash('sha256').update(bytes).digest('hex'))
        // It counts as a backup once it was opened again.
        return this.verify(id, phrase)
      } finally { rmSync(copy, { force: true }) }
    },
    row: id => get('SELECT * FROM backups WHERE id=?', id) ?? refuse(404, 'backup_unavailable'),
    path(id) { const p = join(dirs.backups, this.row(id).file); if (!existsSync(p)) refuse(409, 'backup_file_missing'); return p },
    verify(id, phrase) {
      const b = this.row(id), bytes = readFileSync(this.path(id))
      if (createHash('sha256').update(bytes).digest('hex') !== b.sha256) { run("UPDATE backups SET verified=NULL, result='damaged' WHERE id=?", id); return this.row(id) }
      const inside = examine(unpack(bytes, phrase), dirs.backups)
      run("UPDATE backups SET verified=?, result='good' WHERE id=?", now(), id)
      return { ...this.row(id), inside }
    }
  }
}
// Runs while Command is stopped. What was there before is kept beside it.
export function restore(file, phrase, dir, stamp = Date.now()) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const pack = unpack(readFileSync(file), phrase), inside = examine(pack, dir), old = join(dir, `before-restore-${stamp}`)
  mkdirSync(old, { mode: 0o700 })
  for (const f of ['command.sqlite', 'command.sqlite-wal', 'command.sqlite-shm', 'server-key.pem', 'secrets.key']) if (existsSync(join(dir, f))) renameSync(join(dir, f), join(old, f))
  write(join(dir, 'command.sqlite'), Buffer.from(pack.database, 'base64'))
  for (const [f, b] of Object.entries(pack.keys)) if (['server-key.pem', 'secrets.key'].includes(f)) write(join(dir, f), Buffer.from(b, 'base64'))
  return { ...inside, kept: old }
}

const ENTITY = /^[a-z_]+\.[a-z0-9_]{1,80}$/
const FERRET_STALE_MS = 7 * 86400000

function parseOptionalTime(v) {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= 8640000000000000)
    return v < 1e11 ? v * 1000 : v
  if (typeof v === 'string') {
    // Date.parse alone can roll an impossible day or 24:00 into the next month.
    const parts = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2})))?$/.exec(v)
    if (parts) {
      const [, year, month, day, hour = 0, minute = 0, second = 0, zone = 0, offset = 0] = parts
      const last = new Date(Date.UTC(+year, +month, 0)).getUTCDate()
      if (+month >= 1 && +month <= 12 && +day >= 1 && +day <= last && +hour < 24 && +minute < 60 &&
          +second < 60 && +offset < 60 && +zone * 60 + +offset <= 840) {
        const ms = Date.parse(v)
        if (Number.isSafeInteger(ms) && ms > 0) return ms
      }
    }
  }
  refuse(409, 'answer_not_understood')
}

// Local evidence of the most recent import, never an export grant. Bind the
// original provider values, not any local edits retained by conflict handling.
const fingerprint = fields => createHash('sha256').update(JSON.stringify(fields)).digest('hex')
const scope = (c, snap) => fingerprint(['ferret-membership/1', c.source, c.revision, c.categories,
  snap.digest, snap.provider_at, snap.imported_at, snap.count])
const member = (batch, id, external, item, expires) => fingerprint([batch, id, external,
  item.name, item.category, item.quantity, item.unit, expires])

// Home Assistant is only read, and only the things that were chosen. Ferret is a file that somebody put in the import folder.
export function integrations(store, now, keys, dirs, fetcher = fetch, privateOwner = null) {
  const { get, run, tx } = store
  const row = id => get('SELECT * FROM integrations WHERE id=?', id) ?? { id, enabled: 0, config: '{}', secret: null, tested: null, result: '' }
  const ferretFile = () => join(dirs.import, 'ferret', 'inventory.json')
  // A successful save retires all reads started with an older setup.
  let homeSetup = new AbortController()
  const requireCurrent = signal => { if (signal?.aborted) refuse(409, 'integration_changed') }
  async function states(config, secret, signal) {
    const out = []
    for (const e of config.entities) {
      requireCurrent(signal)
      if (!ENTITY.test(e)) refuse(400, 'invalid_entity')
      let r; try { r = await fetcher(`${config.url}/api/states/${e}`, { headers: { Authorization: `Bearer ${secret}` }, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) }) } catch { requireCurrent(signal); refuse(502, 'home_assistant_unreachable') }
      if (signal.aborted) { void r.body?.cancel().catch(() => {}); requireCurrent(signal) }
      // An error response is not a reading, and its body is not needed.
      if (r.status !== 200) {
        void r.body?.cancel().catch(() => {})
        if (r.status === 401 || r.status === 403) refuse(502, 'home_assistant_refused_token')
        if (r.status === 404) { out.push({ entity: e, state: null, why: 'not_found' }); continue }
        refuse(502, 'home_assistant_unreachable')
      }
      // Limit bytes while receiving, not after buffering the entire reply.
      const parts = []; let size = 0
      try {
        for await (const part of r.body ?? []) {
          requireCurrent(signal)
          size += part.byteLength
          if (size > 65536) refuse(502, 'answer_too_large')
          parts.push(part)
        }
      } catch (err) { if (err.status) throw err; refuse(502, 'home_assistant_unreachable') }
      requireCurrent(signal)
      let j; try { j = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts))) } catch { refuse(502, 'answer_not_understood') }
      if (!j || typeof j !== 'object' || Array.isArray(j) || typeof j.state !== 'string' || j.entity_id !== undefined && j.entity_id !== e) refuse(502, 'answer_not_understood')
      const a = j.attributes && typeof j.attributes === 'object' && !Array.isArray(j.attributes) ? j.attributes : {}
      const at = typeof j.last_updated === 'string' ? Date.parse(j.last_updated) : NaN
      out.push({ entity: e, state: j.state.slice(0, 120), unit: typeof a.unit_of_measurement === 'string' ? a.unit_of_measurement.slice(0, 20) : '', name: typeof a.friendly_name === 'string' ? a.friendly_name.slice(0, 80) : e, at: Number.isFinite(at) ? at : null })
    }
    return out
  }
  function readFerretSnapshot(c) {
    const { data: j, digest } = snapshotFile(ferretFile())
    if (!Array.isArray(j?.items) || j.items.length > 5000) refuse(409, 'answer_not_understood')
    // The database uses a single external key, independent of category or JSON ID type.
    // Validate the whole snapshot before filtering or changing the last good inventory.
    const identities = new Set()
    for (const i of j.items) {
      if (!i || !(typeof i.id === 'string' || Number.isSafeInteger(i.id)) ||
          typeof i.name !== 'string' || !i.name.trim() || !Number.isFinite(i.quantity) || i.quantity < 0) refuse(409, 'answer_not_understood')
      if (['category', 'unit', 'location'].some(k => i[k] != null && typeof i[k] !== 'string')) refuse(409, 'answer_not_understood')
      if (c.revision !== 'legacy' && (!text(1, 80)(i.name) || i.quantity > 1e9 ||
          (i.category != null && !text(1, 40)(i.category)) || (i.unit != null && !text(0, 20)(i.unit)))) refuse(409, 'answer_not_understood')
      const id = String(i.id)
      if (!text(1, 80)(id) || identities.has(id)) refuse(409, 'answer_not_understood')
      identities.add(id)
    }
    const stamp = j.exported_at ?? j.generated_at ?? null
    const parsed = parseOptionalTime(stamp)
    const exportedAt = typeof stamp === 'string' && stamp.length === 10 ? null : parsed
    const wanted = Array.isArray(c?.categories) && c.categories.length ? new Set(c.categories.map(x => String(x).trim().toLowerCase()).filter(Boolean)) : null
    const items = j.items.map(i => ({
      id: i.id, name: i.name.trim().slice(0, 80), quantity: i.quantity, unit: (i.unit ?? '').slice(0, 20),
      location: c.revision === 'legacy' ? i.location : '',
      category: String(i.category ?? 'other').trim().slice(0, 40) || 'other',
      expires_ms: parseOptionalTime(i.expires ?? i.expires_at ?? i.good_until ?? null)
    })).filter(i => !wanted || wanted.has(i.category.toLowerCase()))
    return { items, digest, total_in_file: j.items.length, snapshot_at: exportedAt }
  }
  // Session objects are private to the HTTP host. One outstanding preview per
  // session, retired on a new preview, sign-out, process restart or attempted use.
  const reviews = new WeakMap()
  const supplies = () => selection(row('ferret'))
  function current(revision) {
    const c = supplies()
    if (c.source !== 'ferret') refuse(409, 'integration_off')
    if (c.revision !== (revision ?? 'legacy')) refuse(409, 'supplies_changed')
    return c
  }
  const stale = (at, t) => !Number.isSafeInteger(at) || !Number.isSafeInteger(t) || t < at ? null : t - at > FERRET_STALE_MS
  function freshness(snap, t) {
    const at = snap.snapshot_at
    if (!Number.isSafeInteger(at) || !Number.isSafeInteger(t) || t <= 0) return 'unknown'
    if (at > t) return 'future'
    if (stale(at, t)) return 'old'
    const prior = store.setting('ferret_snapshot', null)
    if (prior?.provider_at > at) return 'older'
    if (prior?.provider_at === at && prior.digest !== snap.digest) return 'changed'
    return 'recent'
  }
  function recordRead(id, status) {
    run('UPDATE integrations SET tested=?, result=? WHERE id=?', now(), status === 'recent' ? 'good' : 'snapshot_' + status, id)
  }
  return {
    supplies,
    // Only a host with independent, current owner identity and session checks
    // can ask. Command has no such binding today. No route exposes this method.
    matchesImportedSupply(id) {
      const access = privateOwner?.(), s = access?.session, t = now()
      if (!s || typeof access.ownerId !== 'string' || !access.ownerId || s.user !== access.ownerId ||
          s.role !== 'admin' || !may(s, 'inventory.view') || !may(s, 'integrations.manage') || s.must_change ||
          !Number.isSafeInteger(t) || !Number.isSafeInteger(s.auth) || s.auth <= 0 || t < s.auth || t - s.auth >= RECENT) return false
      return tx(() => {
        const c = supplies()
        if (c.source !== 'ferret' || c.revision === 'legacy') return false
        const snap = store.setting('ferret_snapshot', null)
        if (!snap || snap.revision !== c.revision || stale(snap.provider_at, t) !== false ||
            !Number.isSafeInteger(snap.imported_at) || snap.imported_at < snap.provider_at || snap.imported_at > t ||
            !Number.isSafeInteger(snap.count) || snap.count < 1 || snap.count > 5000) return false
        const proof = store.setting('ferret_membership', null)
        if (!proof || !Array.isArray(proof.members) || proof.members.length !== snap.count ||
            proof.batch !== scope(c, snap) || fingerprint(proof) !== snap.membership) return false
        const row = get('SELECT id, external, name, category, quantity, unit, expires, conflict, external_quantity FROM items WHERE id=?', id)
        if (!row || row.external === null || row.conflict !== null || row.external_quantity !== row.quantity) return false
        return proof.members.includes(member(proof.batch, row.id, row.external, row, row.expires))
      })
    },
    shown: id => {
      const r = row(id)
      if (id !== 'ferret') return { id, enabled: !!r.enabled, config: JSON.parse(r.config), has_secret: !!r.secret, tested: r.tested, result: r.result }
      const c = selection(r), enabled = c.source === 'ferret'
      const base = { id, enabled, source: c.source, revision: c.revision, config: { categories: enabled ? c.categories : [] }, has_secret: false, tested: r.tested, result: r.result }
      if (!enabled) return base
      const snap = store.setting('ferret_snapshot', null), st = fileInfo(ferretFile())
      const matches = snap?.revision === c.revision
      return {
        ...base, file_present: !!st, file_at: st ? Number(st.mtimeMs) : null,
        snapshot_at: matches ? snap.at : null, imported_at: snap?.imported_at ?? null,
        stale: matches ? stale(snap.at, now()) : null,
        offline_items: get('SELECT count(*) n FROM items WHERE external IS NOT NULL').n
      }
    },
    save(id, enabled, config, secret) {
      const old = row(id)
      if (id === 'ferret') {
        const previous = selection(old)
        if ((config.revision ?? 'legacy') !== previous.revision) refuse(409, 'supplies_changed')
        const next = config.source === undefined ? { categories: config.categories ?? [] }
          : { source: config.source, categories: config.categories, revision: randomUUID() }
        if (selection({ enabled: +enabled, config: JSON.stringify(next) }).revision === 'invalid') refuse(400, 'invalid_body')
        run("INSERT INTO integrations(id,enabled,config) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled, config=excluded.config, tested=NULL, result=''", id, +enabled, JSON.stringify(next))
        return this.shown(id)
      }
      // A saved token belongs to one address. A new address needs it typed again.
      const moved = JSON.parse(old.config).url !== config.url
      const kept = secret === undefined ? moved ? null : old.secret : secret === '' ? null : keys.hide(secret)
      if (id === 'home_assistant') { let u; try { u = new URL(config.url) } catch { refuse(400, 'check_these_fields', { url: 'invalid' }) } if (!['http:', 'https:'].includes(u.protocol) || u.username || u.search || u.hash || u.pathname !== '/') refuse(400, 'check_these_fields', { url: 'invalid' }); config = { ...config, url: u.origin }; if (enabled && !kept) refuse(400, 'check_these_fields', { secret: 'missing' }) }
      run('INSERT INTO integrations(id,enabled,config,secret) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled, config=excluded.config, secret=excluded.secret, tested=NULL, result=\'\'', id, +enabled, JSON.stringify(config), kept)
      if (id === 'home_assistant') { homeSetup.abort(); homeSetup = new AbortController() }
      return this.shown(id)
    },
    async read(id, revision, session) {
      const r = row(id), c = id === 'ferret' ? current(revision) : JSON.parse(r.config)
      if (!r.enabled) refuse(409, 'integration_off')
      const signal = id === 'home_assistant' ? homeSetup.signal : null
      try {
        const got = id === 'home_assistant' ? await states(c, keys.show(r.secret), signal) : this.snapshot(c.revision, session)
        requireCurrent(signal)
        if (id === 'ferret') recordRead(id, got.freshness)
        else run("UPDATE integrations SET tested=?, result='good' WHERE id=?", now(), id)
        return got
      } catch (e) {
        requireCurrent(signal)
        run('UPDATE integrations SET tested=?, result=? WHERE id=?', now(), e.status ? e.message : 'local_error', id); throw e
      }
    },
    snapshot(revision, session) {
      reviews.delete(session)
      const c = current(revision), snap = readFerretSnapshot(c)
      const items = snap.items.slice(0, 50).map(({ name, quantity, unit, category, expires_ms }) =>
        ({ name, quantity, unit, category, expires_ms }))
      const at = now()
      const result = { items, count: snap.items.length, snapshot_at: snap.snapshot_at, freshness: freshness(snap, at) }
      if (revision !== 'legacy' && session?.user && session.role === 'admin' && !session.must_change) {
        result.review = randomUUID()
        reviews.set(session, { token: result.review, actor: session.user, freshness: result.freshness, config: fingerprint(c), digest: snap.digest, at })
      }
      return result
    },
    // Never overwrites a number that somebody changed here. Both numbers are kept until a person chooses.
    async importItems(revision, session, review) {
      const c = current(revision)
      const pending = reviews.get(session)
      const managed = c.revision !== 'legacy'
      if (managed) {
        if (!pending || pending.token !== review) refuse(409, 'preview_again')
        reviews.delete(session)
        if (session.role !== 'admin' || session.must_change || session.user !== pending.actor ||
            pending.config !== fingerprint(c)) refuse(409, 'preview_again')
      }
      try {
        const snap = readFerretSnapshot(c)
        return tx(() => {
          const active = current(c.revision)
          if (JSON.stringify(active.categories) !== JSON.stringify(c.categories)) refuse(409, 'supplies_changed')
          const t = now()
          if (managed && (!Number.isSafeInteger(t) || !Number.isSafeInteger(pending.at) ||
              t < pending.at || t - pending.at >= 300000 || pending.digest !== snap.digest)) refuse(409, 'preview_again')
          const status = freshness(snap, t)
          if (c.revision !== 'legacy' && status !== 'recent') refuse(409, status === 'changed' ? 'snapshot_changed' : 'snapshot_stale')
          if (managed && pending.freshness !== 'recent') refuse(409, 'preview_again')
          const list = snap.items, r = { added: 0, changed: 0, same: 0, conflicts: 0, snapshot_at: snap.snapshot_at, stale: stale(snap.snapshot_at, t) }
          const receipt = { revision: c.revision, digest: snap.digest, provider_at: snap.snapshot_at, at: snap.snapshot_at, imported_at: t, count: list.length }
          const proof = c.revision === 'legacy' ? null : { batch: scope(c, receipt), members: [] }
          for (const i of list) {
            const ext = String(i.id), old = get('SELECT * FROM items WHERE external=?', ext), exp = i.expires_ms
            const id = old?.id ?? randomUUID()
            if (proof) proof.members.push(member(proof.batch, id, ext, i, exp))
            if (!old) { run('INSERT INTO items(id,name,category,location,quantity,unit,least,expires,changed,external,external_quantity) VALUES(?,?,?,?,?,?,?,?,?,?,?)', id, i.name.trim().slice(0, 80), i.category, String(i.location ?? '').slice(0, 80), i.quantity, String(i.unit ?? '').slice(0, 20), 0, exp, t, ext, i.quantity); r.added++ }
            else if (i.quantity === old.external_quantity) {
              if (exp !== null && old.expires !== exp) { run('UPDATE items SET expires=?, changed=? WHERE id=?', exp, t, old.id); r.changed++ }
              else r.same++
            }
            else if (old.quantity === old.external_quantity) { run('UPDATE items SET quantity=?, external_quantity=?, expires=COALESCE(?,expires), conflict=NULL, changed=? WHERE id=?', i.quantity, i.quantity, exp, t, old.id); r.changed++ }
            else if (old.quantity === i.quantity) { run('UPDATE items SET external_quantity=?, expires=COALESCE(?,expires), conflict=NULL WHERE id=?', i.quantity, exp, old.id); r.same++ }
            else { run('UPDATE items SET conflict=? WHERE id=?', i.quantity, old.id); r.conflicts++ }
          }
          if (proof) {
            receipt.membership = fingerprint(proof)
            store.set('ferret_membership', proof)
          }
          store.set('ferret_snapshot', receipt)
          recordRead('ferret', status)
          return r
        })
      } catch (e) {
        if (supplies().revision === c.revision) run("UPDATE integrations SET tested=?, result=? WHERE id='ferret'", now(), e.status ? e.message : 'local_error')
        throw e
      }
    }
  }
}

export function diagnostics(store, dirs, started, now) {
  const disk = statfsSync(dirs.data), mem = process.memoryUsage()
  return {
    version: null, node: process.version, platform: process.platform, uptime_seconds: Math.floor((now() - started) / 1000),
    disk: { free_bytes: Number(disk.bavail) * Number(disk.bsize), total_bytes: Number(disk.blocks) * Number(disk.bsize) }, memory_bytes: mem.rss,
    database: { version: store.version, bytes: existsSync(store.filename) ? statSync(store.filename).size : 0, check: store.get('PRAGMA quick_check').quick_check }, activity_log: { entries: store.get('SELECT count(*) n FROM audit').n, problem_at: store.auditProblem() }
  }
}
