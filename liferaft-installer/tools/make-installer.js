#!/usr/bin/env node
/*
 * Makes the folder and the ZIP file that a person without developer tools can use.   node tools/make-installer.js [--out DIR] [--firmware DIR]
 * Only files on the list below get in. The finished files are searched for private data, and the finished folder is started once
 * without anything from this PC.
 */
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), http = require('node:http'), { spawn, spawnSync } = require('node:child_process');
const { sha, HOME, open } = require('../lib/tools'), firmware = require('../lib/firmware');
const HERE = path.join(__dirname, '..'), ROOT = path.join(HERE, '..'), at = process.argv.indexOf('--out');
const which = process.argv.indexOf('--firmware'), pack = firmware.load(which > 0 ? process.argv[which + 1] : path.join(HOME, 'installer', 'firmware'));
/* The installer has a number of its own. It can change while the Mini's program stays the same. */
const VERSION = fs.readFileSync(path.join(HERE, 'VERSION'), 'utf8').trim();
const name = `Life Raft Installer ${VERSION}${pack.channel === 'release' ? '' : ' (test version)'}`, base = at > 0 ? process.argv[at + 1] : path.join(HOME, 'installer', 'package'), out = path.join(base, name);
const LIST = [
  ['liferaft-installer/Install Life Raft.cmd', 'Install Life Raft.cmd'], ['liferaft-installer/Deploy Life Raft.cmd', 'Deploy Life Raft.cmd'], ['liferaft-installer/READ ME FIRST.txt', 'READ ME FIRST.txt'],
  ...['VERSION', 'deploy.js', 'lib/remote-release.js', 'main.js', 'server.js', 'cards.js', 'trust.json', 'lib/tools.js', 'lib/firmware.js', 'lib/mini.js', 'lib/pi.js', 'lib/memory.js', 'lib/Serial.cs', 'web/index.html', 'web/app.js', 'web/pi.js', 'web/card.js', 'web/style.css'].map((f) => ['liferaft-installer/' + f, 'app/liferaft-installer/' + f]),
  ...['profiles/network.js', 'profiles/network.json'].map((f) => ['liferaft-mini/' + f, 'app/liferaft-mini/' + f]),
  ...['js/load-schemas.js', 'js/schema.js', 'js/qr.js', 'js/setup-config.js', 'js/deployment.js', 'js/deployment-packages.js', 'brand/kit-v1/LifeRaft-Brand/web/logo-small.png', 'brand/kit-v1/LifeRaft-Brand/web/favicon.ico', 'brand/kit-v1/LifeRaft-Brand/lockups/mini-print.png', ...fs.readdirSync(path.join(ROOT, 'liferaft-shared/schemas')).filter((f) => f.endsWith('.json')).map((f) => 'schemas/' + f)].map((f) => ['liferaft-shared/' + f, 'app/liferaft-shared/' + f])
];
const put = (from, to) => { const t = path.join(out, to); fs.mkdirSync(path.dirname(t), { recursive: true }); fs.copyFileSync(from, t); };
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);

/* A number is used once. */
if (fs.existsSync(out + '.zip')) throw Error(`${name} exists already. Give the installer a new number in VERSION.`);
fs.rmSync(out, { recursive: true, force: true });
for (const [a, b] of LIST) put(path.join(ROOT, a), b);
/* Node.js from this PC, only if it is the publisher's own signed file */
const sig = spawnSync('powershell.exe', ['-NoProfile', '-Command', "$s=Get-AuthenticodeSignature -LiteralPath $env:LR_FILE; $s.Status; $s.SignerCertificate.Subject"], { encoding: 'utf8', windowsHide: true, env: { ...process.env, LR_FILE: process.execPath } }).stdout;
if (!/^Valid\s+CN=OpenJS Foundation,/.test(sig)) throw Error('Node.js on this PC is not the signed original');
put(process.execPath, 'runtime/node.exe'); put(path.join(path.dirname(process.execPath), 'LICENSE'), 'licenses/Node.js.txt');
const usb = path.join(HOME, 'installer', 'tools'); void open().esptool(['version']).catch(() => {});
for (const f of ['esptool.exe', 'espefuse.exe']) put(path.join(usb, f), 'app/liferaft-installer/usb-tools/' + f);
fs.cpSync(pack.dir, path.join(out, 'app/liferaft-installer/firmware'), { recursive: true });
fs.writeFileSync(path.join(out, 'licenses', 'READ ME.txt'), `Parts by others in this package\r\n\r\nNode.js ${process.version}: see Node.js.txt\r\nesptool 5.7.0 by Espressif Systems: GNU General Public License, version 2 or later.\r\n  Source: https://github.com/espressif/esptool/tree/v5.7.0\r\nThe Mini program contains ESP-IDF 5.5.7 by Espressif Systems: Apache License 2.0, and the parts it lists.\r\n  Source: https://github.com/espressif/esp-idf/tree/v5.5.7\r\n`);

