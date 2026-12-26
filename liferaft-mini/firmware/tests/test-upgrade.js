#!/usr/bin/env node
/* Does an update keep what an older version has stored? The owner sets up a Mini that runs the old version's own code, then the new version
   starts with the same stored settings, and then the old one again, as after a rollback.
     node test-upgrade.js [COMMIT]     Windows with WSL. Without a commit: 0.1.0-alpha.1. The new version is the one built by host-check.js. */
'use strict';
const { spawn, execFileSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { request } = require('../../frontend/tests/contract.js'), { writeCard, wsl } = require('./test-firmware-contract.js');
const COMMIT = process.argv[2] || '1024ff7', OLD = 'host-' + COMMIT, ROOT = path.resolve(__dirname, '../../..');
if (!/^[0-9a-f]{7,40}$/.test(COMMIT)) { console.error('That is not a commit.'); process.exit(2); }
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-upgrade-')), GEN = path.join(os.homedir(), '.liferaft-build', 'mini', 'generated', 'pretend-mini');
function buildOld() {
  const src = path.join(WORK, 'source'), tar = path.join(WORK, 'source.tar'); fs.mkdirSync(src);
  execFileSync('git', ['-C', ROOT, 'archive', '-o', tar, COMMIT, 'liferaft-mini/firmware/components', 'liferaft-mini/firmware/tests'], { env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
  const line = 'set -e; mkdir -p "$1"; tar -xf "$2" -C "$1"; f="$1/liferaft-mini/firmware"; rm -f "$f/tests/host/unit_tests.c"; o="$HOME/liferaft-mini-build/$4"; mkdir -p "$o/mbed"; [ -f "$o/mbed/libmbed.a" ] || cp "$HOME/liferaft-mini-build/host/mbed/libmbed.a" "$o/mbed/"; nice bash "$f/tests/host/build.sh" "$f" "$3" "$o"';
  execFileSync('wsl.exe', ['-d', 'Ubuntu', '--exec', 'bash', '-c', line, 'build', wsl(src), wsl(tar), wsl(GEN), OLD], { stdio: ['ignore', 'ignore', 'inherit'] });
}
const state = path.join(WORK, 'state'), card = path.join(WORK, 'card'); fs.mkdirSync(state, { recursive: true }); writeCard(card);
const home = execFileSync('wsl.exe', ['-d', 'Ubuntu', '--', 'bash', '-c', 'echo $HOME']).toString().trim(), write = { 'Content-Type': 'application/json', 'X-Life-Raft': '1' }, now = Math.floor(Date.now() / 1000);
const FROM = execFileSync('git', ['-C', ROOT, 'show', COMMIT + ':liferaft-mini/VERSION']).toString().trim(), TO = fs.readFileSync(path.join(__dirname, '../../VERSION'), 'utf8').trim();   /* the old build says the new number, because it uses the new pages */
let passed = 0, failed = 0; const check = (name, ok, detail = '') => { ok ? passed++ : failed++; if (!ok) console.log('  FAILED ' + name + ': ' + detail); };
async function start(build, g, o) {
  const child = spawn('wsl.exe', ['-d', 'Ubuntu', '--', `${home}/liferaft-mini-build/${build}/pretend_mini`, String(g), String(o), wsl(state), wsl(card)], { stdio: ['pipe', 'pipe', 'pipe'] });
  let text = '', errors = '', wait = null; const lines = []; child.stderr.on('data', (d) => { errors += d; });
  child.stdout.on('data', (d) => { text += d; let i; while ((i = text.indexOf('\n')) >= 0) { const l = text.slice(0, i).trim(); text = text.slice(i + 1); if (l === 'ok' || l === 'ready') { const w = wait; wait = null; w && w(lines.splice(0)); } else lines.push(l); } });
  const next = () => new Promise((r) => { wait = r; }); await next();
  for (const p of [g, o]) for (let i = 0; ; i++) { try { await request(`http://127.0.0.1:${p}`, 'GET', '/favicon.ico'); break; } catch (e) { if (i > 50) throw e; await new Promise((r) => setTimeout(r, 100)); } }
  return { G: (m, p, x) => request(`http://127.0.0.1:${g}`, m, p, x), W: (m, p, x) => request(`http://127.0.0.1:${o}`, m, p, x), say: (l) => { const n = next(); child.stdin.write(l + '\n'); return n; }, stop: async () => { child.stdin.end(); const code = await new Promise((r) => child.on('exit', r)); check(build + ': clean end, no memory error', code === 0 && !/ERROR|runtime error/i.test(errors), code + ' ' + errors.slice(0, 600)); } };
}
const cookie = (r) => ({ Cookie: String((r.headers['set-cookie'] || [''])[0]).split(';')[0], 'X-Life-Raft-Token': r.json && r.json.token });
const PASS = 'synthetic owner phrase 5K', SECOND = 'synthetic second phrase 6L', GUEST = 'canary-guest-3';
async function round(power, port) {
  fs.rmSync(state, { recursive: true, force: true }); fs.mkdirSync(state);
  const a = await start(OLD, port, port + 1);
  let r = await a.W('POST', '/api/v1/setup/commit', { headers: write, body: { schema: 'liferaft.setup-request/1', passphrase: PASS, hotspot: { ssid: 'Old Raft', access: 'password', password: GUEST, session_minutes: 60, max_guests: 5 }, region: { country: 'US', emergency_number: '911' }, power_mode: 'EMERGENCY', client_time: now } });
  check('old: set up', r.status === 200, r.text.slice(0, 200)); const code = r.json.recovery_code, s = cookie(r), S = (d, k, m, p, b) => d.W(m, '/api/v1/admin/' + p, { headers: { ...k, ...(m === 'GET' ? {} : write) }, body: b });
  r = await S(a, s, 'POST', 'announcements', { level: 'urgent', title: { en: 'Water at the school', es: 'Agua en la escuela' }, message: { en: 'Until 6 PM', es: 'Hasta las 6' }, expires: null }); check('old: notice', r.status === 200, r.text.slice(0, 200));
  await S(a, s, 'POST', 'packages/scan'); const town = (await S(a, s, 'GET', 'state')).json.content.packages.find((p) => p.id === 'example-town');
  r = await S(a, s, 'PUT', 'packages/example-town', { visibility: 'public', manifest_sha256: town.manifest_sha256 }); check('old: package published', r.status === 200, r.text.slice(0, 200)); r = await S(a, s, 'PUT', 'power', { mode: power, conservation_on_minutes: 15, conservation_period_minutes: 60, standby_checkin_minutes: 30, storage_checkin_hours: 24 }); check('old: power ' + power, r.status === 200, r.text.slice(0, 200));
  const before = (await S(a, s, 'GET', 'state')).json, access = (await S(a, s, 'GET', 'guest-access')).json, hello0 = JSON.parse((await a.say('LIFERAFT? hello'))[0].replace(/^LIFERAFT /, '')); await a.stop();
  const files = fs.readdirSync(state).sort().join(' ');

  const b = await start('host', port + 2, port + 3); const hello = JSON.parse((await b.say('LIFERAFT? hello'))[0].replace(/^LIFERAFT /, ''));
  check('new: still has its owner', hello.provisioned === true, JSON.stringify(hello)); check('new: same label', hello.label === hello0.label, hello.label + ' ' + hello0.label);
  r = await b.G('GET', '/api/v1/public/bootstrap'); check('new: guests see the notice', r.json && r.json.announcements.some((n) => n.title.en === 'Water at the school'), r.text.slice(0, 300));
  await b.say('owner'); r = await b.W('POST', '/api/v1/admin/session', { headers: write, body: { passphrase: PASS + 'x', client_time: now } }); check('new: a wrong passphrase is refused', r.status === 401, r.text.slice(0, 200));
  r = await b.W('POST', '/api/v1/admin/session', { headers: write, body: { passphrase: PASS, client_time: now } }); check('new: the old passphrase works', r.status === 200 && r.json.signed_in, r.text.slice(0, 200));
  const k = cookie(r), after = (await S(b, k, 'GET', 'state')).json, access2 = (await S(b, k, 'GET', 'guest-access')).json;
  check('new: hotspot unchanged', JSON.stringify(after.hotspot) === JSON.stringify(before.hotspot), JSON.stringify([before.hotspot, after.hotspot])); check('new: guest password unchanged', access2.password === GUEST && access2.ssid === access.ssid, 'not equal');
  check('new: region unchanged', JSON.stringify(after.region) === JSON.stringify(before.region)); check('new: power unchanged', after.power.mode === power && ['conservation_on_minutes', 'conservation_period_minutes', 'standby_checkin_minutes', 'storage_checkin_hours'].every((x) => after.power[x] === before.power[x]), JSON.stringify([before.power, after.power]));
  const st = (x) => JSON.stringify(x.content.packages.map((p) => [p.id, p.state])); check('new: the package is still public, the others are not', st(after) === st(before) && st(after).includes('["example-town","public"]'), st(before) + ' ' + st(after));
  r = await S(b, k, 'PUT', 'hotspot', { ssid: 'New Raft', access: 'password', session_minutes: 60, max_guests: 5, channel: 11 }); check('new: settings can be changed', r.status === 200, r.text.slice(0, 200)); await b.say('restart');
  r = await b.W('POST', '/api/v1/admin/recover', { headers: write, body: { recovery_code: code, passphrase: SECOND, client_time: now } }); if (r.status !== 200) { await b.say('owner'); r = await b.W('POST', '/api/v1/admin/recover', { headers: write, body: { recovery_code: code, passphrase: SECOND, client_time: now } }); } check('new: the old recovery code works', r.status === 200, r.text.slice(0, 200)); await b.stop();

  /* and back: an update that is rolled back must find its settings too */
  const c = await start(OLD, port + 4, port + 5); await c.say('owner'); r = await c.W('POST', '/api/v1/admin/session', { headers: write, body: { passphrase: SECOND, client_time: now } }); check('back to the old one: the owner can sign in', r.status === 200, r.text.slice(0, 200));
  const back = (await S(c, cookie(r), 'GET', 'state')).json; check('back to the old one: settings are there', back && back.hotspot.ssid === 'New Raft' && back.power.mode === power, JSON.stringify(back && back.hotspot)); await c.stop();
  return `${power}: the old version stored ${files}`;
}
(async () => { buildOld(); for (const [i, p] of ['EMERGENCY', 'CONSERVATION', 'TRAVEL'].entries()) console.log(await round(p, 18400 + i * 10)); console.log(`Update from ${FROM} to ${TO} and back, with both versions' own code: ${passed} passed, ${failed} failed`); fs.rmSync(WORK, { recursive: true, force: true }); process.exit(failed ? 1 : 0); })().catch((e) => { console.log('ERROR ' + e.stack.slice(0, 600)); fs.rmSync(WORK, { recursive: true, force: true }); process.exit(1); });
