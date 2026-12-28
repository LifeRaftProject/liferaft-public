'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { readUpdate } = require('../lib/pi');
function fixture(t, body = Buffer.from('Synthetic update bytes'), details = {}) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lr-pi-read-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'update.liferaft');
  const manifest={what:'Life Raft update 1',version:'2.0.0-beta.9',base:'test-base',bytes:body.length,sha256:crypto.createHash('sha256').update(body).digest('hex'),...details};
  const header=Buffer.from(JSON.stringify(manifest)+'\n'+'0'.repeat(128)+'\n');
  fs.writeFileSync(file,Buffer.concat([header,body]));
  return {file,body,header};
}

test('Hub update preflight stops immediately if a payload read makes no progress',t=>{
  const f=fixture(t),real=fs.readSync;let payloadReads=0;
  t.mock.method(fs,'readSync',(fd,buffer,offset,length,position)=>{
    if(position>=f.header.length) {
      // Model a regular source truncated after its size was checked. The
      // sentinel prevents the unfixed implementation hanging the test runner.
      if(++payloadReads>2) throw Error('unbounded zero-progress loop');
      return 0;
    }
    return real(fd,buffer,offset,length,position);
  });
  assert.throws(()=>readUpdate(f.file),/update file is damaged/);
  assert.equal(payloadReads,1);
});

test('Hub update preflight refuses impossible declared length and hash before reading payload blocks',t=>{
  const a=fixture(t,Buffer.from('example'),{bytes:1});
  const b=fixture(t,Buffer.from('example'),{sha256:'invalid'});
  const c=fixture(t,Buffer.alloc(0));
  const real=fs.readSync;let payloadReads=0;
  t.mock.method(fs,'readSync',(fd,buffer,offset,length,position)=>{
    if(position>0)payloadReads++;
    return real(fd,buffer,offset,length,position);
  });
  for(const f of [a,b,c])assert.throws(()=>readUpdate(f.file),/update file is damaged/);
  assert.equal(payloadReads,0);
});

test('Hub update preflight bounds requested reads, retries short progress and checks exact end of file',t=>{
  const f=fixture(t,Buffer.alloc(23,0x61)),real=fs.readSync;
  let requested=[],actual=0,grow=false;
  t.mock.method(fs,'readSync',(fd,buffer,offset,length,position)=>{
    if(position>=f.header.length){
      requested.push({position,length});
      if(grow&&position===f.header.length+f.body.length){buffer[offset]=0x62;return 1;}
      const got=real(fd,buffer,offset,Math.min(length,3),position);actual+=got;return got;
    }
    return real(fd,buffer,offset,length,position);
  });
  assert.equal(readUpdate(f.file).version,'2.0.0-beta.9');
  assert.equal(actual,f.body.length);
  const end=f.header.length+f.body.length;
  assert.ok(requested.every(({position,length})=>position===end?length===1:length<=end-position),'payload reads stay within declared bytes');
  assert.deepEqual(requested.at(-1),{position:end,length:1});
  grow=true;
  assert.throws(()=>readUpdate(f.file),/update file is damaged/);
});
