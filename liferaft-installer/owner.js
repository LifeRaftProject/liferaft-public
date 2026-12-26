'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'lr-owner-'));
try {
  const compiler=['Framework64','Framework'].map(f=>path.join(process.env.SystemRoot,'Microsoft.NET',f,'v4.0.30319','csc.exe')).find(p=>fs.existsSync(p));
  if(!compiler) throw Error('Windows .NET compiler unavailable.');
  const exe=path.join(tmp,'MiniOwner.exe');
  const build=spawnSync(compiler,['/nologo','/noconfig','/r:System.dll','/r:System.Web.Extensions.dll','/out:'+exe,path.join(__dirname,'MiniOwner.cs')],{stdio:'inherit'});
  if(build.status!==0)throw Error('Could not build the local USB reader.');
  const result=spawnSync(exe,process.argv.slice(2),{stdio:'inherit'});
  if(result.error)throw result.error;
  process.exitCode=result.status??1;
} catch(e){console.error(e.message);process.exitCode=1;}
finally{fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});}
