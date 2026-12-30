// The library: what Command keeps, where it comes from, who may see it, and clean packages for other people.
import { randomUUID, createHash } from 'node:crypto'
import { crc32, gunzipSync, inflateRawSync } from 'node:zlib'
import { constants, createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync, statfsSync } from 'node:fs'
import { readdir, lstat, open, realpath } from 'node:fs/promises'
import { join, dirname, extname, relative, resolve, sep, isAbsolute } from 'node:path'
import { once } from 'node:events'
import { refuse } from './check.mjs'

const KINDS = { '.zim': 'library', '.pdf': 'document', '.epub': 'document', '.txt': 'document', '.md': 'document', '.html': 'document', '.pmtiles': 'map', '.mbtiles': 'map', '.osm': 'map', '.gpx': 'map', '.geojson': 'map', '.mp3': 'media', '.ogg': 'media', '.mp4': 'media', '.jpg': 'media', '.jpeg': 'media', '.png': 'media', '.webp': 'media', '.svg': 'media' }
const inside = (root, p) => { const r = relative(root, p); return r === '' || !r.startsWith('..' + sep) && r !== '..' && !isAbsolute(r) }
export const digest = async file => { const h = createHash('sha256'); for await (const c of createReadStream(file)) h.update(c); return h.digest('hex') }

