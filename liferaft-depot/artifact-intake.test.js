'use strict';
const { test } = require('node:test');
const a = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const { join } = require('node:path');
const crypto = require('node:crypto');
const { intake } = require('./artifact-intake');

function fixture(title, work) {
  test(title, { skip: process.platform !== 'linux' }, t => {
    const dir = fs.mkdtempSync(join(os.tmpdir(), 'inert-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const root = join(dir, 'private'), src = join(dir, 'chosen');
    for (const path of [src, root]) fs.mkdirSync(path, { mode: 0o700 });
    const file = 'Example.exe', data = Buffer.from('Fictional bytes only');
    fs.writeFileSync(join(src, file), data);
    const metadata = { name: 'Example', platform: 'Windows', type: 'software', version: '1.0',
      description: 'Fixture', architecture: 'x64', publisher: 'Example Press', source: 'Example release',
      license: 'Unknown', rights: 'Unknown' };
    const options = { file, metadata, bytes: data.length, approved: true, maxBytes: data.length, reserveBytes: 1 };
    const run = overrides => intake(root, src, { ...options, ...overrides });
    const empty = () => a.deepEqual(fs.readdirSync(root), []);
    work({ t, dir, root, src, run, file, metadata, data, empty });
  });
}

fixture('inert object, owner-only mode, no caller identity or trust', ({run,root,data}) => {
  const r = run({ id:'bad', signerStatus:'verified', scanStatus:'safe', visibility:'public' });
  a.match(r.id,/^[0-9a-f-]{36}$/);
  a.equal(r.visibility,'private');
  for (const k of ['scanStatus','sourceStatus','signerStatus','rightsStatus']) a.equal(r[k],'unknown');
  a.equal(r.integrity,'measured');
  a.equal(r.expectedSha256,null);
  a.equal(r.sha256,crypto.createHash('sha256').update(data).digest('hex'));
  const folder = join(root,r.id);
  a.equal(fs.statSync(folder).mode & 0o777,0o700);
  a.deepEqual(fs.readdirSync(folder).sort(),['payload','record.json']);
  for (const file of ['payload','record.json']) a.equal(fs.statSync(join(folder,file)).mode & 0o777,0o600);
  a.deepEqual(JSON.parse(fs.readFileSync(join(folder,'record.json'))),r);
  a.deepEqual(fs.readFileSync(join(folder,'payload')),data);
  const next = run({expectedSha256:r.sha256.toUpperCase()});
  a.equal(next.integrity,'matches-owner-value');
  a.notEqual(next.id,r.id);
  a.deepEqual(fs.readFileSync(join(folder,'payload')),data);
});

fixture('preserve declared license and rights without verifying either', ({run,metadata,root}) => {
  const license = 'Fictional License Q';
  const rights = 'Fictional Rights R';
  const r = run({ metadata: { ...metadata, license, rights } });
  a.equal(r.declared.license, license);
  a.equal(r.declared.rights, rights);
  a.equal(r.rightsStatus, 'unknown');
  a.equal(r.visibility, 'private');
  a.deepEqual(JSON.parse(fs.readFileSync(join(root,r.id,'record.json'))), r);
});

fixture('metadata limits and plain file types', ({run,metadata,empty}) => {
  for (const change of [{name:'é'.repeat(61)},{version:' '},{type:'script'},{description:'bad\u202e'},
    {publisher:'x\n'}, {rightsStatus:'approved'}, {scan:'safe'}, {license:5}, {architecture:null}]) {
    a.throws(()=>run({metadata:{...metadata,...change}}));
    empty();
  }
  for (const type of ['file','book','media']) {
    a.equal(run({metadata:{...metadata,type,name:'é'.repeat(60)}}).declared.type,type);
  }
});

fixture('refuses links, traversal, directories, nested and shared roots', ({run,root,src,file,dir,empty}) => {
  fs.symlinkSync(join(src,file),join(src,'link'));
  fs.mkdirSync(join(src,'folder'));
  for (const name of ['link','../Example.exe','folder','/abs','a\\b','foo:bar','.hidden']) {
    a.throws(()=>run({file:name})); empty();
  }
  fs.linkSync(join(src,file),join(src,'alias'));
  a.throws(()=>run(),/source/);
  fs.unlinkSync(join(src,'alias'));
  fs.chmodSync(root,0o755);
  a.throws(()=>run(),/directory/);
  fs.chmodSync(root,0o700);
  const link=join(dir,'alias');
  fs.symlinkSync(root,link);
  a.throws(()=>intake(link,src,{approved:true}),/directory/);
  a.throws(()=>intake(root,root,{approved:true}),/overlap/);
  empty();
});

fixture('explicit selection, exact bytes, expected digest and reservation', ({run,data,empty}) => {
  for (const bad of [{approved:false},{approved:1},{bytes:0},{bytes:data.length-1},{maxBytes:1},
    {reserveBytes:-1},{bytes:1.5},{expectedSha256:'bad'},{expectedSha256:'0'.repeat(64)}]) {
    a.throws(()=>run(bad)); empty();
  }
});

fixture('space falls below reserve before commit', ({t,run,empty}) => {
  let n=0;
  t.mock.method(fs,'statfsSync',()=>({bsize:1n,bavail:++n<3?9999999n:0n}));
  a.throws(()=>run(),/space/); empty();
});

fixture('bounded chunks handle short writes and reject stalled writes', ({t,src,file,run,empty}) => {
  const write=fs.writeSync, sizes=[];
  const data=Buffer.alloc(600000,42);
  fs.writeFileSync(join(src,file),data);
  const options={bytes:data.length,maxBytes:data.length};
  t.mock.method(fs,'writeSync',()=>0);
  a.throws(()=>run(options),/stalled/); empty();
  t.mock.restoreAll();
  t.mock.method(fs,'writeSync',(fd,b,at,n)=>{sizes.push(n);return write(fd,b,at,Math.min(n,65536));});
  a.equal(run(options).sha256,crypto.createHash('sha256').update(data).digest('hex'));
  a.equal(Math.max(...sizes),256*1024);
});

fixture('changed input and damaged readback fail closed', ({t,run,src,file,empty}) => {
  const write=fs.writeSync;
  t.mock.method(fs,'writeSync',(fd,b,at,n)=>write(fd,Buffer.alloc(n),0,n));
  a.throws(()=>run(),/readback/); empty();
  t.mock.restoreAll();
  const sync=fs.fsyncSync;
  t.mock.method(fs,'fsyncSync',fd=>{
    fs.renameSync(join(src,file),join(src,'old'));
    fs.copyFileSync(join(src,'old'),join(src,file));
    sync(fd);
  });
  a.throws(()=>run(),/changed/); empty();
});

fixture('occupied lock, ID and commit marker cannot be replaced', ({t,run,root}) => {
  const lock=join(root,'.intake-lock');
  fs.mkdirSync(lock);
  a.throws(()=>run(),{code:'EEXIST'});
  fs.rmdirSync(lock);
  const old=run();
  t.mock.method(crypto,'randomUUID',()=>old.id);
  a.throws(()=>run(),{code:'EEXIST'});
  a.equal(JSON.parse(fs.readFileSync(join(root,old.id,'record.json'))).id,old.id);
  t.mock.restoreAll();
  const link=fs.linkSync;
  let target;
  t.mock.method(fs,'linkSync',(src,dst)=>{
    target=dst;
    fs.writeFileSync(dst,'other',{flag:'wx'});
    link(src,dst);
  });
  a.throws(()=>run(),{code:'EEXIST'});
  a.equal(fs.readFileSync(target,'utf8'),'other');
});

fixture('sync failures clean only uncommitted state and retain visible records', ({t,run,root,empty}) => {
  const sync=fs.fsyncSync;
  for(let fail=1;fail<=5;fail++){
    let count=0;
    t.mock.method(fs,'fsyncSync',fd=>{if(++count===fail)throw Error('fixture');sync(fd);});
    if(fail<5){a.throws(()=>run(),/fixture/);empty();}
    else {
      a.throws(()=>run(),/durability-uncertain/);
      const [id]=fs.readdirSync(root);
      a.equal(JSON.parse(fs.readFileSync(join(root,id,'record.json'))).id,id);
    }
    t.mock.restoreAll();
  }
});
