'use strict';
// Windows developer build only. Never opens a serial port or provisions a key.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {inspect}=require('../../../liferaft-installer/inspect');
const mini=path.resolve(__dirname,'../..');
const root=path.join(os.homedir(),'.liferaft-build');
const id='esp32-classic-4mb';
function run(cmd,args){
  const r=spawnSync(cmd,args,{cwd:mini,stdio:'inherit',windowsHide:true});
  if(r.error||r.status!==0) {
    const err=Error(cmd+' failed ('+(r.error?.code??r.status)+'). No installation attempted.');
    err.status=r.status??1; throw err;
  }
}
function main(){
  if(process.argv[2]!=='--prepare-only')run('wsl.exe',['-d','Ubuntu','--','true']);
  const key=path.join(root,'keys-development','packages-public.hex');
  const workspace=fs.mkdtempSync(path.join(os.tmpdir(),'lr-classic-'));
  const front=path.join(workspace,'web');
  const generated=path.join(workspace,'generated');
  if(!fs.existsSync(key))throw Error('No development key yet. Make your own with: node firmware/tools/make-development-keys.js');
  run(process.execPath,['frontend/tools/build.js','--out',front]);
  run(process.execPath,['firmware/tools/prepare.js','--frontend',front,'--out',generated,'--board',id,'--publisher-key',key]);
  if(process.argv[2]==='--prepare-only'){ console.log('Sources only. No binary built.'); return; }
  const signing=path.join(root,'keys-development','update-signing.pem');
  if(!fs.existsSync(signing))throw Error('No development key yet. Make your own with: node firmware/tools/make-development-keys.js');
  const linux=p=>{
    if(!/^[a-z]:\\/i.test(p))throw Error('Expected a local drive.');
    return '/mnt/'+p[0].toLowerCase()+p.slice(2).replaceAll('\\','/');
  };
  const out=path.join(root,'mini/firmware/classic');
  run('wsl.exe',['-d','Ubuntu','--cd',mini,'--','bash','firmware/tools/build.sh','classic',linux(generated),linux(signing),linux(out)]);
  const info=inspect(out,id);
  if(info.problems.length)throw Error(info.problems.join(' '));
  console.log('Development build checked. No hardware tested or flash authorized.',info);
}
try {main();}catch(e){console.error(e.message);process.exitCode=e.status??1;}
