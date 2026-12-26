#!/usr/bin/env node
/* The complete firmware for the ESP32-S3 in the emulator: starting, settings memory, web server, sign-in, card folder, updates.
   Wi-Fi, a real card, sleep, the button and USB don't exist there. Those are tests for a board.
     node test-emulator.js [--updates FOLDER]    FOLDER holds next/, broken/ and foreign/ from tools/build.sh */
'use strict';
const fs = require('fs'); const http = require('http'); const path = require('path'); const { start, wait } = require('./emulator/emulator.js');
const { run, request, PASS } = require('../../frontend/tests/contract.js'); const { checker } = require('../../../liferaft-shared/js/load-schemas.js'); const schemas = checker();
const at = process.argv.indexOf('--updates'); const updates = at < 0 ? null : process.argv[at + 1];
// An unresolved promise alone cannot keep Node alive if QEMU exits.
process.exitCode = 1;
(async () => {
  let results = []; const extra = (name, ok, detail = '') => { results.push({ name, ok, detail }); if (ok) console.log("[PASS] "+name); else console.log(`[FAIL] ${name}: ${detail}`); };
  const device = await start(); const t0 = Date.now();
  try {
    // The contract's final factory reset schedules a second, autonomous boot.
    // Mark the last requested boot so an early serial greeting cannot be lost.
    let resetFrom;
    device.control.restart = async () => {
      await device.restart();
      resetFrom = device.lines.length;
    };
    results = await run(device, { skipFirmware: true }); console.log(`contract: ${results.filter((r) => r.ok).length} of ${results.length} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    const G = (p, headers = {}, method = 'GET') => request(device.guest, method, p, { headers });
    if(resetFrom===undefined) throw Error('Missing restart checkpoint');
    const greeting=JSON.parse((await device.hello(resetFrom,60000)).slice(9));
    await device.answers(device.guestPort);
    await device.answers(device.ownerPort);
    const fresh=await G('/api/v1/public/bootstrap');
    const setupStatus=await request(device.owner,'GET','/api/v1/setup/status');
    const ready=greeting.provisioned===false && fresh.status===200 &&
      fresh.json?.region?.emergency_number===null && !fresh.text.includes('Example') &&
      setupStatus.status===200 && schemas.isValid('setup-status.json',setupStatus.json);
    extra('reset reboot complete before load',ready);
    if(!ready)throw Error('Reset did not return both networks to setup state');
    /* Web server */
    let r = await G('/'); const etag = r.headers.etag; extra('page: compressed, with its own policy', r.status === 200 && r.headers['content-encoding'] === 'gzip' && /default-src/.test(r.headers['content-security-policy']), JSON.stringify(r.headers));
    r = await G('/', { 'If-None-Match': etag }); extra('page: unchanged gives 304 without a body', r.status === 304 && !r.text, String(r.status));
    r = await G('/', {}, 'HEAD'); extra('page: HEAD gives the size only', r.status === 200 && Number(r.headers['content-length']) > 1000 && !r.text, String(r.status));
    r = await G('/hotspot-detect.html', { Host: 'captive.apple.com' }); extra('phone check: leads to the portal', r.status === 302 && r.headers.location === 'http://liferaft/', String(r.status));
    const local=await new Promise(resolve=>require('child_process').execFile('wsl.exe',['-d','Ubuntu','--cd',__dirname,'--','python3','emulator/local-burst.py',String(device.guestPort)],{timeout:105000},(error,stdout,stderr)=>{
      console.log(stdout.trim());
      if(stderr)console.log(stderr.trim());
      resolve(!error && [1,2,3].every(n=>stdout.includes('WSL guest '+n+' burst 12 silent 9 ok True seconds ')));
    }));
    extra('direct WSL guest bursts',local);
    const many = await Promise.all(Array.from({ length: 12 }, () => G('/api/v1/public/bootstrap').then((x) => x.status, (e) => e.code || e.message))); extra('12 requests at once', many.every((s) => s === 200), many.join(' '));
    const net = require('net');
    for(let round=1;round<=3;round++) {
      let connected=0,closed=0;
      const silent=Array.from({length:9},()=>net.connect(device.guestPort,'127.0.0.1')
        .on('connect',()=>connected++).on('close',()=>closed++).on('error',()=>{}));
      try {
        await wait(500);
        const s0=Date.now();
        const through=await G('/api/v1/public/bootstrap').then(x=>x.status,e=>e.message);
        const ms=Date.now()-s0;
        const detail=JSON.stringify({round,connected,closed,through,ms});
        console.log('Idle connection check '+detail);
        if(through!==200 || ms>=12000) console.log('Network diagnostics',device.lines.filter(l=>/emac|lwip|httpd|socket|accept failed/i.test(l)).slice(-12));
        extra('nine silent connections block nobody for long, round '+round,connected===9 && through===200 && ms<12000,detail);
      } finally {silent.forEach(x=>x.destroy());}
    }
    r = await G(`/${'a'.repeat(3000)}`).catch((e) => ({ status: e.code })); const alive = await G('/api/v1/public/bootstrap'); extra('a far too long address does no harm', alive.status === 200 && r.status !== 200, String(r.status));
    /* A new owner, because the contract ends with a reset */
    const setup = { schema: 'liferaft.setup-request/1', passphrase: PASS, hotspot: { ssid: 'Example Raft', access: 'password', password: 'synthetic-guest', session_minutes: 60, max_guests: 5 }, region: { country: null, emergency_number: null }, power_mode: 'EMERGENCY', client_time: Math.floor(Date.now() / 1000) };
    await device.answers(device.ownerPort); const write = { 'X-Life-Raft': '1', 'Content-Type': 'application/json' }; let t = Date.now();
    r = await request(device.owner, 'POST', '/api/v1/setup/commit', { headers: write, body: setup }); extra('setup works after a reset', r.status === 200, r.text.slice(0, 200)); console.log(`setup with key stretching: ${Date.now() - t} ms in the emulator`);
    let cookie = String(r.headers['set-cookie']).split(';')[0]; let token = r.json.token;
    const O = (method, p, body, headers = {}) => request(device.owner, method, `/api/v1/admin/${p}`, { headers: { ...write, Cookie: cookie, 'X-Life-Raft-Token': token, ...headers }, body });
    const signIn = async () => { const x = await request(device.owner, 'POST', '/api/v1/admin/session', { headers: write, body: { passphrase: PASS, client_time: Math.floor(Date.now() / 1000) } }); if (x.status !== 200) throw new Error(`sign-in: ${x.status} ${x.text}`); cookie = String(x.headers['set-cookie']).split(';')[0]; token = x.json.token; };
    r = await O('POST', 'selftest'); extra('self-test: passes and fits its schema', r.status === 200 && r.json.passed && schemas.isValid('selftest.json', r.json), r.text); console.log(`self-test: ${r.json.checks.map((c) => `${c.id} ${c.result}${c.detail ? ` (${c.detail})` : ''}`).join(', ')}`);
    r = await O('GET', 'state'); const before = r.json.status.memory; console.log(`memory in the emulator: ${JSON.stringify(before)}`);
    for (let i = 0; i < 150; i += 1) { try {await G(['/', '/api/v1/public/bootstrap', '/nothing', '/favicon.ico'][i % 4]); if (i % 5 === 0) await O('GET', 'state');} catch(e){throw Error('request loop '+i+': '+e.message);} }
    r = await O('GET', 'state'); const lost = before.free_bytes - r.json.status.memory.free_bytes; extra('180 more requests lose no memory', lost < 6000 && before.psram_free_bytes - r.json.status.memory.psram_free_bytes < 40000, `${lost} and ${before.psram_free_bytes - r.json.status.memory.psram_free_bytes} bytes`);
    const room = async (when) => { const line = await device.say('TEST memory', 'TEST memory'); console.log(line); const left = [...line.split('stacks-left:')[1].matchAll(/(\S+)=(\d+)/g)]; const low = left.filter((m) => Number(m[2]) < 1000); extra(`memory ${when}: every stack keeps 1 KB, and 8 KB stay free at the worst moment`, left.length >= 6 && !low.length && Number(/lowest=(\d+)/.exec(line)[1]) >= 8192, line); };
    await room('after the crowd');
    /* Updates */
    if (updates) {
      const file = (n) => fs.readFileSync(path.join(updates, n, 'liferaft-mini.bin')); const next = file('next'); const send = (b) => new Promise((ok, no) => { const u = new URL(device.owner); const q = http.request({ host: u.hostname, port: u.port, method: 'POST', path: '/api/v1/admin/firmware', headers: { 'X-Life-Raft': '1', Cookie: cookie, 'X-Life-Raft-Token': token, 'Content-Type': 'application/octet-stream', 'Content-Length': b.length } }, (x) => { let s = ''; x.on('data', (d) => { s += d; }); x.on('error',no); x.on('end', () => {try {ok({ status: x.statusCode, json: JSON.parse(s) });} catch {no(new Error('Invalid firmware response'));}}); }); q.on('error', no); q.on('close',()=>no(new Error('Firmware request closed without a complete response'))); q.setTimeout(120000,()=>q.destroy(new Error('Firmware upload inactive for 120 s'))); q.end(b); });
      const damaged = Buffer.from(next); damaged[600000] ^= 1; r = await send(damaged); extra('update: one changed bit is refused as damaged', r.status === 400 && r.json.error === 'damaged', JSON.stringify(r).slice(0, 200));
      r = await send(file('foreign')); extra('update: a foreign signature is refused', r.status === 400 && r.json.error === 'bad_signature', JSON.stringify(r).slice(0, 200));
      const unsigned = Buffer.from(next.subarray(0, next.length - 4096)); r = await send(unsigned); extra('update: a file without a signature is refused', r.status === 400 && r.json.error === 'bad_signature', JSON.stringify(r).slice(0, 200));
      r = await O('GET', 'state'); extra('update: nothing refused is ready to start', r.json.update.state === 'none', JSON.stringify(r.json.update));
      await room('after three signature checks');
      const activate = async (name, version) => { r = await send(file(name)); if (r.status !== 200) return r; const from = device.lines.length; r = await O('POST', 'firmware/activate', { version, passphrase: PASS }); if (r.status !== 200) return r; await device.hello(from, 120000); await device.answers(device.ownerPort); await signIn(); return O('GET', 'state'); };
      const old = (await O('GET', 'state')).json; const version = (n) => { const b = file(n); return b.subarray(48, 80).toString().replace(/\0.*$/, ''); };
      r = await activate('broken', version('broken')); const back = r.json; extra('update: a version that never starts gives way to the old one', back && back.device && back.device.firmware === old.device.firmware && back.status.start_reason === 'rollback', JSON.stringify(back).slice(0, 400));
      extra('update: settings are still there afterwards', back.hotspot && back.hotspot.ssid === 'Example Raft');
      r = await activate('next', version('next')); extra('update: the new version starts, on trial', r.json && r.json.device && r.json.device.firmware === version('next') && r.json.update.state === 'trial', JSON.stringify(r.json).slice(0, 400));
      let s; for (let i = 0; i < 60; i += 1) { await wait(1000); s = (await O('GET', 'state')).json; if (s.update.state === 'none') break; } extra('update: it confirms itself after its self-test', s.update.state === 'none', JSON.stringify(s.update));
      await device.restart(); await signIn(); s = (await O('GET', 'state')).json; extra('update: it stays after a restart', s.device.firmware === version('next'), s.device.firmware);
      r = await send(file('next')); extra('update: the same version again is refused', r.status === 409 && r.json.error === 'old_version', JSON.stringify(r).slice(0, 200));
      r = await O('GET', 'log'); const events = r.json.entries.map((e) => e.event); extra('update: the log tells what happened', schemas.isValid('event-log.json', r.json) && events.includes('update_confirmed') && events.includes('update_returned'), events.join(' '));
    }
    const crash = device.lines.filter((l) => /Guru Meditation|abort\(\) was called|Backtrace|stack overflow|WDT/i.test(l)); extra('no crash except the planned one', crash.length <= (updates ? 2 : 0), crash.join(' | ').slice(0, 600));
  } catch (e) { extra('the run itself', false, `${e.message}\n${device.lines.slice(-20).join('\n')}`); }
  await device.stop();
  const failed = results.filter((x) => !x.ok); console.log(`Firmware in the emulator: ${results.length - failed.length} passed, ${failed.length} failed`); failed.forEach((f) => console.log(`  - ${f.name}: ${f.detail}`)); process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
