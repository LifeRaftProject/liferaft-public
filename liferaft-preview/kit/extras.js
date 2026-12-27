'use strict'
;(()=>{
 const el=(parent,tag,text='')=>{const e=document.createElement(tag);e.textContent=text;parent.append(e);return e}
 const button=(parent,text,fn)=>{const e=el(parent,'button',text);e.onclick=fn;return e}
 const fresh=900000
 const paths=['Local Wi-Fi','Router','Primary WAN','Secondary WAN','Cellular hotspot','USB tether','Satellite','Mesh']
 const internet=['Internet confirmed','No internet','Equipment only','Disconnected','Local only','Unknown']
 const links=paths.map((title,i)=>{
  const box=el($('links'),'div')
  const menu=el(el(box,'label',title),'select')
  const upstream=i>=2&&i<=6
  for(const s of upstream?internet:['Available','Disconnected','Unknown'])menu.add(new Option(s,s))
  menu.value='Unknown'
  const msg=el(box,'p')
  const row={menu,msg,upstream}
  const record=()=>{
   row.at=Date.now();row.state=menu.value
   if(['Available','Internet confirmed'].includes(row.state))row.last=row.at
   refresh()
  }
  menu.onchange=record
  button(box,'Check again',record).textContent='Record again'
  return row
 })
 const time=n=>new Date(n).toLocaleTimeString()
 function refresh(){
  for(const r of links){
   const age=Date.now()-r.at
   r.live=!r.at?'Unknown':age<0?'Check clock':age>=fresh?'Stale':r.state
   r.msg.textContent=r.live+(r.at?' · '+time(r.at):'')+(r.last?' · Last success '+time(r.last):'')
  }
  const access=links.slice(2,7)
  $('service').textContent=[
   'This file works offline.',
   links[0].live==='Available'?'Wi-Fi reported. Check the portal separately.':'Local Wi-Fi unconfirmed.',
   access.some(r=>r.live==='Internet confirmed')?'Internet reported on at least one path.':
   access.every(r=>r.live==='Local only')?'Intentionally offline.':'Internet unconfirmed.',
   links[7].live==='Available'?'Mesh reported. Delivery unverified.':'Mesh unconfirmed.'
  ].join(' ')
 }
 $('wipeLinks').onclick=()=>{for(const r of links){r.menu.value='Unknown';r.at=r.last=r.state=null}refresh()}
 refresh()
 const result=$('satResults')
 let reading
 function satellite(){
  $('satApply').disabled=true
  result.replaceChildren()
  if(!reading)return
  const age=Math.floor((Date.now()-reading.at)/60000)
  if(age<0||age>=15){result.textContent='Reading stale or clock changed. Take a new reading.';return}
  try{
   const loads=p.loads.filter(l=>l.name!=='Starlink')
   const rows=[1,4,8,12,24].map(hours=>{
    const r=forecast({...p,loads:[...loads,{name:'Starlink',start:p.start,watts:reading.w,hours,duty:100,surge:0}]})
    return hours+' h/day · '+energy(reading.w*hours)+' per day at the device · '+runtime(r)+' · '+energy(r.unmet)+' unmet'
   })
   el(result,'p',reading.source+' · '+reading.w+' W · '+age+' min ago · '+(p.loads.length-loads.length)+' named loads replaced. Starts at the plan start hour. Startup draw unknown.')
   for(const line of rows)el(result,'p',line)
   $('satApply').disabled=loads.length>=100
  }catch{result.textContent='Correct the power plan first.'}
 }
 for(const id of ['sat','age','meter'])$(id).oninput=()=>{reading=null;satellite()}
 $('satCompare').onclick=()=>{
  if(!['sat','age'].every(k=>$(k).value&&$(k).validity.valid)){result.textContent='Enter watts and a whole number of minutes.';return}
  reading={w:+$('sat').value,at:Date.now()-60000*Number($('age').value),source:$('meter').value}
  satellite()
 }
 new MutationObserver(satellite).observe($('result'),{childList:true})
 $('satApply').onclick=()=>{
  satellite()
  if($('satApply').disabled)return
  const hours=Number($('satHours').value)
  if(![1,4,8,12,24].includes(hours))return
  const source=reading.source+' · '+Math.floor((Date.now()-reading.at)/60000)+' min old when applied'
  $('satApply').dispatchEvent(new CustomEvent('use-reading',{detail:{w:reading.w,hours,source}}))
 }
 setInterval(()=>{refresh();satellite();updateDates()},30000)
 document.addEventListener('visibilitychange',()=>{refresh();satellite();updateDates()})
const labels=['Battery check','Generator maintenance','Backup restore test','Supply expiry review']
 const today=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}
 function valid(d){return typeof d==='string'&&/^(19|20|21)\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d}
 function later(d,n){return new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10)}
 let checked=''
 const tasks=labels.map(title=>{
  const host=el($('tasks'),'fieldset')
  el(host,'legend',title)
  const grid=el(host,'div');grid.className='grid'
  const date=el(el(grid,'label','Due date'),'input')
  Object.assign(date,{type:'date',min:'1900-01-01',max:'2199-12-31'})
  const interval=el(el(grid,'label','Repeat every (days)'),'input')
  Object.assign(interval,{type:'number',min:1,max:3650,step:1})
  const status=el(host,'p')
  const actions=el(host,'div');actions.className='row'
  const task={title,date,interval,status,history:[],snooze:''}
  date.oninput=()=>{task.snooze='';updateDates()}
  interval.oninput=()=>updateDates()
  task.delay=button(actions,'Snooze 1 day',()=>{if(checked===today()){task.snooze=later(checked,1);updateDates()}})
  task.done=button(actions,'Mark completed today',()=>{
   if(!checked||checked!==today()||!interval.validity.valid||!interval.value)return
   task.history=[checked,...task.history].slice(0,24)
   date.value=later(checked,+interval.value)
   task.snooze=''
   updateDates()
  })
  return task
 })
 function updateDates(){
  const d=today()
  if(checked!==d||!valid(d)){checked='';$('clock').checked=false}
  $('today').textContent=d+(checked?' · Confirmed for today':' · Date unconfirmed. Due status unknown.')
  for(const r of tasks){
   const due=r.date.value,last=r.history[0],ahead=last&&last>d
   const state=!checked||ahead?'Check clock':!valid(due)?'Unscheduled':r.snooze>d?'Snoozed until '+r.snooze:due<d?'Overdue':due===d?'Due today':'Upcoming'
   r.done.disabled=!checked||!!ahead||!r.interval.value||!r.interval.validity.valid||last===d||!valid(due)||!valid(later(d,+r.interval.value))
   r.delay.disabled=!checked||!!ahead||!valid(due)||due>d||r.snooze>d||!valid(later(d,1))
   r.status.textContent=state+(last?' · Completed (latest 24) '+r.history.join(', '):' · No completion recorded')
  }
 }
 $('clock').onchange=()=>{checked=$('clock').checked?today():'';updateDates()}
 updateDates()
 const entries=()=>tasks.map(t=>[t.title,t.date.value,t.interval.value,t.snooze,t.history])
 const validate=x=>Array.isArray(x)&&x.length===4&&x.every((row,i)=>{
  if(!Array.isArray(row)||row.length!==5)return false
  const [title,date,n,snooze,h]=row
  return title===labels[i]&&(date===''||valid(date))&&typeof n==='string'&&(n===''||/^[1-9]\d{0,3}$/.test(n)&&+n<=3650)&&
   (snooze===''||valid(snooze)&&valid(date)&&snooze>date)&&Array.isArray(h)&&h.length<=24&&h.every((d,j)=>valid(d)&&(!j||d<h[j-1]))
 })
 let pending=null,seq=0
 function reset(msg){pending=null;seq++;$('calendarChoice').hidden=true;$('calendarStatus').textContent=msg}
 $('saveCalendar').onclick=()=>{
  const rows=entries()
  if(!validate(rows)||tasks.some(t=>!t.date.validity.valid||!t.interval.validity.valid))return reset('Check dates and whole-day intervals.')
  const a=document.createElement('a');a.download='Life-Raft-calendar.json'
  a.href=URL.createObjectURL(new Blob([JSON.stringify(rows)],{type:'application/json'}))
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  reset('Calendar download requested.')
 }
 $('readCalendar').onclick=()=>{reset('');$('calendarFile').value='';$('calendarFile').click()}
 $('calendarFile').onchange=async()=>{
  reset('Reading…')
  const id=seq
  try{
   const file=$('calendarFile').files[0]
   if(file.size>8192)throw Error()
   const rows=JSON.parse(await file.text())
   if(id!==seq)return
   if(!validate(rows))throw Error()
   pending=rows
   $('calendarStatus').textContent=rows.map(([label,d])=>label+' · '+(d||'Unscheduled')).join(' / ')
   $('calendarChoice').hidden=false
  }catch{if(id===seq)reset('Invalid calendar. Nothing changed.')}
 }
 $('calendarCancel').onclick=()=>reset('Import discarded.')
 $('calendarApply').onclick=()=>{
  if(!pending)return
  tasks.forEach((t,i)=>{const [,date,n,snooze,h]=pending[i];t.date.value=date;t.interval.value=n;t.snooze=snooze;t.history=h})
  checked='';updateDates();reset('Calendar restored. Confirm the date again.')
 }
})()
