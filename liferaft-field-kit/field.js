'use strict'
;(()=>{
const supplies=[['Water','L',true],['Food','meals',true],['Fuel','L',false],['Medication','units',false]]
const checks=[
 ['Power','Compare your runtime estimate with the target.'],
 ['Water','Check usable water after reserves.'],
 ['Food','Check meals after reserves.'],
 ['Medical supplies','Review dates and the household inventory.'],
 ['Communications','Try a local check-in.'],
 ['Backups','Verify a restore using a spare copy.'],
 ['Documents','Confirm you can open a private copy offline.']
]
const drills=[
 ['Blackout',24,'Lighting unavailable','Compare essential loads with the battery plan'],
 ['Internet outage',72,'Cloud services unreachable','Find an offline guide'],
 ['Grid failure',168,'Charging delayed','Recheck remaining supplies'],
 ['Severe weather',48,'Meeting place unavailable','Agree on a second meeting place'],
 ['Evacuation',12,'Usual route unavailable','Locate the alternate map'],
 ['Cellular failure',24,'Calls unavailable','Review backup communications'],
 ['Extended isolation',336,'Restocking delayed','List supplies below target']
]
const today=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}
const make=(p,tag,text='')=>{const e=document.createElement(tag);e.textContent=text;p.append(e);return e}
const button=(p,label,fn)=>{const e=make(p,'button',label);e.type='button';e.onclick=fn;return e}
const input=(p,label,type='number',value='')=>{
 const e=make(make(p,'label',label),'input')
 e.type=type;e.autocomplete='off'
 if(type==='number')Object.assign(e,{min:0,max:100000000,step:'any'})
 if(type==='date')e.min='0001-01-01'
 e.value=value
 return e
}
const choose=(p,label,items)=>{
 const s=make(make(p,'label',label),'select')
 s.setAttribute("aria-label",label);items.forEach(i=>make(s,'option',i))
 return s
}
const section=(p,title)=>{const e=make(p,'details');make(e,'summary',title);return e}
const valid=e=>e.validity.valid&&Number.isFinite(e.valueAsNumber)
class Field extends HTMLElement{
 connectedCallback(){
  if(this.shadowRoot)return
  const root=this.attachShadow({mode:'open'})
  make(root,'style',document.getElementById('sheet-css').textContent)
  this.lang='en'
  const box=section(root,'Household readiness & practice')
  make(box,'p','Manual worksheet · Uses this browser’s date. Only an explicit export keeps entries after closing.')
  const grid=make(box,'div');grid.className='grid'
  const count=input(grid,'People','number',1),target=input(grid,'Target days','number',3)
  Object.assign(count,{min:1,max:10000,step:1});target.min='0.01'
  const stock=section(box,'Supply forecasts')
  make(stock,'p','Enter stock, reserve and use in the same unit shown. Enter 0 for no reserve. Water and food scale per person. Fuel and medication use household totals. Inventory only. No dosing advice.')
  const records=supplies.map(([name,unit,scale])=>{
   const el=make(stock,'fieldset');make(el,'legend',name+' · '+unit)
   const fields=make(el,'div');fields.className='grid'
   const available=input(fields,'On hand ('+unit+')'),reserve=input(fields,'Reserve ('+unit+')','number',0)
   const use=input(fields,scale?'Daily per person ('+unit+')':'Daily total ('+unit+')')
   const until=input(fields,'Good through','date')
   const added=input(fields,'Received since count ('+unit+')','number',0)
   make(el,'p','Include only stock already received with the same expiry. Exclude future deliveries. Clear this addition when updating the count.')
   const out=make(el,'output')
   return ()=>{
    let days=null,expired=until.value&&until.value<today(),text='Unknown · Enter valid stock, reserve and use.'
    if(expired)text='Expired · excluded from forecast.'
    else if([available,reserve,use,added].every(valid)&&(!scale||valid(count))){
     const rate=use.valueAsNumber*(scale?count.valueAsNumber:1)
     const net=Math.max(0,available.valueAsNumber+added.valueAsNumber-reserve.valueAsNumber)
     if(!rate)text='No daily use · duration unknown.'
     else if(Number.isFinite(net/rate)){
      days=Math.floor(net/rate*100)/100
      text=net+' '+unit+' usable ÷ '+rate+' per day = '+days+' days'
      if(until.value){
       const limit=1+(Date.parse(until.value)-Date.parse(today()))/86400000
       if(days>limit){days=limit;text+=' · limited to '+limit+' calendar day'+(limit===1?'':'s')+' by expiry (including today)'}
      }
      if(valid(target))text+=days>=target.valueAsNumber?' · target met by quantity':' · below target'
     }
    }
    out.textContent=text+(until.value?'':' · expiry unknown')
    return {days,expired,dated:!!until.value}
   }
  })
  const budget=make(box,'output')
  const ready=section(box,'Readiness checklist')
  make(ready,'p','Verify each item yourself. Water, food and medication also need a forecast with a good-through date. Unknown dates cannot confirm readiness.')
  const rows=checks.map(([title,action],i)=>{
   const el=make(ready,'fieldset');make(el,'legend',title)
   const grid=make(el,'div');grid.className='grid'
   const state=choose(grid,'Status',['Unknown','Missing','Expired','Verified']),date=input(grid,'Last checked','date')
   date.max=today()
   const out=make(el,'output')
   return forecasts=>{
    let status=state.value
    const f=forecasts[i===3?3:i-1]
    if(i===1||i===2||i===3){
     if(f.expired)status='Expired'
     else if(status==='Verified'){
      if(f.days===null||!valid(target)||!f.dated)status='Unknown'
      else if(f.days<target.valueAsNumber)status='Below '+target.value+' days'
     }
    }
    if(i===0){
     let verdict='Unknown'
     try{
      const r=forecast(p), hours=target.valueAsNumber*24
      if(valid(target))verdict=r.breach!==null&&r.breach<hours?'Below target':
       hours>r.rows.length?'Extend the forecast':p.limit&&r.running>p.limit||p.peak&&r.startup>p.peak?'Check output limits':'Energy target met'
      budget.textContent='Power · '+runtime(r)+' · '+verdict+'. Verify loads and equipment separately.'
     }catch{budget.textContent='Power · Correct the energy inputs.'}
     if(status==='Verified'&&verdict!=='Energy target met')status=verdict
    }
    if(status==='Verified'&&(!date.value||!date.validity.valid))status='Unknown'
    out.textContent=status+' · '+(status==='Verified'?'Checked '+date.value:action)
    return title+' — '+out.textContent
   }
  })
  const update=()=>{const f=records.map(r=>r());return rows.map(r=>r(f))}
  this.recalculate=update;box.addEventListener('input',update);box.addEventListener('change',update);update()
  const practice=section(box,'Practice a disruption · Simulation')
  const kind=choose(practice,'Scenario',drills.map(d=>d[0]))
  const stage=make(practice,'div')
  function start(){
   const [scene,hours,event,task]=drills[kind.selectedIndex]
   const snapshot=update().filter(s=>!s.includes('— Verified'))
   let phase=0
   kind.disabled=true;run.hidden=true
   stage.replaceChildren()
   const banner=make(stage,'h3')
   make(stage,'p','Practice only. No messages, device actions or changes to live records.')
   const change=make(stage,'p')
   const tasks=['Review the household plan',task,'Record follow-up gaps'].map(t=>input(stage,t,'checkbox'))
   const step=button(stage,'Advance time',()=>{phase++;draw()})
   const gaps=make(stage,'pre')
   function draw(){
    banner.textContent='Simulation · '+scene+' · Hour '+[0,hours/2,hours][phase]+' of '+hours
    change.textContent=['Start with local resources.',event,'Exercise complete. Review outstanding actions.'][phase]
    step.hidden=phase===2
    gaps.textContent=['SIMULATION ONLY',banner.textContent,'Readiness gaps at start',...snapshot,'Open practice tasks',...tasks.filter(t=>!t.checked).map(t=>t.parentElement.textContent)].join('\n')
   }
   tasks.forEach(t=>t.onchange=draw);draw()
   button(stage,'Save practice report',()=>{
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob([gaps.textContent],{type:'text/plain'}))
    link.download='life-raft-simulation.txt';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000)
   })
   button(stage,'Restart practice',start)
   button(stage,'End practice',()=>{stage.replaceChildren();kind.disabled=false;run.hidden=false})
  }
  const run=button(practice,'Start practice',start)
 }
}
customElements.define('lr-field',Field)
})()
