const test=require('node:test'),assert=require('node:assert/strict'),suggest=require('./advisory')
const now=1000000
const sample=(percent,previous,over={})=>suggest({now,reading:{percent,at:now},enter:20,leave:30,boot:'first',previous,...over})
test('advice resists fluctuations, manual control and stale samples clear suggestions',()=>{
 let p=sample(20)
 assert.equal(p.mode,'conservation')
 for(const charge of [21,29,19,22,29]){
  p=sample(charge,p)
  assert.equal(p.mode,'conservation')
 }
 assert.equal(sample(30,p).mode,'normal')
 assert.equal(sample(29,sample(30,p)).mode,'normal')
 for(const change of [{manual:true},{now:now+900000},{boot:'restart'},{enter:21},{reading:null},{reading:{percent:25,at:now+1}}]){
  const state=sample(25,p,change)
  assert.equal(state.mode,null)
  assert.equal(sample(25,state).mode,null)
 }
 assert.equal(sample(101,p).mode,null)
 assert.throws(()=>sample(10,p,{leave:20}),/settings/)
})
