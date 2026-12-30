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
