'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const { gzipSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const { searchBooks } = require('./book-catalog');
const { prepare, verifyPage, encodeCandidate } = require('./hub-book-pages');
const hash = data => createHash('sha256').update(data).digest('hex');
const csv = rows => Buffer.from('Text#,Type,Issued,Title,Language,Authors,Subjects,LoCC,Bookshelves\n' +
  rows.map(([id, title = 'Example Garden', kind = 'Text']) =>
    [id, kind, '2020-04-01', title, 'en', '', 'Gardens', 'Q', 'Plants'].join(',')).join('\n'));
const sample = csv([[5], [2], [3, 'Image', 'StillImage']]);
const encode = o => Buffer.from(JSON.stringify(o) + '\n');
function snapshot(input) {
  const pages = [];
  const manifest = prepare(input, (i, page) => { pages[i - 1] = page; });
  pages.forEach((p, i) => assert.equal(verifyPage(manifest, hash(manifest), i + 1, p), p));
  return { manifest, pages, info: JSON.parse(manifest) };
}

test('only ordered Text projections, with catalog and page hashes separate', () => {
  const { pages, info } = snapshot(sample);
  assert.equal(info.source_sha256, hash(sample));
  assert.equal(info.excluded, 1);
  assert.equal(info.rights, 'unknown');
  const rows = pages[0].toString().trim().split('\n').map(JSON.parse);
  assert.deepEqual(rows.map(r => r.id), [2, 5]);
  assert.deepEqual(Object.keys(rows[0]), ['id','title','authors','languages','subjects','shelves','display_adjusted']);
  assert.deepEqual(snapshot(gzipSync(sample)).pages, pages);
});

test('provider and rights drift fail closed', () => {
  const row = searchBooks(sample).books[0];
  for (const change of [{ provider:'other' }, { rights:'redistributable' }, { declared_rights:'yes' },
    { rights_verified:true }, { drm_verified:true }, { digest_verified:true }, { sha256:'0'.repeat(64) },
    { download_bytes:1 }, { formats:['pdf'] }]) {
    assert.throws(() => encodeCandidate({ ...row, ...change }));
  }
});

test('Rust field bounds and counted omissions', () => {
  const row = searchBooks(sample).books[0];
  assert(encodeCandidate({ ...row, title:'é'.repeat(256) }));
  for (const bad of [{ title:'é'.repeat(257) }, { id:2**32 }, { subjects:Array(17).fill('A') },
    { languages:['abcd'] }, { authors:['a\u202eb'] }, { display_adjusted:'yes' },
    { subjects:Array(16).fill('a'.repeat(256)), shelves:Array(16).fill('b'.repeat(256)) }]) {
    assert.equal(encodeCandidate({ ...row, ...bad }), null);
  }
  assert.equal(snapshot(csv([[1],[2,'a'.repeat(513)]])).info.skipped, 1);
  for (const input of [csv([[1],[1]]), csv([[1,'a'.repeat(513)]]), Buffer.from('bad')]) {
    assert.throws(() => snapshot(input));
  }
});

test('row and byte limits split pages without dropping rows', () => {
  for (const title of ['Garden', 'x'.repeat(500)]) {
    const { info } = snapshot(csv(Array.from({length:4097}, (_,i) => [i+1,title])));
    assert.equal(info.pages.length, 2);
    assert.equal(info.pages[0].rows === 4096, title === 'Garden');
    assert.equal(info.pages[1].last, 4097);
    assert.equal(info.pages[1].first, info.pages[0].last + 1);
    for (const page of info.pages) assert(page.bytes <= 2097152 && page.rows <= 4096);
  }
});

test('reject modified pages, wrong revision, unsupported schema and extra fields', () => {
  const { pages:[page], manifest, info } = snapshot(sample);
  assert.throws(() => verifyPage(manifest, '0'.repeat(64), 1, page));
  assert.throws(() => verifyPage(manifest, hash(manifest), 2, page));
  assert.throws(() => verifyPage(manifest, hash(manifest), 1, Buffer.alloc(page.length)));
  for (const change of [{version:'v2'}, {approved:true}, {rights:'approved'}, {scanned:10}]) {
    const m = encode({ ...info, ...change });
    assert.throws(() => verifyPage(m, hash(m), 1, page));
  }
  const extra = Buffer.from(page.toString().replace('{','{"publish":true,'));
  info.pages[0].sha256 = hash(extra);
  info.pages[0].bytes = extra.length;
  const m = encode(info);
  assert.throws(() => verifyPage(m, hash(m), 1, extra));
});

