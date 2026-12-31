'use strict'
;(()=>{
 const now=()=>Date.now()
 const limit=900000
 let sample
 function updateReading(){
  const value=$('valueNow'),share=$('publishReading')
  let available=false
  if(typeof sample==='string')value.textContent=sample
  else if(!sample)value.textContent='No measurement.'
  else{
   const age=now()-sample.at
   available=age>=0&&age<limit
   value.textContent=available?sample.text+' · '+sample.source+' · '+Math.floor(age/60000)+' min ago':'Stale or clock changed. Record again.'
  }
  share.disabled=!available
  if(!available)share.checked=false
  $('guestReading').textContent='Guest preview · '+(available&&share.checked?value.textContent:'No reading shared')
 }
 function clear(message){sample=message;$('publishReading').checked=false;updateReading()}
 for(const id of ['sensorSource','metric','reading'])$(id).oninput=()=>clear('Not recorded.')
 $('publishReading').onchange=updateReading
 $('lostSensor').onclick=()=>{$('reading').value='';clear('Disconnected. Reading unknown.')}
 $('recordReading').onclick=()=>{
  const i=$('metric').selectedIndex,v=$('reading').valueAsNumber
  const [min,max]=[[-100,100],[-148,212],[0,100]][i]
  if(!Number.isFinite(v)||v<min||v>max)return clear('Outside supported range or missing. Check units.')
  const [name,unit]=$('metric').value.split(' · ')
  clear({text:name+' '+v+' '+unit,at:now(),source:$('sensorSource').value})
 }
 updateReading()
 const reports=[
  ['Current connections','connections'],['Peak connections','peak'],['Uptime (hours)','uptimeHours'],
  ['Storage free (MiB)','freeMiB'],['Restarts','restarts'],['Energy (Wh)','energyWh'],
  ['Radio','radio',['Unknown','Available','Disconnected','Unavailable']],
  ['Last update','update',['Unknown','Succeeded','Failed','Rolled back']]
 ]
 let edited
 const fields=reports.map(([label,key,options])=>{
  const l=document.createElement('label');l.textContent=label
  const i=document.createElement(options?'select':'input')
  if(options)for(const v of options)i.add(new Option(v,v))
  else Object.assign(i,{type:'number',min:0,max:1e9,step:['energyWh','uptimeHours'].includes(key)?'any':1})
  i.oninput=()=>{edited=now();invalidate('Review the revised values.')}
  l.append(i);$('metrics').append(l);return i
 })
 function invalidate(msg){$('receipt').textContent=msg;$('saveStats').disabled=true}
 function clearStats(msg){
  fields.forEach(e=>{if(e.tagName==='SELECT')e.selectedIndex=0;else e.value=''})
  edited=undefined;invalidate(msg)
 }
 function expiry(){
  if(edited!==undefined&&(now()<edited||now()-edited>=limit)){clearStats('Snapshot expired.');return true}
  return false
 }
 $('clearStats').onclick=()=>clearStats('Cleared.')
 $('previewStats').onclick=()=>{
  if(expiry())return
  const snapshot={source:'manual'}
  fields.forEach((e,i)=>{if(e.value&&e.value!=='Unknown')snapshot[reports[i][1]]=e.tagName==='SELECT'?e.value:e.valueAsNumber})
  if(fields.some(e=>!e.validity.valid)||snapshot.connections>snapshot.peak||Object.keys(snapshot).length<2)return invalidate('Check totals. Peak cannot be below current.')
  $('receipt').textContent=JSON.stringify(snapshot,null,2)
  $('saveStats').disabled=false
 }
 $('saveStats').onclick=()=>{
  if(expiry()||$('saveStats').disabled)return
  const a=document.createElement('a');a.download='Life-Raft-equipment.json'
  a.href=URL.createObjectURL(new Blob([$('receipt').textContent],{type:'application/json'}))
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
 }
 setInterval(()=>{updateReading();expiry()},15000)
 document.addEventListener('visibilitychange',()=>{updateReading();expiry()})
 const profiles=[
  ['Favor a small guide pack. Use a separate radio if carried. Leave guest access off until needed.',[['Phone',1],['Lighting',2]]],
  ['Keep route maps locally. Budget for a listening radio. Check guest access while parked.',[['Radio receive',4],['Phone',2]]],
  ['Keep the household library offline. Budget for the hub and lighting. Review guest sharing before enabling.',[['Life Raft',24],['Lighting',5],['Radio standby',12]]],
  ['Plan extra storage for a shared library. Check radio coverage and review public access separately.',[['Life Raft',24],['Laptop',4],['Radio receive',8],['Lighting',8]]]
 ]
 const chosen=()=>profiles[$('profile').selectedIndex]
 const additions=()=>chosen()[1].map(([name,hours])=>({name,hours,duty:100,watts:presets[name][0],start:p.start,surge:0}))
 let undo
 function preview(){
  const a=additions()
  $('profilePreview').textContent=chosen()[0]+' '+a.map(l=>l.name+' '+l.watts+' W × '+l.hours+' h').join(' + ')+' = '+energy(a.reduce((sum,l)=>sum+l.watts*l.hours,0))+'/day before losses.'
  $('undoProfile').disabled=!undo||undo.plan!==p||undo.added.some(l=>!p.loads.includes(l))
  $('applyProfile').disabled=!$('undoProfile').disabled
 }
 $('profile').onchange=preview
 $('applyProfile').onclick=()=>{
  const added=additions()
  try{
   if(p.loads.length+added.length>100)throw Error()
   forecast({...p,loads:[...p.loads,...added]})
  }catch{$('profileStatus').textContent='Check the plan and load count first.';return}
  undo={plan:p,added,copy:JSON.stringify(added)}
  p.loads.push(...added);render();preview()
  $('profileStatus').textContent=$('profile').value+' examples added. Undo before trying a different preset.'
 }
 $('undoProfile').onclick=()=>{
  if(!undo||undo.plan!==p)return
  if(JSON.stringify(undo.added)!==undo.copy&&!confirm('Remove the edited example loads?'))return
  p.loads=p.loads.filter(l=>!undo.added.includes(l));undo=null;render();preview()
  $('profileStatus').textContent='Example loads removed. Other edits kept.'
 }
 new MutationObserver(()=>{preview();if($('undoProfile').disabled&&undo){undo=null;$('profileStatus').textContent='Load list changed. Undo unavailable.'}}).observe($('loads'),{childList:true})
 preview()
 let minute,received,ack,online
 const history=text=>{
  const li=document.createElement('li');li.textContent='Test +'+minute+' min · '+text
  $('alertLog').prepend(li)
  if($('alertLog').children.length>10)$('alertLog').lastChild.remove()
 }
 function weather(){
  const active=received&&minute<60
  $('weatherState').textContent='TEST · '+(online?'Simulated feed':'Reception lost. New alerts unknown.')+' · '+(received?'Harbor Practice Station · TEST-01 · East district · Wind exercise · '+(active?'Expires at 1 pm':'Expired at 1 pm')+(ack?' · Acknowledged':''):'No sample received.')+' · '+minute+' min elapsed.'
  $('ack').disabled=!active||ack
 }
 $('resetWeather').onclick=()=>{minute=0;received=ack=false;online=true;$('alertLog').replaceChildren();weather()}
 $('receive').onclick=()=>{
  online=true
  if(!received){history(minute>=60?'Expired sample ignored':'Received TEST-01');received=true}
  weather()
 }
 $('advance').onclick=()=>{minute+=30;if(minute===60&&received)history('TEST-01 expired');weather()}
 $('lost').onclick=()=>{if(online)history('Reception lost');online=false;weather()}
 $('ack').onclick=()=>{ack=true;history('Acknowledged TEST-01');weather()}
 $('resetWeather').click()
})()
