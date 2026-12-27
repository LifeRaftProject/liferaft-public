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
