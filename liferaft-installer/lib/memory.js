'use strict';
/*
 * Puts the owner's own documents on a memory card for a Mini. It adds one folder below liferaft/packages and touches nothing else.
 * It never formats a card, never replaces a file and never deletes one that it didn't write itself in the same step.
 */
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), { execFile } = require('node:child_process'), { pipeline } = require('node:stream/promises');
const { Plain } = require('./tools');
const KINDS = { pdf: 'document', txt: 'document', png: 'document', jpg: 'document', jpeg: 'document', webp: 'document', epub: 'download', csv: 'download', gpx: 'download', mp3: 'download', mp4: 'download' };
const MOST = 60, LARGEST = 2 * 1024 ** 3 - 1, GB = 1024 ** 3;

function windowsDrives() {
  const ask = 'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=2" | Select-Object DeviceID,FileSystem,Size,FreeSpace,VolumeName | ConvertTo-Json -Compress';
  return new Promise((ok, no) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ask], { windowsHide: true, timeout: 20000 }, (e, out) => {
    if (e) return no(new Plain('Windows did not list its memory cards.', 'Take the card out, put it in again and try once more.', e.message));
    ok([].concat(out.trim() ? JSON.parse(out) : []).filter((d) => /^[A-Z]:$/.test(d.DeviceID)).map((d) => ({ id: d.DeviceID, root: d.DeviceID + '\\', system: d.FileSystem, size: Number(d.Size) || 0, free: Number(d.FreeSpace) || 0, name: d.VolumeName || '' })));
  }));
}
/* Why a drive can't be used, in words, or null */
function problem(d) {
  if (!d.system || !d.size) return 'Windows cannot read this card. It may be empty or broken.';
  if (!/^FAT(32)?$/.test(d.system)) return `This card uses ${d.system}. The Mini reads cards with FAT32 only. This installer does not format cards.`;
  if (d.size > 33 * GB) return 'The Mini reads cards up to 32 GB.';
  for (const f of ['cmdline.txt', 'config.txt', 'bootcode.bin', 'EFI', 'bootmgr']) if (fs.existsSync(path.join(d.root, f))) return 'A computer starts from this card. Choose another one.';
  return null;
}
const hash = async (file) => { const h = crypto.createHash('sha256'); for await (const c of fs.createReadStream(file, { highWaterMark: 1048576 })) h.update(c); return h.digest('hex'); };

