'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto');
const {session,validateManifest}=require('./coordinator'),d=require('../../liferaft-shared/js/deployment');
const bytes=o=>Buffer.from(JSON.stringify(o)),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519'),releaseKey=publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('hex'),sig=b=>Buffer.from(crypto.sign(null,b,privateKey).toString('base64'));
const board={id:'esp32-classic-4mb',chip:'esp32',flash_bytes:4194304,revision_min:3,settings:{offset:0x3c0000,size:0x20000},files:[['bootloader','boot.bin',0x1000],['partition-table','part.bin',0x8000],['otadata','ota.bin',0xf000],['app','app.bin',0x20000]].map(([role,file,offset])=>({role,file,offset,size:32,sha256:sha(Buffer.alloc(32,7))}))};
const manifest={schema:'liferaft.firmware-package/1',channel:'release',version:'1.2.3',boards:[board]};
const profile=d.createProfile({hardware:board.id},{source:'website',version:'1.2.3'});
function fixture(opts={}){
 const mb=bytes(opts.manifest||manifest),ib=bytes({schema:'liferaft.deployment-index/1',revision:3,releases:[{version:'1.2.3',manifest_sha256:sha(mb),installer:null}]});
 const table={'index.json':ib,'index.sig':sig(ib),'1.2.3/manifest.json':mb,'1.2.3/manifest.sig':sig(mb)};
 for(const f of board.files)table['1.2.3/'+board.id+'/'+f.file]=Buffer.alloc(32,7);
 Object.assign(table,opts.files);
 const flash=new Uint8Array(board.flash_bytes).fill(23),writes=[],requests=[];
 let ident={id:'fictional-device',chip:'esp32',flashBytes:board.flash_bytes,board:board.id,revision:3,secureBoot:false,flashEncryption:false,downloadDisabled:false,rawReadback:true,sectorPreservation:true,...opts.identity};
 let reads=0,identifies=0;
 const transport={identify:async()=>{identifies++;return {...ident}},read:async(off,len)=>{reads++;const b=flash.slice(off,off+len);if(opts.badRead&&reads===2)b[0]^=1;return b},writeSegment:async(off,b)=>{writes.push(off);flash.set(b,off);if(opts.corrupt)flash[off]^=1;if(opts.unrelated)flash[board.settings.offset]=0}};
 const s=session({profile:opts.profile||profile,releaseKey:opts.noKey?null:releaseKey,minimumRevision:opts.minimumRevision||0,transport,get:async(u,max)=>{requests.push(u);const b=table[u.slice(d.base('website').length)];if(!b||b.length>max)throw Error('invalid test download');return b}});
 return {s,writes,requests,flash,replace:patch=>Object.assign(ident,patch),count:()=>identifies};
}
async function ready(f){await f.s.prepare();await f.s.identify();const saved=await f.s.backup();await f.s.confirmBackup(saved.bytes);return saved}
test('verified installation preserves settings and returns v2 setup',async()=>{const f=fixture();const saved=await ready(f);a.equal(f.writes.length,0);const result=await f.s.install('INSTALL '+board.id);a.equal(f.s.status().state,'verified');a.equal(f.writes.length,4);a.match(result.setupYaml,/schema_version: 2/);a.deepEqual(f.flash.slice(board.settings.offset,board.settings.offset+0x20000),saved.bytes.slice(board.settings.offset,board.settings.offset+0x20000))});
test('missing key and invalid signature never contact USB',async()=>{for(const f of [fixture({noKey:true}),fixture({files:{'index.sig':Buffer.from('bad')}}),fixture({minimumRevision:4})]){await a.rejects(f.s.prepare());a.equal(f.count(),0);a.equal(f.writes.length,0)}});
test('security flags, board, revision, flash size and readback fail closed',async()=>{for(const identity of [{secureBoot:true},{flashEncryption:true},{downloadDisabled:true},{secureBoot:undefined},{rawReadback:false},{sectorPreservation:false},{board:'unknown'},{revision:2},{flashBytes:8388608}]){const f=fixture({identity});await f.s.prepare();await a.rejects(f.s.identify());a.equal(f.writes.length,0)}});
test('bad payload refused before backup or write',async()=>{const f=fixture({files:{['1.2.3/'+board.id+'/app.bin']:Buffer.alloc(32)}});await f.s.prepare();await a.rejects(f.s.identify(),/hash mismatch/);a.equal(f.writes.length,0)});
test('first/second read mismatch blocks installation',async()=>{const f=fixture({badRead:true});await f.s.prepare();await f.s.identify();await a.rejects(f.s.backup(),/mismatch/);a.equal(f.writes.length,0)});
test('invalid saved backup and missing typed confirmation block writes',async()=>{const f=fixture();await f.s.prepare();await f.s.identify();const saved=await f.s.backup();saved.bytes[0]^=1;await a.rejects(f.s.confirmBackup(saved.bytes));a.equal(f.writes.length,0);const g=fixture();await ready(g);await a.rejects(g.s.install('yes'));a.equal(g.writes.length,0)});
test('board swap or flash mutation blocks writes',async()=>{for(const swap of [true,false]){const f=fixture();await ready(f);if(swap)f.replace({id:'different'});else f.flash[0]^=1;await a.rejects(f.s.install('INSTALL '+board.id));a.equal(f.writes.length,0)}});
test('corrupt write and unrelated sector mutation cannot report success',async()=>{for(const opts of [{corrupt:true},{unrelated:true}]){const f=fixture(opts);await ready(f);await a.rejects(f.s.install('INSTALL '+board.id));a.equal(f.s.status().state,'failed')}});
test('unsafe manifest, overlap, duplicate and dev signature channel rejected',()=>{for(const m of [{...manifest,channel:'development'},{...manifest,boards:[board,board]},{...manifest,boards:[{...board,files:[{...board.files[0],size:0x9000},...board.files.slice(1)]}]},{...manifest,boards:[{...board,files:[{...board.files[0],file:'../bad'},...board.files.slice(1)]}]}])a.throws(()=>validateManifest(m,'1.2.3'))});
