'use strict';
/* Espressif's real tool against an emulated original ESP32: looking, writing, checking. Needs Ubuntu in WSL with the Mini's tools.
   The emulator can't run the tool's fast helper, so a complete copy of the flash would take 45 minutes. The copy is prepared by hand,
   and only the small files are written. */
const test = require('node:test'), assert = require('node:assert/strict'), net = require('node:net'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawn } = require('node:child_process');
const { open, sha } = require('../lib/tools'), { mini, readChip } = require('../lib/mini'), { load } = require('../lib/firmware');
const N = 18600, port = 'socket://127.0.0.1:' + N;
test('the real tool and an emulated ESP32', { timeout: 200000, skip: process.env.LR_RUN_WSL_INTEGRATION !== '1' && 'Opt in with LR_RUN_WSL_INTEGRATION=1 after preparing isolated emulator tools' }, async (t) => {
  const sh = path.join(__dirname, 'emulated-board.sh').replace(/\\/g, '/').replace(/^([A-Z]):/i, (_, d) => '/mnt/' + d.toLowerCase());
  const q = spawn('wsl.exe', ['-d', 'Ubuntu', '--', 'bash', sh, String(N), '110'], { stdio: 'ignore', windowsHide: true });
  const say = (cmd) => new Promise((r, j) => { const s = net.connect(N + 1, '127.0.0.1', () => { s.write(cmd + '\n'); setTimeout(() => { s.destroy(); r(); }, 300); }); s.on('error', j); s.on('data', () => {}); });
  t.after(async () => { await say('quit').catch(() => {}); q.kill(); });
  for (let i = 0; ; i++) { try { await say('info status'); break; } catch (e) { if (i > 40) throw e; await new Promise((r) => setTimeout(r, 250)); } }
  const real = open(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-emulated-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let percent = 0;
  const tools = { ports: async () => [{ port, name: 'emulated', usb: null }], ask: async () => ({ type: 'hello', product: 'Life Raft Mini', firmware: '0.1.0-alpha.1', board: 'esp32-classic-4mb', provisioned: true, network: 'guest' }),
    esptool: async (a, p, l) => { await say('system_reset'); return real.esptool(['--no-stub', ...a.filter((x, n) => x !== '--baud' && a[n - 1] !== '--baud')], (n) => { percent = n; p && p(n); }, l); }, espefuse: async (a) => { await say('system_reset'); return real.espefuse(a); } };
  const whole = load(process.env.LR_FIRMWARE || path.join(real && os.homedir(), '.liferaft-build/installer/firmware')), pack = { ...whole, boards: whole.boards.map((b) => ({ ...b, files: b.files.filter((f) => f.role !== 'app') })) };
  const m = mini({ tools, pack, backups: dir }), d = await m.look(port, () => {});
  assert.deepEqual([d.family, d.revision, d.bytes, d.boards], ['esp32', '3.0', 4194304, ['esp32-classic-4mb']]);
  const data = Buffer.alloc(4194304, 255); fs.readFileSync(pack.boards[0].files.find((f) => f.role === 'partition-table').path).copy(data, 0x8000); fs.mkdirSync(path.join(dir, 'board-byhand')); fs.writeFileSync(path.join(dir, 'board-byhand', 'private.bin'), data);
  fs.writeFileSync(path.join(dir, 'board-byhand', 'record.json'), JSON.stringify({ bytes: data.length, sha256: sha(data), family: 'esp32', device: d.id, created: new Date().toISOString() }));
  const e = await m.install(port, d, 'esp32-classic-4mb', true, 'board-byhand', () => {}).catch((x) => x); assert.match(e.message, /different version/, e.details);   /* written and checked; this emulator can't start it */
  assert.equal(m.unfinished(), null); assert.equal(percent, 100);
  const file = path.join(dir, 'x.bin'), table = pack.boards[0].files.find((f) => f.role === 'partition-table');
  await tools.esptool(['--port', port, '--chip', 'esp32', 'read-flash', '0x8000', '0xc00', file]); assert.ok(fs.readFileSync(file).equals(fs.readFileSync(table.path).subarray(0, 0xc00)));
  fs.writeFileSync(file, Buffer.alloc(4096, 1)); await assert.rejects(tools.esptool(['--port', port, '--chip', 'esp32', 'verify-flash', '0x8000', file]), /difference/);
});
