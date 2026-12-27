'use strict';
const {test,after}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {session,MAX_CHUNK}=require('./transfer');
const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
const payload=Buffer.from('example trusted payload');
const manifest=require('../liferaft-shared/fixtures/examples')['content-manifest.json'].good[0];
const entry={manifest,category:'safety',priority:0,license:'CC0-1.0',rights:'redistributable',source:'Example publisher',download_bytes:payload.length,installed_bytes:2100,media_hash:crypto.createHash('sha256').update(payload).digest('hex'),storage:'disk',languages:['en'],region:'Example'};
const catalogBytes=Buffer.from(JSON.stringify({schema:'liferaft.depot-catalog/1',revision:2,created:'2026-12-26',entries:[entry]}));
const signature=crypto.sign(null,catalogBytes,privateKey),dirs=[];
function dir(){const x=fs.mkdtempSync(path.join(os.tmpdir(),'lr-staging-'));dirs.push(x);return x}
function make(root,over={}){return session(root,{catalogBytes,signature,trustedKey:publicKey,id:manifest.id,approvedIds:[manifest.id],availableBytes:payload.length,...over})}
after(()=>{for(const x of dirs)fs.rmSync(x,{recursive:true,force:true})});
test('resume from exact offset and verify before atomic store',async()=>{const root=dir(),s=make(root);s.append(0,payload.subarray(0,5));a.equal(make(root).status().received,5);const r=make(root);r.append(5,payload.subarray(5));a.equal((await r.finish()).state,'verified');a.deepEqual(fs.readFileSync(path.join(root,entry.media_hash+'.lrpack')),payload);a.equal((await make(root).finish()).state,'verified')});
test('corrupted payload does not promote',async()=>{const root=dir(),s=make(root);s.append(0,Buffer.alloc(payload.length));await a.rejects(s.finish(),/integrity/);a.equal(fs.existsSync(path.join(root,entry.media_hash+'.lrpack')),false)});
test('unapproved, insufficient budget, offset, oversize and incomplete fail closed',async()=>{const root=dir();a.throws(()=>make(root,{approvedIds:[]}),/approval/);a.throws(()=>make(root,{minimumRevision:3}),/catalog/);a.throws(()=>make(root,{availableBytes:0}).append(0,payload),/budget/);const s=make(root);a.throws(()=>s.append(1,payload),/chunk/);a.throws(()=>s.append(0,Buffer.alloc(MAX_CHUNK+1)),/chunk/);await a.rejects(s.finish(),/incomplete/)});
test('completed file reverified, modified payload rejected',async()=>{const root=dir(),s=make(root);s.append(0,payload);await s.finish();fs.writeFileSync(path.join(root,entry.media_hash+'.lrpack'),Buffer.alloc(payload.length));await a.rejects(s.finish(),/integrity/)});

function revision(n,source='Example publisher'){
 const bytes=Buffer.from(JSON.stringify({schema:'liferaft.depot-catalog/1',revision:n,created:'2026-12-26',entries:[{...entry,source}]}));
 return {catalogBytes:bytes,signature:crypto.sign(null,bytes,privateKey)};
}
test('catalog advance survives reopen and stops an older transfer',async()=>{
 const root=dir(),old=make(root);
 old.append(0,payload.subarray(0,3));
 const next=make(root,revision(3));
 a.throws(()=>old.append(3,payload.subarray(3)),/superseded/);
 a.throws(()=>make(root),/superseded/);
 a.throws(()=>make(root,revision(3,'Other source')),/conflict/);
 next.append(3,payload.subarray(3));
 a.equal((await next.finish()).state,'verified');
 await a.rejects(old.finish(),/superseded/);
});
test('preserves disk reserve and rejects unreadable revision state',()=>{
 const root=dir(),s=make(root,{reserveBytes:1});
 a.throws(()=>s.append(0,payload),/budget/);
 a.equal(s.status().received,0);
 fs.writeFileSync(path.join(root,'catalog-revision.json'),'{}');
 a.throws(()=>make(root),/revision/);
});
