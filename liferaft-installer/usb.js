'use strict';
// The only device operations here are identification and reading. Both can reboot the board.
const fs=require('node:fs'), path=require('node:path'), os=require('node:os'), crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
const digest=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function run(tool,args) {
  const result=spawnSync(tool,args,{encoding:'utf8',windowsHide:true,timeout:300000,maxBuffer:4*1024*1024});
  if(result.error || result.status!==0) {
    const error=new Error('Tool failed. Check permissions, cable, boot mode and other serial applications.');
    error.status=result.status??1;
    throw error;
  }
  return result.stdout;
}
function withTool(action,includeSummary=false) {
  const zip=path.join(os.homedir(),'.liferaft-build/dl/esptool-v5.7.0-windows-amd64.zip');
  assert.equal(digest(zip),'c97911246149141eab535b3a6dd5367cd3c16ba17098bce27ac6af780708c9e9','Missing or changed esptool archive');
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'lr-read-'));
  try {
    const entry='esptool-windows-amd64/esptool.exe';
    run(path.join(process.env.SystemRoot,'System32','tar.exe'),['-xf',zip,'-C',temp,entry]);
    const exe=path.join(temp,entry);
    assert.equal(digest(exe),'a98579b64ff42147e43dabfdcdc17fe9ae697d78af0eed129cf8bc016ac31916','Unexpected tool');
    let summary;
    if(includeSummary){
      const item='esptool-windows-amd64/espefuse.exe';
      run(path.join(process.env.SystemRoot,'System32','tar.exe'),['-xf',zip,'-C',temp,item]);
      const tool=path.join(temp,item);
      assert.equal(digest(tool),'467898c11fdc2cb95ba63cca3706d01b51d9402638e44401fb05612340dca13e','Unexpected summary tool');
      summary=port=>{
        if(port!==null)assert.match(port,/^COM[1-9]\d{0,3}$/);
        const result=run(tool,['--chip','esp32',...(port===null?['--virt']:['--port',port]),'summary','--format','json','FLASH_CRYPT_CNT','ABS_DONE_0','ABS_DONE_1']);
        return JSON.parse(result.slice(result.indexOf('{'),result.lastIndexOf('}')+1));
      };
    }
    return action(args=>run(exe,args),summary);
  } finally {fs.rmSync(temp,{recursive:true,force:true});}
}
function identify(port,read) {
  assert.match(port,/^COM[1-9]\d{0,3}$/);
  const log=read(['--port',port,'flash-id']);
  const chip=log.match(/(?:Chip type:|Chip is|Connected to)\s*(ESP(?:32|8266)[A-Z0-9-]*)/i)?.[1];
  const size=log.match(/Detected flash size:\s*(1|2|4|8|16|32|64)\s*MB\b/i)?.[1];
  if(!chip||!size) throw Error('Could not establish chip and flash size. No backup attempted.');
  const revision=log.match(/revision\s+v?(\d+(?:\.\d+)?)/i)?.[1];
  return {chip,bytes:Number(size)*1048576,...(revision?{revision}:{})};
}
function backup(port,read,root) {
  const info=identify(port,read);
  fs.mkdirSync(root,{recursive:true});
  const folder=fs.mkdtempSync(path.join(root,'board-'));
  const file=path.join(folder,'private.bin.partial');
  console.log('Private backup folder:',folder);
  read(['--port',port,'read-flash','0',String(info.bytes),file]);
  assert.equal(fs.statSync(file).size,info.bytes,'Incomplete read. Do not restore a partial file.');
  const sha256=digest(file);
  fs.renameSync(file,path.join(folder,'private.bin'));
  fs.writeFileSync(path.join(folder,'record.json'),JSON.stringify({...info,sha256},null,2),{flag:'wx'});
  return {...info,sha256};
}
async function main() {
  let [mode,port]=process.argv.slice(2);
  if(mode==='check-tool')return console.log(withTool(read=>read(['version'])).trim());
  if(!['identify','backup'].includes(mode))throw Error('Use identify COMn or backup COMn.');
  const prompt=require('node:readline/promises').createInterface({input:process.stdin,output:process.stdout});
  try {
    if(!port)port=(await prompt.question('Enter the verified port from Device Manager (COM number): ')).trim().toUpperCase();
    if(!/^COM[1-9]\d{0,3}$/.test(port))throw Error('Enter a port such as COM4.');
    const confirm=mode.toUpperCase()+' '+port;
    const answer=await prompt.question('This restarts the selected board. Backups may contain secrets. Type '+confirm+' to proceed: ');
    if(answer!==confirm)throw Error('Cancelled before opening the port.');
  } finally {prompt.close();}
  const result=withTool(read=>mode==='identify'?identify(port,read):backup(port,read,path.join(process.env.LOCALAPPDATA,'LifeRaft','PrivateBackups')));
  console.log(result.chip,"revision",result.revision||"unknown",result.bytes+' bytes. Board layout and firmware identity remain unverified.');
  if(result.sha256)console.log('Local copy SHA-256:',result.sha256);
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=e.status??1;});
module.exports={identify,backup,withTool};
