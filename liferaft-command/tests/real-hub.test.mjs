// The hub's own program against this server. Needs the Raspberry Pi project's finished program in Linux on this PC:
//   LR_HUB=/home/…/liferaft node --test tests/real-hub.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { command } from './pretend.mjs'
const HUB = process.env.LR_HUB, here = new URL('.', import.meta.url).pathname.slice(1).replace(/^([A-Za-z]):/, (_, d) => '/mnt/' + d.toLowerCase()).replaceAll('%20', ' ')

test('a real hub pairs, checks in and does what it was asked, and only what its owner allows', { skip: HUB ? false : 'LR_HUB does not name the program', timeout: 90000 }, async t => {
  const c = await command(t), sent = [], waiting = new Map(); let next = 0, cookie = '', cut = false
  const p = spawn('wsl.exe', ['-d', 'Ubuntu', '--', 'unshare', '-Urn', 'bash', '-c', `ip link set lo up; ip addr add 10.9.9.9/32 dev lo; exec python3 '${here}real-hub.py' '${HUB}'`], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, MSYS_NO_PATHCONV: '1' } })
  t.after(() => p.stdin.end())
  const password = await new Promise((yes, no) => {
    p.on('exit', () => no(Error('the hub ended')))
    createInterface({ input: p.stdout }).on('line', async line => {
      const m = JSON.parse(line)
      if (m.password) return yes(m.password)
      if ('id' in m) return waiting.get(m.id)(m)
      const body = Buffer.from(m.body, 'base64'); sent.push({ path: m.path, body: JSON.parse(body) })
      const r = cut ? { status: 502, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) } : await fetch(c.door + m.path, { method: 'POST', headers: { ...m.headers, 'Content-Type': 'application/json' }, body })
      p.stdin.write(JSON.stringify({ relay: m.relay, status: r.status, signature: r.headers.get('x-life-raft-signature'), body: Buffer.from(await r.arrayBuffer()).toString('base64') }) + '\n')
    })
  })
  const hub = (path, form) => new Promise(yes => { const id = next++; waiting.set(id, yes); p.stdin.write(JSON.stringify({ id, path, form, cookie }) + '\n') })
  const until = async (what, look) => { for (let i = 0; i < 100; i++) { const r = await look(); if (r) return r; await new Promise(r => setTimeout(r, 200)) } throw Error('never: ' + what) }
  cookie = (await hub('/signin', { password })).cookie; assert.ok(cookie)
  const page = async () => (await hub('/hub/command')).text, key = /name="key" value="([^"]+)"/.exec(await page())[1], go = form => hub('/hub/command', { key, ...form })
  assert.match(await page(), /tell anything to any server/); assert.equal(sent.length, 0)

  const { expires_at, token_id, pairing_code, server_fingerprint } = await c.owner.post('enrollment/tokens', { product_type: 'Pi', ttl_sec: 600 }, 201)
  assert.equal((await go({ do: 'join', address: '10.9.9.9:4318', code: JSON.stringify({ id: token_id, code: pairing_code, server: server_fingerprint }) })).to, '/hub/command?done=command-joining')
  const number = await until('the number to compare', async () => /<code>([0-9a-f ]{79})<\/code>/.exec(await page())?.[1].replaceAll(' ', '')), waits = (await c.owner.get('devices')).pending[0]
  assert.equal(number, waits.fingerprint)
  const { device: { id } } = await c.owner.post('enrollment/commit', { token_id, name: 'Real hub', confirmed_fingerprint: number }, 201)
  await go({ do: 'now' }); await until('connected', async () => (await page()).includes('Connected'))
  const look = async () => (await c.owner.get('device?id=' + id)), first = await until('a first check-in', async () => { const d = await look(); return d.device.status && d }); assert.equal(first.device.contact, 'online'); assert.match(first.device.status.firmware, /^2\.0\.0/)
  assert.deepEqual(first.device.status.supports, ['refresh_status']); assert.equal(first.device.status.selftest, null)

  const ask = (type, s = 202) => c.owner.post('actions/queue', { device_ids: [id], type, params: {} }, s), state = async a => (await look()).actions.find(x => x.id === a).state
  await ask('restart', 409)                     // its owner hasn't allowed that
  const a = (await ask('refresh_status')).items[0].id; await go({ do: 'now' }); await until('done', async () => await state(a) === 'done')
  await go({ do: 'restarts', on: '1' }); await until('allowed', async () => (await look()).device.status.supports.includes('restart'))
  const b = (await ask('restart')).items[0].id; await go({ do: 'now' }); await until('accepted', async () => await state(b) !== 'queued' && await state(b) !== 'sent')
  // Command is away for a while. The hub says so, and goes on.
  cut = true; await go({ do: 'now' }); await until('trouble', async () => (await page()).includes('No contact')); cut = false; await go({ do: 'now' }); await until('back', async () => (await page()).includes('Connected'))
  // Command takes the hub off its list
  await c.owner.post('devices/revoke', { device_id: id }); await go({ do: 'now' }); await until('denied', async () => (await page()).includes('know this hub'))
  assert.equal((await go({ do: 'leave' })).to, '/hub/command?done=command-left'); assert.match(await page(), /tell anything to any server/)
  const all = JSON.stringify(sent.filter(s => s.path.endsWith('checkin'))); for (const secret of [password, 'Life Raft Guest', '192.168']) assert.ok(!all.includes(secret), secret)
  assert.ok(expires_at)
})
