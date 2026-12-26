/* Host-side deployment descriptor. Version 3 is never sent to Mini firmware.
   Device setup is preserved as a checked version 2 profile. */
(function(root,factory){
 const api=factory(typeof module==='object'&&module.exports?require('./setup-config'):root.LRSetupConfig);
 if(typeof module==='object'&&module.exports)module.exports=api;else root.LRDeploy=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(setup){
 'use strict';
 const repo='LifeRaftProject/liferaft-public';
 const bases={website:'https://liferaft.page/deploy/releases/',github:'https://raw.githubusercontent.com/LifeRaftProject/liferaft-public/main/deploy/releases/'};
 const stable=/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
 const hash=/^[a-f0-9]{64}$/;
 const validVersion=v=>typeof v==='string'&&(v==='latest'||stable.test(v));
 const bad=()=>{throw Error('Invalid deployment descriptor or release metadata.')};
 const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
 function createProfile(options, firmware={}){
  const source=firmware.source??'website',version=firmware.version??'latest',profile=firmware.profile??'emergency',languages=firmware.languages??'en';
  if(!Object.hasOwn(bases,source)||!validVersion(version)||!['emergency','household','apartment','neighborhood','school','remote-community','relief-center','offline-library'].includes(profile)||!validLanguages(languages))bad();
  const v2=setup.createProfile(options);
  return v2.replace('schema_version: 2\n','schema_version: 3\nfirmware:\n  source: '+source+'\n  repository: "'+repo+'"\n  channel: stable\n  version: "'+version+'"\ncontent:\n  profile: '+profile+'\n  languages: "'+languages+'"\n');
 }
 function validLanguages(v){return typeof v==='string'&&v.length<=140&&v.split(',').length<=10&&new Set(v.split(',')).size===v.split(',').length&&v.split(',').every(x=>/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/.test(x))}
 function parseProfile(text){
  if(typeof text!=='string'||text.length>8192)bad();
  const lines=(text.charCodeAt(0)===0xfeff?text.slice(1):text).split(/\r?\n/).filter(l=>!/^\s*(?:#.*)?$/.test(l));
  const m=/^schema_version: 3\nfirmware:\n  source: (website|github)\n  repository: "LifeRaftProject\/liferaft(?:-public)?"\n  channel: stable\n  version: "([^"\n]+)"\ncontent:\n  profile: ([a-z-]+)\n  languages: "([^"\n]+)"\n([\s\S]+)$/.exec(lines.join('\n'));
  if(!m||!validVersion(m[2])||!['emergency','household','apartment','neighborhood','school','remote-community','relief-center','offline-library'].includes(m[3])||!validLanguages(m[4]))bad();
  const settingsYaml='schema_version: 2\n'+m[5]+'\n',checked=setup.check(settingsYaml,'',{without_secrets:true});
  if(!checked.ok)bad();
  return {source:m[1],repository:repo,channel:'stable',version:m[2],content:{profile:m[3],languages:m[4].split(',')},hardware:checked.settings.hardware,setupYaml:settingsYaml,secretNames:checked.needs};
 }
 function validateIndex(o){
  if(!exact(o,['schema','revision','releases'])||o.schema!=='liferaft.deployment-index/1'||!Number.isSafeInteger(o.revision)||o.revision<1||!Array.isArray(o.releases)||o.releases.length>64)bad();
  const versions=new Set();
  for(const r of o.releases){
   if(!exact(r,['version','manifest_sha256','installer'])||typeof r.version!=='string'||!stable.test(r.version)||versions.has(r.version)||typeof r.manifest_sha256!=='string'||!hash.test(r.manifest_sha256))bad();
   versions.add(r.version);
   const a=r.installer;
   if(a!==null&&(!exact(a,['file','size','sha256'])||typeof a.file!=='string'||!/^LifeRaft-Installer-[0-9.]+\.zip$/.test(a.file)||!Number.isSafeInteger(a.size)||a.size<1||a.size>150*1024*1024||typeof a.sha256!=='string'||!hash.test(a.sha256)))bad();
  }
  return o;
 }
 const compare=(a,b)=>{const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]-y[i];return 0};
 function select(index,requested){
  validateIndex(index);if(!validVersion(requested))bad();
  const r=requested==='latest'?[...index.releases].sort((a,b)=>compare(b.version,a.version))[0]:index.releases.find(x=>x.version===requested);
  if(!r)throw Error('No approved stable release matches.');return r;
 }
 function base(source){if(!Object.hasOwn(bases,source))bad();return bases[source]}
 function installerUrl(r){validateIndex({schema:'liferaft.deployment-index/1',revision:1,releases:[r]});if(!r.installer)return null;return 'https://github.com/'+repo+'/releases/download/v'+r.version+'/'+r.installer.file}
 return {createProfile,parseProfile,validateIndex,select,base,installerUrl,repo};
});
