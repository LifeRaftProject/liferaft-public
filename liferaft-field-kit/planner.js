'use strict'
const $=id=>document.getElementById(id)
const presets={'Refrigerator': [120,24,35],'Starlink':[50,4,100],'Life Raft':[6,24,100],'Phone':[15,2,100],'Laptop':[55,3,100],'CPAP':[40,8,100],'Fan':[35,10,100],'Radio':[5,24,100],'Lighting':[12,6,100],'Server':[110,24,100],'Custom':[10,1,100]}
let p={wh:2048,usable:90,soc:100,reserve:0,efficiency:100,idle:0,start:18,days:1,panels:0,panelWatts:200,sun:5,yield:75,cap:800,charging:0,loads:[{name:'Server',watts:110,hours:24,duty:100,start:0}]},base=null
p.chargeHours=24
p.chargeStart=0
p.limit=0;p.peak=0
Object.assign(presets,{'Radio standby':[1,22,100],'Radio receive':[4,1.75,100],'Radio transmit':[12,.25,100]})
const initial=JSON.stringify(p)
function field(el,obj,key,label,max,min=0,step='any'){
 const l=document.createElement('label'),i=document.createElement('input');l.textContent=label
 Object.assign(i,{type:'number',min,max,step,required:true,value:obj[key]})
 i.oninput=()=>{obj[key]=i.validity.valid?i.valueAsNumber:NaN;update()}
 l.append(i);el.append(l)
 if(key==='yield')solarWorksheet(el,i)
}
function render(){
 for(const [element,fields] of [
 ['limits',[['limit','Continuous limit (W)',1e7],['peak','Startup limit (W)',1e7]]],
 ['battery',[['wh','Total capacity (Wh)',1e7,1],['usable','Usable share (%)',100,1],['soc','Starting charge (%)',100],['reserve','Keep in reserve (%)',100],['efficiency','Output efficiency (%)',100,1],['idle','Idle draw (W)',1e5],['start','Start hour (0–23)',23,0,1]]],
 ['solar',[['panels','Panel count',999,0,1],['panelWatts','Watts per panel',5000],['sun','Peak sun hours (0–12)',12],['yield','Solar yield (%)',100],['charging','Other input (W)',1e6],['chargeStart','Charging start hour (0–23)',23,0,1],['chargeHours','Charging hours per day',24],['cap','Combined charging limit (W)',1e6]]]]){
  const el=$(element);el.replaceChildren();for(const spec of fields)field(el,p,...spec)
 }
 const days=document.createElement('select');days.setAttribute('aria-label','Duration')
 for(const n of [1,3,7])days.add(new Option(n===1?'24 hours':n+' days',n,false,n===p.days))
 days.onchange=()=>{p.days=+days.value;update()};$('battery').append(days)
 $('loads').replaceChildren()
 p.loads.forEach((l,index)=>{
  const d=document.createElement('fieldset'),title=document.createElement('legend');title.textContent=l.name;d.append(title);d.className='card grid'
  field(d,l,'watts','Watts',1e6);field(d,l,'hours','Hours per day',24);field(d,l,'start','Start hour',23,0,1);field(d,l,'duty','Duty (%)',100)
  l.surge??=0;field(d,l,'surge','Startup W (0 if unknown)',1e7)
  const remove=document.createElement('button');remove.textContent='Remove '+l.name;remove.onclick=()=>{p.loads.splice(index,1);render()};d.append(remove);$('loads').append(d)
 })
 update()
}
const energy=n=>n.toLocaleString('en-US',{maximumFractionDigits:1})+' Wh'
const duration=hours=>{const m=Math.floor(hours*60);return Math.floor(m/60)+' h '+m%60+' min'}
const runtime=r=>r.initial<r.reserve?'Already below reserve':r.breach===null?'Demand covered for '+r.rows.length+' h':duration(r.breach)+' to reserve'
function chart(r){
 const y=wh=>Math.round(106-100*wh/r.capacity)
 const points=[r.initial,...r.rows.map(row=>row.energy)].map((wh,i)=>[4+312*i/r.rows.length,y(wh)].join(',')).join(' ')
 const floor=y(r.reserve)
 return '<svg viewBox="0 0 320 136" role="img" aria-label="Hourly battery level with a dashed reserve line">'+
 '<path d="M4 6H316 M4 56H316 M4 106H316" stroke="#447174"/>'+
 '<polyline points="'+points+'" fill="none" stroke="#91eac9" stroke-width="2.5"/>'+
 '<path d="M4 '+floor+'H316" stroke="#ff9464" stroke-dasharray="5 4" stroke-width="2"/>'+
 '<g fill="#fff7e6" font-size="12"><text x="4" y="127">Start</text><text x="160" y="127" text-anchor="middle">'+r.rows.length/2+' h</text><text x="316" y="127" text-anchor="end">'+r.rows.length+' h</text></g></svg>'
}
function update(){
 document.querySelector('lr-field')?.recalculate?.()
 $('peaks').textContent=''
 $('hours').replaceChildren();$('compare').textContent='';$('difference').textContent=''
 try{
  const r=forecast(p)
  const flags=[]
  if(p.limit&&r.running>p.limit)flags.push('Continuous limit exceeded.')
  if(p.peak&&r.startup>p.peak)flags.push('Startup limit exceeded.')
  if(r.unknown)flags.push('Missing startup values use running watts.')
  $('peaks').textContent='Overlapping loads · '+r.running+' W running · '+r.startup+' W at startup. '+flags.join(' ')+' Electrical compatibility remains unverified.'
  $('result').innerHTML='<h2>'+runtime(r)+'</h2><p>Start '+energy(r.initial)+' · End '+energy(r.energy)+' · Reserve '+energy(r.reserve)+'</p>Demand '+energy(r.consumption)+' · Input '+energy(r.incoming)+' · Unmet '+energy(r.unmet)+' · Excess '+energy(r.spill)
  $('result').insertAdjacentHTML('beforeend',chart(r)+'<div>Battery level · Dashed line marks reserve</div>'+(r.initial<r.capacity?'<p>'+(r.full===null?'No full charge in this window.':'First full charge after '+duration(r.full)+'.')+'</p>':''))
  if(base)$('compare').textContent='Previous plan · '+runtime(base)+' · '+energy(base.unmet)+' unmet · '+energy(base.energy)+' left.'
  if(base){
   const delta=r.consumption-base.consumption
   $('difference').textContent=r.rows.length!==base.rows.length?'Choose the same duration to compare totals.':
    'Demand '+energy(base.consumption)+' → '+energy(r.consumption)+(delta?' ('+energy(Math.abs(delta))+(delta<0?' less)':' more)'):'')+
    ' · Input '+energy(base.incoming)+' → '+energy(r.incoming)+' · Unmet '+energy(base.unmet)+' → '+energy(r.unmet)+' · Ending charge '+energy(base.energy)+' → '+energy(r.energy)
  }
  r.rows.forEach((row,j)=>{const line=document.createElement('p');line.textContent='Hour '+(j+1)+' ('+row.hour+':00) · '+energy(row.draw)+' to devices · '+energy(row.supplied)+' in · '+energy(row.energy)+' left · '+energy(row.loss)+' unmet';$('hours').append(line)})
 }catch(e){$('result').textContent=e.message}
}
for(const name in presets)$('equipment').add(new Option(name,name))
const schedules={
 Normal:[['Refrigerator'],['Server'],['Life Raft'],['Starlink',8,12],['Phone',12],['Lighting',18]],
 Conservation:[['Refrigerator'],['Life Raft'],['Starlink',10,4],['Phone',12,1],['Lighting',18,3]],
 Essentials:[['Refrigerator'],['Life Raft'],['Phone',12,1]],
 Overnight:[['Life Raft',22,8],['Fan',22,8],['Lighting',22,1]],
 Custom:[['Custom']]
}
for(const name in schedules)$('schedule').add(new Option(name,name))
$('applySchedule').onclick=()=>{
 p.loads=schedules[$('schedule').value].map(([name,start=0,h])=>{
  const [watts,hours,duty]=presets[name]
  return {name,start,watts,hours:h??hours,duty}
 })
 render()
}
$('add').onclick=()=>{const name=$('equipment').value,[watts,hours,duty]=presets[name];p.loads.push({name,watts,hours,duty,start:0});render()}
$('save').onclick=()=>{try{base=forecast(p);update()}catch{update()}}
$('restore').onclick=()=>{p=JSON.parse(initial);base=null;render()}
const cases=[
 ['Add a 200 W panel',()=>{},plan=>plan.panels++],
 ['Add 5 kWh of storage',()=>{},plan=>plan.wh+=5000],
 ['Run a fridge for 3 days',plan=>{plan.days=3;plan.loads=[]},plan=>plan.loads.push({name:'Refrigerator',watts:120,hours:24,duty:35,start:0})],
 ['Turn off the server',()=>{},plan=>plan.loads=[]],
 ['Limit Starlink to 4 hours',plan=>plan.loads=[{name:'Starlink',watts:50,hours:24,duty:100,start:0}],plan=>plan.loads[0].hours=4]
]
cases.forEach(([name],i)=>$('case').add(new Option(name,i)))
$('example').onclick=()=>{
 const [,before,after]=cases[$('case').value]
 p=JSON.parse(initial);before(p);base=forecast(p);after(p);render()
}
const copies=new Map()
let serial=0
function syncCopies(message){
 $('load').disabled=$('forget').disabled=$('copies').disabled=!copies.size
 $('feedback').textContent=message
}
$('keep').onclick=()=>{
 try{forecast(p)}catch(e){syncCopies(e.message);return}
 const key=String(++serial)
 copies.set(key,JSON.stringify(p))
 $('copies').add(new Option('Plan '+key+' · '+p.days+'d · '+p.loads.length+(p.loads.length===1?' load':' loads'),key,false,true))
 syncCopies('Saved plan '+key+' until reload.')
}
$('load').onclick=()=>{
 const key=$('copies').value
 p=JSON.parse(copies.get(key));base=null;render();syncCopies('Loaded plan '+key+'.')
}
$('forget').onclick=()=>{
 copies.delete($('copies').value);$('copies').remove($('copies').selectedIndex)
 syncCopies('Copy deleted. The current inputs are unchanged.')
}
syncCopies('Copies clear when you reload.')
$('export').onclick=()=>{
 try{
  forecast(p)
  const text=JSON.stringify({version:1,plan:p})
  if(text.length>16000||p.loads.length>100)throw Error('Plan is too large to export.')
  $('code').value=text;$('code').select()
  $('codeStatus').textContent='Copy the selected code to your notes.'
 }catch(e){$('code').value='';$('codeStatus').textContent=e.message}
}
$('import').onclick=()=>{
 try{
  const {version,plan}=JSON.parse($('code').value)
  if(version!==1||!Array.isArray(plan.loads)||plan.loads.length>100)throw Error()
  const next=JSON.parse(initial)
  for(const key of Object.keys(next))if(key!=='loads'){
   if(!Number.isFinite(plan[key]))throw Error()
   next[key]=plan[key]
  }
  next.loads=plan.loads.map(({name,watts,hours,duty,start,surge})=>{
   if(typeof name!=='string'||!Object.hasOwn(presets,name)||!Number.isFinite(surge))throw Error()
   return {name,watts,hours,duty,start,surge}
  })
  forecast(next)
  p=next;base=null;render()
  $('codeStatus').textContent='Plan restored. Check the inputs before use.'
 }catch{$('codeStatus').textContent='Invalid plan code. Your current plan is unchanged.'}
}
render()
