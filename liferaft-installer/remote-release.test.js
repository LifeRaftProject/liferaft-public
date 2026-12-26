'use strict';
const {test,after}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const d=require('../liferaft-shared/js/deployment'),{prepare}=require('./lib/remote-release');
const setup=require('../liferaft-shared/js/setup-config'),P=require('../liferaft-shared/js/deployment-packages');
const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519'),releaseKey=publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('hex'),dirs=[];
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),bytes=o=>Buffer.from(JSON.stringify(o)),sig=b=>Buffer.from(crypto.sign(null,b,privateKey).toString('base64')+'\n');
const profile=d.createProfile({hardware:'esp32-classic-4mb',custom_owner:true,custom_guest:true},{source:'github',version:'1.2.3',languages:'en,es'});
const payload=Buffer.from('synthetic firmware fixture');
const board={id:'esp32-classic-4mb',chip:'esp32',flash_bytes:4194304,revision_min:3,settings:{offset:0x3c0000,size:0x20000},files:[['bootloader','boot.bin',0x1000],['partition-table','part.bin',0x8000],['otadata','ota.bin',0xf000],['app','app.bin',0x20000]].map(([role,file,offset])=>({role,file,offset,size:payload.length,sha256:sha(payload)}))};
const m={schema:'liferaft.firmware-package/1',channel:'release',version:'1.2.3',boards:[board]};
function fixture(over={}){
 const mb=bytes(over.manifest||m),index={schema:'liferaft.deployment-index/1',revision:2,releases:[{version:'1.2.3',manifest_sha256:sha(mb),installer:null}]};
 const ib=bytes(over.index||index);
 const table=new Map([['index.json',ib],['index.sig',sig(ib)],['1.2.3/manifest.json',mb],['1.2.3/manifest.sig',sig(mb)],...board.files.map(f=>['1.2.3/esp32-classic-4mb/'+f.file,payload])]);
 for(const [k,v] of Object.entries(over.files||{}))table.set(k,v);
 const seen=[];
 const get=async (url,max)=>{if(url===P.url(P.parse(P.create({hardware:board.id},{source:'github'},'mini-classic')))){seen.push(url);return Buffer.from(P.canonical('mini-classic'))}a.ok(url.startsWith(d.base('github')));seen.push(url);const b=table.get(url.slice(d.base('github').length));if(!b||b.length>max)throw Error('fixture unavailable');return b};
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'lr-deploy-'));dirs.push(root);
 return {seen,root,run:(opts={})=>prepare({profile,releaseKey,root,get,...opts})}
}
after(()=>dirs.forEach(p=>fs.rmSync(p,{recursive:true,force:true})));
test('v3 preserves v2 setup and keeps named secrets separate',()=>{const p=d.parseProfile(profile);a.equal(p.source,'github');a.equal(p.version,'1.2.3');a.deepEqual(p.content.languages,['en','es']);a.deepEqual(setup.check(p.setupYaml,'',{without_secrets:true}).needs,['owner_passphrase','guest_password']);a.match(p.setupYaml,/schema_version: 2/);a.doesNotMatch(profile,/password: "/)});
test('malformed source, version, repository, firmware instructions and plain password rejected',()=>{for(const p of [profile.replace('source: github','source: custom'),profile.replace('1.2.3','1.2.3-beta.1'),profile.replace('LifeRaftProject/liferaft','Other/project'),profile.replace('  channel: stable','  channel: stable\n  url: "https://example.invalid"'),profile.replace('!secret guest_password','"literal"')])a.throws(()=>d.parseProfile(p))});
test('numeric latest, pin, duplicate version and unsafe installer',()=>{const row={version:'1.2.3',manifest_sha256:'a'.repeat(64),installer:null};const index={schema:'liferaft.deployment-index/1',revision:1,releases:[row,{...row,version:'1.10.0'}]};a.equal(d.select(index,'latest').version,'1.10.0');a.equal(d.select(index,'1.2.3'),row);a.throws(()=>d.select(index,'2.0.0'));a.throws(()=>d.validateIndex({...index,releases:[row,row]}));a.throws(()=>d.validateIndex({...index,releases:[{...row,installer:{file:'../bad.zip',size:1,sha256:'a'.repeat(64)}}]}))});
test('signed release downloads, stages, verifies and reuses only same package',async()=>{const f=fixture(),r=await f.run();a.equal(r.version,'1.2.3');a.deepEqual(fs.readFileSync(path.join(r.directory,board.id,'app.bin')),payload);a.equal((await f.run()).directory,r.directory);a.equal(r.revision,2);a.equal(fs.readdirSync(f.root).length,1)});
test('no release key means no network requests',async()=>{const f=fixture();await a.rejects(f.run({releaseKey:null}),/No production/);a.deepEqual(f.seen,[])});
test('invalid signature, revision rollback, manifest digest or payload refuses',async()=>{for(const [f,opts] of [[fixture({files:{'index.sig':Buffer.alloc(64)}}),{}],[fixture(),{minimumRevision:3}],[fixture({files:{'1.2.3/manifest.json':bytes({...m,version:'1.3.0'})}}),{}],[fixture({files:{'1.2.3/esp32-classic-4mb/app.bin':Buffer.alloc(payload.length)}}),{}]]){await a.rejects(f.run(opts));a.equal(fs.readdirSync(f.root).length,0)}});
test('development, wrong board, unsafe paths and settings overlap refuse before payload',async()=>{for(const manifest of [{...m,channel:'development'},{...m,boards:[{...board,chip:'esp32s3'}]},{...m,boards:[{...board,files:[{...board.files[0],file:'../bad.bin'}]}]},{...m,boards:[{...board,files:[{...board.files[0],offset:board.settings.offset}]}]}]){const f=fixture({manifest});await a.rejects(f.run());a.equal(f.seen.length,4)}});
test('board preference must match release',async()=>{const f=fixture();await a.rejects(f.run({profile:profile.replace('esp32-classic-4mb','xiao-esp32s3-sense')}),/No compatible/);a.equal(f.seen.length,4)});

test('native v4 GitHub package resolved before release artifacts',async()=>{const f=fixture(),profile=P.create({hardware:board.id},{source:'github',version:'1.2.3'},'mini-classic'),r=await f.run({profile});a.equal(r.version,'1.2.3');a.equal(f.seen[0],P.url(P.parse(profile)));a.match(r.setupYaml,/schema_version: 2/)});
