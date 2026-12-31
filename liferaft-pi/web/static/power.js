'use strict'
// Hourly energy balance. All inputs are at the storage bus except user loads and raw PV.
function forecast(p){
 function check(v,max,min=0){if(!Number.isFinite(v)||v<min||v>max)throw RangeError('Check the highlighted range and enter a number.');return v}
 const capacity=check(p.wh,1e7,1)*check(p.usable,100,1)/100
 const reserve=capacity*check(p.reserve,100)/100
 let energy=capacity*check(p.soc,100)/100
 const initial=energy,eff=check(p.efficiency,100,1)/100
 const solar=check(p.panels,999)*check(p.panelWatts,5000)*check(p.sun,12)*check(p.yield,100)/100
 if(!Number.isInteger(p.panels)||![1,3,7].includes(p.days)||!Number.isInteger(p.start))throw RangeError('Check panel count, day and start hour.')
 check(p.start,23);check(p.idle,1e5);check(p.cap,1e6);check(p.charging,1e6)
 for(const item of p.loads){check(item.watts,1e6);check(item.hours,24);check(item.start,23);check(item.duty,100);if(!Number.isInteger(item.start))throw RangeError('Use a whole start hour.')}
 let running=0,startup=0,unknown=false
 check(p.limit??0,1e7);check(p.peak??0,1e7)
 for(const load of p.loads){
  const surge=check(load.surge??0,1e7)
  if(surge&&surge<load.watts)throw RangeError('Startup watts must include running watts. Enter zero if unknown.')
 }
 const rows=[]
 const chargeStart=check(p.chargeStart??0,23),chargeHours=check(p.chargeHours??24,24)
 if(!Number.isInteger(chargeStart))throw RangeError('Use a whole start hour for charging.')
 let breach=initial<reserve?0:null,full=initial===capacity?0:null,unmet=0,consumption=0,incoming=0,spill=0
 for(let t=0;t<24*p.days;t++){
  const hour=(t+p.start)%24
  // Split at every charger, sun and load transition before applying limits.
  const edge=x=>Math.max(0,Math.min(1,x-hour))
  const rise=edge(12-p.sun/2),set=edge(12+p.sun/2)
  const duration=(start,hours)=>Math.max(0,Math.min(1,hours-(hour-start+24)%24))
  const chargeEnd=duration(chargeStart,chargeHours)
  const ends=p.loads.map(l=>duration(l.start,l.hours))
  // All starts are on the hour. Assume every scheduled motor can start together.
  let steady=0,instant=0
  p.loads.forEach((l,j)=>{
   if(!ends[j]||!l.duty||!l.watts)return
   steady+=l.watts;instant+=l.surge||l.watts
   if(!l.surge)unknown=true
  })
  running=Math.max(running,steady);startup=Math.max(startup,instant)
  const points=[...new Set([0,1,rise,set,chargeEnd,...ends])].sort((a,b)=>a-b)
  let supplied=0,loss=0,draw=0
  for(let i=1;i<points.length;i++){
   const offset=points[i-1],length=points[i]-offset
   const watts=p.loads.reduce((s,l,j)=>s+(offset<ends[j]?l.watts*l.duty/100:0),0)
   const demand=watts/eff+p.idle
   draw+=watts*length
   consumption+=demand*length
   const pv=offset>=rise&&offset<set?solar/p.sun:0
   const rate=Math.min(p.cap,(offset<chargeEnd?p.charging:0)+pv)
   supplied+=rate*length
   const end=energy+(rate-demand)*length
   if(full===null&&end>=capacity&&rate>demand)full=t+offset+(capacity-energy)/(rate-demand)
   const floor=Math.min(reserve,energy)
   if(breach===null&&end<floor)breach=t+offset+(energy-floor)/(demand-rate)
   loss+=Math.max(0,floor-end)
   spill+=Math.max(0,end-capacity)
   energy=Math.min(capacity,Math.max(floor,end))
  }
  unmet+=loss;incoming+=supplied
  rows.push({hour,energy,draw,supplied,loss})
 }
 return {initial,energy,reserve,capacity,breach,full,unmet,consumption,incoming,spill,rows,running,startup,unknown}
}
if(typeof module!=='undefined')module.exports=forecast

// Plans store the applied yield only, keeping existing plan codes interoperable.
forecast.solarYield=function(shade,weather,efficiency){
 if(![shade,weather,efficiency].every(v=>Number.isFinite(v)&&v>=0&&v<=100))throw RangeError()
 return Math.round((100-shade)*(100-weather)*efficiency/100)/100
}
function solarWorksheet(container,destination,es=false){
 const add=(root,tag,en='',spanish='')=>{
  const el=document.createElement(tag)
  el.textContent=es?spanish:en
  root.append(el)
  return el
 }
 const box=add(container,'details')
 add(box,'summary','Estimate solar yield','Calcular rendimiento solar')
 add(box,'p','Use losses that are not already included in sun hours. Only the applied yield is saved.','Evita contar pérdidas ya incluidas en las horas de sol. Solo se guarda el rendimiento aplicado.')
 const inputs=[['Shade loss (%)','Pérdida por sombra (%)',0],['Weather loss (%)','Pérdida por clima (%)',0],['Charging efficiency (%)','Eficiencia de carga (%)',90]].map(([en,spanish,value])=>
  Object.assign(add(add(box,'label',en,spanish),'input'),{type:'number',min:0,max:100,step:'any',required:true,value}))
 const out=add(box,'output')
 const apply=add(box,'button','Apply yield','Aplicar rendimiento')
 apply.type='button'
 function calculate(){
  try{
   const [s,w,c]=inputs.map(i=>i.valueAsNumber)
   const result=forecast.solarYield(s,w,c)
   out.textContent=(100-s)+'% × '+(100-w)+'% × '+c+'% = '+result+'%'
   apply.disabled=false
   return result
  }catch{
   apply.disabled=true
   out.textContent=es?'Introduce valores de 0 a 100.':'Enter values from 0 to 100.'
  }
 }
 box.oninput=calculate
 apply.onclick=()=>{
  const result=calculate()
  if(result===undefined)return
  destination.value=result
  destination.dispatchEvent(new Event('input',{bubbles:true}))
  box.open=false
  destination.focus()
 }
 calculate()
}
