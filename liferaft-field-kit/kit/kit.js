'use strict'
;(()=>{
 let sheet=document.querySelector('lr-field')
 let fields=[...sheet.shadowRoot.querySelectorAll('input,fieldset select')]
 const units=['L','meals','L','units']
 const check=ok=>{if(!ok)throw Error('Invalid plan')}
 function same(a,b){return JSON.stringify(Object.keys(a).sort())===JSON.stringify(Object.keys(b).sort())}
 function validate(data){
  check(data.format==='LifeRaft-1'&&same(data,{format:0,units:0,energy:0,worksheet:0}))
  check(JSON.stringify(data.units)===JSON.stringify(units))
  const plan=data.energy
  check(same(plan,JSON.parse(initial))&&Array.isArray(plan.loads)&&plan.loads.length<=100)
  for(const item of plan.loads){
   check(same(item,{name:0,watts:0,hours:0,start:0,duty:0,surge:0})&&typeof item.name==='string'&&Object.hasOwn(presets,item.name))
   check(Number.isFinite(item.surge))
  }
  for(const key of Object.keys(plan))if(key!=='loads')check(Number.isFinite(plan[key]))
  forecast(plan)
  check(fields.length===36&&Array.isArray(data.worksheet)&&data.worksheet.length===fields.length)
  fields.forEach((el,i)=>{
   const v=data.worksheet[i],test=el.cloneNode(true)
   check(typeof v==='string'&&v.length<40)
   test.value=v
   check(test.value===v&&test.validity.valid)
   if(el.tagName==='SELECT')check(test.selectedIndex>=0)
   if(el.type==='date'&&v)check(/^\d{4}-\d\d-\d\d$/.test(v))
  })
  return data
 }
 let pending=null,revision=0
 function clear(message){
  revision++;pending=null;$('choice').hidden=true;$('review').textContent=message
 }
 $('download').onclick=()=>{
  try{
   check(fields.every(e=>e.validity.valid))
   const data=validate({format:'LifeRaft-1',units,energy:p,worksheet:fields.map(e=>e.value)})
   const a=document.createElement('a')
   a.download='Life-Raft-private-plan.json'
   a.href=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}))
   a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
   clear('Download requested. Store the file privately.')
  }catch{clear('Check the ranges, dates and loads before saving.')}
 }
 $('pick').onclick=()=>{clear('');$('source').value='';$('source').click()}
 $('source').onchange=async()=>{
  clear('Reading locally…')
  const id=revision
  try{
   const file=$('source').files[0]
   check(file.size<=32768)
   const data=validate(JSON.parse(await file.text()))
   if(id!==revision)return
   pending=data
   $('review').textContent=data.energy.wh+' Wh · '+data.energy.loads.length+' loads · '+(data.worksheet[0]||'Unknown')+' people. Replacing inputs clears practice and comparisons.'
   $('choice').hidden=false
  }catch{if(id===revision)clear('Invalid or incompatible plan. Inputs unchanged.')}
 }
 $('cancel').onclick=()=>clear('Cancelled. Inputs unchanged.')
 $('apply').onclick=()=>{
  if(!pending)return
  const data=validate(pending)
  p=data.energy;base=null;copies.clear();$('copies').replaceChildren();syncCopies('')
  $('code').value='';$('codeStatus').textContent=''
  const fresh=document.createElement('lr-field')
  sheet.replaceWith(fresh)
  const inputs=fresh.shadowRoot.querySelectorAll('input,fieldset select')
  inputs.forEach((e,i)=>e.value=data.worksheet[i])
  sheet=fresh;fields=[...inputs]
  render();fresh.recalculate()
  clear('Plan restored. Recheck dates, counts and remaining charge.')
 }
})()
