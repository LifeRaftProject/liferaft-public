#!/usr/bin/env node
/* The same rules as frontend/tests/test-contract.js, now against the firmware's own code compiled for this computer.
     node test-firmware-contract.js [--browser BUILD_FOLDER]     Windows with WSL. Build first with tests/host/build.sh. */
'use strict';
const { spawn, execFileSync } = require('child_process'); const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const fixtures = require('../../frontend/demo/fixtures.js'); const { run, request } = require('../../frontend/tests/contract.js');
const KEYS = process.env.LR_DEV_KEYS || path.join(require('os').homedir(), '.liferaft-build', 'keys-development');
const WORK = path.join(process.env.LR_WORK || path.join(require('os').tmpdir(), 'lr-pretend-mini'));
const wsl = (p) => { const m = /^([A-Za-z]):[\\/](.*)$/.exec(path.resolve(p)); return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`; };

/* Writes the invented packages as a real card would hold them. */
function writeCard(root) {
  const key = crypto.createPrivateKey(fs.readFileSync(path.join(KEYS, 'packages-private.pem')));
  for (const p of fixtures.packages()) {
    const folder = path.join(root, 'liferaft', 'packages', p.manifest.id); const text = JSON.stringify(p.manifest);
    for (const [name, file] of Object.entries(p.files)) { fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true }); fs.writeFileSync(path.join(folder, name), p.damaged && name !== 'index.json' ? `${file.body}!` : file.body); }
    fs.writeFileSync(path.join(folder, 'manifest.json'), text);
    if (p.signature === 'valid') fs.writeFileSync(path.join(folder, 'manifest.sig'), crypto.sign('sha256', Buffer.from(text), key));
  }
}
async function start({ guestPort = 18080, ownerPort = 18081 } = {}) {
  fs.rmSync(WORK, { recursive: true, force: true }); const card = path.join(WORK, 'card'); const state = path.join(WORK, 'state'); fs.mkdirSync(state, { recursive: true }); writeCard(card);
  const home = execFileSync('wsl.exe', ['-d', 'Ubuntu', '--', 'bash', '-c', 'echo $HOME']).toString().trim();
  const child = spawn('wsl.exe', ['-d', 'Ubuntu', '--', `${home}/liferaft-mini-build/${process.env.LR_HOST_BUILD || 'host'}/pretend_mini`, String(guestPort), String(ownerPort), wsl(state), wsl(card)], { stdio: ['pipe', 'pipe', 'pipe'] });
  let text = ''; let errors = ''; const waiting = []; let ended = null;
  child.stdout.on('data', (d) => { text += d; let i; while ((i = text.indexOf('\n')) >= 0) { const line = text.slice(0, i).trim(); text = text.slice(i + 1); if (line === 'ok' || line === 'ready') { const w = waiting.shift(); if (w) w(lines.splice(0)); } else lines.push(line); } });
  const lines = []; child.stderr.on('data', (d) => { errors += d; }); child.on('exit', (code) => { ended = code; waiting.splice(0).forEach((w) => w([])); });
  const next = () => new Promise((ok) => waiting.push(ok)); await next(); if (ended !== null) throw new Error(`The pretend Mini ended with ${ended}: ${errors.slice(0, 2000)}`);
  /* Windows needs a moment to forward the ports. */
  for (const port of [guestPort, ownerPort]) for (let i = 0; ; i += 1) { try { await request(`http://127.0.0.1:${port}`, 'GET', '/favicon.ico'); break; } catch (e) { if (i > 50) throw e; await new Promise((ok) => setTimeout(ok, 100)); } }
  const say = (line) => { const answer = next(); child.stdin.write(`${line}\n`); return answer; };
  return { guest: `http://127.0.0.1:${guestPort}`, owner: `http://127.0.0.1:${ownerPort}`, say, state, card, errors: () => errors, ended: () => ended, control: { restart: () => say('restart'), setStorage: (v) => say(`card ${v}`), openOwnerNetwork: () => say('owner') }, sign: (text) => crypto.sign('sha256', Buffer.from(text), crypto.createPrivateKey(fs.readFileSync(path.join(KEYS, 'packages-private.pem')))), stop: async () => { child.stdin.end(); await new Promise((ok) => { if (ended !== null) ok(); else child.on('exit', ok); }); return { code: ended, errors }; } };
}
module.exports = { start, writeCard, wsl };
if (require.main === module) (async () => {
  const device = await start(); let results = [];
  try { results = await run(device); } catch (e) { results.push({ name: 'the run itself', ok: false, detail: `${e.message} ${device.errors().slice(0, 1500)}` }); }
  const extra = (name, ok, detail = '') => results.push({ name, ok, detail });
  /* Ranges, phone checks and other things only the firmware decides */
  let r = await request(device.guest, 'GET', '/generate_204', { headers: { Host: 'connectivitycheck.gstatic.com' } }); extra('phone check: leads to the portal, no made-up yes', r.status === 302 && r.headers.location === 'http://liferaft/', String(r.status));
  r = await request(device.guest, 'GET', '/', { headers: { Host: 'LifeRaft' } }); extra('the name works in capital letters too', r.status === 200, String(r.status));
  r = await request(device.owner, 'GET', '/', {}); extra('owner network without an owner leads to setup', r.status === 302 && r.headers.location === '/setup', r.headers.location);
  const hello = JSON.parse((await device.say('LIFERAFT? hello'))[0].replace(/^LIFERAFT /, '')); const { checker } = require('../../../liferaft-shared/js/load-schemas.js'); extra('USB: hello fits its schema', checker().isValid('serial-line.json', hello), JSON.stringify(hello));
  extra('USB: other text is ignored', (await device.say('help me')).length === 0);
  const end = await device.stop(); extra('no memory or arithmetic error, clean end', end.code === 0 && !/ERROR|runtime error|leak/i.test(end.errors), `${end.code} ${end.errors.slice(0, 1500)}`);
  const failed = results.filter((x) => !x.ok); console.log(`Contract, the firmware's own code on this computer: ${results.length - failed.length} passed, ${failed.length} failed`); failed.forEach((f) => console.log(`  - ${f.name}: ${f.detail}`)); process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
