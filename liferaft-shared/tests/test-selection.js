'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {plan}=require('../js/selection'),ex=require('../fixtures/examples');
const pack=(id,...deps)=>({...ex['content-manifest.json'].good[0],id,dependencies:deps.map(id=>({id,min_version:'1.0.0'}))});
const profile=(...ids)=>({...ex['content-profile.json'].good[0],packages:ids.map(id=>({id,required:id==='safety'}))});
const device={product:'mini',version:'0.1.0-alpha.14',freeBytes:4200};
const run=(p,c,d={})=>plan(p,c,{...device,version:'0.2.0',...d});
test('required before optional, dependency first',()=>assert.deepEqual(run(profile('film','safety'),[pack('film'),pack('safety','base'),pack('base')]),{ids:['base','safety'],bytes:4200,remaining:0,skipped:[{id:'film',reason:'space'}]}));
test('failed selection leaves no partial dependencies',()=>assert.deepEqual(run(profile('film','book'),[pack('film','base','absent'),pack('base'),pack('book')]).ids,['book']));
test('shared dependencies count once',()=>assert.equal(run(profile('safety','base'),[pack('base'),pack('safety','base')]).bytes,4200));
for(const [reason,c] of [['private',[{...pack('safety'),visibility:'private'}]],['cycle',[pack('safety','safety')]],['missing',[]],['catalog',[pack('safety'),pack('safety')]],['incompatible',[{...pack('safety'),compatibility:{products:['pi']}}]]]){
 test(reason,()=>assert.throws(()=>run(profile('safety'),c),new RegExp(reason)));
}
test('zero profile limit',()=>assert.throws(()=>run({...profile('safety'),budget_bytes:0},[pack('safety')]),/space/));
test('prerelease below stable',()=>assert.throws(()=>run(profile('safety'),[pack('safety')],device),/incompatible/));
