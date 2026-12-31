const test=require('node:test'),assert=require('node:assert/strict'),compare=require('./modes')
const item={watts:10,hours:24,start:0,duty:100,optional:true,critical:false,communications:false,defer:true}
const plan={wh:5000,usable:100,soc:100,reserve:0,efficiency:100,idle:0,start:18,days:1,panels:0,panelWatts:0,sun:0,yield:75,cap:800,charging:0,loads:[
 {...item,name:'Media'}, {...item,name:'Printer',defer:false},
 {...item,name:'Radio',communications:true},{...item,name:'Critical',critical:true},{name:'Unclassified',hours:24,watts:10,duty:100,start:0}
]}
test('matched loads, protected equipment and missing metering',()=>{
 const before=JSON.stringify(plan),rows=compare(plan)
 assert.deepEqual(rows.map(x=>x.estimatedSavingWh),[0,240,480,160])
 assert.deepEqual(rows[2].pauses.map(x=>x.name),['Media','Printer'])
 assert(rows.every(x=>x.measuredSavingWh===null))
 assert.equal(before,JSON.stringify(plan))
})
test('midnight, partial hours and matched readings',()=>{
 const normal={trial:'A',wh:100,hours:24,start:18}
 const rows=compare({...plan,loads:[{...item,name:'Media',start:21,hours:10.5}]},
 {normal,conservation:{...normal,wh:110},overnight:{...normal,hours:12},essentials:{...normal,trial:'B'}})
 assert.equal(rows[3].estimatedSavingWh,80)
 assert.deepEqual(rows.map(x=>x.measuredSavingWh),[0,-10,null,null])
})