function memory({ incoming, drives = windowsDrives }) {
  const stage = path.join(incoming, 'card'); let files = [], writing = false, collection = crypto.randomUUID();
  const receiving = new Set(), cleanup = new Set();
  function clean() {
    let first = null;
    for (const folder of cleanup) {
      try { fs.rmSync(folder, { recursive: true, force: true }); cleanup.delete(folder); }
      catch (e) { first ||= e; }
    }
    return first;
  }
  const busy = () => new Plain('The collection is busy.', 'Wait for the current document or card write to finish.');
  const canceled = () => new Plain('The collection was reset.', 'Choose the documents again.');
  function current(token) { if (typeof token !== 'string' || token !== collection) throw canceled(); }
  function discard() {
    // Abort old-session receipts before starting another collection. Each
    // receipt owns its own temporary folder and removes it on failure.
    collection = crypto.randomUUID();
    for (const receipt of receiving) receipt.abort();
    receiving.clear();
    const old = files; files = [];
    for (const f of old) cleanup.add(f.folder);
    return clean();
  }
  function clear() {
    if (writing) throw busy();
    const failure = discard();
    if (failure) throw new Plain('Temporary documents could not be removed.', 'Try again to finish cleaning up this PC before starting another collection.', failure.message);
    return collection;
  }
  async function list() { return (await drives()).map((d) => ({ id: d.id, name: d.name, system: d.system, gb: Math.round(d.size / GB * 10) / 10, free_mb: Math.floor(d.free / 1048576), problem: problem(d) })); }
  /* One document from the page. Only kinds that a phone shows or saves, nothing that runs. */
  async function receive(name, stream, token = collection) {
    current(token);
    const plain = String(name).normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').trim(), end = /\.([a-z0-9]+)$/i.exec(plain)?.[1].toLowerCase();
    if (!Object.hasOwn(KINDS, end || '')) throw new Plain(`"${plain.slice(0, 60)}" cannot go on the card.`, `These kinds work: ${Object.keys(KINDS).join(', ')}.`);
    if (writing) throw busy();
    if (files.length + receiving.size >= MOST) throw new Plain(`At most ${MOST} documents fit in one collection.`);
    fs.mkdirSync(stage, { recursive: true });
    const receipt = new AbortController();
    receiving.add(receipt);
    let folder;
    try {
      folder = fs.mkdtempSync(path.join(stage, 'document-'));
      const one = { folder, at: path.join(folder, 'file'), end, title: plain.slice(0, -end.length - 1).replace(/[_\s]+/g, ' ').trim().slice(0, 80) || 'Document', size: 0 }, h = crypto.createHash('sha256');
      await pipeline(stream, async function* (s) { for await (const c of s) { one.size += c.length; if (one.size > LARGEST) throw new Plain('This document is larger than 2 GB.'); h.update(c); yield c; } }, fs.createWriteStream(one.at, { flags: 'wx' }), { signal: receipt.signal });
      if (receipt.signal.aborted) throw canceled();
      current(token);
      if (!one.size) throw new Plain(`"${one.title}" is empty.`);
      one.sha256 = h.digest('hex'); files.push(one); return { title: one.title, kb: Math.ceil(one.size / 1024) };
    } catch (e) {
      if (folder) { cleanup.add(folder); clean(); }
      if (receipt.signal.aborted) throw canceled();
      throw e;
    } finally { receiving.delete(receipt); }
  }
  async function write(id, title, step, token = collection) {
    current(token);
    if (writing || receiving.size) throw busy();
    writing = true;
    try { return await writeCollection(id, title, step); }
    finally { writing = false; }
  }
  async function writeCollection(id, title, step) {
    const name = String(title || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
    if (!name) throw new Plain('Give the collection a name first.'); if (!files.length) throw new Plain('Choose at least one document first.');
    step('Looking at the card...');
    const d = (await drives()).find((x) => x.id === id); if (!d) throw new Plain('The card is gone.', 'Put it in again.');
    const bad = problem(d); if (bad) throw new Plain('This card cannot be used.', bad);
    const need = files.reduce((n, f) => n + f.size, 0); if (need + 4 * 1048576 > d.free) throw new Plain('The card has too little space.', `Allow ${Math.ceil(need / 1048576) + 4} MiB in total, including 4 MiB of extra space.`);
    const slug = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24).replace(/-+$/, ''), pack = `own-${slug ? slug + '-' : ''}${crypto.randomBytes(3).toString('hex')}`;
    const day = new Date().toLocaleDateString('sv-SE'), version = '1.0.0', all = path.join(d.root, 'liferaft', 'packages'), folder = path.join(all, pack), listed = [], items = [];
    fs.mkdirSync(all, { recursive: true });
    // Claim a new directory exclusively. Cleanup is only permitted after this
    // write has created the collection; never reuse or delete an existing name.
    try { fs.mkdirSync(folder); }
    catch (e) { throw new Plain('The card could not be written.', 'Try again. What was on it before is unchanged.', e.message); }
    try {
      fs.mkdirSync(path.join(folder, 'files'));
      step('Copying your documents...'); let done = 0;
      for (const [i, f] of files.entries()) {
        const p = `files/${String(i + 1).padStart(2, '0')}.${f.end}`;
        await pipeline(fs.createReadStream(f.at, { highWaterMark: 1048576 }), async function* (s) { for await (const c of s) { done += c.length; step(null, Math.floor(done * 100 / need)); yield c; } }, fs.createWriteStream(path.join(folder, p), { flags: 'wx' }));
        const one = { path: p, size: f.size, sha256: f.sha256 }; listed.push(one);
        items.push({ id: String(i + 1).padStart(2, '0'), version, section: 'downloads', kind: KINDS[f.end], title: { en: f.title }, languages: ['en'], source: { name: 'Added by the owner of this device' }, license: 'Not stated', verified: day, files: { any: one } });
      }
      const put = (n, o) => { const t = Buffer.from(JSON.stringify(o)); fs.writeFileSync(path.join(folder, n), t, { flag: 'wx' }); return { path: n, size: t.length, sha256: crypto.createHash('sha256').update(t).digest('hex') }; };
      listed.unshift(put('index.json', { schema: 'liferaft.content-index/1', package: pack, version, items }));
      step('Reading everything back...');
      for (const f of listed) if (await hash(path.join(folder, f.path)) !== f.sha256) throw new Plain('The card did not keep a document correctly.', 'Use another card.');
      /* Last, so that the Mini never sees half a collection */
      put('manifest.json', { schema: 'liferaft.content-manifest/1', id: pack, version, title: { en: name }, publisher: 'The owner of this device', created: day, visibility: 'public', compatibility: { products: ['mini'] }, index: 'index.json', files: listed });
    } catch (e) { fs.rmSync(folder, { recursive: true, force: true }); throw e instanceof Plain ? e : new Plain('The card could not be written.', 'Look if it is locked or full. What was on it before is unchanged.', e.message); }
    const count = files.length, cleanup_pending = !!discard();
    return { id: pack, title: name, count, mb: Math.ceil(need / 1048576), cleanup_pending };
  }
  const actions = ({ run }) => ({
    'card-drives': async () => { const token = clear(); return { drives: await list(), collection: token }; },
    'card-write': (b) => { if (b.yes !== true) throw new Plain('This step was not confirmed.', 'Nothing was written.'); const token = b.collection; current(token); return run('card-write', (step) => write(b.drive, b.title, step, token)); }
  });
  return { list, receive, write, clear, actions };
}
module.exports = { memory, problem, windowsDrives };
