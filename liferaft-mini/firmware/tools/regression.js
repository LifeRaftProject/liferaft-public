'use strict';
// Regressions on the S3 emulator only. No board access or network downloads.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..');
const out=path.join(os.homedir(),'.liferaft-build','mini','firmware');
const lock=path.join(out,'regression.lock');
const token=fs.openSync(lock,'wx');
const log=path.join(out,'regression-'+Date.now()+'.log');
const fd=fs.openSync(log,'wx');
function say(s){console.log(s); fs.writeSync(fd,s+'\n');}
function step(label,cmd,args) {
  say(new Date().toISOString()+' '+label);
  const r=spawnSync(cmd,args,{cwd:root,stdio:['ignore',fd,fd],windowsHide:true});
  if(r.error||r.status!==0)throw Object.assign(Error(label+' failed'),{status:r.status||1});
  if(label==='S3 emulator'&&!require('./evidence').complete(fs.readFileSync(log,'utf8')))throw Error('Emulator result missing or incomplete');
  say(label+' passed');
}
try {
  console.log('Log:',log);
  if(process.argv[2]==='--network'){
    step('Network checks only',process.execPath,['firmware/tests/test-emulator.js']);
    return;
  }
  const key=path.resolve(out,'../../keys-development/update-signing.pem');
  if(!fs.existsSync(key))throw Error('Development signing key missing');
  const build=kind=>step('Build '+kind,'wsl.exe',['-d','Ubuntu','--cd',root,'--','bash','firmware/tools/build-here.sh',kind]);
  build('updates');
  step('S3 emulator',process.execPath,['firmware/tests/test-emulator.js','--updates',path.join(out,'updates')]);
  build('device');
  step('Inspect S3',process.execPath,['../liferaft-installer/inspect.js',path.join(out,'device')]);
  step('Build classic',process.execPath,['firmware/tools/build-classic.js']);
  say('Regression complete. No hardware installation.');
} catch(e){say(e.message);process.exitCode=e.status||1;}
finally {fs.closeSync(fd);fs.closeSync(token);fs.unlinkSync(lock);}
