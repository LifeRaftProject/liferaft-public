#!/usr/bin/env node
/* node verify-build.js FOLDER      Inspects a finished production build. Trusts only the bytes in the folder. */
'use strict';
const fs = require('fs'); const path = require('path'); const zlib = require('zlib'); const crypto = require('crypto');
const { SURFACES, NAMES } = require('../tools/build.js'); const { SOURCES } = require('../../content/tools/build-guides.js');
const KIT = path.join(__dirname, '..', '..', '..', SURFACES.brand_kit);
const DEMO = /LRDemo|lrdemo|demo[-_.](page|data|state|ribbon|backend)|Example Town|Example Hall|Example committee|example-town|EXAMPLE TOWN|DEM0-|demonstration only|mock[-_ ]?api|simulat|fixture|pretend|synthetic|CANARY|location\.search|URLSearchParams|[?&](mode|scenario|test|demo|debug)=/i;
const PRIVATE = /[A-Za-z]:[\\/]+Users|\/home\/|\/mnt\/|OneDrive|@gmail|unraid|tailscale|home assistant|esphome|ferret|BEGIN [A-Z ]*PRIVATE KEY/i;
function verify(folder) {
  const problems = []; let passed = 0; const check = (name, ok, detail = '') => { if (ok) passed += 1; else problems.push(`${name}: ${detail}`); };
  const table = JSON.parse(fs.readFileSync(path.join(folder, 'assets.json'), 'utf8')); const root = path.join(folder, 'www');
  const onDisk = fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.relative(root, path.join(f.parentPath || f.path, f.name)).split(path.sep).join('/')).sort();
  check('the table lists exactly the files on disk', onDisk.join() === table.files.map((f) => f.path).sort().join(), onDisk.filter((f) => !table.files.some((t) => t.path === f)).join());
  const sizes = Object.fromEntries(NAMES.map((n) => [n, 0])); const at = new Set();
  for (const file of table.files) {
    const bytes = fs.readFileSync(path.join(root, file.path)); const text = /\.(html|js|css|json|svg|webmanifest)$/.test(file.path) || !path.extname(file.path) ? bytes.toString('utf8') : '';
    check(`${file.path}: checksum`, crypto.createHash('sha256').update(bytes).digest('hex') === file.sha256, 'differs');
    check(`${file.path}: no demonstration material`, !DEMO.test(text), (text.match(DEMO) || [])[0]);
    check(`${file.path}: nothing private`, !PRIVATE.test(text), (text.match(PRIVATE) || [])[0]);
    if (!/guides-|\.svg$/.test(file.path)) { const known = new Set(SOURCES_URLS); const out = (text.match(/https?:\/\/(?=[a-z0-9])[^\s"'<>\\)]+/g) || []).filter((u) => !new RegExp(`^http://(liferaft|${String(table.address).replace(/\./g, '\\.')})(/|$)|^http://www\\.w3\\.org/`).test(u) && !known.has(u.replace(/&amp;/g, '&'))); check(`${file.path}: no outside address`, !out.length, out[0]); }
    check(`${file.path}: no code from text`, !/\beval\(|new Function|innerHTML|outerHTML|document\.write|insertAdjacentHTML/.test(text), 'found');
    if (/text\/html/.test(file.type)) { check(`${file.path}: no inline script or handler`, !/<script(?![^>]*src=)|\son[a-z]+=|javascript:/i.test(text), 'found'); check(`${file.path}: strict CSP in page and header`, /default-src 'none'/.test(text) && /default-src 'none'/.test(file.csp || '') && !/unsafe-|\*/.test(file.csp), file.csp); for (const [, ref] of text.matchAll(/(?:src|href)="([^"#]+)"/g)) if (!/^(https?|tel):/.test(ref)) check(`${file.path}: ${ref} exists`, fs.existsSync(path.join(root, ref)), 'missing'); }
    for (const url of file.served_at) { check(`${url}: one file per address`, !at.has(url), 'twice'); at.add(url); }
    for (const s of file.surfaces) sizes[s] += zlib.gzipSync(bytes, { level: 9 }).length;
    for (const name of NAMES) { const from = SURFACES[name].brand[file.path]; if (from) check(`${file.path}: is the approved brand file`, fs.readFileSync(path.join(KIT, from)).equals(bytes), 'differs'); }
  }
  for (const f of table.files.filter((x) => /manifest/.test(x.path))) { const m = JSON.parse(fs.readFileSync(path.join(root, f.path), 'utf8')); const local = m.icons.map((i) => i.src.replace(/^\//, '')); check('web manifest: icons exist, one is maskable', local.every((i) => fs.existsSync(path.join(root, i))) && m.icons.some((i) => i.purpose === 'maskable') && m.name === 'Life Raft Mini', JSON.stringify(m.icons)); const png = (i) => fs.readFileSync(path.join(root, i)).readUInt32BE(16); check('web manifest: sizes are true', m.icons.filter((i) => /png$/.test(i.src)).every((i) => `${png(i.src.replace(/^\//, ''))}x${png(i.src.replace(/^\//, ''))}` === i.sizes), 'wrong'); }
  check('guest pages stay under 250 KB compressed', sizes.guest < 250 * 1024, sizes.guest);
  /* The owner's pages grow with what the owner can do. The Mini's memory has room to spare, so their limit is 96 KB. */
  check('setup stays under 80 KB compressed', sizes.setup < 80 * 1024, sizes.setup);
  check('admin stays under 96 KB compressed', sizes.admin < 96 * 1024, sizes.admin);
  const ownerOnly = table.files.filter((f) => !f.surfaces.includes('guest')); check('owner files are kept apart', ownerOnly.length >= 4 && ownerOnly.every((f) => f.served_at.every((u) => !['/', '/index.html'].includes(u))), ownerOnly.length);
  return { passed, problems, sizes };
}
/* The only other outside address: where the project will be published. */
const SOURCES_URLS = [...Object.values(SOURCES).flatMap((s) => [s.url, s.url_es]).filter(Boolean), require('../../content/changes.js').project];
module.exports = { verify };
if (require.main === module) {
  const folder = path.resolve(process.argv[2]); const { passed, problems, sizes } = verify(folder);
  /* The check must notice what it is looking for. */
  const os = require('os'); const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-verify-')); let caught = 0;
  const PLANT = [['js', 'var LRDemoData = 1;'], ['js', 'var where = "C:\\\\Users\\\\someone";'], ['js', 'x.innerHTML = y;'], ['js', 'load("https://cdn.example.net/x.js");'], ['js', 'if (location.search) { start(); }'], ['html', '<script>start()</script>']];
  for (const [kind, plant] of PLANT) { fs.rmSync(copy, { recursive: true, force: true }); fs.cpSync(folder, copy, { recursive: true }); const table = JSON.parse(fs.readFileSync(path.join(copy, 'assets.json'), 'utf8')); const f = table.files.find((x) => x.surfaces.includes('guest') && x.path.endsWith(`.${kind}`)); const file = path.join(copy, 'www', f.path); fs.appendFileSync(file, plant); f.sha256 = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); fs.writeFileSync(path.join(copy, 'assets.json'), JSON.stringify(table)); if (verify(copy).problems.length > problems.length) caught += 1; else problems.push(`planted and not noticed: ${plant}`); }
  fs.rmSync(copy, { recursive: true, force: true });
  console.log(`Production build: ${passed + caught} passed, ${problems.length} failed (${caught} of ${PLANT.length} planted faults noticed)`); console.log(`  compressed: ${Object.entries(sizes).map(([n, s]) => `${n} ${(s / 1024).toFixed(1)} KB`).join(', ')}`); problems.slice(0, 20).forEach((p) => console.log(`  - ${p}`)); process.exit(problems.length ? 1 : 0);
}
