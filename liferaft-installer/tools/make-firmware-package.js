#!/usr/bin/env node
/*
 * Puts the checked builds of both boards into one signed folder. This is the only way firmware gets into the installer.
 *   node tools/make-firmware-package.js --out DIR --log esp32-classic-4mb=FULL_RUN.log --log xiao-esp32s3-sense=FULL_RUN.log
 * It refuses a build that the inspector rejects, a build that is older than its sources, and a board without a complete, clean emulator run.
 */
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto'), { execFileSync } = require('node:child_process');
const { inspect } = require('../inspect');
const HOME = path.join(os.homedir(), '.liferaft-build'), MINI = path.join(__dirname, '..', '..', 'liferaft-mini');
const args = process.argv.slice(2), value = (n) => args.flatMap((a, i) => a === n ? [args[i + 1]] : []);
const out = value('--out')[0] || path.join(HOME, 'installer', 'firmware'), logs = Object.fromEntries(value('--log').map((l) => l.split(/=(.*)/s)));
const BUILDS = { 'esp32-classic-4mb': { from: 'classic', name: 'ESP32 board with 4 MB (original ESP32, revision 3 or newer)', short: 'ESP32, 4 MB', revision_min: 3, table: 'partitions-classic.csv', card: false },
  'xiao-esp32s3-sense': { from: 'device', name: 'Seeed Studio XIAO ESP32-S3 Sense', short: 'XIAO ESP32-S3 Sense', revision_min: null, table: 'partitions.csv', card: true } };

/* One key for test packages. It lives outside OneDrive and git, and its packages always say "development". */
const keyFile = path.join(HOME, 'keys-development', 'installer-packages.pem');
if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
const key = crypto.createPrivateKey(fs.readFileSync(keyFile)), hex = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
/* A copy of the sources names nobody's key yet. The first package made from it names the builder's own. */
const trustFile = path.join(__dirname, '..', 'trust.json'), trust = fs.existsSync(trustFile) ? JSON.parse(fs.readFileSync(trustFile, 'utf8')) : { development: null, release: null };
if (trust.development && trust.development !== hex) throw Error('trust.json names another development key');
if (!trust.development) fs.writeFileSync(trustFile, JSON.stringify(Object.assign(trust, { development: hex }), null, 2) + '\n');

const version = fs.readFileSync(path.join(MINI, 'VERSION'), 'utf8').trim();
const git = (...a) => execFileSync('git', a, { cwd: MINI, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }).trim();
const SOURCES = ['firmware/components', 'firmware/main', 'firmware/sdkconfig.defaults', 'firmware/sdkconfig.classic', 'firmware/sdkconfig.device', 'frontend/src', 'content', 'profiles', 'VERSION'];
const dirty = git('status', '--porcelain', '--', ...SOURCES); if (dirty) throw Error('The Mini has changes that are not committed:\n' + dirty);
const changed = Number(git('log', '-1', '--format=%ct', '--', ...SOURCES)) * 1000;

const next = out + '.new'; fs.rmSync(next, { recursive: true, force: true }); fs.mkdirSync(next, { recursive: true });
const boards = [];
for (const [id, b] of Object.entries(BUILDS)) {
  const from = path.join(HOME, 'mini', 'firmware', b.from), info = inspect(from, id), profile = JSON.parse(fs.readFileSync(path.join(MINI, 'profiles/boards', id + '.json'), 'utf8'));
  if (info.problems.length) throw Error(id + ': ' + info.problems.join(' '));
  const log = logs[id] && fs.readFileSync(logs[id], 'utf8'), result = log && /Firmware in the emulator: (\d+) passed, 0 failed/.exec(log);
  if (!result || !log.includes('update: it confirms itself after its self-test') || !log.includes(id === 'esp32-classic-4mb' ? '"psram_free_bytes":null' : '"psram_free_bytes":8')) throw Error(id + ': no complete, clean emulator run was given');
  const row = fs.readFileSync(path.join(MINI, 'firmware', b.table), 'utf8').split(/\r?\n/).map((l) => l.split(',').map((s) => s.trim())).find((r) => r[0] === 'lrdata');
  fs.mkdirSync(path.join(next, id));
  for (const f of info.files) fs.copyFileSync(path.join(from, f.file), path.join(next, id, f.file));
  boards.push({ id, name: b.name, short: b.short, chip: profile.chip, revision_min: b.revision_min, flash_bytes: profile.flash_bytes, card: b.card, settings: { offset: Number(row[3]), size: Number(row[4]) }, files: info.files,
    tested: [{ kind: 'Emulator tested', passed: Number(result[1]), failed: 0, date: fs.statSync(logs[id]).mtime.toISOString() }] });
  const built = fs.statSync(path.join(from, 'liferaft-mini.bin')).mtimeMs; if (built < changed - 3600000) throw Error(id + ': the build is older than its sources');
}
const text = JSON.stringify({ schema: 'liferaft.firmware-package/1', channel: 'development', product: 'Life Raft Mini', version, source: git('rev-parse', 'HEAD'), created: new Date().toISOString(), boards }, null, 2) + '\n';
fs.writeFileSync(path.join(next, 'manifest.json'), text);
fs.writeFileSync(path.join(next, 'manifest.sig'), crypto.sign(null, Buffer.from(text), key).toString('base64') + '\n');
require('../lib/firmware').load(next);
fs.rmSync(out, { recursive: true, force: true }); fs.renameSync(next, out);
console.log(`Firmware package ${version} for ${boards.map((b) => b.id).join(' and ')}: ${out}`);