export function library(store, now, dirs, fleet) {
  const { all, get, run, tx, audit } = store
  const stop = new Map()
  const place = (root, path) => { const p = resolve(root, path); if (!inside(root, p) || p === root) refuse(400, 'invalid_path'); return p }

  // Reserve the import root's Ferret subtree even when inventory is off.
  // Test the requested path and the canonical destination of a folder alias.
  const reserved = (root, p) => relative(root, p).split(sep)[0].toLowerCase() === 'ferret'
  const requirePublicFolder = (root, real) => {
    if (!inside(root, real) || real === root) refuse(409, 'folder_unavailable')
    if (reserved(root, real)) refuse(409, 'reserved_source')
  }
  async function source(folder) {
    const p = place(dirs.import, folder === '' ? '.' : folder.replaceAll('\\', '/') + '/.')
    if (reserved(dirs.import, p)) refuse(409, 'reserved_source')
    let real; try { real = await realpath(p) } catch { refuse(409, 'folder_unavailable') }
    requirePublicFolder(await realpath(dirs.import), real)
    if (!(await lstat(real)).isDirectory()) refuse(409, 'folder_unavailable')
    return real
  }

  // A missing proof locks the old source against reuse. Recovery starts with
  // a new source ID, so old approvals and collection links cannot transfer.
  function allowOrigin(origin) {
    if (get('SELECT 1 FROM files f WHERE origin=? AND NOT EXISTS (SELECT 1 FROM verified_files v WHERE v.id=f.id) LIMIT 1', origin)) refuse(409, 'reserved_source')
  }
  // Both async writers run outside handler transactions. Commit withdrawal
  // separately BEFORE the first rename. A failed swap or receipt write must
  // never roll the old approval back onto different bytes after restart.
  function retireCopy(id, sha256) {
    if (store.db.isTransaction || run('DELETE FROM file_provenance WHERE file_id=? AND sha256=?', id, sha256).changes !== 1) refuse(409, 'file_changed')
  }
  function recordCopy(id, previous) {
    run(`INSERT OR REPLACE INTO file_provenance(file_id,origin,path,sha256,bytes,previous_sha256)
         SELECT id,origin,path,sha256,bytes,? FROM files WHERE id=?`, previous, id)
  }
  // Keep the reader on the file we checked. Never follow file links, changed
  // directory components or multiply linked files of ambiguous provenance.
  async function checkEntry(root, path, directory = false) {
    const real = await realpath(path)
    requirePublicFolder(await realpath(dirs.import), real)
    if (real !== path || !inside(root, real)) refuse(409, 'folder_unavailable')
    const st = await lstat(path)
    if (directory ? !st.isDirectory() : !st.isFile() || st.nlink !== 1) refuse(409, 'folder_unavailable')
    return st
  }
  async function* walk(root, at = '') {
    await checkEntry(root, join(root, at), true)
    for (const e of (await readdir(join(root, at), { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : 1)) {
      if (e.name.startsWith('.') || e.isSymbolicLink()) continue
      const p = at ? `${at}/${e.name}` : e.name
      if (e.isDirectory()) yield* walk(root, p)
      else if (e.isFile()) yield p
    }
  }
  const settled = (src, p) => `${src.id}/${p}`

  async function compare(src) {
    allowOrigin(src.id)
    const root = await source(src.folder), plan = { added: [], changed: [], same: 0, removed: [], bytes: 0, total: 0, too_new: [] }, seen = new Set()
    for await (const p of walk(root)) {
      const s = await checkEntry(root, join(root, p)), old = get('SELECT * FROM files WHERE path=?', settled(src, p)), e = { path: p, bytes: s.size, mtime: Math.trunc(s.mtimeMs) }
      if (old && old.origin !== src.id) refuse(409, 'reserved_source')
      if (p.length > 400) refuse(409, 'path_too_long')
      seen.add(p); plan.total += s.size
      if (old && !old.missing && old.bytes === s.size && old.mtime === e.mtime) plan.same++
      else { (old ? plan.changed : plan.added).push(e); plan.bytes += s.size }
    }
    for (const f of all('SELECT path FROM files WHERE origin=?', src.id)) { const p = f.path.slice(src.id.length + 1); if (!seen.has(p)) plan.removed.push(p) }
    const disk = statfsSync(dirs.content), free = Number(disk.bavail) * Number(disk.bsize)
    const known = plan.same + plan.changed.length + plan.removed.length
    plan.problem = plan.total > src.quota ? 'over_quota' : plan.bytes > free - 256 * 2 ** 20 ? 'no_space' : null
    // An empty or half-empty source is more often a drive that isn't connected than a decision.
    plan.warning = known >= 4 && plan.removed.length > known / 2 ? 'most_files_gone' : null
    return { root, plan, free }
  }

  function job(kind, ref, work) {
    if (get("SELECT 1 FROM jobs WHERE state='running' AND kind=? AND ref=?", kind, ref)) refuse(409, 'already_running')
    const id = randomUUID(), control = new AbortController()
    run("INSERT INTO jobs(id,kind,ref,state,started) VALUES(?,?,?,'running',?)", id, kind, ref, now())
    stop.set(id, control)
    const end = (state, detail, report = {}) => { try { run('UPDATE jobs SET state=?, ended=?, detail=?, report=? WHERE id=?', state, now(), detail, JSON.stringify(report), id); audit('system', `${kind} ${state}`, id, detail) } catch { /* the database was closed: the next start marks it as interrupted */ } }
    const step = (done, total) => run('UPDATE jobs SET done=?, total=? WHERE id=?', done, total, id)
    const finished = (async () => work(control.signal, step))().then(r => end('done', '', r), e => control.signal.aborted ? end('cancelled', 'stopped') : end('failed', e.status ? e.message : 'local_error', { fields: e.fields })).finally(() => stop.delete(id))
    return { job_id: id, finished }
  }

  // Copies beside the live file, reads the copy again, and only then changes places. The old one is kept as the last good one.
  async function take(root, from, path, bytes, signal) {
    const part = join(dirs.staging, randomUUID())
    mkdirSync(dirs.staging, { recursive: true })
    try {
      const beforeOpen = await checkEntry(root, from), h = createHash('sha256')
      const input = await open(from, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      try {
        const st = await input.stat(), current = await checkEntry(root, from)
        if (!st.isFile() || st.nlink !== 1 || [beforeOpen, current].some(f => f.dev !== st.dev || f.ino !== st.ino)) refuse(409, 'folder_unavailable')
        const out = createWriteStream(part, { flags: 'wx' })
        try {
          for await (const c of input.createReadStream({ autoClose: false })) { if (signal.aborted) throw Error('stopped'); h.update(c); if (!out.write(c)) await once(out, 'drain') }
          out.end(); await once(out, 'close')
        } finally { out.destroy() }
      } finally { await input.close() }
      const f = await open(part, 'r+'); await f.sync(); await f.close()
      const sum = h.digest('hex')
      if (statSync(part).size !== bytes || await digest(part) !== sum) throw Error('copy differs')
      const live = place(dirs.content, path), before = place(dirs.previous, path)
      mkdirSync(dirname(live), { recursive: true })
      const prior = get('SELECT id,sha256 FROM files WHERE path=?', path)
      if (prior) retireCopy(prior.id, prior.sha256)
      if (existsSync(live)) { mkdirSync(dirname(before), { recursive: true }); renameSync(live, before) }
      renameSync(part, live)
      return sum
    } finally { rmSync(part, { force: true }) }
  }

  const api = {
    source, stop, allowOrigin,
    files: (publicOnly = false) => all(`SELECT * FROM verified_files ${publicOnly ? 'WHERE public=1' : ''} ORDER BY path`),
    preview: async id => { const src = get('SELECT * FROM sources WHERE id=?', id) ?? refuse(404, 'source_unavailable'); const { plan, free } = await compare(src); return { ...plan, added: plan.added.slice(0, 200), changed: plan.changed.slice(0, 200), removed: plan.removed.slice(0, 200), counts: { added: plan.added.length, changed: plan.changed.length, removed: plan.removed.length }, free } },
    sync(id) {
      const src = get('SELECT * FROM sources WHERE id=?', id) ?? refuse(404, 'source_unavailable')
      return job('sync', id, async (signal, step) => {
        const { root, plan } = await compare(src)
        if (plan.problem) refuse(409, plan.problem)
        const todo = [...plan.added, ...plan.changed]
        let done = 0; step(0, todo.length)
        for (const f of todo) {
          if (signal.aborted) throw Error('stopped')
          const path = settled(src, f.path), sum = await take(root, join(root, f.path), path, f.bytes, signal)
          tx(() => {
            const old = get('SELECT * FROM files WHERE path=?', path)
            const fileId = old?.id ?? randomUUID()
            // Different contents need a new decision before other people see them.
            if (old) run('UPDATE files SET bytes=?, mtime=?, sha256=?, public=CASE WHEN sha256=? THEN public ELSE 0 END, missing=NULL WHERE id=?', f.bytes, f.mtime, sum, sum, old.id)
            else run('INSERT INTO files(id,path,bytes,mtime,sha256,kind,origin,added) VALUES(?,?,?,?,?,?,?,?)', fileId, path, f.bytes, f.mtime, sum, KINDS[extname(f.path).toLowerCase()] ?? 'other', src.id, now())
            recordCopy(fileId, old?.sha256 ?? null)
          })
          step(++done, todo.length)
        }
        // Gone from the source is only noted here. Taking something out of the library is a person's decision.
        tx(() => {
          run('DELETE FROM removals WHERE source_id=?', src.id)
          for (const p of plan.removed) run('INSERT INTO removals VALUES(?,?,?)', src.id, p, now())
          run('UPDATE sources SET last_run=? WHERE id=?', now(), src.id)
        })
        return { added: plan.added.length, changed: plan.changed.length, same: plan.same, removals_waiting: plan.removed.length, warning: plan.warning }
      })
    },
    removals: () => all(`SELECT r.*, s.name AS source FROM removals r JOIN sources s ON s.id=r.source_id
      JOIN verified_files f ON f.origin=s.id AND f.path=s.id || '/' || r.path ORDER BY r.path`),
    remove(srcId, paths) {
      allowOrigin(srcId)
      for (const p of paths) {
        if (!get('SELECT 1 FROM removals WHERE source_id=? AND path=?', srcId, p)) refuse(409, 'not_waiting_for_removal')
        const path = `${srcId}/${p}`, live = place(dirs.content, path), before = place(dirs.previous, path)
        if (existsSync(live)) { mkdirSync(dirname(before), { recursive: true }); renameSync(live, before) }
        run('DELETE FROM files WHERE path=?', path); run('DELETE FROM removals WHERE source_id=? AND path=?', srcId, p)
      }
    },
    check: () => job('integrity', 'library', async (signal, step) => {
      const list = api.files(), bad = [], withheld = get('SELECT count(*) n FROM files').n - list.length
      let done = 0
      for (const f of list) {
        if (signal.aborted) throw Error('stopped')
        const live = place(dirs.content, f.path)
        const good = existsSync(live) && statSync(live).size === f.bytes && await digest(live) === f.sha256
        if (!good) bad.push(f.path)
        run('UPDATE files SET missing=? WHERE id=?', good ? null : now(), f.id)
        step(++done, list.length)
      }
      fleet.alarm(null, 'content_damaged', 'bad', bad.length > 0, bad.length ? String(bad.length) : '')
      store.set('integrity', { at: now(), files: list.length, bad: bad.length, withheld })
      return { files: list.length, bad: bad.slice(0, 100) }
    }),
    async goBack(id) {
      const f = get('SELECT * FROM files WHERE id=?', id) ?? refuse(404, 'file_unavailable'), before = place(dirs.previous, f.path), live = place(dirs.content, f.path)
      allowOrigin(f.origin)
      if (!existsSync(before)) refuse(409, 'no_earlier_version')
      const sum = await digest(before), size = statSync(before).size, part = join(dirs.staging, randomUUID())
      if (!get('SELECT 1 FROM file_provenance WHERE file_id=? AND previous_sha256=? AND sha256=?', id, sum, f.sha256)) refuse(409, 'no_earlier_version')
      mkdirSync(dirs.staging, { recursive: true }); mkdirSync(dirname(live), { recursive: true })
      retireCopy(id, f.sha256)
      if (existsSync(live)) renameSync(live, part)
      renameSync(before, live)
      if (existsSync(part)) renameSync(part, before)
      tx(() => {
        run('UPDATE files SET sha256=?, bytes=?, public=CASE WHEN sha256=? THEN public ELSE 0 END, missing=NULL WHERE id=?', sum, size, sum, id)
        recordCopy(id, f.sha256)
      })
    },
    path(f) {
      const row = get('SELECT path FROM verified_files WHERE id=? AND sha256=? AND missing IS NULL', f.id, f.sha256)
      if (!row) refuse(409, 'reserved_source')
      return place(dirs.content, row.path)
    },
    async manifest(profile) {
      const p = get('SELECT * FROM profiles WHERE id=?', profile) ?? refuse(404, 'profile_unavailable')
      return { schema: 'liferaft.content-manifest/1', profile: p.id, name: p.name, version: `${p.name} ${p.version}`, files: all('SELECT f.id, f.path, f.bytes, f.sha256, f.kind, f.lang, f.public FROM verified_files f JOIN profile_files x ON x.file_id=f.id WHERE x.profile_id=? AND f.missing IS NULL ORDER BY f.path', p.id).map(f => ({ ...f, path: f.path.slice(37), public: !!f.public })) }
    },

    // A package for somebody else begins empty. Only files that were approved for everyone, with a license, get in.
    // Then the finished package is read again and searched for everything this household wrote down here.
    package(b, by) {
      const id = randomUUID(), profile = b.profile_id && (get('SELECT * FROM profiles WHERE id=?', b.profile_id) ?? refuse(404, 'profile_unavailable'))
      const selection = () => {
        if (!profile) return []
        const rows = all(`SELECT f.* FROM profile_files x LEFT JOIN verified_files f ON f.id=x.file_id
                          WHERE x.profile_id=? ORDER BY f.path`, profile.id)
        if (rows.some(f => !f.id)) refuse(409, 'reserved_source')
        return rows
      }
      const files = selection()
      const no = files.filter(f => !f.public || !f.license.trim() || f.missing)
      if (no.length) refuse(409, 'files_not_approved', Object.fromEntries(no.slice(0, 20).map(f => [f.path.slice(37), f.missing ? 'damaged' : !f.public ? 'private' : 'no_license'])))
      const names = files.map(f => f.path.slice(37)), twice = names.find((n, i) => names.indexOf(n) !== i)
      if (twice) refuse(409, 'same_name_twice', { [twice]: 'twice' })
      run('INSERT INTO deployments(id,kind,product,label,profile_id,created,created_by) VALUES(?,?,?,?,?,?,?)', id, b.kind, b.product, b.label, profile?.id ?? null, now(), by)
      return { id, ...job('package', id, async (signal, step) => {
        const list = [], out = join(dirs.packages, `${id}.zip`), part = `${out}.part`
        mkdirSync(dirs.packages, { recursive: true })
        const settings = { schema: 'liferaft.clean-package/1', product: b.product, kind: b.kind, first_setup_required: true, command_enrollment: null, created_by: 'Robel', languages: ['en', 'es'], ...(b.kind === 'demonstration' ? { demonstration: true } : {}) }
        const read = START[b.kind]
        const small = [['settings.json', JSON.stringify(settings, null, 2) + '\n'], ['START-HERE.txt', read.en], ['EMPIEZA-AQUI.txt', read.es], ['LICENSES.txt', files.map(f => `${f.path.slice(37)}\n  ${f.license}\n`).join('\n') || 'No extra files are included.\n']]
        try {
          const zip = await zipper(part)
          step(0, files.length + small.length + 1)
          let done = 0
          for (const [n, t] of small) { list.push(await zip.text(n, t)); step(++done, files.length + small.length + 1) }
          for (const f of files) {
            if (signal.aborted) throw Error('stopped')
            const e = await zip.file(`content/${f.path.slice(37)}`, place(dirs.content, f.path))
            if (e.sha256 !== f.sha256) refuse(409, 'file_changed', { [f.path.slice(37)]: 'damaged' })
            list.push(e); step(++done, files.length + small.length + 1)
          }
          await zip.text('MANIFEST.json', JSON.stringify({ schema: 'liferaft.package-manifest/1', files: list }, null, 2) + '\n')
          await zip.end()
          const found = await search(part, files.map(f => [f.path.slice(37), place(dirs.content, f.path)]), api.secrets())
          const sum = await digest(part), report = { checked_at: now(), sha256: sum, files: list.length, looked_for: found.looked_for, unpacked_archives: found.unpacked_archives, found: found.found, clean: found.found.length === 0 }
          if (!report.clean) { run('UPDATE deployments SET report=? WHERE id=?', JSON.stringify(report), id); refuse(409, 'private_data_found', Object.fromEntries(found.found.map(k => [k, 'found']))) }
          // No await between rechecking the exact selection and publishing the package.
          tx(() => {
            if (signal.aborted) throw Error('stopped')
            if (profile && (!get('SELECT 1 FROM profiles WHERE id=? AND version=?', profile.id, profile.version)
              || JSON.stringify(selection()) !== JSON.stringify(files))) refuse(409, 'file_changed')
            renameSync(part, out)
            run('UPDATE deployments SET file=?, bytes=?, sha256=?, report=? WHERE id=?', `${id}.zip`, statSync(out).size, sum, JSON.stringify(report), id)
          })
          return report
        } finally { rmSync(part, { force: true }) }
      }) }
    },
    // What belongs to this household, by kind. The report only ever names the kind.
    secrets() {
      // A word that every package has in its own welcome text says nothing about anybody.
      const out = [], own = JSON.stringify(START).toLowerCase()
      const add = (kind, v) => { v = typeof v === 'string' ? v.trim() : ''; if (v.length >= 5 && !own.includes(v.toLowerCase())) out.push([kind, v]) }
      for (const u of all('SELECT name FROM users')) add('account name', u.name)
      for (const d of all('SELECT id,name,fingerprint,public_key,notes FROM devices')) { add('device name', d.name); add('device number', d.id); add('device key', d.fingerprint); add('device key', d.public_key); add('device note', d.notes) }
      for (const g of all('SELECT name,about FROM groups')) { add('group name', g.name); add('group note', g.about) }
      for (const i of all('SELECT name,location,notes FROM items')) { add('supply', i.name); add('supply place', i.location); add('supply note', i.notes) }
      for (const i of all('SELECT title,summary,outcome FROM incidents')) { add('incident', i.title); add('incident', i.summary); add('incident', i.outcome) }
      for (const i of all('SELECT text FROM incident_log')) add('incident', i.text)
      for (const i of all('SELECT config FROM integrations')) for (const v of Object.values(JSON.parse(i.config)).flat()) add('integration', v)
      for (const s of all('SELECT id,folder FROM sources')) { add('import folder', s.folder); add('import folder', s.id) }
      add('server key', fleet.serverKeyOf()); add('server folder', dirs.data)
      for (const v of store.setting('public_urls', [])) add('server address', v)
      return out
    }
  }
  return api
}

const START = Object.fromEntries(Object.entries({
  fresh: ['a new Life Raft', 'un Life Raft nuevo'], gift: ['a Life Raft that is a gift', 'un Life Raft de regalo'], household: ['a Life Raft for another household', 'un Life Raft para otro hogar'],
  community: ['a Life Raft for a community', 'un Life Raft para una comunidad'], demonstration: ['a demonstration of Life Raft', 'una demostración de Life Raft'], managed: ['a Life Raft that its owner manages', 'un Life Raft que administra su dueño']
}).map(([k, [en, es]]) => [k, {
  en: `Life Raft\n\nThis package is for ${en}. It has no accounts, passwords, places or saved information from anybody else.\n\n1. Install Life Raft with the Life Raft Installer.\n2. The first person who sets it up becomes its owner and chooses the passwords.\n3. Copy the folder "content" to the memory card or drive if it is there.\n\nIt works without the internet, without an account and without the person who made it.\n\nCreated by Robel\n`,
  es: `Life Raft\n\nEste paquete es para ${es}. No tiene cuentas, contraseñas, lugares ni información guardada de otras personas.\n\n1. Instala Life Raft con el instalador de Life Raft.\n2. La primera persona que lo configure será su dueña y elegirá las contraseñas.\n3. Copia la carpeta "content" a la tarjeta de memoria o al disco, si está aquí.\n\nFunciona sin internet, sin una cuenta y sin la persona que lo hizo.\n\nCreado por Robel\n`
}]))

// A plain ZIP without compression. Dates are fixed, so that the same contents always give the same file.
async function zipper(path) {
  const out = createWriteStream(path, { flags: 'wx' }), dir = []
  let at = 0
  const put = async b => { at += b.length; if (at > 0xffff0000) refuse(409, 'package_too_large'); if (!out.write(b)) await once(out, 'drain') }
  const head = (sig, n, crc, size) => { const b = Buffer.alloc(sig === 0x04034b50 ? 30 : 46), c = sig === 0x04034b50 ? 4 : 6; b.writeUInt32LE(sig); if (c === 6) b.writeUInt16LE(20, 4); b.writeUInt16LE(20, c); b.writeUInt16LE(0x0800, c + 2); b.writeUInt16LE(0x21, c + 8); b.writeUInt32LE(crc, c + 10); b.writeUInt32LE(size, c + 14); b.writeUInt32LE(size, c + 18); b.writeUInt16LE(n.length, c + 22); return b }
  const add = async (name, size, crc, chunks) => {
    const n = Buffer.from(name), from = at, h = createHash('sha256')
    await put(head(0x04034b50, n, crc, size)); await put(n)
    let got = 0
    for await (const c of chunks) { h.update(c); got += c.length; await put(c) }
    if (got !== size) refuse(409, 'file_changed')
    const c = head(0x02014b50, n, crc, size); c.writeUInt32LE(from, 42); dir.push(Buffer.concat([c, n]))
    return { path: name, bytes: size, sha256: h.digest('hex') }
  }
  return {
    text: (name, t) => { const b = Buffer.from(t); return add(name, b.length, crc32(b), [b]) },
    async file(name, from) { let crc = 0, size = 0; for await (const c of createReadStream(from)) { crc = crc32(c, crc); size += c.length } return add(name, size, crc, createReadStream(from)) },
    async end() { const from = at; for (const d of dir) await put(d); const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50); e.writeUInt16LE(dir.length, 8); e.writeUInt16LE(dir.length, 10); e.writeUInt32LE(at - from, 12); e.writeUInt32LE(from, 16); await put(e); out.end(); await once(out, 'close') }
  }
}
// Reads the finished package in overlapping pieces and unpacks .zip, .gz, .tgz and .tar files inside it so nothing hides in an archive.
const UNSUPPORTED_ARCHIVES = /\.(?:7z|rar|xz|bz2|zst|lz4|cab)$/i
const MAX_ARCHIVE_DEPTH = 4, MAX_UNPACKED_BYTES = 128 * 2 ** 20

function scanBytes(buf, forms, found) {
  for (const [kind, f] of forms) if (!found.has(kind) && buf.includes(f)) found.add(kind)
}

function unpackZip(buf) {
  if (buf.length < 22) refuse(409, 'compressed_file_unreadable')
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) refuse(409, 'compressed_file_unreadable')
  const count = buf.readUInt16LE(eocd + 10), cdSize = buf.readUInt32LE(eocd + 12), cdOffset = buf.readUInt32LE(eocd + 16)
  if (cdOffset + cdSize > eocd) refuse(409, 'compressed_file_unreadable')
  const entries = []
  let pos = cdOffset
  for (let i = 0; i < count; i++) {
    if (pos + 46 > eocd || buf.readUInt32LE(pos) !== 0x02014b50) refuse(409, 'compressed_file_unreadable')
    const flags = buf.readUInt16LE(pos + 8), method = buf.readUInt16LE(pos + 10)
    const compSize = buf.readUInt32LE(pos + 20), uncompSize = buf.readUInt32LE(pos + 24)
    const nameLen = buf.readUInt16LE(pos + 28), extraLen = buf.readUInt16LE(pos + 30), commentLen = buf.readUInt16LE(pos + 32)
    const localOffset = buf.readUInt32LE(pos + 42)
    if (flags & 1) refuse(409, 'compressed_file_unreadable')
    if (compSize === 0xffffffff || uncompSize === 0xffffffff || localOffset === 0xffffffff) refuse(409, 'compressed_file_unreadable')
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8')
    pos += 46 + nameLen + extraLen + commentLen
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) refuse(409, 'compressed_file_unreadable')
    const lNameLen = buf.readUInt16LE(localOffset + 26), lExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + lNameLen + lExtraLen, dataEnd = dataStart + compSize
    if (dataEnd > buf.length) refuse(409, 'compressed_file_unreadable')
    entries.push({ name, method, raw: buf.subarray(dataStart, dataEnd), uncompSize })
  }
  return entries
}

