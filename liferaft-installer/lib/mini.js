'use strict';
/* Everything that is done to a Mini: look, save, install, put back, erase the settings. The caller gives steps to report to. */
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { Plain, sha } = require('./tools');
const { whole, verifiedFile } = require('./firmware');
const MB = 1048576, SECTOR = 4096;
/* Speeds, and how much goes over the cable in one piece: about 25 seconds each. Not every cable, USB part and PC keeps up with the first
   speed. A fault then costs one piece, and the rest goes on more slowly. */
const PACES = [[460800, 1024 * 1024], [230400, 512 * 1024], [115200, 256 * 1024]], SMALLEST = 64 * 1024, TRIES = 5, LIMIT = 180000;
const TRY_AGAIN = ['lost', 'silent', 'differs'];
/* Between two steps the board waits in its loading mode. A Mini writes to its own memory at every start, so a check right after a copy would
   fail, and three quick starts open its owner Wi-Fi. */
const STAY = ['--after', 'no-reset'];
const FAMILY = [[/^ESP32-S3/i, 'esp32s3'], [/^ESP32(?:$|-D|-P(?!4)|-U|-S0)/i, 'esp32'], [/^ESP32-S2/i, 'esp32s2'], [/^ESP32-?([CHP]\d+)/i, null], [/^ESP8266/i, 'esp8266']];

function family(chip) {
  for (const [re, name] of FAMILY) { const m = re.exec(chip); if (m) return name || 'esp32' + m[1].toLowerCase(); }
  return null;
}
function readChip(log) {
  const chip = log.match(/(?:Chip type:|Chip is|Connected to)\s*(ESP(?:32|8266)[A-Z0-9-]*)/i)?.[1];
  const size = log.match(/Detected flash size:\s*(1|2|4|8|16|32|64)\s*MB\b/i)?.[1];
  const mac = log.match(/^\s*(?:BASE )?MAC:\s*([0-9a-f]{2}(?::[0-9a-f]{2}){5})/im)?.[1];
  if (!chip || !mac) throw new Plain('This device does not say clearly which chip it has.', 'It may not be an ESP32. The installer leaves it alone.');
  const features = log.match(/^Features:\s*(.+)$/m)?.[1].trim() || '';
  return { chip, family: family(chip), revision: log.match(/revision\s+v?(\d+(?:\.\d+)?)/i)?.[1] || null, bytes: size ? Number(size) * MB : null,
    features, psram: /PSRAM\s*(\d+)\s*MB/i.exec(features)?.[1] ? Number(/PSRAM\s*(\d+)\s*MB/i.exec(features)[1]) * MB : null, id: sha(mac.toLowerCase()) };
}
/* Protected boards are left alone: a wrong program on them can't be undone. */
const LOCKS = { esp32: ['FLASH_CRYPT_CNT', 'ABS_DONE_0', 'ABS_DONE_1'], esp32s3: ['SPI_BOOT_CRYPT_CNT', 'SECURE_BOOT_EN'] };
function isOpen(chip, summary) {
  return LOCKS[chip].every((k) => { const f = summary[k]; return f?.readable === true && (f.value === false || f.value === 0 || /^(0|False|Disable)$/i.test(String(f.value))) && /^0(x0+|b0+)$/.test(f.raw_value); });
}
/* The name that a program built with Espressif's tools carries, for example "esphome". */
function programName(b) {
  if (b.length < 288 || b[0] !== 0xe9 || b.readUInt32LE(32) !== 0xabcd5432) return null;
  const text = (i, n) => b.subarray(i, i + n).toString('latin1').split('\0')[0].replace(/[^\x20-\x7e]/g, '');
  return { name: text(80, 32) || null, version: text(48, 32) || null };
}
function firstApp(table) {
  for (let i = 0; i + 32 <= table.length && table.readUInt16LE(i) === 0x50aa; i += 32) if (table[i + 2] === 0) return table.readUInt32LE(i + 4);
  return null;
}

