'use strict';
const fs = require('fs'); const path = require('path'); const { read, problem } = require('../network.js');
let passed = 0; const failed = []; const check = (name, ok) => { if (ok) passed += 1; else failed.push(name); };
const p = (address, prefix = 24) => problem({ schema: 'liferaft.network-profile/1', address, prefix });
check('the shipped address is fine', read() === JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'network.json'), 'utf8')).address);
for (const a of ['192.168.219.1', '10.83.7.1', '172.29.40.1']) check(`accepted: ${a}`, p(a) === null);
for (const a of ['192.168.50.1', '192.168.1.1', '192.168.51.1', '10.0.0.1', '8.8.8.1', '172.32.0.1', '192.168.219.2', '192.168.219', '192.168.219.1.1', '192.168.0219.1', '192.168.300.1', '192.168.219.1"', '', null]) check(`refused: ${a}`, p(a) !== null);
check('refused: another prefix', p('192.168.219.1', 16) !== null); check('refused: nothing', problem(null) !== null);
/* Nobody else may write the number down: then a change would leave old addresses behind. */
const roots = ['../../frontend/src', '../../frontend/tools', '../../frontend/demo', '../../firmware/components', '../../firmware/main', '../../firmware/tools']; const found = [];
const walk = (f) => { for (const e of fs.readdirSync(f, { withFileTypes: true })) { const q = path.join(f, e.name); if (e.isDirectory()) walk(q); else if (/192\.168\.\d+\.1\b|192, 168, \d+, 1\b/.test(fs.readFileSync(q, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''))) found.push(q); } };
for (const r of roots) walk(path.join(__dirname, r)); check(`the number is written down only once: ${found.join(', ')}`, !found.length);
console.log(`Network profile: ${passed} passed, ${failed.length} failed`); for (const f of failed) console.log(`  - ${f}`); process.exit(failed.length ? 1 : 0);