function unpackTar(buf) {
  const entries = []
  let pos = 0
  while (pos + 512 <= buf.length) {
    const hdr = buf.subarray(pos, pos + 512)
    if (hdr.every(b => b === 0)) break
    const nameRaw = hdr.subarray(0, 100), prefixRaw = hdr.subarray(345, 500)
    const nul = b => { const i = b.indexOf(0); return (i < 0 ? b : b.subarray(0, i)).toString('utf8') }
    const name = [nul(prefixRaw), nul(nameRaw)].filter(Boolean).join('/')
    const sizeText = nul(hdr.subarray(124, 136)).trim()
    const size = sizeText ? Number.parseInt(sizeText, 8) : 0
    if (!Number.isFinite(size) || size < 0 || pos + 512 + size > buf.length) refuse(409, 'compressed_file_unreadable')
    const typeFlag = hdr[156]
    if (typeFlag === 0 || typeFlag === 48) entries.push({ name, data: buf.subarray(pos + 512, pos + 512 + size) })
    pos += 512 + Math.ceil(size / 512) * 512
  }
  return entries
}

const looksLikeTar = (name, buf) => /\.(?:tar|tgz|tar\.gz)$/i.test(name) || (buf.length >= 512 && buf.subarray(257, 262).equals(Buffer.from('ustar')))