function mini({ tools, pack, backups, now = () => new Date(), wait = 1500 }) {
  const at = (port, chip, ...rest) => ['--port', port, ...(chip ? ['--chip', chip] : []), ...rest];
  const temp = async (fn) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'liferaft-')); try { return await fn(d); } finally { fs.rmSync(d, { recursive: true, force: true }); } };

  const pause = () => new Promise((r) => setTimeout(r, wait));
  const pace = new Map();                                    /* board -> the speed that works for it, until the installer is closed */
  /* Works through a stretch piece by piece. piece(from, length, speed, percent) has to give the same result when it is done twice. */
  async function through(device, total, step, piece, kinds = TRY_AGAIN) {
    for (let from = 0, tries = 0; from < total;) {
      const p = pace.get(device.id) || 0, n = Math.min(Math.max(PACES[p][1] >> tries, SMALLEST), total - from);
      try { await piece(from, n, ['--baud', String(PACES[p][0])], (x) => step(null, (from + n * x / 100) / total * 100)); from += n; tries = 0; }
      catch (e) {
        if (!kinds.includes(e.kind)) throw e;
        if (p < PACES.length - 1) pace.set(device.id, p + 1);
        else if (++tries === TRIES) { e.help = 'The installer tried it several times, also slowly. ' + e.help; throw e; }
        step(null, null, 'Some data got lost between the board and this PC. The installer goes on by itself, more slowly.');
        await pause();
      }
    }
  }
  const once = (device, step, job, kinds = ['lost', 'silent']) => through(device, 1, step, (from, n, speed) => job(speed), kinds);
  const twice = async (job) => { try { return await job(); } catch (e) { if (e.kind !== 'lost') throw e; await pause(); return job(); } };

  async function chip(port, ...after) { return twice(async () => readChip(await tools.esptool(at(port, null, ...after, 'flash-id'), null, 90000))); }
  /* Whatever goes wrong, the board starts its program again at the end, if it can still be reached. */
  async function resting(port, job) { try { return await job(); } catch (e) { if (!['gone', 'busy', 'silent'].includes(e.kind)) await chip(port).catch(() => {}); throw e; } }
  async function same(port, device) { const c = await chip(port, ...STAY); if (c.id !== device.id || c.bytes !== device.bytes) throw new Plain('A different board is connected now.', 'Connect the first board again, or start over with this one.'); }
  async function unlocked(port, fam) {
    if (!LOCKS[fam]) return false;
    const out = await twice(() => tools.espefuse(at(port, fam, 'summary', '--format', 'json', ...LOCKS[fam])));
    try { return isOpen(fam, JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1))); } catch { return false; }
  }
  function fits(d) {
    const boards = pack.boards.filter((b) => b.chip === d.family && (!b.revision_min || Number(d.revision) >= b.revision_min) && d.bytes === b.flash_bytes);
    if (boards.length) return { boards: boards.map((b) => b.id), problem: null };
    const known = pack.boards.filter((b) => b.chip === d.family);
    let problem = `Life Raft Mini does not support the ${d.chip} chip.`;
    if (known.length && d.bytes === null) problem = 'The size of the flash memory could not be read, so the installer cannot tell if the program fits.';
    else if (known.length && known.every((b) => b.revision_min && Number(d.revision) < b.revision_min)) problem = `This chip is revision ${d.revision || 'unknown'}. Life Raft Mini needs revision ${known[0].revision_min} or newer.`;
    else if (known.length) problem = `This board has ${d.bytes / MB} MB of flash memory. The program for this chip is made for ${known.map((b) => b.flash_bytes / MB).join(' or ')} MB.`;
    return { boards: [], problem };
  }

  async function look(port, step) {
    const info = (await tools.ports()).find((p) => p.port === port);
    if (!info) throw new Plain('The device is no longer connected.', 'Check the USB cable, then look for the device again.');
    step('Asking the board what it is...');
    return resting(port, async () => examine(port, info, await chip(port, ...STAY), step));
  }
  async function examine(port, info, d, step) {
    step('Checking compatibility...');
    const f = fits(d);
    let open = null;
    if (f.boards.length) { open = await unlocked(port, d.family); if (!open) { f.boards = []; f.problem = 'This board is locked against new programs, or its lock could not be read. The installer leaves it alone.'; } }
    step('Looking at the program that is on it now...');
    let existing = null, started = false;
    if (d.bytes) existing = await temp(async (dir) => {
      const read = async (offset, size, ...after) => { const file = path.join(dir, offset + '.bin'); await twice(() => tools.esptool(at(port, d.family, ...after, 'read-flash', String(offset), String(size), file), null, 90000)); return fs.readFileSync(file); };
      const app = firstApp(await read(0x8000, 0xc00, ...STAY)); if (!app || app >= d.bytes) return null;
      const head = await read(app, 0x200); started = true; return programName(head);
    }).catch(() => null);
    if (!started) await chip(port).catch(() => {});
    const hello = await tools.ask(port, 'hello', 'hello', 5).catch(() => ({ type: 'none' }));
    const running = hello.type === 'hello' && hello.product === 'Life Raft Mini' ? { version: hello.firmware, board: hello.board, label: hello.label, owner: hello.provisioned === true, network: hello.network, address: hello.address || '192.168.50.1' } : null;
    if (running && f.boards.length) f.boards = f.boards.filter((b) => b === running.board).concat(f.boards.filter((b) => b !== running.board));
    const note = unfinished();                               /* an update that was cut short: the settings are still there */
    return { port, name: info.name, usb: info.usb, ...d, ...f, running, existing: running ? null : existing, resume: !running && note?.what === 'install' && note.keep && note.device === d.id ? note.board : null };
  }

  /* ---- Copies of the flash ---- */
  function list() {
    let names = []; try { names = fs.readdirSync(backups); } catch { return []; }
    return names.filter((n) => /^board-[\w-]+$/.test(n)).map((n) => {
      try {
        const r = JSON.parse(fs.readFileSync(path.join(backups, n, 'record.json'), 'utf8')), s = fs.statSync(path.join(backups, n, 'private.bin'));
        return { name: n, bytes: r.bytes, sha256: r.sha256, created: r.created || s.mtime.toISOString(), family: r.family || (r.board === 'esp32-classic-4mb' ? 'esp32' : null), device: r.device || null, was: r.was || null, restored: r.restored || null, complete: s.size === r.bytes };
      } catch { return null; }
    }).filter(Boolean).sort((a, b) => b.created.localeCompare(a.created));
  }
  async function save(port, device, step) {
    if (!device.bytes) throw new Plain('The size of the flash memory is unknown.', 'Without it, a complete copy is not possible.');
    step('Saving your existing software...');
    fs.mkdirSync(backups, { recursive: true });
    if ((fs.statfsSync(backups).bavail * fs.statfsSync(backups).bsize) < device.bytes * 2) throw new Plain('There is not enough space on this PC for the copy.', `Free at least ${Math.ceil(device.bytes * 2 / MB)} MB and try again.`);
    const folder = fs.mkdtempSync(path.join(backups, 'board-')), part = path.join(folder, 'private.bin.partial'), one = path.join(folder, 'piece.partial'), file = path.join(folder, 'private.bin');
    let digest;
    try { await resting(port, async () => {
      await through(device, device.bytes, step, async (from, n, speed, percent) => {
        fs.rmSync(one, { force: true });
        await tools.esptool(at(port, device.family, ...speed, ...STAY, 'read-flash', String(from), String(n), one), percent, LIMIT);
        const b = fs.readFileSync(one); if (b.length !== n) throw new Plain('The copy is not complete.', 'Try again, with another USB cable if it happens twice.', '', 'lost');
        fs.appendFileSync(part, b);
      });
      fs.rmSync(one, { force: true });
      const all = fs.readFileSync(part); if (all.length !== device.bytes) throw new Plain('The copy is not complete.', 'Try again, with another USB cable if it happens twice.');
      digest = sha(all); fs.renameSync(part, file);
      step('Verifying your backup...');
      await same(port, device);
      await once(device, step, (speed) => tools.esptool(at(port, device.family, ...speed, 'verify-flash', '0', file), null, LIMIT));
    }); } catch (e) { fs.rmSync(folder, { recursive: true, force: true }); throw e; }
    const r = { bytes: device.bytes, sha256: digest, created: now().toISOString(), family: device.family, device: device.id, was: device.running ? `Life Raft Mini ${device.running.version}` : device.existing?.name ? `${device.existing.name} ${device.existing.version || ''}`.trim() : null };
    fs.writeFileSync(path.join(folder, 'record.json'), JSON.stringify(r, null, 2), { flag: 'wx' });
    return { name: path.basename(folder), ...r };
  }
  function saved(name) {
    const b = list().find((x) => x.name === name);
    if (!b) throw new Plain('This backup was not found.');
    const damaged = () => new Plain('This backup is damaged.', 'Its size or checksum does not match. The installer does not use it.');
    const file = path.join(backups, name, 'private.bin');
    if (!b.complete || !Number.isSafeInteger(b.bytes) || b.bytes <= 0) throw damaged();
    let data;
    try { data = fs.readFileSync(file); } catch { throw damaged(); }
    if (data.length !== b.bytes || sha(data) !== b.sha256) throw damaged();
    return { ...b, data, file };
  }

  /* ---- Writing. Every way in needs a checked copy of what is on the board. ---- */
  const journal = path.join(backups, 'unfinished.json');
  const unfinished = () => { try { return JSON.parse(fs.readFileSync(journal, 'utf8')); } catch { return null; } };
  const begin = (o) => fs.writeFileSync(journal, JSON.stringify(o));
  const finish = () => fs.rmSync(journal, { force: true });
  /* Changes the board. The note stays on this PC until the board is complete again, also if the PC is switched off in between. */
  async function change(note, job) {
    const before = unfinished(), state = { began: false };
    begin(note);
    try { await job(state); }
    catch (e) { e.board = state.began || e.began || before ? 'partly' : 'same'; if (e.board === 'same') finish(); else if (!state.began && !e.began) begin(before); throw e; }
    finish();
  }
  const write = async (port, device, pairs, step, text, state) => {
    step(text);
    /* All files in one row, each one filled up to whole sectors, because the board can only erase whole sectors. */
    let total = 0; const row = pairs.map(([offset, file]) => { const data = fs.readFileSync(file), f = { offset, data, start: total }; total += Math.ceil(data.length / SECTOR) * SECTOR; return f; });
    await temp((dir) => through(device, total, step, async (from, n, speed, percent) => {
      const cut = row.map((f) => ({ offset: f.offset, from: Math.max(from - f.start, 0), to: Math.min(from + n - f.start, f.data.length), data: f.data })).filter((f) => f.from < f.to);
      const args = cut.flatMap((f, i) => { const file = path.join(dir, i + '.bin'); fs.writeFileSync(file, f.data.subarray(f.from, f.to)); return [String(f.offset + f.from), file]; });
      try { await tools.esptool(at(port, device.family, ...speed, '--after', 'no-reset', 'write-flash', ...args), percent, LIMIT); state.began = true; }
      catch (e) { state.began ||= !!e.began; throw e; }
    }));
    step('Checking every byte...');
    await once(device, step, (speed) => tools.esptool(at(port, device.family, ...speed, 'verify-flash', ...pairs.flat().map(String)), null, LIMIT));
  };
  /* Keeping the settings is possible when the board has the same layout already. */
  function canKeep(device, copy) {
    const b = pack.boards.find((x) => x.id === (device.running?.board || device.resume));
    if (!b) return false;
    const t = b.files.find((f) => f.role === 'partition-table');
    return copy.data.subarray(t.offset, t.offset + t.size).equals(verifiedFile(t));
  }
  async function install(port, device, boardId, keep, copyName, step) {
    const board = pack.boards.find((b) => b.id === boardId), copy = saved(copyName);
    if (!board || !device.boards.includes(boardId)) throw new Plain('This program is not for this board.');
    if (copy.device !== device.id) throw new Plain('The backup is from another board.');
    if (keep && ((device.running?.board || device.resume) !== boardId || !canKeep(device, copy))) throw new Plain('The settings of this board cannot be kept.', 'Choose a fresh installation.');
    step('Checking that nothing changed...');
    await resting(port, async () => {
      await same(port, device);
      if (!await unlocked(port, device.family)) throw new Plain('This board is locked against new programs.', 'Nothing was written.');
      await change({ what: 'install', device: device.id, copy: copyName, board: boardId, keep }, (state) => temp(async (dir) => {
        let pairs;
        if (keep) {
          /* Prepare every file before the first write and verify the same private copy afterwards. */
          pairs = board.files.map((f, i) => {
            const file = path.join(dir, i + '.bin');
            fs.writeFileSync(file, verifiedFile(f), { flag: 'wx' });
            return [f.offset, file];
          });
        }
        else { const file = path.join(dir, 'whole.bin'); fs.writeFileSync(file, whole(board)); pairs = [[0, file]]; }
        await write(port, device, pairs, step, 'Installing Life Raft Mini...', state);
      }));
    });
    return written(() => start(port, boardId, step));
  }
  async function start(port, boardId, step) {
    step('Starting your device...');
    const hello = await tools.ask(port, 'hello', 'hello', 14);
    if (hello.type !== 'hello') throw new Plain(hello.fault ? 'The program was written, but the board reports a fault while starting.' : 'The program was written, but the board does not answer yet.', 'Unplug it, plug it in again and choose "Check device health". Your backup is safe.');
    if (hello.board !== boardId || hello.firmware !== pack.version) throw new Plain('The board started a different version than expected.', 'Choose "Check device health" to see what it runs. Your backup is safe.');
    step('Checking Wi-Fi...');
    let wifi = hello.network;                                /* the hotspot needs some seconds after the start */
    for (let i = 0; i < 8 && (!wifi || wifi === 'off'); i++) { await new Promise((r) => setTimeout(r, wait)); wifi = (await tools.ask(port, 'hello', 'hello', 2)).network; }
    return { version: hello.firmware, owner: hello.provisioned === true, network: wifi, label: hello.label, address: hello.address || '192.168.50.1' };
  }
  async function restore(port, device, name, copyName, step) {
    const old = saved(name), safety = saved(copyName);
    if (safety.device !== device.id) throw new Plain('The backup is from another board.');
    if (old.bytes !== device.bytes || old.family !== device.family) throw new Plain('This backup is from a different kind of board.', 'Nothing was written.');
    if (old.device && old.device !== device.id) throw new Plain('This backup belongs to another board of the same kind.', 'It holds that board\'s passwords and identity, so it is not copied to a second one.');
    step('Checking that nothing changed...');
    await resting(port, async () => {
      await same(port, device);
      if (!await unlocked(port, device.family)) throw new Plain('This board is locked against new programs.', 'Nothing was written.');
      await change({ what: 'restore', device: device.id, copy: copyName, from: name }, (state) => temp(async (dir) => {
        /* The original backup may have changed during the device checks. Use the checked bytes for both writing and verification. */
        const file = path.join(dir, 'restore.bin');
        fs.writeFileSync(file, old.data, { flag: 'wx', mode: 0o600 });
        await write(port, device, [[0, file]], step, 'Putting the saved software back...', state);
      }));
    });
    const r = path.join(backups, name, 'record.json');
    fs.writeFileSync(r, JSON.stringify({ ...JSON.parse(fs.readFileSync(r, 'utf8')), restored: now().toISOString() }, null, 2));
    step('Starting your device...');
    const hello = await written(() => tools.ask(port, 'hello', 'hello', 6));
    return { running: hello.type === 'hello' ? hello.firmware : null, was: old.was };
  }
  /* For a lost passphrase. The program stays, the owner's settings go. */
  async function forget(port, device, copyName, step) {
    const board = pack.boards.find((b) => b.id === device.running?.board), copy = saved(copyName);
    if (!board || !canKeep(device, copy)) throw new Plain('The installer does not know where this version keeps its settings.', 'Install the current version first, or choose a fresh installation.');
    if (copy.device !== device.id) throw new Plain('The backup is from another board.');
    step('Checking that nothing changed...');
    await resting(port, async () => {
      await same(port, device);
      step('Erasing the owner\'s settings...');
      await change({ what: 'forget', device: device.id, copy: copyName }, (state) => once(device, step, async () => {
        try { await tools.esptool(at(port, device.family, 'erase-region', String(board.settings.offset), String(board.settings.size)), null, LIMIT); state.began = true; }
        catch (e) { state.began ||= !!e.began; throw e; }
      }));
    });
    step('Starting your device...');
    return written(() => fresh(port));
  }
  async function fresh(port) {
    const hello = await tools.ask(port, 'hello', 'hello', 14);
    if (hello.type !== 'hello') throw new Plain('The settings are erased, but the board does not answer yet.', 'Unplug it and plug it in again.');
    if (hello.provisioned) throw new Plain('The Mini still has its old owner.', 'Your backup is safe. Try a fresh installation.');
    return { version: hello.firmware, owner: false, address: hello.address || '192.168.50.1' };
  }
  /* Name and password of the owner Wi-Fi. Only over the cable, only shown on this PC. */
  async function ownerWifi(port) {
    const hello = await tools.ask(port, 'hello', 'hello', 6);
    if (hello.type !== 'hello' || hello.product !== 'Life Raft Mini') throw new Plain('No Life Raft Mini answers on this port.', 'Unplug it, plug it in again, wait 10 seconds and try again.');
    if (hello.network !== 'owner') await tools.ask(port, 'open-owner-network', 'ok', 1);
    const w = await tools.ask(port, 'owner-network', 'owner-network', 8);
    const good = (t) => typeof t === 'string' && t.length > 0 && t.length <= 64 && !/[\x00-\x1f\x7f]/.test(t);
    if (!good(w.ssid) || !good(w.password)) throw new Plain('The Mini did not open its owner Wi-Fi.', 'Wait 20 seconds and try again.');
    return { ssid: w.ssid, password: w.password, address: hello.address || '192.168.50.1', owner: hello.provisioned === true };
  }
  /* Every error says what became of the board: "same", "partly" or "written". */
  const told = (job, board) => async (...a) => { try { return await job(...a); } catch (e) { e.board ||= board || (unfinished() ? 'partly' : 'same'); throw e; } };
  const written = (job) => told(job, 'written')();
  return { look: told(look), save: told(save), list, saved, install: told(install), restore: told(restore), forget: told(forget), ownerWifi: told(ownerWifi), unfinished, canKeep: (d, n) => canKeep(d, saved(n)), hello: told((port) => tools.ask(port, 'hello', 'hello', 5)) };
}
module.exports = { mini, readChip, family, isOpen, programName };
