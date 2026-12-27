'use strict'
;(()=>{
 let previous
 function undoable(){
  return previous&&previous.plan===p&&previous.after.length===p.loads.length&&
   previous.after.every((l,i)=>l===p.loads[i])&&JSON.stringify(p.loads)===previous.snapshot
 }
 function check(){
  if(previous&&!undoable()){
   previous=null
   $('changeNote').textContent='Load list changed. Undo unavailable.'
   $('undoReading').hidden=true
  }
 }
 const candidate=(name,watts,hours)=>{
  const loads=p.loads.filter(l=>l.name!==name)
  if(loads.length>=100)throw Error('Too many loads')
  loads.push({name,watts,hours,start:p.start,duty:100,surge:0})
  const estimate=forecast({...p,loads})
  return {loads,estimate}
 }
 function replace(name,watts,hours,source){
  const {loads}=candidate(name,watts,hours)
  const before=p.loads.slice()
  p.loads=loads
  previous={plan:p,before,after:loads.slice(),snapshot:JSON.stringify(loads)}
  $(name==='Starlink'?'satApply':'applyTrial').after($('loadChange'))
  $('changeNote').textContent=source+' · '+watts+' W × '+hours+' h/day. Replaced '+(before.length+1-loads.length)+' named '+name+' loads. Startup watts unknown.'
  $('loadChange').hidden=false
  $('undoReading').hidden=false
  render()
 }
 $('undoReading').onclick=()=>{
  check()
  if(!previous)return
  p.loads=previous.before
  previous=null
  $('changeNote').textContent='Previous loads restored.'
  $('undoReading').hidden=true
  render()
 }
 const instructions=[
  'Use the same library, map and USB workload. Record cooling, RAM and throttling separately.',
  'Use the same board and firmware. Compare Bluetooth off with paired idle, then repeat during active traffic. Check reconnect and forgetting separately.',
  'Compare the complete two-board setup with a combined prototype. Use the same radio duty cycle and guest traffic.',
  'Compare idle with a fixed local prompt set. Keep the model, context and concurrency fixed between runs. Check guest access during generation.'
 ]
 const metrics=[['Average watts',1000000],['Guest response (ms)',3600000],['Free memory (MiB)',10000000],['Temperature (°C)',200],['Disconnects',100000]]
 const samples=['Baseline','Candidate'].map(name=>{
  const group=document.createElement('fieldset'),title=document.createElement('legend')
  title.textContent=name;group.append(title);$('samples').append(group)
  return metrics.map(([label,max],i)=>{
   const l=document.createElement('label'),input=document.createElement('input')
   l.textContent=label
   Object.assign(input,{type:'number',step:i===4?1:'any',min:i===3?-100:i===0?0.001:0,max,required:i===0})
   input.oninput=compare
   l.append(input);group.append(l)
   return input
  })
 })
 function compare(){
  check()
  $('applyTrial').disabled=true
  $('testGuide').textContent=instructions[$('trialKind').selectedIndex]
  if(samples.flat().some(i=>!i.validity.valid)){
   $('delta').textContent='Enter two positive watt readings and check any optional values.'
   return
  }
  try{
   const [a,b]=samples.map(row=>row[0].valueAsNumber)
   const parts=['Baseline · '+runtime(candidate('Life Raft',a,24).estimate),'Candidate · '+runtime(candidate('Life Raft',b,24).estimate),
    energy(Math.abs(b-a)*24)+(b<a?' less per day':b>a?' more per day':' difference per day')]
   for(let i=1;i<metrics.length;i++){
    const [x,y]=samples.map(row=>row[i].valueAsNumber)
    if(Number.isFinite(x+y))parts.push(metrics[i][0]+' change '+(y>x?'+':'')+Number((y-x).toFixed(3)))
   }
   $('delta').textContent=parts.join(' · ')
   $('applyTrial').disabled=false
  }catch{$('delta').textContent='Check the power plan and load count.'}
 }
 $('applyTrial').onclick=()=>{
  compare()
  if(!$('applyTrial').disabled)replace('Life Raft',samples[1][0].valueAsNumber,24,$('trialKind').value)
 }
 $('trialKind').onchange=$('resetTrial').onclick=()=>{
  samples.flat().forEach(i=>i.value='')
  compare()
 }
 new MutationObserver(compare).observe($('result'),{childList:true})
 compare()
 // The satellite panel rechecks freshness at the time of application.
 $('satApply').addEventListener('use-reading',event=>{
  const {w,hours,source}=event.detail
  try{replace('Starlink',w,hours,source)}
  catch{$('satResults').textContent='Check the power plan and load count.'}
 })
})()
