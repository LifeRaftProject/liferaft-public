'use strict';
// Offline planning only. The caller must verify catalog signatures, rights and
// owner consent separately. freeBytes is staging capacity after device reserves.
const {create}=require('./schema');
const {readAll}=require('./load-schemas');
const checker=create(readAll());
function atLeast(current,min) {
  if(!min || current===min) return true;
  const [a,b]=[current,min].map(s=>s.split('-')[0].split('.').map(Number));
  for(let i=0;i<3;i++) if(a[i]!==b[i])return a[i]>b[i];
  // Incomparable prerelease tags require explicit version resolution.
  return !current.includes('-');
}
function plan(profile, catalog, {product,version,freeBytes}) {
  if(!Number.isSafeInteger(freeBytes)||freeBytes<0||typeof version!=='string'||
    !/^\d{1,5}\.\d{1,5}\.\d{1,5}(-[a-zA-Z0-9.-]{1,24})?$/.test(version))throw Error('device');
  if(checker.validate('content-profile.json',profile).length||!profile.products.includes(product))throw Error('profile');
  const map=new Map(),roots=new Set();
  for(const m of catalog){
    if(checker.validate('content-manifest.json',m).length||map.has(m.id))throw Error('catalog');
    if(!m.files.some(f=>f.path===m.index)||new Set(m.files.map(f=>f.path.toLowerCase())).size!==m.files.length)throw Error('files');
    map.set(m.id,m);
  }
  const budget=Math.min(freeBytes,profile.budget_bytes??freeBytes);
  const selected=new Set(),skipped=[];
  let bytes=0;
  for(const entry of [...profile.packages].sort((a,b)=>Number(b.required)-Number(a.required))){
    if(roots.has(entry.id))throw Error('duplicate');
    roots.add(entry.id);
    const pending=new Set(),stack=new Set();
    let extra=0;
    function visit(id,min){
      const m=map.get(id);
      if(!m)throw Error('missing');
      if(m.visibility!=='public')throw Error('private');
      if(!m.compatibility.products.includes(product)||!atLeast(version,m.compatibility['min_'+product])||!atLeast(m.version,min))throw Error('incompatible');
      if(selected.has(id)||pending.has(id))return;
      if(stack.has(id))throw Error('cycle');
      if(stack.size>=32)throw Error('depth');
      stack.add(id);
      for(const d of m.dependencies||[])visit(d.id,d.min_version);
      stack.delete(id);
      pending.add(id);
      for(const f of m.files)extra+=f.size;
      if(!Number.isSafeInteger(extra)||extra>budget-bytes)throw Error('space');
    }
    try{visit(entry.id)}catch(e){
      if(entry.required)throw e;
      skipped.push({id:entry.id,reason:e.message}); continue;
    }
    for(const id of pending)selected.add(id);
    bytes+=extra;
  }
  return {ids:[...selected],bytes,remaining:budget-bytes,skipped};
}
module.exports={plan};