function inspectBuffer(name, buf, forms, found, budget, depth) {
  scanBytes(Buffer.from(name, 'utf8'), forms, found)
  scanBytes(buf, forms, found)
  const lower = name.toLowerCase()
  if (UNSUPPORTED_ARCHIVES.test(lower)) refuse(409, 'compressed_file_unreadable')
  const isGz = /\.(?:gz|tgz)$/i.test(lower) || (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b && /\.(?:gz|tgz)$/i.test(lower))
  const isZip = /\.(?:zip)$/i.test(lower)
  const isTar = /\.tar$/i.test(lower)
  if (!isGz && !isZip && !isTar) return
  if (depth >= MAX_ARCHIVE_DEPTH) refuse(409, 'compressed_file_unreadable')
  if (isGz) {
    let out
    try { out = gunzipSync(buf, { maxOutputLength: budget.left }) } catch { refuse(409, 'compressed_file_unreadable') }
    budget.left -= out.length
    if (budget.left < 0) refuse(409, 'compressed_file_unreadable')
    scanBytes(out, forms, found)
    const innerName = lower.endsWith('.tgz') ? name.slice(0, -4) + '.tar' : name.replace(/\.gz$/i, '')
    if (looksLikeTar(innerName, out)) {
      for (const e of unpackTar(out)) inspectBuffer(e.name, e.data, forms, found, budget, depth + 1)
    } else if (/\.(?:zip|gz|tgz|tar)$/i.test(innerName) || UNSUPPORTED_ARCHIVES.test(innerName)) {
      inspectBuffer(innerName, out, forms, found, budget, depth + 1)
    }
  } else if (isZip) {
    for (const e of unpackZip(buf)) {
      let out
      if (e.method === 0) out = e.raw
      else if (e.method === 8) {
        try { out = inflateRawSync(e.raw, { maxOutputLength: budget.left }) } catch { refuse(409, 'compressed_file_unreadable') }
      } else refuse(409, 'compressed_file_unreadable')
      if (out.length !== e.uncompSize) refuse(409, 'compressed_file_unreadable')
      budget.left -= out.length
      if (budget.left < 0) refuse(409, 'compressed_file_unreadable')
      inspectBuffer(e.name, out, forms, found, budget, depth + 1)
    }
  } else if (isTar) {
    for (const e of unpackTar(buf)) inspectBuffer(e.name, e.data, forms, found, budget, depth + 1)
  }
}

