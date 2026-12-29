'use strict';
/* Espressif's flash tool and the small USB helper. Both are checked against fixed checksums or built here from source. */
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), { createHash } = require('node:crypto'), { spawn, spawnSync } = require('node:child_process');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const HOME = path.join(os.homedir(), '.liferaft-build');
const TOOLS = { 'esptool.exe': 'a98579b64ff42147e43dabfdcdc17fe9ae697d78af0eed129cf8bc016ac31916', 'espefuse.exe': '467898c11fdc2cb95ba63cca3706d01b51d9402638e44401fb05612340dca13e' };
const ARCHIVE = 'c97911246149141eab535b3a6dd5367cd3c16ba17098bce27ac6af780708c9e9';
const PORT = /^COM[1-9]\d{0,3}$/;

/* An error that the page may show: what happened, and what the person can do. The kind is for the installer itself: after "lost" and
   "silent" it can try again, "busy" and "gone" need the person, "differs" is a check that failed. */
class Plain extends Error { constructor(title, help, details, kind) { super(title); this.help = help || ''; this.details = details || ''; this.kind = kind || ''; } }
/* The tool prints the board's own number. It never leaves this file. */
const hide = (t) => t.replace(/\b[0-9a-f]{2}(?::[0-9a-f]{2}){5,7}\b/gi, '(hidden)');

function explain(output) {
  const details = hide(output.split(/[\r\n]+/).filter((l) => l.trim() && !/^\s*(Writing|Reading) (at|from)/.test(l)).slice(-12).join('\n'));
  const say = (kind, title, help) => Object.assign(new Plain(title, help, details, kind), { began: /will be erased|Erasing|Writing at|Wrote \d/i.test(output) });
  /* A cable that is pulled in the middle of the work also shows up as a missing permission, so that comes first. */
  if (/FileNotFoundError|cannot find the file|ClearCommError|GetOverlappedResult|(?:Read|Write)File failed|does not recognize the command/i.test(output)) return say('gone', 'The device is no longer connected.', 'Check the USB cable, then look for the device again.');
  if (/PermissionError|Access is denied|port is busy/i.test(output) && !/is not functioning/i.test(output)) return say('busy', 'The installer could not access this USB port.', 'If another program such as a serial monitor is using the board, close it and try again.');
  if (/could not open port|does not exist/i.test(output) && !/is not functioning/i.test(output)) return say('gone', 'The device is no longer connected.', 'Check the USB cable, then look for the device again.');
  /* Once the chip has said what it is, the button does not help any more. */
  if (/No serial data received|Failed to connect|Wrong boot mode|Invalid head of packet/i.test(output) && !/Chip type:|Stub flasher running/i.test(output)) return say('silent', 'The board did not answer.', 'Hold the button marked BOOT, press the button marked EN or RST once, let go of BOOT, and try again. If that does not help, use another USB cable. Many cables only carry power.');
  if (/verif(y|ication) failed|digest mismatch|differ/i.test(output)) return say('differs', 'The check after copying found a difference.', 'Try another USB cable or another USB port on this PC.');
  return say('lost', 'The board stopped answering.', 'Some data got lost between the board and this PC. Use another USB cable, or another USB port directly on this PC. Close programs that keep the PC busy. Then try again.');
}

