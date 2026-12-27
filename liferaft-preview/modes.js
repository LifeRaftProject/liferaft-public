'use strict'
// Pure comparison. Only the caller's explicitly marked optional loads can be paused.
const forecast=require('./power')
const names=['normal','conservation','essentials','overnight']
function compare(plan,observed={}){
 if(!plan||!Array.isArray(plan.loads)||!plan.loads.length)throw Error('loads')
 const seen=new Set()
 for(const item of plan.loads){
  if(!item.name?.trim()||seen.has(item.name))throw Error('name')
  seen.add(item.name)
 }
 const models=names.map(mode=>{
  const pauses=[],loads=[]
  for(const item of plan.loads){
   if(item.optional!==true||item.critical!==false||item.communications!==false||mode==='normal'){
    loads.push(item);continue
   }
   if(mode==='conservation'&&item.defer!==true){loads.push(item);continue}
   if(mode!=='overnight'){
    pauses.push({name:item.name,window:'all day'});continue
   }
   // Intersect the original repeating schedule with 06:00–22:00.
   let changed=false
   for(let hour=0;hour<24;hour++){
    const run=Math.min(1,Math.max(0,item.hours-(hour-item.start+24)%24))
    if(!run)continue
    if(hour<6||hour>=22){changed=true;continue}
    loads.push({...item,start:hour,hours:run,surge:hour===item.start||hour===6?item.surge:0})
   }
   if(changed)pauses.push({name:item.name,window:'22:00–06:00'})
  }
  const result=forecast({...plan,loads})
  return {mode,pauses,estimatedWh:result.consumption,hoursToReserve:result.breach,unmetWh:result.unmet}
 })
 function measured(mode){
  const reading=observed[mode]
  if(!reading||!Number.isFinite(reading.wh)||reading.wh<0||reading.hours!==24*plan.days||
    reading.start!==plan.start||!reading.trial||reading.trial!==observed.normal?.trial)return null
  return reading.wh
 }
 const base=measured('normal')
 return models.map(row=>{
  const wh=measured(row.mode)
  return {...row,estimatedSavingWh:models[0].estimatedWh-row.estimatedWh,measuredWh:wh,
   measuredSavingWh:base===null||wh===null?null:base-wh}
 })
}
module.exports=compare
if(require.main===module){
 const {plan,observed}=JSON.parse(require('fs').readFileSync(process.argv[2],'utf8'))
 console.log(JSON.stringify(compare(plan,observed),null,2))
}