async function readWhole(path, limit) {
  const chunks = []
  let total = 0
  for await (const c of createReadStream(path)) {
    total += c.length
    if (total > limit) refuse(409, 'compressed_file_unreadable')
    chunks.push(c)
  }
  return Buffer.concat(chunks)
}

async function search(file, entries, secrets) {
  const forms = secrets.flatMap(([kind, v]) => [Buffer.from(v), Buffer.from(v.toLowerCase()), Buffer.from(v, 'utf16le')].map(b => [kind, b])), longest = Math.max(0, ...forms.map(f => f[1].length)), found = new Set()
  let tail = Buffer.alloc(0)
  for await (const c of createReadStream(file, { highWaterMark: 1 << 20 })) {
    const b = Buffer.concat([tail, c])
    scanBytes(b, forms, found)
    tail = b.subarray(Math.max(0, b.length - longest))
  }
  const budget = { left: MAX_UNPACKED_BYTES }
  let unpacked = 0
  for (const [name, fullPath] of entries) {
    if (UNSUPPORTED_ARCHIVES.test(name)) refuse(409, 'compressed_file_unreadable', { [name]: 'damaged' })
    if (/\.(?:zip|gz|tgz|tar)$/i.test(name)) {
      try {
        const raw = await readWhole(fullPath, budget.left)
        inspectBuffer(name, raw, forms, found, budget, 0)
        unpacked++
      } catch (e) {
        if (e.message === 'compressed_file_unreadable') refuse(409, 'compressed_file_unreadable', { [name]: 'damaged' })
        throw e
      }
    }
  }
  return { looked_for: secrets.length, unpacked_archives: unpacked, found: [...found] }
}