function open({ packaged = null, wrap = null } = {}) {
  let folder, helper;
  function ready() {
    if (folder) return folder;
    folder = packaged || path.join(HOME, 'installer', 'tools');
    if (!packaged && !Object.keys(TOOLS).every((n) => fs.existsSync(path.join(folder, n)))) {
      const zip = path.join(HOME, 'dl', 'esptool-v5.7.0-windows-amd64.zip');
      if (!fs.existsSync(zip) || sha(fs.readFileSync(zip)) !== ARCHIVE) throw new Plain('A part of the installer is missing or was changed.', 'Get a fresh copy of the installer.');
      fs.mkdirSync(folder, { recursive: true });
      const r = spawnSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', zip, '-C', folder, '--strip-components', '1', ...Object.keys(TOOLS).map((n) => 'esptool-windows-amd64/' + n)], { windowsHide: true });
      if (r.status !== 0) throw new Plain('A part of the installer could not be unpacked.', 'Check that the disk is not full.');
    }
    for (const [n, want] of Object.entries(TOOLS)) {
      let got; try { got = sha(fs.readFileSync(path.join(folder, n))); } catch { got = ''; }
      if (got !== want) { folder = null; throw new Plain('A part of the installer is missing or was changed.', 'Get a fresh copy of the installer.'); }
    }
    return folder;
  }
  function run(name, args, onPercent, limit = 900000) {
    if (wrap) { const w = wrap(name, args); if (w) args = w; }
    const exe = path.join(ready(), name);
    return new Promise((resolve, reject) => {
      const p = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      /* The tool runs as two processes. Both have to end, or the USB port stays taken. */
      const timer = setTimeout(() => spawn(path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/pid', String(p.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }), limit);
      const eat = (b) => { const t = b.toString(); out = (out + t).slice(-200000); const all = [...t.matchAll(/(\d{1,3}(?:\.\d)?)\s?%/g)]; if (all.length && onPercent) onPercent(Math.min(100, Number(all.at(-1)[1]))); };
      p.stdout.on('data', eat); p.stderr.on('data', eat);
      p.on('error', () => { clearTimeout(timer); reject(new Plain('Windows did not let the installer start its USB tool.', 'Security software may have blocked esptool.exe.')); });
      p.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve(out) : reject(explain(out)); });
    });
  }
  function serial(...args) {
    if (!helper) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'liferaft-usb-')), exe = path.join(dir, 'Serial.exe');
      process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* still closing */ } });
      const csc = ['Framework64', 'Framework'].map((f) => path.join(process.env.SystemRoot, 'Microsoft.NET', f, 'v4.0.30319', 'csc.exe')).find((p) => fs.existsSync(p));
      const r = csc && spawnSync(csc, ['/nologo', '/noconfig', '/r:System.dll', '/r:System.Management.dll', '/r:System.Web.Extensions.dll', '/out:' + exe, path.join(__dirname, 'Serial.cs')], { windowsHide: true, encoding: 'utf8' });
      if (!r || r.status !== 0) throw new Plain('The USB helper could not be prepared.', 'This installer needs Windows 10 or 11 with its built-in .NET Framework.', r ? r.stdout : '');
      helper = exe;
    }
    return new Promise((resolve, reject) => {
      const p = spawn(helper, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      let out = ''; const timer = setTimeout(() => p.kill(), 60000);
      p.stdout.on('data', (b) => { out += b; });
      p.on('error', () => { clearTimeout(timer); reject(new Plain('Windows did not let the USB helper start.', 'Security software may have blocked it.')); });
      p.on('close', () => {
        clearTimeout(timer);
        let v; try { v = JSON.parse(out); } catch { return reject(new Plain('The USB helper gave no answer.', 'Unplug the device, plug it in again and try once more.')); }
        if (v.type === 'busy') return reject(new Plain('Another program is using this USB port.', 'Close other programs that talk to the board, such as a serial monitor, and try again.'));
        if (v.type === 'gone') return reject(new Plain('The device is no longer connected.', 'Check the USB cable, then look for the device again.'));
        resolve(v);
      });
    });
  }
  return {
    esptool: (args, onPercent, limit) => run('esptool.exe', args, onPercent, limit),
    espefuse: (args) => run('espefuse.exe', args, null, 60000),
    ports: async () => (await serial('list')).ports,
    ask: (port, command, expected, tries) => { if (!PORT.test(port)) throw new Plain('This is not a USB port.'); return serial('ask', port, command, expected, String(tries)); }
  };
}
module.exports = { open, Plain, PORT, sha, HOME, hide, explain };
