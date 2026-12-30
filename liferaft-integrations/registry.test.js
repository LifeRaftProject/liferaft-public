'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),{registry,readiness}=require('./registry');
const cap={product:'pi',architecture:'arm64',power:'normal',ram_total:1000,storage_free:1000},d={id:'kiwix',architecture:['arm64'],ram_bytes:500,storage_bytes:500};
test('disabled all',()=>a.ok(registry.every(x=>!x.enabled&&x.access==='owner'&&x.data_access==='none')));
test('review despite adequate capacity',()=>a.equal(readiness('kiwix',cap,d),'review-required'));
test('fails closed for unknown measurements, Mini and emergency',()=>{a.equal(readiness('kiwix',{...cap,ram_total:null},d),'unknown');a.equal(readiness('kiwix',{...cap,product:'mini'},d),'unsupported');a.equal(readiness('kiwix',{...cap,power:'emergency'},d),'power')});
test('unique planned entries and unconfigured IDs',()=>{
 a.equal(new Set(registry.map(x=>x.id)).size,registry.length);
 a.ok(registry.every(x=>x.state==='planned'));
 a.equal(readiness('fictional-x',cap,{...d,id:'fictional-x'}),'unconfigured');
 a.equal(readiness('kiwix',cap,{...d,id:'other'}),'unconfigured');
});
test('missing or invalid capacity is unknown before comparing limits',()=>{
 for(const field of ['ram_total','storage_free']){
  const missing={...cap};
  delete missing[field];
  a.equal(readiness('kiwix',missing,d),'unknown',field);
  for(const value of [undefined,null,NaN,Infinity,-Infinity,-1,'1000','',false,{},[]]){
   a.equal(readiness('kiwix',{...cap,[field]:value},d),'unknown',field+' '+String(value));
  }
 }
 a.equal(readiness('kiwix',{...cap,ram_total:0,storage_free:NaN},d),'unknown');
});
test('zero is measured and finite boundaries retain their meaning',()=>{
 for(const field of ['ram_total','storage_free']){
  for(const value of [0,499.5])a.equal(readiness('kiwix',{...cap,[field]:value},d),'resources');
  for(const value of [500,500.5])a.equal(readiness('kiwix',{...cap,[field]:value},d),'review-required');
 }
});
test('identity, platform and power still take precedence over missing capacity',()=>{
 const missing={product:'pi',architecture:'arm64',power:'normal'};
 a.equal(readiness('kiwix',missing,null),'unconfigured');
 a.equal(readiness('kiwix',{...missing,product:'mini'},d),'unsupported');
 a.equal(readiness('kiwix',{...missing,architecture:'other'},d),'unsupported');
 a.equal(readiness('kiwix',{...missing,power:'emergency'},d),'power');
});
