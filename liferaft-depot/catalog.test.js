'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto');
const {readCatalog,select,verifyPayload}=require('./catalog');
const ex=require('../liferaft-shared/fixtures/examples');
const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
const payload=Buffer.from('example');
const manifest=ex['content-manifest.json'].good[0];
const entry={manifest,category:'safety',priority:0,license:'CC0-1.0',rights:'redistributable',source:'Example publisher',download_bytes:payload.length,installed_bytes:2100,media_hash:crypto.createHash('sha256').update(payload).digest('hex'),storage:'embedded',languages:['en'],region:'Example region'};
const cat={schema:'liferaft.depot-catalog/1',revision:2,created:'2026-12-26',entries:[entry]};
function read(value,opts){const b=Buffer.from(JSON.stringify(value));return readCatalog(b,crypto.sign(null,b,privateKey),publicKey,opts)}
const profile={...ex['content-profile.json'].good[0],packages:[{id:manifest.id,required:true}]};
const dev={product:'mini',version:'1.0.0',freeBytes:2200,storage:'embedded'};
test('signed catalog',()=>a.deepEqual(read(cat),cat));
test('wrong signature rejects',()=>a.throws(()=>readCatalog(Buffer.from('{}'),Buffer.alloc(64),publicKey),/signature/));
test('revision rollback',()=>a.throws(()=>read(cat,{minimumRevision:3}),/catalog/));
test('duplicate rejects',()=>a.throws(()=>read({...cat,entries:[entry,entry]}),/entry/));
test('incorrect size rejects',()=>a.throws(()=>read({...cat,entries:[{...entry,installed_bytes:12}]}),/size/));
test('approved required package',()=>a.equal(select(read(cat),profile,dev,{approvedIds:[manifest.id]}).downloadBytes,payload.length));
test('owner approval required',()=>a.throws(()=>select(read(cat),profile,dev),/missing/));
test('rights review fails closed',()=>a.throws(()=>select(read({...cat,entries:[{...entry,rights:'review-required'}]}),profile,dev,{approvedIds:[manifest.id]}),/missing/));
test('catalog entries need a region', () => {
  const incomplete = { ...entry };
  delete incomplete.region;
  a.throws(() => read({ ...cat, entries: [incomplete] }), /catalog/);
});
test('approval does not override the storage requirement', () => {
  const external = read({ ...cat, entries: [{ ...entry, storage: 'external' }] });
  const approval = { approvedIds: [manifest.id] };
  a.throws(() => select(external, profile, dev, approval), /missing/);
  a.deepEqual(select(external, profile, { ...dev, storage: 'external' }, approval).ids, [manifest.id]);
});
test('shared dependency counts once and the profile limits installed bytes', () => {
  const make = (id, dependencies = []) => ({
    ...entry, manifest: { ...manifest, id, dependencies }
  });
  const common = [{ id: 'shared', min_version: '1.0.0' }];
  const entries = [make('shared'), make('first', common), make('second', common)];
  const approvedIds = entries.map(e => e.manifest.id);
  const packages = [{ id: 'first', required: true }, { id: 'second', required: false }];
  const run = budget_bytes => select({ ...cat, entries }, { ...profile, packages, budget_bytes },
    { ...dev, freeBytes: 8000 }, { approvedIds });
  const exact = run(6300);
  a.deepEqual(exact.ids, ['shared', 'first', 'second']);
  a.equal(exact.bytes, 6300);
  a.equal(exact.downloadBytes, 3 * entry.download_bytes);
  a.equal(exact.remaining, 0);
  const short = run(6299);
  a.deepEqual(short.ids, ['shared', 'first']);
  a.deepEqual(short.skipped, [{ id: 'second', reason: 'space' }]);
  a.equal(short.remaining, 2099);
  a.equal(short.downloadBytes, 2 * entry.download_bytes);
});
test('an oversized optional package leaves room for the next priority and its dependency', () => {
  const make = (id, priority, dependencies = []) => ({
    ...entry, priority, manifest: { ...manifest, id, dependencies }
  });
  const shared = { id: 'shared', min_version: '1.0.0' };
  const entries = [make('shared', 4), make('extra', 4),
    make('large', 1, [shared, { ...shared, id: 'extra' }]),
    make('fit', 2, [shared]), make('last', 3)];
  const packages = ['last', 'fit', 'large'].map(id => ({ id, required: false }));
  const result = select({ ...cat, entries }, { ...profile, packages, budget_bytes: 4200 },
    { ...dev, freeBytes: 8000 }, { approvedIds: entries.map(e => e.manifest.id) });
  a.deepEqual(result.ids, ['shared', 'fit']);
  a.deepEqual(result.skipped, [{ id: 'large', reason: 'space' }, { id: 'last', reason: 'space' }]);
  a.equal(result.remaining, 0);
  a.equal(result.downloadBytes, 2 * entry.download_bytes);
});
test('a regional maps label does not override product compatibility', () => {
  const maps = { ...entry, category: 'maps' };
  const approval = { approvedIds: [manifest.id] };
  const run = item => select(read({ ...cat, entries: [item] }), profile, dev, approval);
  a.deepEqual(run(maps).ids, [manifest.id]);
  const piOnly = { ...manifest, compatibility: { products: ['pi'] } };
  a.throws(() => run({ ...maps, manifest: piOnly }), /incompatible/);
});
test('insufficient storage',()=>a.throws(()=>select(read(cat),profile,{...dev,freeBytes:0},{approvedIds:[manifest.id]}),/space/));
test('payload integrity',()=>{a.equal(verifyPayload(payload,entry),true);a.throws(()=>verifyPayload(Buffer.from('changed'),entry),/integrity/)});
test('payload must match the declared size even when the digest matches', () => {
  a.throws(() => verifyPayload(payload, { ...entry, download_bytes: payload.length + 1 }), /integrity/);
});
