// Accounts, roles, remote actions, readiness, the library, clean packages and backups, with pretend devices and temporary folders.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { gzipSync, deflateRawSync, crc32 } from 'node:zlib'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync, unlinkSync, existsSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCommand, plan } from '../server.mjs'
import { restore } from '../src/system.mjs'
import { PASS, command, device, job } from './pretend.mjs'

test('the first preview database moves over, with a copy, its password and its devices', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-old-')); t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
  const { scryptSync } = await import('node:crypto'), db = new DatabaseSync(join(dir, 'command.sqlite'))
  db.exec(`CREATE TABLE owner(id INTEGER PRIMARY KEY CHECK(id=1), salt TEXT, digest BLOB); CREATE TABLE devices(id TEXT PRIMARY KEY, name TEXT, product TEXT, fingerprint TEXT UNIQUE, public_key TEXT, enrolled INTEGER, revoked INTEGER); CREATE TABLE events(id INTEGER PRIMARY KEY, at INTEGER, action TEXT, ref TEXT);`)
  db.prepare('INSERT INTO owner VALUES(1,?,?)').run('salt', scryptSync(PASS, 'salt', 32, { N: 65536, r: 8, p: 2, maxmem: 2 ** 27 })); db.prepare('INSERT INTO devices VALUES(?,?,?,?,?,?,NULL)').run(randomUUID(), 'Old Mini', 'Mini', 'a'.repeat(64), 'x', 1); db.prepare("INSERT INTO events(at,action,ref) VALUES(5,'Owner created','')").run(); db.close()
  const c = await command(t, { dir, old: true }); assert.equal(c.setupCode, null)
  await c.owner.post('login', { password: PASS })
  const d = await c.owner.get('devices'); assert.equal(d.items[0].name, 'Old Mini'); assert.equal(d.items[0].contact, 'never'); assert.equal(d.items[0].readiness, 'UNKNOWN')
  assert.ok((await c.owner.get('audit')).items.some(e => e.actor === 'before')); assert.ok(readdirSync(dir).some(f => f.startsWith('command.sqlite.before-')))
  await c.stop(); const again = await command(t, { dir, old: true }); await again.owner.post('login', { password: PASS }); await again.stop()
  const x = new DatabaseSync(join(dir, 'command.sqlite')); x.exec('PRAGMA user_version=99'); x.close(); assert.throws(() => createCommand(join(dir, 'command.sqlite')), /newer version/)
})
test('recovery codes work once, end other sessions, and are only kept as digests', async t => {
  const c = await command(t), p = c.person(), code = c.owner.codes[0]; assert.equal(c.owner.codes.length, 8)
  await p.post('recover', { name: 'Owner', code: 'AAAAA-AAAAA-AAAAA-AAAAA', password: 'Another synthetic one 7' }, 401)
  await p.post('recover', { name: 'Owner', code: code.toLowerCase(), password: 'Another synthetic one 7' })
  await c.owner.get('devices', 401); await p.get('devices'); await c.person().post('recover', { code, password: 'Yet another synthetic 8' }, 401)
  await c.person().post('login', { password: PASS }, 401); await c.person().post('login', { name: 'owner', password: 'Another synthetic one 7' })
  for (const f of readdirSync(c.dir).filter(f => f.startsWith('command.sqlite'))) { const b = readFileSync(join(c.dir, f)); for (const s of [code, code.replaceAll('-', ''), PASS]) assert.ok(!b.includes(s), f) }
})
test('every request is refused without the right role, and people only see their own groups', async t => {
  const c = await command(t), a = await device(c, 'Kitchen Mini'), b = await device(c, 'Cabin Mini'), { id: g } = await c.owner.post('groups/save', { name: 'Kitchen', about: '' })
  await c.owner.post('devices/edit', { device_id: a.id, name: 'Kitchen Mini', notes: '', groups: [g] })
  const made = {}; for (const role of ['operator', 'household']) { const u = await c.owner.post('users/add', { name: role, role, password: 'Temporary synthetic 1', all_groups: false, groups: [g] }, 201); const p = made[role] = c.person(); p.id = u.id; await p.post('login', { name: role, password: 'Temporary synthetic 1' }); assert.equal(await p.code('devices'), 'change_password_first'); await p.post('account/password', { password: 'Temporary synthetic 1', new_password: `My own synthetic ${role}` }) }
  for (const p of Object.values(made)) { assert.deepEqual((await p.get('devices')).items.map(d => d.name), ['Kitchen Mini']); assert.equal(await p.code('device?id=' + b.id), 'device_unavailable'); assert.deepEqual((await p.get('devices')).events, []) }
  await a.checkin(); await b.checkin()
  assert.equal(await made.operator.code('actions/queue', { device_ids: [b.id], type: 'self_test', params: {} }), 'device_unavailable'); await made.operator.post('actions/queue', { device_ids: [a.id], type: 'self_test', params: {} }, 202)
  // Everything in the list, for somebody who only lives here, for support, and for nobody
  const source = readFileSync(new URL('../src/routes.mjs', import.meta.url), 'utf8'), all = [...source.matchAll(/on\('(get )?([\w/-]+)', ('[\w.]+'|null)/g)].map(m => [!!m[1], m[2], m[3].slice(1, -1)]); assert.ok(all.length > 55)
  const { code } = await c.owner.post('support/start', { minutes: 15 }, 201), support = c.person(); await support.post('support', { code }); assert.equal(await c.person().code('support', { code }), 'sign_in_failed')
  for (const [get, path, perm] of all) {
    assert.equal(await c.person().code(path, get ? undefined : {}), 'sign_in_required', path)
    if (!['view', 'inventory.view', 'incidents.respond', 'ul'].includes(perm)) assert.equal(await made.household.code(path, get ? undefined : {}), 'not_allowed', path)
    if (perm !== 'diagnostics.view') assert.equal(await support.code(path, get ? undefined : {}), 'not_allowed', path)
  }
  const seen = JSON.stringify(await support.get('diagnostics')); for (const w of ['Kitchen', 'Cabin', a.id, a.fingerprint]) assert.ok(!seen.includes(w))
  c.advance(16 * 60000); assert.equal(await support.code('diagnostics'), 'sign_in_required')
})
test('important changes need the password again, and the last administrator stays', async t => {
  const c = await command(t), me = (await c.owner.get('users')).items[0]
  assert.equal(await c.owner.code('users/edit', { id: me.id, role: 'household', disabled: false, all_groups: true, groups: [] }), 'last_administrator'); assert.equal(await c.owner.code('users/delete', { id: me.id }), 'not_yourself')
  for (let i = 0; i < 2; i++) { c.advance(8 * 60000); await c.owner.get('devices') }
  assert.equal(await c.owner.code('users/add', { name: 'x', role: 'operator', password: 'Temporary synthetic 1', all_groups: true, groups: [] }), 'sign_in_again'); assert.equal(await c.owner.code('account/reauth', { password: 'wrong' }), 'wrong_password')
  await c.owner.post('account/reauth', { password: PASS }); await c.owner.post('users/add', { name: 'x', role: 'operator', password: 'Temporary synthetic 1', all_groups: true, groups: [] }, 201)
  assert.equal(await c.owner.code('users/add', { name: 'y', role: 'operator', password: 'Temporary synthetic 1', all_groups: true, groups: [], admin: true }), 'check_these_fields')
})
test('an action is only done when the device says so', async t => {
  const c = await command(t), d = await device(c), queue = (type, params = {}, s = 202) => c.owner.post('actions/queue', { device_ids: [d.id], type, params }, s), state = async id => (await c.owner.get('device?id=' + d.id)).actions.find(a => a.id === id)
  assert.equal((await c.owner.post('actions/preview', { device_ids: [d.id], type: 'self_test', params: {} })).targets[0].why, 'never_checked_in'); await queue('self_test', {}, 409)
  await d.checkin(); await queue('guest_wifi', { on: true }, 409)
  const key = { 'Idempotency-Key': randomUUID() }, body = { device_ids: [d.id], type: 'self_test', params: {} }, first = await c.owner.post('actions/queue', body, 202, key), a = first.items[0]; assert.deepEqual(await c.owner.post('actions/queue', body, 202, key), first)
  assert.equal(a.state, 'queued'); await queue('self_test', {}, 409)
  assert.deepEqual((await d.checkin()).actions.map(x => x.id), [a.id]); assert.equal((await state(a.id)).state, 'sent'); assert.equal(await c.owner.code('actions/cancel', { id: a.id }), 'device_already_has_it')
  await d.checkin({ acks: [{ id: a.id, state: 'accepted' }] }); assert.equal((await state(a.id)).state, 'accepted')
  await d.checkin({ acks: [{ id: a.id, state: 'done', detail: '12 checks' }] }); assert.equal((await state(a.id)).state, 'done')
  await d.checkin({ acks: [{ id: a.id, state: 'failed' }] }); assert.equal((await state(a.id)).state, 'done')
  const r = (await queue('refresh_status')).items[0]; await c.owner.post('actions/cancel', { id: r.id }); assert.deepEqual((await d.checkin()).actions, [])
  const u = (await queue('refresh_status')).items[0]; for (let i = 0; i < 5; i++) await d.checkin(); assert.equal((await state(u.id)).state, 'sent'); await d.checkin(); assert.equal((await state(u.id)).state, 'failed')
  const e = (await queue('restart')).items[0]; c.advance(13 * 3600000); await c.owner.post('login', { password: PASS }); await c.owner.get('actions'); const gone = await state(e.id); assert.equal(gone.state, 'expired'); assert.equal(gone.detail, 'never_sent')
  // Another device can't answer for this one
  const other = await device(c, 'Second'), mine = (await (async () => { await d.checkin(); return queue('self_test') })()).items[0]; await d.checkin(); await other.checkin({ acks: [{ id: mine.id, state: 'done' }] }); assert.equal((await state(mine.id)).state, 'sent')
})
test('check-ins: signature, replay, unknown fields and revocation', async t => {
  const c = await command(t), d = await device(c), b = d.body(); assert.equal((await d.send('device/checkin', 'checkin', b)).status, 200); assert.equal((await d.send('device/checkin', 'checkin', b)).status, 409); assert.equal((await d.send('device/checkin', 'manifest', d.body())).status, 403)
  assert.equal((await d.send('device/checkin', 'checkin', { ...d.body(), password: 'x' })).status, 400); assert.equal((await d.send('device/checkin', 'checkin', d.body({ status: { battery: { percent: 140, state: 'unknown' } } }))).status, 400)
  assert.equal((await fetch(c.door + '/')).status, 404); assert.equal((await fetch(c.door + '/api/v1/session')).status, 404)
  await c.owner.post('devices/revoke', { device_id: d.id }); await d.checkin({}, 403); await c.owner.post('devices/forget', { device_id: d.id }); assert.equal((await c.owner.get('devices')).total_count, 0)
})
test('unknown is never good, sleeping is not missed, and one failed check is not a score', async t => {
  const c = await command(t), d = await device(c), get = async () => (await c.owner.get('device?id=' + d.id)).device, check = (x, k) => x.checks.find(q => q.check === k)
  await d.checkin({ sleeping: true, next_seconds: 3600, clock: { unix: null, quality: 'unverified' } }); let x = await get(); assert.equal(x.contact, 'sleeping'); assert.equal(check(x, 'power').state, 'unknown'); assert.equal(check(x, 'self_test').state, 'unknown'); assert.equal(check(x, 'clock').state, 'attention'); assert.notEqual(x.readiness, 'GOOD')
  c.advance(3600000 + 10 * 60000); await c.owner.post('login', { password: PASS }); assert.equal((await get()).contact, 'sleeping'); assert.equal((await c.owner.get('alerts')).items.length, 0)
  c.advance(3600000); await c.owner.post('login', { password: PASS }); assert.equal((await get()).contact, 'missed'); const al = (await c.owner.get('alerts')).items; assert.deepEqual(al.map(a => a.kind), ['missed_checkin']); await c.owner.post('alerts/ack', { id: al[0].id })
  await d.checkin({ status: { battery: { percent: 11, state: 'discharging' }, selftest: { at: Math.floor(c.now() / 1000), passed: false }, backup: { at: Math.floor(c.now() / 1000), verified: false } } }); x = await get(); assert.equal(check(x, 'self_test').state, 'bad'); assert.equal(check(x, 'backup').state, 'attention'); assert.equal(x.readiness, 'BAD')
  const open = (await c.owner.get('alerts')).items.filter(a => !a.closed).map(a => a.kind).sort(); assert.deepEqual(open, ['battery_low', 'selftest_failed'])
  const r = await c.owner.get('readiness'); assert.equal(r.own.every(o => o.state === 'unknown'), true); assert.ok(r.checks.unknown > 0)
})
test('the library copies safely, keeps what is good, and never deletes by itself', async t => {
  const c = await command(t), from = join(c.dir, 'import', 'books'); mkdirSync(from, { recursive: true }); for (let i = 0; i < 5; i++) writeFileSync(join(from, `book ${i}.txt`), `synthetic book ${i}`)
  assert.equal(await c.owner.code('sources/save', { name: 'Out', folder: '../..', enabled: false, every_hours: null, quota_gb: 1 }), 'invalid_path')
  const { id } = await c.owner.post('sources/save', { name: 'Books', folder: 'books', enabled: false, every_hours: null, quota_gb: 1 }), sync = async () => job(c, (await c.owner.post('sources/sync', { id }, 202)).job_id)
  assert.equal((await c.owner.post('sources/preview', { id })).counts.added, 5); assert.equal((await c.owner.get('content')).files.length, 0)
  assert.equal((await sync()).report.added, 5); assert.equal((await sync()).report.same, 5); let files = (await c.owner.get('content')).files; assert.ok(files.every(f => !f.public))
  await c.owner.post('content/details', { id: files[0].id, public: true, license: 'CC0', lang: 'en', expires: null, may_share: true }); assert.equal(await c.owner.code('content/details', { id: files[1].id, public: true, license: '', lang: 'en', expires: null, may_share: true }), 'license_needed_to_share')
  writeFileSync(join(from, 'book 0.txt'), 'synthetic book, second edition'); for (let i = 1; i < 5; i++) unlinkSync(join(from, `book ${i}.txt`))
  const r = (await sync()).report; assert.equal(r.changed, 1); assert.equal(r.removals_waiting, 4); assert.equal(r.warning, 'most_files_gone'); files = (await c.owner.get('content')).files; assert.equal(files.length, 5); assert.equal(files[0].public, false); assert.ok(files[0].earlier)
  await c.owner.post('content/earlier', { id: files[0].id }); assert.equal(readFileSync(join(c.dir, 'content', id, 'book 0.txt'), 'utf8'), 'synthetic book 0')
  await c.owner.post('emergency', { on: true, reason: 'test' }); assert.equal(await c.owner.code('sources/remove-files', { id, paths: ['book 1.txt'] }), 'emergency_mode_is_on'); await c.owner.post('emergency', { on: false, reason: '' })
  await c.owner.post('sources/remove-files', { id, paths: ['book 1.txt'] }); assert.ok(!existsSync(join(c.dir, 'content', id, 'book 1.txt'))); assert.ok(existsSync(join(c.dir, 'previous', id, 'book 1.txt')))
  writeFileSync(join(c.dir, 'content', id, 'book 2.txt'), 'damaged'); const bad = await job(c, (await c.owner.post('content/check', {}, 202)).job_id); assert.equal(bad.report.bad.length, 1); assert.ok((await c.owner.get('alerts')).items.some(a => a.kind === 'content_damaged'))
})
test('a gift has nothing of this household in it, and private data stops it', async t => {
  const c = await command(t), d = await device(c, 'Canary Kitchen Device'); mkdirSync(join(c.dir, 'import', 'guides')); writeFileSync(join(c.dir, 'import', 'guides', 'water.txt'), 'Synthetic guide'); writeFileSync(join(c.dir, 'import', 'guides', 'bad.txt'), 'Notes: canary beans are in canary-cellar-7'); await d.checkin()
  const { id } = await c.owner.post('sources/save', { name: 'Canary Source Name', folder: 'guides', enabled: false, every_hours: null, quota_gb: 1 }); await job(c, (await c.owner.post('sources/sync', { id }, 202)).job_id); const f = (await c.owner.get('content')).files, water = f.find(x => x.path === 'water.txt'), bad = f.find(x => x.path === 'bad.txt')
  await c.owner.post('inventory/save', { name: 'Canary beans', category: 'food', location: 'canary-cellar-7', quantity: 4, unit: '', least: 0, expires: null, notes: 'canary-note-8' }); await c.owner.post('incidents/open', { title: 'Canary incident 9', kind: 'power', drill: false, summary: 'canary-summary', tasks: ['canary-task'] }, 201)
  const { id: p } = await c.owner.post('profiles/save', { name: 'Gift books', files: [water.id] }), build = async (label = 'For a friend') => { const r = await c.owner.post('packages/build', { kind: 'gift', product: 'Mini', label, profile_id: p }, 202); return [r.id, await job(c, r.job_id)] }
  assert.equal(await c.owner.code('packages/build', { kind: 'gift', product: 'Mini', label: 'x', profile_id: p }), 'files_not_approved')
  const share = x => c.owner.post('content/details', { id: x.id, public: true, license: 'CC0', lang: 'en', expires: null, may_share: true }); await share(water); await share(bad)
  const [i, done] = await build(); assert.equal(done.state, 'done', JSON.stringify(done)); assert.ok(done.report.clean, JSON.stringify(done.report)); assert.equal(done.report.looked_for, 14); const zip = await c.owner.get('packages/file?id=' + i); assert.equal(createHash('sha256').update(zip).digest('hex'), done.report.sha256)
  const text = zip.toString('latin1').toLowerCase(); for (const w of ['canary', d.id, d.fingerprint, 'friend', 'owner"', 'http']) assert.ok(!text.includes(w), w); assert.ok(zip.toString('latin1').includes('Created by Robel')); assert.ok(text.includes('"first_setup_required": true'))
  const [, again] = await build('Another'); assert.equal(again.report.sha256, done.report.sha256)
  await c.owner.post('profiles/save', { id: p, name: 'Gift books', files: [water.id, bad.id] }); const [j, no] = await build(); assert.equal(no.state, 'failed'); assert.equal(no.detail, 'private_data_found'); assert.equal(await c.owner.code('packages/file?id=' + j), 'package_unavailable')
  // Compressed archives inside a clean/gift package are unpacked and scanned too, and unreadable archives are refused
  const makeZip = (entryName, payload) => {
    const raw = Buffer.from(payload), comp = deflateRawSync(raw), n = Buffer.from(entryName), crc = crc32(raw)
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26)
    const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(comp.length, 20); cd.writeUInt32LE(raw.length, 24); cd.writeUInt16LE(n.length, 28)
    const cdOff = lh.length + n.length + comp.length, cdSize = cd.length + n.length
    const eo = Buffer.alloc(22); eo.writeUInt32LE(0x06054b50); eo.writeUInt16LE(1, 8); eo.writeUInt16LE(1, 10); eo.writeUInt32LE(cdSize, 12); eo.writeUInt32LE(cdOff, 16)
    return Buffer.concat([lh, n, comp, cd, n, eo])
  }
  const makeTar = (entryName, payload) => {
    const raw = Buffer.from(payload), hdr = Buffer.alloc(512)
    Buffer.from(entryName).copy(hdr, 0); Buffer.from('0000644\0').copy(hdr, 100); Buffer.from(raw.length.toString(8).padStart(11, '0') + '\0').copy(hdr, 124)
    hdr[156] = 48; Buffer.from('ustar\0').copy(hdr, 257); Buffer.from('00').copy(hdr, 263)
    const pad = Buffer.alloc((512 - (raw.length % 512)) % 512), end = Buffer.alloc(1024)
    return Buffer.concat([hdr, raw, pad, end])
  }
  writeFileSync(join(c.dir, 'import', 'guides', 'clean.tar.gz'), gzipSync(makeTar('inner/readme.txt', 'Approved public checklist')))
  writeFileSync(join(c.dir, 'import', 'guides', 'hidden.zip'), makeZip('deep/secret.txt', 'Stored in canary-cellar-7'))
  writeFileSync(join(c.dir, 'import', 'guides', 'broken.gz'), Buffer.from('not really gzipped'))
  await job(c, (await c.owner.post('sources/sync', { id }, 202)).job_id)
  const f2 = (await c.owner.get('content')).files
  const cleanGz = f2.find(x => x.path === 'clean.tar.gz'), hiddenZip = f2.find(x => x.path === 'hidden.zip'), brokenGz = f2.find(x => x.path === 'broken.gz')
  await share(cleanGz); await share(hiddenZip); await share(brokenGz)
  await c.owner.post('profiles/save', { id: p, name: 'Gift books', files: [water.id, cleanGz.id] })
  const [, okArch] = await build('Clean archive'); assert.equal(okArch.state, 'done'); assert.equal(okArch.report.unpacked_archives, 1)
  await c.owner.post('profiles/save', { id: p, name: 'Gift books', files: [water.id, hiddenZip.id] })
  const [, caughtZip] = await build('Hidden canary'); assert.equal(caughtZip.state, 'failed'); assert.equal(caughtZip.detail, 'private_data_found')
  await c.owner.post('profiles/save', { id: p, name: 'Gift books', files: [water.id, brokenGz.id] })
  const [, caughtBad] = await build('Broken archive'); assert.equal(caughtBad.state, 'failed'); assert.equal(caughtBad.detail, 'compressed_file_unreadable')
  if (process.env.LR_KEEP) writeFileSync(process.env.LR_KEEP, zip)
})
test('a backup is encrypted, checked, and brings everything back somewhere else', async t => {
  const c = await command(t), d = await device(c, 'Backup canary'), PH = 'synthetic backup phrase'; await d.checkin(); const b = await c.owner.post('backups/make', { passphrase: PH }, 201); assert.ok(b.verified); assert.equal(await c.owner.code('backups/verify', { id: b.id, passphrase: 'another long phrase' }), 'wrong_passphrase_or_damaged')
  const bytes = await c.owner.get('backups/file?id=' + b.id); assert.ok(!bytes.includes('Backup canary')); assert.deepEqual(readdirSync(join(c.dir, 'backups')), [b.file]); const dir = mkdtempSync(join(tmpdir(), 'lr-restore-')); t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 })); writeFileSync(join(dir, 'b'), bytes)
  assert.throws(() => restore(join(dir, 'b'), 'wrong phrase entirely', dir)); restore(join(dir, 'b'), PH, dir); const again = await command(t, { dir, old: true }); await again.owner.post('login', { password: PASS }); assert.equal((await again.owner.get('devices')).items[0].name, 'Backup canary'); assert.equal(readFileSync(join(dir, 'server-key.pem'), 'utf8'), readFileSync(join(c.dir, 'server-key.pem'), 'utf8')); await again.stop()
  writeFileSync(join(c.dir, 'backups', b.file), 'damaged'); assert.equal((await c.owner.post('backups/verify', { id: b.id, passphrase: PH })).result, 'damaged')
})
test('Home Assistant is only read, its token stays hidden, and Ferret never overwrites a choice', async t => {
  const asked = [], fetcher = async (url, o) => { asked.push([url, o.method ?? 'GET', o.redirect]); return new Response(JSON.stringify({ state: '71', attributes: { friendly_name: 'House battery', unit_of_measurement: '%' }, last_updated: '2026-12-25T18:00:00Z' })) }
  const c = await command(t, { options: { fetcher } }), save = (o, s = 200) => c.owner.post('integrations/home', { enabled: true, url: 'http://ha.test:8123', entities: ['sensor.example_battery'], ...o }, s); assert.equal(await c.owner.code('integrations/read', { id: 'home_assistant' }), 'integration_off')
  const r = await save({ secret: 'canary-token-55' }); assert.ok(r.has_secret && !JSON.stringify(r).includes('canary')); assert.equal((await c.owner.post('integrations/read', { id: 'home_assistant' })).items[0].state, '71'); assert.deepEqual(asked, [['http://ha.test:8123/api/states/sensor.example_battery', 'GET', 'error']])
  await save({ url: 'http://elsewhere.test' }, 400); for (const f of readdirSync(c.dir).filter(f => f.startsWith('command.sqlite'))) assert.ok(!readFileSync(join(c.dir, f)).includes('canary-token')); await save({ url: 'file:///etc' }, 400)
  await c.owner.post('integrations/ferret', { enabled: true }); assert.equal(await c.owner.code('integrations/import', {}), 'snapshot_missing'); mkdirSync(join(c.dir, 'import', 'ferret')); const put = q => writeFileSync(join(c.dir, 'import', 'ferret', 'inventory.json'), JSON.stringify({ items: [{ id: 1, name: 'Synthetic water', quantity: q }] }))
  put(5); await c.owner.post('integrations/import', {}); const item = async () => (await c.owner.get('inventory')).items[0], i = await item(); put(4); await c.owner.post('integrations/import', {}); assert.equal((await item()).quantity, 4)
  await c.owner.post('inventory/save', { id: i.id, name: i.name, category: i.category, location: '', quantity: 9, unit: '', least: 0, expires: null, notes: '' }); put(3); assert.equal((await c.owner.post('integrations/import', {})).conflicts, 1); assert.equal((await item()).quantity, 9); await c.owner.post('inventory/choose', { id: i.id, keep: 'ferret' }); assert.equal((await item()).quantity, 3)
  // Category selection, expiration dates, snapshot freshness, and offline availability when snapshot disappears
  await c.owner.post('integrations/ferret', { enabled: true, categories: ['medical'] })
  writeFileSync(join(c.dir, 'import', 'ferret', 'inventory.json'), JSON.stringify({
    exported_at: '2026-12-10T00:00:00Z',
    items: [
      { id: 'm1', name: 'Gauze pads', category: 'medical', quantity: 12, unit: 'packs', expires: '2028-06-01T00:00:00Z' },
      { id: 'f1', name: 'Skipped fuel', category: 'fuel', quantity: 2, unit: 'cans' }
    ]
  }))
  const imp = await c.owner.post('integrations/import', {})
  assert.equal(imp.added, 1); assert.equal(imp.stale, true)
  const inv = (await c.owner.get('inventory')).items
  const gauze = inv.find(x => x.name === 'Gauze pads')
  assert.ok(gauze); assert.equal(gauze.expires, Date.parse('2028-06-01T00:00:00Z'))
  assert.ok(!inv.some(x => x.name === 'Skipped fuel'))
  unlinkSync(join(c.dir, 'import', 'ferret', 'inventory.json'))
  const feState = (await c.owner.get('integrations')).items.find(x => x.id === 'ferret')
  assert.equal(feState.file_present, false); assert.equal(feState.offline_items, 2); assert.equal(feState.stale, true)
  assert.equal((await c.owner.get('inventory')).items.length, 2)
})
test('the activity log shows when somebody edited it', async t => {
  const c = await command(t); assert.equal((await c.owner.get('audit')).problem_at, null); assert.throws(() => c.store.run('UPDATE audit SET detail=? WHERE id=1', 'x'), /only added/); c.store.db.exec("DROP TRIGGER audit_stays; UPDATE audit SET detail='x' WHERE id=1"); assert.equal((await c.owner.get('audit')).problem_at, 1)
})
test('on a network it only starts encrypted, and with an exact address', () => {
  assert.equal(plan({}).host, '127.0.0.1'); const net = { LR_COMMAND_HOST: '0.0.0.0' }; assert.throws(() => plan(net), /ORIGIN/); assert.throws(() => plan({ ...net, LR_COMMAND_ORIGIN: 'https://c.test' }), /encryption/); assert.throws(() => plan({ ...net, LR_COMMAND_ORIGIN: 'http://c.test', LR_COMMAND_TLS_PROXY: '1' }), /https/); assert.throws(() => plan({ ...net, LR_COMMAND_ORIGIN: 'https://c.test/x', LR_COMMAND_TLS_PROXY: '1' }), /ORIGIN/); assert.ok(plan({ ...net, LR_COMMAND_ORIGIN: 'https://c.test', LR_COMMAND_TLS_PROXY: '1' }).options.secure)
})
