'use strict';
/* A board that exists only in memory. It understands the same commands as Espressif's tool and answers like a Mini. */
const fs = require('node:fs'), { Plain, explain } = require('../lib/tools');
const LOG = (b) => `esptool v5.7.0\nConnected to ${b.chip} on ${b.port}:\nChip type:          ${b.chip} (revision v${b.revision})\nFeatures:           ${b.features}\nMAC:                ${b.mac}\n` + (b.size ? `Detected flash size: ${b.size}MB\n` : 'Detected flash size: Unknown\n');
/* What the tool said on December 25, 2026, when a real board's data stopped in the middle. The board's own number is made up. */
const HEAD = 'Chip type:          ESP32-D0WD-V3 (revision v3.1)\nFeatures:           Wi-Fi, BT, Dual Core + LP Core, 240MHz\nCrystal frequency:  40MHz\nMAC:                aa:bb:cc:dd:ee:01\nUploading stub flasher...\nRunning stub flasher...\nStub flasher running.\nChanging baud rate to 460800...\nChanged.\nConfiguring flash size...\n';
const LOST = [HEAD + 'Hard resetting via RTS pin...\nERROR: A fatal error occurred: Packet content transfer stopped', HEAD + 'Reading from 0x000c7000 65.2% 668.00kB/1.00MB [15s]\nStaying in bootloader.\nERROR: A fatal error occurred: No more data to read from the serial port. This can have many causes'];
const LOST_WRITING = HEAD + 'Flash will be erased from 0x00020000 to 0x0009ffff...\nCompressed 524288 bytes to 301234...\nWriting at 0x00041000 25.0% 75000/301234 bytes\nERROR: A fatal error occurred: Serial data stream stopped: Possible serial noise or corruption.';
function descriptor(name, version) { const a = Buffer.alloc(512, 0); a[0] = 0xe9; a.writeUInt32LE(0xabcd5432, 32); a.write(version, 48); a.write(name, 80); return a; }
function table(app) { const t = Buffer.alloc(0xc00, 255); t.fill(0, 0, 32); t.writeUInt16LE(0x50aa, 0); t[2] = 0; t[3] = 0x10; t.writeUInt32LE(app, 4); t.writeUInt32LE(0x100000, 8); t.write('app0', 12); return t; }
function board(o = {}) {
  const b = { port: 'COM7', name: 'USB-SERIAL CH340', usb: '1A86:7523', chip: 'ESP32-D0WD-V3', revision: '3.1', features: 'Wi-Fi, BT, Dual Core, 240MHz', mac: 'aa:bb:cc:dd:ee:01', size: 4, locked: false, boots: true, owner: false, network: 'owner', password: 'first-password', calls: [], fail: null, loses: null, connected: true, writes: 0, starts: 0, ...o };
  b.flash = Buffer.alloc((b.size || 4) * 1048576, 255);
  const running = () => { if (!b.boots) return null; const a = b.flash.subarray(0x20000, 0x20000 + 400); if (a[0] !== 0xe9 || a.subarray(288, 292).toString() !== 'LRB1') return null; return { version: a.subarray(48, 80).toString().split('\0')[0], board: a.subarray(292, 332).toString().split('\0')[0] }; };
  b.running = running;
  b.settings = 0x3c0000; b.log = b.settings + 0x1ffff;
  /* A real Mini writes to its log at every start. */
  const start = () => { b.starts++; if (running()) b.flash[b.log] = (b.flash[b.log] + 1) & 255; };
  /* loses(verb, baud, from, length) says if the connection breaks during this command. */
  const work = (verb, rest, baud, onPercent) => {
    if (!b.connected) throw explain('could not open port: FileNotFoundError');
    if (b.fail && b.fail(verb, b)) throw explain(b.said || 'A fatal error occurred: Serial data stream stopped');
    const from = Number(rest[0]), lost = b.loses && b.loses(verb, baud, from, verb === 'read-flash' ? Number(rest[1]) : 0);
    if (lost && verb !== 'write-flash') throw explain(LOST[b.calls.length % 2]);
    if (verb === 'flash-id') return LOG(b);
    if (verb === 'read-flash') { onPercent && onPercent(50); fs.writeFileSync(rest[2], b.flash.subarray(from, from + Number(rest[1]))); return ''; }
    if (verb === 'erase-region') { b.writes++; b.flash.fill(255, from, from + Number(rest[1])); return ''; }
    for (let i = 0; i < rest.length; i += 2) {
      const data = fs.readFileSync(rest[i + 1]), at = Number(rest[i]);
      if (verb === 'write-flash') {
        if (at % 4096) throw new Error('not at the start of a sector');
        b.writes++; b.flash.fill(255, at, Math.min(at + Math.ceil(data.length / 4096) * 4096, b.flash.length));      /* whole sectors are erased first */
        const broken = b.cut || lost; data.copy(b.flash, at, 0, broken ? data.length >> 1 : data.length); onPercent && onPercent(broken ? 50 : 100);
        if (b.cut) { b.cut = b.connected = false; throw explain(LOST_WRITING + "\nClearCommError failed (PermissionError(13, 'The device does not recognize the command.', None, 22))"); }
        if (broken) throw explain(LOST_WRITING);
      } else if (!b.flash.subarray(at, at + data.length).equals(data)) throw explain('Verification failed (digest mismatch).');
    }
    return '';
  };
  const tools = {
    ports: async () => b.connected ? [{ port: b.port, name: b.name, usb: b.usb }] : [],
    esptool: async (args, onPercent) => {
      b.calls.push(args);
      const option = (n) => args.includes(n) ? args[args.indexOf(n) + 1] : null, verb = args.find((a) => /^(flash-id|read-flash|write-flash|verify-flash|erase-region)$/.test(a));
      try { return work(verb, args.slice(args.indexOf(verb) + 1), Number(option('--baud')) || 115200, onPercent); }
      finally { if (b.connected && option('--after') !== 'no-reset') start(); }
    },
    espefuse: async (args) => { b.calls.push(args); const f = (raw, value) => ({ readable: true, raw_value: raw, value }); return 'text before\n' + JSON.stringify(args.includes('esp32s3') ? { SPI_BOOT_CRYPT_CNT: f('0b000', 'Disable'), SECURE_BOOT_EN: f('0b0', false) } : { FLASH_CRYPT_CNT: f(b.locked ? '0x01' : '0x00', b.locked ? 1 : 0), ABS_DONE_0: f('0b0', false), ABS_DONE_1: f('0b0', false) }); },
    ask: async (port, what) => {
      if (!b.connected) throw new Plain('The device is no longer connected.');
      const r = running(); if (!r) return { type: 'none', fault: b.boots === false };
      const owner = b.flash[b.settings] !== 255;
      if (what === 'hello') return { type: 'hello', protocol: 1, product: 'Life Raft Mini', firmware: r.version, board: r.board, label: b.label || 'A1B2', provisioned: owner, network: owner ? b.network : 'owner', address: r.version === '0.1.0-alpha.1' ? undefined : '192.168.219.1' };
      if (what === 'open-owner-network') { b.network = 'owner'; return { type: 'ok' }; }
      return { type: 'owner-network', ssid: 'Life Raft Mini ' + (b.label || 'A1B2'), password: owner ? 'second-password' : b.password };
    }
  };
  return Object.assign(b, { tools });
}
module.exports = { board, descriptor, table, LOST, LOST_WRITING };
