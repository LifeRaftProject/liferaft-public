// Generated from the shared forecast, catalog and energy panel.
(()=>{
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

const presets={'Refrigerator': [120,24,35],'Starlink':[50,4,100],'Life Raft':[6,24,100],'Phone':[15,2,100],'Laptop':[55,3,100],'CPAP':[40,8,100],'Fan':[35,10,100],'Radio':[5,24,100],'Lighting':[12,6,100],'Server':[110,24,100],'Custom':[10,1,100]}
Object.assign(presets,{'Radio standby':[1,22,100],'Radio receive':[4,1.75,100],'Radio transmit':[12,.25,100]})
// One instance per view. Never read device data or write to the network or browser storage.
const cssUrl=new URL('energy.css',document.currentScript.src).href
class EnergyPanel extends HTMLElement {
 connectedCallback(){
  if(this.shadowRoot)return
  const root=this.attachShadow({mode:'open'})
  const es=(this.lang||document.documentElement.lang).startsWith('es')
  const t=(a,b)=>es?b:a
  function node(parent,tag,text,attrs={}){
   const e=document.createElement(tag)
   if(text!=null)e.textContent=text
   Object.assign(e,attrs);parent.append(e);return e
  }
  node(root,'link',null,{rel:'stylesheet',href:cssUrl})
  const box=node(root,'details',null,{open:this.hasAttribute('expanded')})
  node(box,'summary',t('Plan battery use and charging','Planificar consumo y recarga'))
  node(box,'p',t('Manual estimate · No live readings or changes to devices. Replace example values with your own.','Estimación manual · Sin lecturas en vivo ni cambios en equipos. Sustituye los valores de ejemplo.'))
  const output=node(box,'section');output.setAttribute('aria-live','polite')
  const actions=node(box,'div',null,{className:'actions'})
  const settings=node(box,'div')
  const table=node(box,'details')
  node(table,'summary',t('Hourly energy balance','Balance por hora'))
  const rows=node(table,'div')
  const storage=node(box,'details')
  node(storage,'summary',t('Save or restore a plan','Guardar o restaurar un plan'))
  node(storage,'p',t('Copy the code into your notes before leaving. Paste it back to restore this plan. Nothing is saved automatically.','Copia el código en tus notas antes de salir. Pégalo aquí para restaurar el plan. No se guarda nada automáticamente.'))
  const code=node(node(storage,'label',t('Plan code','Código del plan')),'textarea',null,{rows:4,maxLength:16000,autocomplete:'off',spellcheck:false})
  const status=node(storage,'p');status.setAttribute('role','status')
  const buttons=node(storage,'div',null,{className:'actions'})
  const deviceNames=Object.keys(presets)
  const spanish=['Refrigerador','Starlink','Life Raft','Teléfono','Portátil','CPAP','Ventilador','Radio','Iluminación','Servidor','Personalizado','Radio en espera','Radio en recepción','Radio en transmisión']
  const device=name=>es?spanish[deviceNames.indexOf(name)]:name
  const fresh=()=>({wh:2048,soc:100,usable:90,efficiency:100,reserve:0,idle:0,start:18,days:1,panels:0,panelWatts:200,sun:5,yield:75,charging:0,chargeStart:0,chargeHours:24,cap:800,limit:0,peak:0,loads:[{name:'Server',watts:110,hours:24,duty:100,start:0,surge:0}]})
  let plan=fresh(),baseline
  this.restorePreview=state=>{
   if(state){plan=structuredClone(state.plan);baseline=state.baseline;render()}
  }
  const wh=n=>n.toLocaleString(es?'es-ES':'en-US',{maximumFractionDigits:1})+' Wh'
  const elapsed=n=>Math.floor(n)+' h '+Math.floor(n*60%60)+' min'
  function button(parent,label,run){return node(parent,'button',label,{type:'button',onclick:run})}
  function validate(p){
   if(!Array.isArray(p.loads)||p.loads.length>100)throw Error()
   for(const key of Object.keys(fresh()))if(key!=='loads'&&!Number.isFinite(p[key]))throw Error()
   for(const l of p.loads)if(!deviceNames.includes(l.name)||!Number.isFinite(l.surge))throw Error()
   return forecast(p)
  }
  button(buttons,t('Create code','Crear código'),()=>{
   try{validate(plan);code.value=JSON.stringify({version:1,plan});code.select();status.textContent=t('Copy the selected text.','Copia el texto seleccionado.')}
   catch{code.value='';status.textContent=t('Check inputs before saving.','Revisa los datos antes de guardar.')}
  })
  button(buttons,t('Restore code','Restaurar código'),()=>{
   try{
    const saved=JSON.parse(code.value)
    if(saved.version!==1)throw Error()
    validate(saved.plan)
    const clean=fresh()
    for(const k in clean)clean[k]=saved.plan[k]
    clean.loads=clean.loads.map(({name,watts,hours,duty,start,surge})=>({name,watts,hours,duty,start,surge}))
    plan=clean;baseline=null;render();status.textContent=t('Plan restored.','Plan restaurado.')
   }catch{status.textContent=t('Invalid code. Current plan unchanged.','Código no válido. El plan no cambió.')}
  })
  button(actions,t('Compare this plan','Comparar este plan'),()=>{try{baseline=validate(plan)}catch{}update()})
  button(actions,t('Reset example','Restablecer ejemplo'),()=>{plan=fresh();baseline=null;code.value='';status.textContent='';render()})
  function group(title){
   const set=node(settings,'fieldset');node(set,'legend',title)
   return node(set,'div',null,{className:'grid'})
  }
  function inputs(parent,model,spec){
   for(const [key,en,spanish,max,min=0,step='any'] of spec){
    const input=node(node(parent,'label',t(en,spanish)),'input',null,{type:'number',min,max,step,required:true,value:model[key],autocomplete:'off'})
    input.oninput=()=>{model[key]=input.validity.valid?input.valueAsNumber:NaN;update()}
   }
  }
  function render(){
   settings.replaceChildren()
   const battery=group(t('Battery','Batería'))
   const duration=node(node(battery,'label',t('Duration','Duración')),'select')
   for(const n of [1,3,7])duration.add(new Option(n*24+' h',n,false,n===plan.days))
   duration.onchange=()=>{plan.days=Number(duration.value);update()}
   inputs(battery,plan,[
    ['wh','Capacity (Wh)','Capacidad (Wh)',1e7,1],['soc','Initial charge (%)','Carga inicial (%)',100],['usable','Usable (%)','Utilizable (%)',100,1],
    ['reserve','Reserve (%)','Reserva (%)',100],['efficiency','Efficiency (%)','Eficiencia (%)',100,1],['idle','Idle draw (W)','En reposo (W)',1e5],
    ['start','Start hour (0–23)','Hora inicial (0–23)',23,0,1],['limit','Continuous limit (W)','Límite continuo (W)',1e7],['peak','Startup limit (W)','Límite de arranque (W)',1e7]])
   inputs(group(t('Solar and other charging','Energía solar y otras fuentes')),plan,[
    ['panels','Panel count','Paneles',999,0,1],['panelWatts','Watts per panel','Vatios por panel',5000],['sun','Peak sun hours','Horas de sol pico',12],
    ['yield','Solar yield (%)','Rendimiento solar (%)',100],['charging','Other input (W)','Otra entrada (W)',1e6],['chargeStart','Charging start (0–23)','Inicio de carga (0–23)',23,0,1],
    ['chargeHours','Charging hours/day','Horas de carga al día',24],['cap','Input limit (W)','Límite de entrada (W)',1e6]])
   node(settings,'p',t('Sun hours center on noon. Include shade and losses in yield. Duty reduces daily demand, not peak watts. Enter total startup watts. Zero means unknown for startup and output limits.','Las horas de sol se centran al mediodía. Incluye sombra y pérdidas en el rendimiento. El ciclo reduce el consumo diario, no el pico. Usa la potencia total de arranque. Cero indica arranque o límites de salida desconocidos.'))
   plan.loads.forEach((load,i)=>{
    const grid=group(device(load.name)+' · '+(i+1))
    inputs(grid,load,[['watts','Watts','Vatios',1e6],['hours','Hours/day','Horas al día',24],['duty','Duty (%)','Ciclo (%)',100],['start','Start (0–23)','Inicio (0–23)',23,0,1],['surge','Startup (W)','Arranque (W)',1e7]])
    button(grid,t('Remove','Quitar')+' '+(i+1),()=>{plan.loads.splice(i,1);render()})
   })
   const add=group(t('Add a load','Añadir consumo'))
   const pick=node(node(add,'label',t('Equipment','Equipo')),'select')
   for(const k of deviceNames)pick.add(new Option(device(k),k))
   button(add,t('Add device','Añadir equipo'),()=>{
    const name=pick.value,[watts,hours,duty]=presets[name]
    plan.loads.push({name,watts,hours,duty,start:0,surge:0});render()
   }).disabled=plan.loads.length>=100
   update()
  }
  function update(){
   output.replaceChildren();rows.replaceChildren()
   let r
   try{r=validate(plan)}catch{
    node(output,'strong',t('Check the ranges and startup watts. Startup must cover running watts or be zero.','Revisa los límites y la potencia de arranque. Debe cubrir la de uso o ser cero.'));return
   }
   const runtime=v=>v.initial<v.reserve?t('Below reserve','Por debajo de la reserva'):v.breach===null?t('Covered for ','Cubierto por ')+v.rows.length+' h':elapsed(v.breach)+t(' to reserve',' hasta la reserva')
   root.host.onEstimate?.({plan:structuredClone(plan),baseline})
   node(output,'strong',runtime(r))
   const summary=v=>[t('Start ','Inicio ')+wh(v.initial),t('End ','Fin ')+wh(v.energy),t('Demand ','Demanda ')+wh(v.consumption),t('Input ','Entrada ')+wh(v.incoming),t('Unmet ','Déficit ')+wh(v.unmet)].join(' · ')
   node(output,'p',summary(r))
   const svg=(parent,tag,attrs)=>{
    const el=document.createElementNS('http://www.w3.org/2000/svg',tag)
    for(const [key,value] of Object.entries(attrs))el.setAttribute(key,value)
    parent.append(el);return el
   }
   const graph=svg(output,'svg',{viewBox:'0 0 300 108',role:'img','aria-label':t('Hourly battery percentage','Porcentaje de batería por hora')})
   const y=(value,ref)=>104-100*value/ref.capacity
   const line=(value,color,dash)=>svg(graph,'polyline',{points:[value.initial,...value.rows.map(h=>h.energy)].map((v,i)=>(2+i*296/value.rows.length)+','+y(v,value)).join(' '),stroke:color,'stroke-dasharray':dash,fill:'none','stroke-width':2.5})
   const comparable=baseline&&baseline.rows.length===r.rows.length
   if(comparable)line(baseline,'#fff7e6','2 4')
   line(r,'#85edc9','none')
   svg(graph,'path',{d:'M2 '+y(r.reserve,r)+'H298',stroke:'#ff9d63','stroke-dasharray':'7 4','stroke-width':2})
   node(output,'small',t('Charge % · ','Carga % · ')+r.rows.length+' h'+t(' · dashed reserve',' · reserva en guiones')+(comparable?t(' · dotted original',' · original en puntos'):''))
   if(r.initial<r.capacity)node(output,'p',r.full===null?t('No full charge in this window.','No se completa la carga en este período.'):t('Full after ','Carga completa en ')+elapsed(r.full))
   if(baseline){
    node(output,'b',t('Original plan · ','Plan original · ')+runtime(baseline))
    node(output,'p',summary(baseline))
    if(baseline.rows.length!==r.rows.length)node(output,'p',t('Different durations. Match them before comparing totals.','Duraciones diferentes. Igúalalas para comparar los totales.'))
   }
   node(output,'p',t('Running ','En uso ')+r.running+' W · '+t('Startup ','Arranque ')+r.startup+' W'+(r.unknown?t(' (incomplete)',' (incompleto)'):''))
   if((plan.limit&&r.running>plan.limit)||(plan.peak&&r.startup>plan.peak))node(output,'b',t('Output limit exceeded.','Se supera el límite de salida.'))
   node(output,'small',t('Electrical compatibility unverified.','Compatibilidad eléctrica sin verificar.'))
   const grid=node(rows,'table')
   const headings=node(grid,'tr')
   for(const title of ['h',t('Input','Entrada'),t('Loads','Cargas'),t('Left','Saldo'),t('Unmet','Déficit')])node(headings,'th',title)
   r.rows.forEach((row,i)=>{
    const tr=node(grid,'tr')
    node(tr,'th',String(i+1))
    for(const v of [row.supplied,row.draw,row.energy,row.loss])node(tr,'td',wh(v))
   })
  }
  render()
 }
}
customElements.define('lr-energy',EnergyPanel)

})()