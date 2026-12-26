// A Command in a temporary folder, people who use it, and pretend devices that sign like real ones.
import assert from 'node:assert/strict'
import { randomUUID, generateKeyPairSync, sign, verify, createPublicKey, createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCommand } from '../server.mjs'

export const PASS = 'Synthetic test only 12345'
export async function command(t, o = {}) {
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), 'lr-command-')); let time = o.time ?? Date.now()
  const c = createCommand(join(dir, 'command.sqlite'), () => time, { deviceListener: true, ...o.options })
  await new Promise(r => c.server.listen(0, '127.0.0.1', r)); await new Promise(r => c.deviceServer.listen(0, '127.0.0.1', r))
  let open = true
  const stop = async () => { if (!open) return; open = false; c.server.closeAllConnections(); c.deviceServer.closeAllConnections(); await new Promise(r => c.deviceServer.close(r)); await new Promise(r => c.server.close(r)) }
  t.after(async () => { await stop(); if (!o.dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) })
  const origin = 'http://127.0.0.1:' + c.server.address().port, door = 'http://127.0.0.1:' + c.deviceServer.address().port
  function person() {
    let cookie = '', csrf = ''
    const ask = async (method, path, body, headers = {}) => {
      const r = await fetch(`${origin}/api/v1/${path}`, { method, headers: { cookie, ...(body ? { origin, 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': randomUUID() } : {}), ...headers }, body: body && JSON.stringify(body) })
      const j = r.headers.get('content-type') === 'application/json' ? await r.json() : Buffer.from(await r.arrayBuffer())
      if (j.csrf) csrf = j.csrf; if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
      return { status: r.status, j, code: j.error?.code }
    }
    return { get: (p, s = 200) => ask('GET', p).then(r => { assert.equal(r.status, s, `${p} ${r.code}`); return r.j }), post: (p, b, s = 200, h) => ask('POST', p, b, h).then(r => { assert.equal(r.status, s, `${p} ${r.code} ${JSON.stringify(r.j.error?.field_errors)}`); return r.j }), code: (p, b) => ask(b ? 'POST' : 'GET', p, b).then(r => r.code) }
  }
  const owner = person()
  if (!o.old) { const s = await owner.post('setup', { code: c.setupCode, password: PASS }); owner.codes = s.recovery_codes }
  return { ...c, dir, origin, door, person, owner, stop, advance: n => { time += n }, now: () => time }
}
export const STATUS = { firmware: '0.1.0-alpha.7', board: 'pretend', content_version: null, supports: ['refresh_status', 'self_test', 'restart', 'sync_content'], languages: ['en', 'es'], battery: { percent: null, state: 'unknown' }, undervoltage: null, storage: null, selftest: null, backup: null, restore_tested: null, radio: null, guest_wifi: null, returned_update: null }
export async function device(c, name = 'Pretend Mini') {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519'), der = publicKey.export({ type: 'spki', format: 'der' }), fingerprint = createHash('sha256').update(der).digest('hex')
  const send = async (route, purpose, b, extra = {}) => { const raw = JSON.stringify(b), r = await fetch(`${c.door}/api/v1/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Life-Raft-Signature': sign(null, Buffer.from(`liferaft-${purpose}-v1\n${raw}`), privateKey).toString('base64'), ...extra }, body: raw }), bytes = Buffer.from(await r.arrayBuffer()); return { status: r.status, bytes, sig: r.headers.get('x-life-raft-signature'), j: r.headers.get('content-type') === 'application/json' ? JSON.parse(bytes) : null } }
  const { token_id, pairing_code, server_fingerprint } = await c.owner.post('enrollment/tokens', { product_type: 'Mini', ttl_sec: 600 }, 201)
  const claim = { token_id, pairing_code, public_key: der.toString('base64'), signature: sign(null, Buffer.from(['liferaft-command-v1', token_id, pairing_code, 'Mini'].join('\n')), privateKey).toString('base64') }
  assert.equal((await send('enrollment/claim', 'none', claim)).status, 202)
  assert.equal((await send('enrollment/claimed', 'claim', { token_id })).j.state, 'waiting')
  await c.owner.post('enrollment/commit', { token_id, name, confirmed_fingerprint: fingerprint }, 201)
  const me = (await send('enrollment/claimed', 'claim', { token_id })).j; assert.equal(me.state, 'approved')
  assert.equal(createHash('sha256').update(Buffer.from(me.server_key, 'base64')).digest('hex'), server_fingerprint)
  let counter = 0; const server = createPublicKey({ key: Buffer.from(me.server_key, 'base64'), type: 'spki', format: 'der' })
  const d = { id: me.device_id, fingerprint, send: (route, purpose, b) => send(route, purpose, b, { 'X-Life-Raft-Device': me.device_id }),
    body: (o = {}) => ({ schema: 'liferaft.checkin/1', counter: ++counter, clock: { unix: Math.floor(c.now() / 1000), quality: 'set' }, next_seconds: 300, sleeping: false, acks: [], ...o, status: { ...STATUS, ...o.status } }),
    async checkin(o, status = 200) { const r = await d.send('device/checkin', 'checkin', d.body(o)); assert.equal(r.status, status, r.bytes.toString()); if (status === 200) assert.ok(verify(null, Buffer.concat([Buffer.from('liferaft-checkin-answer-v1\n'), r.bytes]), server, Buffer.from(r.sig, 'base64'))); return r.j } }
  return d
}
export const job = async (c, id) => { for (let i = 0; i < 400; i++) { const j = (await c.owner.get('content')).jobs.find(j => j.id === id); if (j && j.state !== 'running') return j; await new Promise(r => setTimeout(r, 25)) } throw Error('job did not end') }

