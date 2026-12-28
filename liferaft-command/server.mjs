// Life Raft Command. Created by Robel.
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { randomUUID } from 'node:crypto'
import { createReadStream, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { openStore, sha } from './src/store.mjs'
import { accounts, may, ROLES, RECENT, secret, weak } from './src/accounts.mjs'
import { fleet as devices } from './src/fleet.mjs'
import { library } from './src/content.mjs'
import { backups, integrations, restore, serverKeys } from './src/system.mjs'
import { routes } from './src/routes.mjs'
import { fields, Refusal, refuse, name as goodName } from './src/check.mjs'

export const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png', json: 'application/json' }
const PAGES = new Map([['/', 'index.html'], ...['app.js', 'pages.js', 'texts.js', 'qr.js', 'tokens.css', 'style.css', 'icon.png'].map(f => ['/' + f, f])])
const KEY = /^[0-9a-f-]{36}$/

// options: data (folder for everything that is kept), origins (the exact addresses people use), secure (they are https), fetcher (for tests)
export function createCommand(filename, now = Date.now, options = {}) {
  const store = openStore(filename, now), kept = filename !== ':memory:', data = options.data ?? (kept ? dirname(resolve(filename)) : options.temp ?? process.cwd())
  const dirs = { data, import: options.import ?? join(data, 'import'), content: join(data, 'content'), staging: join(data, 'staging'), previous: join(data, 'previous'), packages: join(data, 'packages'), backups: join(data, 'backups'), device_listener: !!options.deviceListener }
  if (options.data || kept) for (const d of ['import', 'content', 'previous']) mkdirSync(dirs[d], { recursive: true, mode: 0o700 })
  const keys = serverKeys(options.data || kept ? data : null), users = accounts(store, now), fleet = devices(store, now, keys), lib = library(store, now, dirs, fleet), saves = backups(store, now, dirs), links = integrations(store, now, keys, dirs, options.fetcher)
  const started = now(), table = routes({ store, fleet, users, lib, saves, links, dirs, now, version: VERSION, started })
  // Answers with a secret in them stay in memory, for a retry within ten minutes. The others are kept in the database.
  const secrets = new Map(), busy = new Set()
  let setup = users.any() ? null : secret()
  if (options.origins) store.set('public_urls', options.origins)

  const head = res => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    if (options.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000')
  }
  const send = (res, status, body, extra = {}) => { const b = Buffer.from(JSON.stringify(body)); res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': b.length, ...extra }); res.end(b) }
  const fail = (res, e) => {
    if (res.headersSent) return res.destroy()
    const known = e instanceof Refusal, status = known ? e.status : 500, code = known ? e.message : 'local_error'
    if (!known) (options.log ?? (() => {}))(e)
    send(res, status, { error: { code, message: code.replaceAll('_', ' '), field_errors: known ? e.fields : {}, retryable: status >= 500, request_id: randomUUID() } })
  }
  async function read(req, most) {
    if (req.headers['content-type'] !== 'application/json') refuse(403, 'invalid_request')
    if (Number(req.headers['content-length']) > most) refuse(413, 'too_large')
    let size = 0; const chunks = []
    for await (const c of req) { size += c.length; if (size > most) refuse(413, 'too_large'); chunks.push(c) }
    const raw = Buffer.concat(chunks); let b
    try { b = JSON.parse(raw) } catch { refuse(400, 'invalid_json') }
    if (!b || typeof b !== 'object' || Array.isArray(b)) refuse(400, 'invalid_body')
    return { raw, b }
  }
  const give = (res, file) => { const size = statSync(file.path).size; res.writeHead(200, { 'Content-Type': file.type, 'Content-Length': size, 'Content-Disposition': `attachment; filename="${file.name}"` }); createReadStream(file.path).on('error', () => res.destroy()).pipe(res) }

  // What devices may ask. They prove who they are with their key. There are no cookies here.
  async function fromDevice(req, res, route, publicOnly) {
    if (!['enrollment/claim', 'enrollment/claimed', 'device/checkin', 'device/manifest', 'device/file'].includes(route)) return false
    const { raw, b } = await read(req, 32768)
    fleet.tidy()
    if (route === 'enrollment/claim') { const r = fleet.claim(b); store.audit('device', 'Key awaiting review', b.token_id); send(res, 202, r) }
    else if (route === 'enrollment/claimed') send(res, 200, fleet.claimed(req.headers, raw, b))
    else if (route === 'device/checkin') { const a = store.tx(() => fleet.checkin(req.headers, raw, b)); res.writeHead(200, { 'Content-Type': 'application/json', 'X-Life-Raft-Signature': a.signature, 'Content-Length': a.bytes.length }); res.end(a.bytes) }
    else {
      const d = fleet.device(req.headers, raw, route === 'device/file' ? 'file' : 'manifest')
      // A device only gets a collection that somebody asked it to copy, until that request expires.
      // Check here as well as in the periodic sweep, and again before giving out the answer.
      const asked = () => store.all("SELECT a.params FROM actions a JOIN devices d ON d.id=a.device_id WHERE a.device_id=? AND d.revoked IS NULL AND a.type='sync_content' AND a.state IN ('sent','accepted') AND a.expires>?", d.id, now()).some(a => JSON.parse(a.params).profile_id === b.profile_id)
      if (!asked()) refuse(403, 'device_denied')
      const m = await lib.manifest(b.profile_id)
      if (!asked()) refuse(403, 'device_denied')
      // The separate device-only HTTP listener is always unencrypted, even
      // when the administrative listener is configured for HTTPS.
      if (publicOnly) m.files = m.files.filter(f => f.public === true)
      if (route === 'device/manifest') { const a = fleet.answer('manifest', m); res.writeHead(200, { 'Content-Type': 'application/json', 'X-Life-Raft-Signature': a.signature, 'Content-Length': a.bytes.length }); res.end(a.bytes) }
      else { const f = m.files.find(f => f.id === b.file_id) ?? refuse(404, 'file_unavailable'); give(res, { path: lib.path(store.get('SELECT * FROM files WHERE id=?', f.id)), name: 'file', type: 'application/octet-stream' }) }
    }
    return true
  }

  const cookie = (res, id) => res.setHeader('Set-Cookie', `lr_session=${id ?? ''}; Path=/; HttpOnly; SameSite=Strict${options.secure ? '; Secure' : ''}${id ? '' : '; Max-Age=0'}`)
  const describe = s => ({ authenticated: !!s, setup: !users.any(), ...(s ? { csrf: s.csrf, name: s.name, role: s.role, permissions: ROLES[s.role], must_change: s.must_change, recent_until: s.auth + RECENT, server_time: now(), version: VERSION, site_name: store.setting('site_name', ''), emergency: store.setting('emergency', null), recovery_left: s.role === 'support' ? null : store.get('SELECT count(*) n FROM recovery WHERE user_id=? AND used IS NULL', s.user).n } : {}) })

  async function handle(req, res) {
    head(res)
    try {
      const url = new URL(req.url, 'http://x'), post = req.method === 'POST', origins = options.origins ?? [`http://127.0.0.1:${server.address().port}`]
      if (req.url === '/healthz' && req.method === 'GET') { store.get('SELECT 1'); return send(res, 200, { status: 'ok' }) }
      const origin = req.headers.origin, site = origins.find(o => new URL(o).host === req.headers.host)
      if (!site || origin && origin !== site) refuse(403, 'invalid_origin')
      if (!post && req.method !== 'GET') refuse(405, 'method_denied')
      if (!post && PAGES.has(url.pathname)) { const f = PAGES.get(url.pathname), b = readFileSync(new URL('./web/' + f, import.meta.url)); res.writeHead(200, { 'Content-Type': TYPES[f.split('.').pop()], 'Content-Length': b.length }); return res.end(b) }
      if (!url.pathname.startsWith('/api/v1/')) refuse(404, 'missing')
      const route = url.pathname.slice(8)
      if (post && await fromDevice(req, res, route, false)) return
      const sid = req.headers.cookie?.match(/(?:^|; *)lr_session=([\w-]+)/)?.[1], s = users.of(sid), from = req.socket.remoteAddress ?? ''
      if (!post && route === 'session') return send(res, 200, describe(s))
      if (post && origin !== site) refuse(403, 'invalid_request')
      const { b } = post ? await read(req, 65536) : { b: Object.fromEntries(url.searchParams) }
      if (post && ['login', 'setup', 'recover', 'support'].includes(route)) {
        if (users.busy(from)) refuse(429, 'wait_one_minute')
        let opened, codes
        if (route === 'setup') {
          if (users.any() || !setup || b.code !== setup) refuse(403, 'setup_denied')
          const bad = weak(b.password); if (bad) refuse(400, bad)
          if (b.name !== undefined && !goodName(b.name)) refuse(400, 'check_these_fields', { name: 'invalid' })
          store.tx(() => { const u = users.add(b.name?.trim() || 'Owner', 'admin', b.password, { change: 0 }); codes = users.newCodes(u); store.audit(b.name?.trim() || 'Owner', 'Owner created', u) })
          setup = null
          opened = users.open(users.signIn(undefined, b.password))
        } else if (route === 'login') {
          const u = typeof b.password === 'string' && b.password.length <= 256 ? users.signIn(b.name === '' ? undefined : b.name, b.password) : null
          if (!u) { store.audit('unknown', 'Sign-in failed'); refuse(401, 'sign_in_failed') }
          opened = users.open(u)
        } else if (route === 'recover') {
          const bad = weak(b.password); if (bad) refuse(400, bad)
          const u = store.tx(() => users.recover(b.name === '' ? undefined : b.name, b.code, b.password))
          if (!u) { store.audit('unknown', 'Recovery failed'); refuse(401, 'recovery_failed') }
          store.audit(u.name, 'Recovery code used', u.id); opened = users.open(u)
        } else { opened = users.support.enter(b.code) ?? refuse(401, 'sign_in_failed') }
        users.calm(from); if (sid) users.sessions.delete(sid)
        store.audit(opened.s.name, 'Signed in'); cookie(res, opened.id)
        return send(res, 200, { ...describe(opened.s), ...(codes ? { recovery_codes: codes } : {}) })
      }
      if (!s) refuse(401, 'sign_in_required')
      if (post && req.headers['x-csrf-token'] !== s.csrf) refuse(403, 'request_denied')
      // The page's own refreshing doesn't keep somebody signed in.
      if (req.headers['x-refresh'] !== '1') s.last = now()
      if (post && route === 'logout') { users.sessions.delete(sid); cookie(res, null); return send(res, 200, { signed_out: true }) }
      const r = table.get(post ? route : `get ${route}`) ?? refuse(404, 'missing')
      if (s.must_change && route !== 'account/password') refuse(403, 'change_password_first')
      if (r.permission ? !may(s, r.permission) : s.role === 'support') refuse(403, 'not_allowed')
      const recent = () => { if (now() - s.auth >= RECENT) refuse(403, 'sign_in_again') }
      if (!post) { const out = await r.handler(b, s, {}); return r.raw ? give(res, out) : send(res, 200, out) }
      if (r.recent) recent()
      const x = { from, recent, key: req.headers['idempotency-key'], forget: (k, result) => { const o = secrets.get(`${k} ${s.user}`); if (o) o.result = result } }
      fields(b, r.shape, r.loose)
      if (r.free) return send(res, 200, await r.handler(b, s, x))
      // The same number for the same request gives the same answer and does nothing twice.
      if (!KEY.test(x.key ?? '')) refuse(400, 'request_id_required')
      const mark = `${x.key} ${s.user}`, sum = sha(route + JSON.stringify(b)), t = now()
      for (const [k, v] of secrets) if (t >= v.until) secrets.delete(k)
      fleet.tidy(); store.run('DELETE FROM requests WHERE until<=?', t)
      const before = secrets.get(mark) ?? store.get('SELECT * FROM requests WHERE key=? AND user_id=?', x.key, s.user)
      if (before) { if (before.digest !== sum) refuse(409, 'request_id_reused'); return send(res, before.status, typeof before.result === 'string' ? JSON.parse(before.result) : before.result) }
      if (busy.has(mark)) refuse(409, 'still_working')
      const status = r.status ?? 200, keep = result => { if (r.secret || !r.permission) secrets.set(mark, { digest: sum, status, result, until: t + 600000 }); else store.run('INSERT INTO requests VALUES(?,?,?,?,?,?)', x.key, s.user, sum, status, JSON.stringify(result), t + 86400000); return result }
      busy.add(mark)
      try { send(res, status, r.wait ? keep(await r.handler(b, s, x)) : store.tx(() => keep(r.handler(b, s, x)))) } finally { busy.delete(mark) }
    } catch (e) { fail(res, e) }
  }
  const limits = { requestTimeout: 30000, headersTimeout: 10000, keepAliveTimeout: 5000, maxHeaderSize: 16384 }
  const server = options.tls ? https.createServer({ ...options.tls, ...limits, minVersion: 'TLSv1.2' }, handle) : http.createServer(limits, handle)
  // A door for devices only. No pages, no accounts, no cookies.
  const deviceServer = http.createServer(limits, async (req, res) => { head(res); try { if (req.method !== 'POST' || !req.url.startsWith('/api/v1/') || !await fromDevice(req, res, req.url.slice(8), true)) refuse(404, 'missing') } catch (e) { fail(res, e) } })
  server.maxConnections = deviceServer.maxConnections = 200
  const timer = options.timers && setInterval(() => {
    try {
      fleet.sweep(); fleet.tidy()
      for (const src of store.all('SELECT * FROM sources WHERE enabled=1 AND every_hours IS NOT NULL')) if (now() - (src.last_run ?? 0) >= src.every_hours * 3600000) { try { store.run('UPDATE sources SET last_run=? WHERE id=?', now(), src.id); lib.sync(src.id) } catch (e) { if (!(e instanceof Refusal)) throw e } }
    } catch (e) { (options.log ?? (() => {}))(e) }
  }, 60000)
  server.on('close', () => { clearInterval(timer); for (const c of lib.stop.values()) c.abort(); store.db.close() })
  return { server, deviceServer, setupCode: setup, store, version: VERSION }
}

// Only this computer can open it, unless somebody sets it up for the home network, and then only encrypted.
export function plan(env = process.env) {
  const host = env.LR_COMMAND_HOST || '127.0.0.1', port = Number(env.LR_COMMAND_PORT || 4317), home = host === '127.0.0.1' || host === '::1'
  const origins = (env.LR_COMMAND_ORIGIN || '').split(',').map(o => o.trim()).filter(Boolean), proxy = env.LR_COMMAND_TLS_PROXY === '1', cert = env.LR_COMMAND_TLS_CERT, key = env.LR_COMMAND_TLS_KEY
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('LR_COMMAND_PORT must be a port number.')
  for (const o of origins) if (new URL(o).origin !== o) throw Error('LR_COMMAND_ORIGIN must be an address like https://command.home.arpa, without anything after it.')
  if (!home) {
    if (!origins.length) throw Error('Set LR_COMMAND_ORIGIN to the exact address people will open.')
    if (!proxy && !(cert && key)) throw Error('On a network, Command needs encryption: set LR_COMMAND_TLS_CERT and LR_COMMAND_TLS_KEY, or LR_COMMAND_TLS_PROXY=1 behind your own https proxy.')
  }
  const secure = origins.length > 0 && origins.every(o => o.startsWith('https://'))
  if (!home && !secure) throw Error('LR_COMMAND_ORIGIN must begin with https:// on a network.')
  const device = env.LR_COMMAND_DEVICE_PORT ? { port: Number(env.LR_COMMAND_DEVICE_PORT), host: env.LR_COMMAND_DEVICE_HOST || host } : null
  return { host, port, device, data: env.LR_COMMAND_DATA || join(homedir(), '.liferaft-command'), options: { origins: origins.length ? origins : undefined, secure, tls: cert && key ? { cert: readFileSync(cert), key: readFileSync(key) } : undefined, import: env.LR_COMMAND_IMPORT || undefined, deviceListener: !!device, timers: true, log: e => console.error(new Date().toISOString(), e.message) } }
}
const free = (port, host) => new Promise((ok, no) => { const s = net.createServer(); s.once('error', no); s.listen(port, host, () => s.close(ok)) })

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv[2] === 'restore') {
      const data = process.env.LR_COMMAND_DATA || join(homedir(), '.liferaft-command')
      const port = Number(process.env.LR_COMMAND_PORT || 4317), host = process.env.LR_COMMAND_HOST || '127.0.0.1'
      process.umask(0o077); mkdirSync(data, { recursive: true, mode: 0o700 })
      try { await free(port, host) } catch { throw Error(`Port ${port} is in use. Is Life Raft Command already running?`) }
      let phrase = ''; process.stdin.setEncoding('utf8'); console.log('Type the passphrase of the backup, then press Enter.')
      for await (const c of process.stdin) { phrase += c; if (phrase.includes('\n')) break }
      const r = restore(resolve(process.argv[3] ?? ''), phrase.replace(/\r?\n[\s\S]*$/, ''), data)
      console.log(`Restored: ${r.users} people and ${r.devices} devices. What was there before is in ${r.kept}`); process.exit(0)
    }
    const p = plan()
    if (process.argv[2] === 'health') {
      // Asks the running Command on this computer. A certificate for another name is fine here: nothing is sent.
      const ask = (p.options.tls ? https : http).get({ host: '127.0.0.1', port: p.port, path: '/healthz', rejectUnauthorized: false, timeout: 4000 }, r => process.exit(r.statusCode === 200 ? 0 : 1))
      ask.on('error', () => process.exit(1)); ask.on('timeout', () => process.exit(1)); await new Promise(() => {})
    }
    process.umask(0o077); mkdirSync(p.data, { recursive: true, mode: 0o700 })
    // Never open the database of a Command that is still running.
    try { await free(p.port, p.host) } catch { throw Error(`Port ${p.port} is in use. Is Life Raft Command already running?`) }
    const { server, deviceServer, setupCode } = createCommand(join(p.data, 'command.sqlite'), Date.now, { ...p.options, data: p.data })
    server.listen(p.port, p.host, () => {
      console.log(`Life Raft Command ${VERSION}   ${p.options.origins?.[0] ?? `http://127.0.0.1:${p.port}`}/`)
      if (setupCode) console.log('Private first-run code (keep this window private)', setupCode)
    })
    if (p.device) deviceServer.listen(p.device.port, p.device.host, () => console.log(`Devices check in at port ${p.device.port}`))
    const stop = () => { deviceServer.close(); server.close(() => process.exit(0)); server.closeIdleConnections(); setTimeout(() => process.exit(0), 5000).unref() }
    process.on('SIGTERM', stop); process.on('SIGINT', stop)
  } catch (e) { console.error(e.status ? e.message.replaceAll('_', ' ') : e.message); process.exit(1) }
}
