'use strict';
// Development-only interactive installer. No unattended mode.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const {inspect}=require('./inspect');
const {withTool,identify}=require('./usb');
const board='esp32-classic-4mb', size=4194304;
const sha=b=>createHash('sha256').update(b).digest('hex');
function candidate(dir){
  const info=inspect(dir,board);
  assert.deepEqual(info.problems,[]);
  const image=Buffer.alloc(size,255);
  for(const item of info.files){
    const b=fs.readFileSync(path.join(dir,item.file));
    assert.equal(b.length,item.size);
    assert.equal(sha(b),item.sha256);
    b.copy(image,item.offset);
  }
  return image;
}
function checkSecurity(summary){
  for(const key of ['ABS_DONE_0','ABS_DONE_1','FLASH_CRYPT_CNT']){
    const f=summary[key];
    if(f?.readable!==true || ![0,false].includes(f.value) || !/^0x0+$/.test(f.raw_value))
      throw Error('Protected or unknown board security configuration. Stop.');
  }
}
function identity(port,run){
  let mac;
  const info=identify(port,args=>{
    const out=run(args);
    mac=out.match(/^\s*MAC:\s*([0-9a-f]{2}(?::[0-9a-f]{2}){5})\s*$/im)?.[1];
    return out;
  });
  if(!mac || !/^ESP32(?:$|-D|-P|-U|-S0)/i.test(info.chip) || !/^3(?:\.\d+)?$/.test(info.revision) || info.bytes!==size)
    throw Error('Expected original ESP32 revision 3, 4 MB and a readable hardware identifier.');
  return sha(mac.toLowerCase());
}
function prepare(port,root,run,summary){
  const id=identity(port,run);
  checkSecurity(summary(port));
  fs.mkdirSync(root,{recursive:true});
  const folder=fs.mkdtempSync(path.join(root,'board-'));
  console.log('Keep this backup private:',folder);
  const partial=path.join(folder,'private.bin.partial');
  run(['--chip','esp32','--port',port,'--baud','460800','read-flash','0',String(size),partial]);
  assert.equal(fs.statSync(partial).size,size,'Backup incomplete');
  const digest=sha(fs.readFileSync(partial));
  const file=path.join(folder,'private.bin');
  fs.renameSync(partial,file);
  fs.writeFileSync(path.join(folder,'record.json'),JSON.stringify({board,bytes:size,sha256:digest}),{flag:'wx'});
  return {id,file,digest,port};
}
function verifyBackup(state,run){
  const {file,digest,port,id}=state;
  assert.equal(sha(fs.readFileSync(file)),digest,'Backup changed');
  if(identity(port,run)!==id)throw Error('Board changed. Stop.');
  run(['--chip','esp32','--port',port,'--baud','460800','verify-flash','0',file]);
}
function install(state,image,answer,run,summary){
  const {port}=state;
  if(answer!=='REPLACE '+port)throw Error('Cancelled. No write attempted.');
  assert.equal(image.length,size);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mini-image-'));
  try{
    const file=path.join(dir,'classic.bin');
    fs.writeFileSync(file,image,{flag:'wx'});
    checkSecurity(summary(port));
    verifyBackup(state,run);
    assert.equal(sha(fs.readFileSync(file)),sha(image));
    console.log('Writing the checked image. Leave USB connected until verification finishes.');
    const args=['--chip','esp32','--port',port,'--baud','460800'];
    run([...args,'--after','no-reset','write-flash','0',file]);
    run([...args,'verify-flash','0',file]);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
function buildForInstall(run=spawnSync){
  const mini=path.resolve(__dirname,'../liferaft-mini');
  const root=path.join(os.homedir(),'.liferaft-build/mini/firmware');
  const lock=path.join(root,'regression.lock');
  const fd=fs.openSync(lock,'wx');
  try {
    console.log('Building just the original ESP32 firmware. Full emulator tests skipped.');
    const r=run(process.execPath,[path.join(mini,'firmware/tools/build-classic.js')],{cwd:mini,stdio:'inherit'});
    if(r.error||r.status!==0)throw Error('Classic build failed. No board opened.');
    return candidate(path.join(root,'classic'));
  } finally { fs.closeSync(fd); fs.unlinkSync(lock); }
}
async function main(){
  if(!process.stdin.isTTY || !process.stdout.isTTY)throw Error('Use a private interactive console.');
  const image=buildForInstall();
  console.log('Experimental classic ESP32 only. Disconnect peripherals and other boards. Close serial monitors.');
  console.log('Existing software is unknown. Keep USB connected. Backups may contain passwords.');
  const rl=require('node:readline/promises').createInterface({input:process.stdin,output:process.stdout});
  try{
    const port=(await rl.question('Type the confirmed port (example COM4), or Enter to stop: ')).trim().toUpperCase();
    assert.match(port,/^COM[1-9]\d{0,3}$/);
    if(await rl.question('Restart and privately back up the board? Type BACKUP '+port+': ')!=='BACKUP '+port)throw Error('Cancelled.');
    const state=withTool((run,summary)=>{
      const saved=prepare(port,path.join(process.env.LOCALAPPDATA,'LifeRaft','PrivateBackups'),run,summary);
      verifyBackup(saved,run);
      return saved;
    },true);
    console.log('Backup verified against flash. Restoration has not been tested.');
    console.log('This will replace ALL 4 MB, including settings, with an untested development build.');
    const answer=await rl.question('Press Enter to keep the backup only. To install type REPLACE '+port+': ');
    if(answer!=='REPLACE '+port)return console.log('Stopped without writing.');
    withTool((run,summary)=>install(state,image,answer,run,summary),true);
    console.log('Flash verified. Checking startup and private Wi-Fi. Keep the screen private.');
    const owner=spawnSync(process.execPath,[path.join(__dirname,'owner.js'),port],{stdio:'inherit'});
    if(owner.error||owner.status!==0)console.log('Startup unconfirmed. Try Owner-Mini.cmd after the board boots. Do not flash again.');
  }finally{rl.close();}
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={candidate,prepare,verifyBackup,install,checkSecurity};
