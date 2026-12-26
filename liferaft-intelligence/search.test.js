'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),{search,status}=require('./search');
const docs=[{id:'a',title:'Example public',text:'Water reference',visibility:'public'},{id:'b',title:'Example private',text:'Water inventory',visibility:'private'},{id:'c',title:'Unclassified',text:'Water',visibility:'unknown'}];
test('guest cannot search private or unclassified',()=>a.deepEqual(search('water',docs).map(d=>d.id),['a']));
test('authenticated owner can search explicit private',()=>a.deepEqual(search('water',docs,{role:'owner'}).map(d=>d.id),['a','b']));
test('unknown role rejected',()=>a.throws(()=>search('water',docs,{role:'admin'})));
test('no query',()=>a.deepEqual(search(' ',docs),[]));
test('AI disabled by default and in emergency',()=>{a.equal(status({},'normal').enabled,false);a.equal(status({enabled:true,provider:'ollama'},'emergency').enabled,false)});
test('unconnected provider never reported available',()=>a.equal(status({enabled:true,provider:'ollama'},'normal').available,false));