test('owner refresh creates private immutable-by-convention snapshots and no search logs', {
  skip: !process.getuid
}, t => {
  const cwd = fs.mkdtempSync(join(tmpdir(), 'fixture-'));
  t.after(() => fs.rmSync(cwd, {recursive:true, force:true}));
  const run = (input, args = []) => spawnSync(process.execPath,
    [join(__dirname,'hub-book-pages.js'),'--prepare',...args], { cwd, input, encoding:'utf8' });
  const first = run(sample);
  assert.equal(first.status,0);
  const receipt = JSON.parse(first.stdout);
  const dir = join(cwd,receipt.destination);
  const read = name => fs.readFileSync(join(dir,name));
  const before = read('1.jsonl');
  verifyPage(read('manifest.json'), receipt.manifest_sha256, 1, before);
  assert.equal(fs.statSync(join(dir,'1.jsonl')).mode & 0o777, 0o400);
  const failed = run(Buffer.from('Example Garden'));
  assert.equal(failed.status,1);
  assert.doesNotMatch(first.stdout + failed.stderr, /Garden/);
  assert.equal(run(sample, ['--search']).status,1);
  assert.deepEqual(fs.readdirSync(cwd),[receipt.destination]);
  assert.notEqual(JSON.parse(run(csv([[9]])).stdout).destination,receipt.destination);
  assert.deepEqual(read('1.jsonl'),before);
  fs.chmodSync(cwd,0o755);
  assert.equal(run(sample).status,1);
});

test('sync every file and both directories, preserve prior output at each failure', {
  skip: !process.getuid
}, t => {
  const cwd = fs.mkdtempSync(join(tmpdir(), 'book-sync-'));
  t.after(() => fs.rmSync(cwd, { recursive:true, force:true }));
  const hook = join(cwd, 'inject.cjs');
  fs.writeFileSync(hook, `
    const fs = require('node:fs');
    let step = 0;
    for (const method of ['writeFileSync', 'fsyncSync', 'renameSync']) {
      const original = fs[method];
      fs[method] = function (...args) {
        const event = method === 'fsyncSync'
          ? (fs.fstatSync(args[0]).isDirectory() ? 'dir' : 'file')
          : (method === 'renameSync' ? 'rename' : 'write');
        process.stderr.write(event + ' ');
        if (++step === Number(process.env.FAIL_STEP)) throw Error('fixture');
        return original.apply(this, args);
      };
    }
  `);
  const input = csv(Array.from({ length:4097 }, (_, i) => [i+1]));
  const run = step => spawnSync(process.execPath,
    ['--require',hook,join(__dirname,'hub-book-pages.js'),'--prepare'],
    { cwd, input, encoding:'utf8', env:{ ...process.env, FAIL_STEP:String(step) } });
  const first = run(0);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.stderr.trim(), 'write file write file write file dir rename dir');
  const receipt = JSON.parse(first.stdout);
  function verify(folder) {
    const read = name => fs.readFileSync(join(cwd,folder,name));
    const manifest = read('manifest.json');
    for (const n of [1,2]) verifyPage(manifest, receipt.manifest_sha256, n, read(n + '.jsonl'));
  }
  for (let step = 1; step <= 9; step++) {
    const result = run(step);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    verify(receipt.destination);
    const added = fs.readdirSync(cwd).filter(x => x !== receipt.destination && x !== 'inject.cjs');
    if (step < 9) {
      assert.deepEqual(added, []);
      assert.match(result.stderr, /Preparation failed/);
    } else {
      assert.equal(added.length, 1);
      assert.match(added[0], /^books-/);
      assert(result.stderr.includes(added[0]));
      assert.match(result.stderr, /Durability is uncertain/);
      assert.doesNotMatch(result.stderr, /Preparation failed/);
      verify(added[0]);
    }
  }
});
