'use strict';
/* Additive v4 package wrapper around the existing v3 deployment format.
   Package files are constrained data, never executable configuration. */
(function(root,factory){
 const api=factory(typeof module==='object'&&module.exports?require('./deployment'):root.LRDeploy);
 if(typeof module==='object'&&module.exports)module.exports=api;else root.LRPackages=api;
})(globalThis,function(d){
 const boards=Object.freeze({mini:'auto','mini-classic':'esp32-classic-4mb','mini-s3-sense':'xiao-esp32s3-sense'});
 const ref=id=>'github://LifeRaftProject/liferaft-public/packages/'+id+'.yaml@main';
 function canonical(id){
  if(!Object.hasOwn(boards,id))throw Error('Unknown package');
  return 'schema_version: 1\nproduct: liferaft-mini\nhardware: '+boards[id]+'\nchannel: stable\nfirmware_source: signed-index\n';
 }
 function create(options={},firmware={},id='mini'){
  canonical(id);
  if(boards[id]!=='auto'&&options.hardware&&options.hardware!=='auto'&&options.hardware!==boards[id])throw Error('Package and board disagree');
  const selected=boards[id]==='auto'?options.hardware:boards[id];
  return d.createProfile({...options,hardware:selected},firmware).replace('schema_version: 3\n','schema_version: 4\npackages:\n  liferaft: "'+ref(id)+'"\n');
 }
 function parse(text){
  if(typeof text!=='string'||text.length>8192)throw Error('Invalid profile');
  const uncommented=(text.charCodeAt(0)===0xfeff?text.slice(1):text).split(/\r?\n/).filter(x=>!/^\s*(?:#.*)?$/.test(x)).join('\n');
  if(uncommented.startsWith('schema_version: 3\n'))return {...d.parseProfile(text),packageId:null,profileV3:text};
  const m=/^schema_version: 4\npackages:\n  liferaft: "(github:\/\/LifeRaftProject\/liferaft(?:-public)?\/packages\/(mini|mini-classic|mini-s3-sense)\.yaml@main)"\n([\s\S]+)$/.exec(uncommented);
  if(!m)throw Error('Invalid package reference');
  const v3='schema_version: 3\n'+m[3]+'\n',p=d.parseProfile(v3);
  if(boards[m[2]]!=='auto'&&p.hardware!==boards[m[2]])throw Error('Package and board disagree');
  return {...p,packageId:m[2],packageRef:m[1],profileV3:v3};
 }
 function url(p){
  if(!p.packageId||!Object.hasOwn(boards,p.packageId))throw Error('Invalid package');
  // The source selector controls mirrors; the repository identity never changes.
  return (p.source==='website'?'https://liferaft.page/packages/':'https://raw.githubusercontent.com/LifeRaftProject/liferaft-public/main/packages/')+p.packageId+'.yaml';
 }
 async function verify(p,get){
  if(!p.packageId)return;
  const data=await get(url(p),2048);
  if(!(data instanceof Uint8Array)||data.length>2048)throw Error('Invalid package data');
  const body=new TextDecoder('utf-8',{fatal:true}).decode(data);
  if(body.replace(/\r\n/g,'\n')!==canonical(p.packageId))throw Error('Package differs from reviewed template');
 }
 return {boards,ref,canonical,create,parse,url,verify};
});