/* Private data. The words come from this PC and from the private list of its owner, if there is one (tools/public-release). None is written down here. */
const words = [os.userInfo().username, 'C:\\Users', 'C:/Users', '/mnt/c/', '/home/', os.hostname(), 'PRIVATE KEY'];
const { USUAL_PLACE, readCanaries, findCanaries } = require('../../tools/public-release/lib/canaries.mjs');
const own = fs.existsSync(USUAL_PLACE) ? readCanaries(USUAL_PLACE, [ROOT, base]) : [];
function search(files) {
  const hits = [];
  for (const f of files) {
    if (/(node|esptool|espefuse)\.exe$|Node\.js\.txt$/.test(f)) continue;      /* checked by signature or checksum */
    const b = fs.readFileSync(f), all = b.toString('latin1') + b.toString('utf16le'), t = all.replaceAll('Created by Robel', '').toLowerCase();
    for (const c of findCanaries(all, own)) hits.push(`${path.relative(out, f)}: ${c.category}`);
    for (const w of new Set(words)) if (w && (w.length < 5 ? new RegExp('(?<![a-z0-9])' + w.replace(/[^\w-]/g, '\\$&') + '(?![a-z0-9])', 'i').test(t) : t.includes(w.toLowerCase()))) hits.push(`${path.relative(out, f)}: a private word of this PC`);
    if (/[\w.+-]+@(?!example\.)[a-z0-9-]+\.(com|net|org)\b/i.test(t) && !/\.bin$/.test(f)) hits.push(path.relative(out, f) + ': an email address');
  }
  return hits;
}
const canary = path.join(out, 'canary.tmp'); fs.writeFileSync(canary, 'x' + os.userInfo().username.toUpperCase() + 'x'); if (!search([canary]).length) throw Error('the search for private data does not work');
/* A short word is only found as a whole word. */
words.push('c4n'); fs.writeFileSync(canary, 'the c4n is here'); if (search([canary]).length !== 1) throw Error('the search for short private words does not work');
fs.writeFileSync(canary, 'xc4nx'); if (search([canary]).length) throw Error('the search for short private words finds parts of words'); words.pop(); fs.rmSync(canary);
const hits = search(walk(out)); if (hits.length) throw Error('private data in the package:\n' + hits.join('\n'));
fs.writeFileSync(path.join(out, 'SHA256SUMS.txt'), walk(out).map((f) => `${sha(fs.readFileSync(f))}  ${path.relative(out, f).replaceAll('\\', '/')}`).join('\n') + '\n');

/* Start it the way another PC would: another folder, no developer tools on the path. */
(async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'Life Raft test ')), copy = path.join(work, 'copy'); fs.cpSync(out, copy, { recursive: true });
  const p = spawn('cmd.exe', ['/d', '/c', 'Install Life Raft.cmd'], { cwd: copy, windowsHide: true, env: { SystemRoot: process.env.SystemRoot, PATH: path.join(process.env.SystemRoot, 'System32'), TEMP: work, TMP: work, LOCALAPPDATA: path.join(work, 'local'), USERPROFILE: work, LR_NO_BROWSER: '1' } });
  let text = ''; p.stdout.on('data', (b) => { text += b; }); p.stderr.on('data', (b) => { text += b; });
  try {
    for (let i = 0; i < 60 && !/#[\w-]{20,}/.test(text); i++) await new Promise((r) => setTimeout(r, 250));
    const m = /(http:\/\/127\.0\.0\.1:\d+)\/#([\w-]+)/.exec(text); if (!m) throw Error('the package does not start: ' + text);
    const ask = async (n) => (await fetch(`${m[1]}/api/${n}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Life-Raft-Key': m[2] }, body: '{}' })).json();
    const about = await ask('about'), ports = await ask('ports'); if (about.installer !== VERSION || about.version !== pack.version || about.boards.length !== pack.boards.length || !Array.isArray(ports.ports)) throw Error('the started package gives wrong answers');
  } finally { spawnSync('taskkill', ['/pid', String(p.pid), '/t', '/f'], { windowsHide: true }); await new Promise((r) => setTimeout(r, 500)); fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); }
  const zip = out + '.zip'; fs.rmSync(zip, { force: true });
  const z = spawnSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-cf', zip, '-C', base, name], { windowsHide: true }); if (z.status !== 0) throw Error('the ZIP file could not be made');
  console.log(`${name}, with Life Raft Mini ${pack.version}\n${walk(out).length} files, no private data found, starts without developer tools\n${zip}\n${fs.statSync(zip).size} bytes, SHA-256 ${sha(fs.readFileSync(zip))}`);
})().catch((e) => { console.error(e.message); process.exitCode = 1; });
