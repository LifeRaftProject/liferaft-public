'use strict'
const test=require('node:test'),assert=require('node:assert/strict'),forecast=require('./power')
const server={name:'Server',watts:110,start:0,hours:24,duty:100}
const base={wh:2048,usable:90,soc:100,reserve:0,efficiency:100,idle:0,start:18,days:3,panels:0,panelWatts:200,sun:5,yield:75,cap:800,charging:0,loads:[server]}
const run=diff=>forecast({...base,...diff})
test('one 200 W panel at five sun hours and 75% yield adds 750 Wh per day',()=>{
 const r=run({panels:1})
 assert.equal(r.incoming,2250)
 assert(r.breach>run({}).breach)
})
test('5 kWh expansion counted exactly once with 90% usable',()=>{
 const r=run({wh:base.wh+5000})
 assert(Math.abs(r.initial-run({}).initial-4500)<1e-6)
 assert(Math.abs(r.breach-6343.2/110)<1e-6)
})
test('three days of fractional compressor duty separate startup from consumption',()=>{
 const r=run({loads:[{...server,name:'Refrigerator',watts:120,duty:35,surge:600}]})
 assert.equal(r.consumption,3024)
 assert.equal(r.startup,600)
 assert(Math.abs(r.unmet-1180.8)<1e-6)
})
test('shutting down the server retains the 6 W hub load',()=>{
 const hub={...server,name:'Hub',watts:6}
 const r=run({loads:[hub]})
 assert.equal(run({loads:[server,hub]}).consumption-r.consumption,7920)
 assert.equal(r.consumption,432);assert.equal(r.breach,null)
})
test('50 W satellite example with four hours across midnight vs full time',()=>{
 const radio={...server,name:'Starlink',watts:50,start:22}
 assert.equal(run({loads:[radio]}).consumption,3600)
 assert.equal(run({loads:[{...radio,hours:4}]}).consumption,600)
})
