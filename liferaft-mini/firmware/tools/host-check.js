'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const cwd=path.resolve(__dirname,'..');
const out=path.join(os.homedir(),'.liferaft-build','mini','firmware');
const lock=path.join(out,'regression.lock');
const token=fs.openSync(lock,'wx');
const log=path.join(out,'host-'+Date.now()+'.log');
const fd=fs.openSync(log,'wx');
function step(cmd,args,expected){
  const run=spawnSync(cmd,args,{cwd,stdio:['ignore',fd,fd],windowsHide:true,env:{...process.env, LR_WORK:path.join(os.tmpdir(),'lr-host-'+process.pid)}});
  if(run.error||run.status!==0||!expected.test(fs.readFileSync(log,'utf8')))throw Object.assign(Error('Check failed or results incomplete'),{status:run.status||1});
}
try{
  console.log('Log:',log);
  step('wsl.exe',['-d','Ubuntu','--cd',cwd,'--','bash','tests/host/run-local.sh'],/Firmware unit tests: [1-9]\d* passed, 0 failed/);
  step(process.execPath,['tests/test-firmware-contract.js'],/Contract, the firmware's own code on this computer: [1-9]\d* passed, 0 failed/);
  fs.writeSync(fd,'Host checks complete.\n');
}catch(e){fs.writeSync(fd,e.message+'\n');process.exitCode=e.status||1;}
finally{fs.closeSync(fd);fs.closeSync(token);fs.unlinkSync(lock);}
