'use strict'
;(()=>{
 const box=document.createElement('details')
 box.className='card'
 box.innerHTML='<summary>Compare conservation modes</summary><p>Choose only nonessential items that can wait. Conservation skips deferrable items. Essentials skips all optional items. Overnight pauses optional items between 10 pm and 6 am. This exercise changes no equipment. Recheck your selections after loading a plan.</p><div id="priority" class="grid"></div><div id="modes"></div>'
 $('loads').after(box)
 const choices=new WeakMap()
 const allowed=['Fan','Lighting','Laptop','Server']
 function display(){
  const host=$('modes')
  host.replaceChildren()
  try{
   const loads=p.loads.map((l,i)=>{
    const option=choices.get(l)
    const optional=allowed.includes(l.name)&&['Optional','Deferrable'].includes(option)
    return {...l,name:(i+1)+' · '+l.name,optional,critical:!optional,communications:!optional,defer:option==='Deferrable'}
   })
   for(const row of compare({...p,loads})){
    const el=document.createElement('p')
    const title=document.createElement('strong')
    title.textContent=row.mode[0].toUpperCase()+row.mode.slice(1)
    const time=row.hoursToReserve===null?'covered for '+24*p.days+' h':duration(row.hoursToReserve)+' to reserve'
    el.append(title,' · '+energy(row.estimatedWh)+' demand · '+energy(row.estimatedSavingWh)+' saved · '+time+' · '+energy(row.unmetWh)+' unmet')
    if(row.pauses.length)el.append(document.createElement('br'),'Paused in this example — '+row.pauses.map(a=>a.name).join(', '))
    host.append(el)
   }
  }catch{host.textContent='Add a load and correct any invalid power values.'}
 }
 function refresh(){
  const root=$('priority');root.replaceChildren()
  p.loads.forEach((l,i)=>{
   const label=document.createElement('label')
   label.textContent=(i+1)+' · '+l.name
   if(allowed.includes(l.name)){
    const select=document.createElement('select')
    for(const s of ['Keep','Optional','Deferrable'])select.add(new Option(s,s))
    select.value=choices.get(l)||'Keep'
    select.onchange=()=>{choices.set(l,select.value);display()}
    label.append(select)
   }else label.append(' · Always included')
   root.append(label)
  })
  display()
 }
 new MutationObserver(refresh).observe($('loads'),{childList:true})
 new MutationObserver(display).observe($('result'),{childList:true})
 refresh()
})()
