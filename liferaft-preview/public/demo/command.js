'use strict'
const el=id=>document.getElementById(id)
const make=(p,tag,text='',cls='')=>{const n=document.createElement(tag);n.textContent=text;n.className=cls;p.append(n);return n}
const screenArea=el('screen'),feedback=el('feedback')
const button=(p,label,handler)=>{const b=make(p,'button',label);b.onclick=handler;return b}
const fleet=[
 {name:'Harbor hall',group:'Shelters',kind:'Pi 4',state:'Online',seen:'just now',actions:['Refresh status']},
 {name:'Pine court',group:'Homes',kind:'Training node',state:'Sleeping',seen:'2 hours ago',actions:['Refresh status','Sync guides']},
 {name:'Dock office',group:'Shelters',kind:'Training node',state:'Stale',seen:'yesterday',actions:['Refresh status','Sync guides']},
 {name:'Camp lookout',group:'Homes',kind:'Classic Mini',state:'Unavailable',seen:'never',actions:[]}
]
const events=[]
let group='All',network='Normal'
function log(d,action,result){
 const text=d.name+' · '+action+' · '+result
 events.unshift(text);feedback.textContent=text
}
function request(d,action){
 if(!d.actions.includes(action))log(d,action,'Refused · unsupported')
 else if(d.pending)log(d,action,'Refused · another request is waiting')
 else{d.pending=action;log(d,action,'Queued')}
 show(0)
}
function roster(){
 const alerts=fleet.filter(d=>['Stale','Unavailable'].includes(d.state))
 const strip=make(screenArea,'div','','card stats')
 make(strip,'h2',alerts.length+' need attention')
 make(strip,'p',alerts.map(d=>d.name+' · '+d.state).join(' / ')+' · Expected sleep is separate.')
 const controls=make(screenArea,'div','','row')
 for(const g of ['All','Homes','Shelters'])button(controls,g,()=>{group=g;show(0)}).setAttribute('aria-pressed',String(g===group))
 const grid=make(screenArea,'div','','grid')
 for(const d of fleet.filter(d=>group==='All'||group===d.group)){
  const card=make(grid,'article','','card')
  make(card,'small',d.kind+' · '+d.group)
  make(card,'h2',d.name)
  make(card,'p',d.state+' · Last contact '+d.seen)
  if(!d.actions.length){make(card,'p','No remote management route in this example. Use Mini’s local owner interface.');continue}
  make(card,'p','Available · '+d.actions.join(', '))
  make(card,'p',d.synced?'Inventory · Guide pack 2 confirmed':d.kind==='Pi 4'?'Inventory · status only':'Inventory · Guide pack 1 at last check')
  const row=make(card,'div','','row')
  if(d.pending){
   make(card,'p',d.pending+' · Queued until next check-in')
   button(row,'Simulate check-in',()=>{
    d.state='Online';d.seen='just now'
    if(d.pending==='Sync guides')d.synced=true
    log(d,d.pending,'Confirmed');d.pending=null;show(0)
   })
   button(row,'Simulate refusal',()=>{log(d,d.pending,'Refused · declined by device');d.pending=null;show(0)})
  }else{
   for(const action of d.actions)button(row,action,()=>request(d,action))
  }
 }
 make(screenArea,'p','Training nodes demonstrate content distribution with invented capabilities. Hardware support varies. No actual content or commands leave this page.')
}
function connectivity(){
 const bar=make(screenArea,'div','','row')
 for(const label of ['Normal','Local only','WAN failure','Stale data','Recovered']){
  button(bar,label,()=>{network=label;show(1)}).setAttribute('aria-pressed',String(network===label))
 }
 const stale=network==='Stale data', isolated=network==='Local only',down=network==='WAN failure'
 const grid=make(screenArea,'div','','grid')
 const links=[
 ['Local Wi-Fi','Available'],['Router',isolated?'Unknown':'Reachable'],
 ['Primary WAN',isolated?'Disabled':down?'Offline':'Online'],
 ['Secondary WAN',isolated?'Disabled':'Unknown'],['Cellular hotspot','Unknown'],
 ['USB tether','Disconnected'],['Satellite','Terminal reachable · Internet unknown'],['Mesh','Radio detected · delivery unverified']]
 for(const [name,status] of links){
  const card=make(grid,'div','','card')
  make(card,'small',name);make(card,'h2',stale?'Stale':status)
  const known=['Available','Reachable','Online'].includes(status)
  make(card,'p','Last success · '+(stale&&known?'45 minutes ago':known?'just now':status==='Offline'?'15 minutes ago':'unknown'))
 }
 make(screenArea,'p',stale?'Refresh sample readings before relying on a connection.':isolated?'Intentional isolation. Local guides and check-ins remain available.':down?'Local guides and check-ins available. No verified upstream.':'Local resources available. Primary upstream confirmed in this scenario.')
 make(screenArea,'p','Simulated owner readings only. Guests remain isolated. No network probes run.')
}
function show(index){
 screenArea.replaceChildren()
 el('practice').hidden=index!==2
 Array.from(el('tools').children).slice(0,4).forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)))
 if(index===0)roster()
 if(index===1)connectivity()
 if(index===3){
  make(screenArea,'h2','Practice history')
  for(const event of events.length?events:['No actions yet.'])make(screenArea,'p',event,'card')
 }
}
Array.from(el('tools').children).forEach((b,i)=>b.onclick=()=>{
 if(i===4){if(confirm('Clear this sample fleet, history and worksheet?'))location.reload();return}
 feedback.textContent='';show(i)
})
show(0)
