/* Starts the emulator build and talks to it: web pages on two local ports, the USB line as text. Windows with WSL. */
'use strict';
const { spawn, execFileSync } = require('child_process'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { writeCard, wsl } = require('../test-firmware-contract.js'); const { request } = require('../../../frontend/tests/contract.js');
const IMAGES = process.env.LR_EMULATOR_IMAGES || path.join(os.homedir(), '.liferaft-build', 'mini', 'firmware', 'emulator');
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function start({ guestPort = Number(process.env.LR_EMULATOR_PORT || 18090), ownerPort = guestPort + 1, keep = false, images = IMAGES } = {}) {
  const card = path.join(os.tmpdir(), `lr-emulator-card-${guestPort}`); if (!keep) { fs.rmSync(card, { recursive: true, force: true }); writeCard(card); }
  const home = execFileSync('wsl.exe', ['-d', 'Ubuntu', '--', 'bash', '-c', 'echo $HOME']).toString().trim();
  const args = ['-d', 'Ubuntu', '--', 'bash', wsl(path.join(__dirname, 'run.sh')), wsl(images), wsl(card), `${home}/liferaft-mini-build/emu${guestPort === 18090 ? '' : `-${guestPort}`}`, String(guestPort), String(ownerPort)]; if (keep) args.push('keep');
  const child = spawn('wsl.exe', args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, MSYS_NO_PATHCONV: '1', WSLENV: `${process.env.WSLENV || ''}:LR_CAPTURE/u` } });
  const lines = []; let rest = ''; let ended = null; const eat = (d) => { rest += d; let i; while ((i = rest.indexOf('\n')) >= 0) { lines.push(rest.slice(0, i).replace(/\r/g, '')); rest = rest.slice(i + 1); } };
  child.stdout.on('data', eat); child.stderr.on('data', eat); child.on('exit', (c) => { ended = c; });
  const until = async (test, ms, what) => { const end = Date.now() + ms; while (Date.now() < end) { const r = await test(); if (r) return r; if (ended !== null) break; await wait(50); } throw new Error(`${what}: not within ${ms} ms${ended !== null ? `, the emulator ended with ${ended}` : ''}\n${lines.slice(-25).join('\n')}`); };
  /* Sends a line and waits for the first new line that fits. */
  const say = async (line, answer, ms = 30000) => { const from = lines.length; child.stdin.write(`${line}\n`); return until(() => lines.slice(from).find((l) => l.startsWith(answer)), ms, `answer to "${line}"`); };
  const hello = (from, ms = 90000) => until(() => lines.slice(from).find((l) => l.startsWith('LIFERAFT {"type":"hello"')), ms, 'start');
  const answers = (port, ms = 60000) => until(async () => { try { await request(`http://127.0.0.1:${port}`, 'GET', '/favicon.ico'); return true; } catch (e) { return false; } }, ms, `port ${port}`);
  await hello(0); await answers(guestPort); await answers(ownerPort);
  const openOwnerNetwork = async () => { await say('LIFERAFT? open-owner-network', 'LIFERAFT {"type":"ok"'); await answers(ownerPort); };
  const restart = async () => { const from = lines.length; child.stdin.write('TEST restart\n'); await hello(from); await answers(guestPort); if (JSON.parse(lines.slice(from).find((l) => l.startsWith('LIFERAFT {"type":"hello"')).slice(9)).provisioned) await openOwnerNetwork(); else await answers(ownerPort); };
  return { guestPort, ownerPort, guest: `http://127.0.0.1:${guestPort}`, owner: `http://127.0.0.1:${ownerPort}`, lines, say, hello, answers, until, restart, ended: () => ended,
    control: { restart, openOwnerNetwork, setStorage: (v) => say(`TEST card ${v}`, 'TEST ok') },
    stop: async () => { child.stdin.end(); child.kill(); try { execFileSync('wsl.exe', ['-d', 'Ubuntu', '--', 'pkill', '-f', `hostfwd=tcp:127.0.0.1:${guestPort}-`]); } catch (e) { /* already gone */ } for (let i = 0; ended === null && i < 50; i += 1) await wait(100); } };
}
module.exports = { start, wait };
if (require.main === module) (async () => { const t = Date.now(); const d = await start(); console.log(`answers after ${((Date.now() - t) / 1000).toFixed(1)} s`); console.log(d.lines.slice(5).join('\n')); console.log((await request(d.owner, 'GET', '/api/v1/setup/status', {})).text || 'no text'); await d.stop(); })().catch((e) => { console.error(e.message); process.exit(1); });
