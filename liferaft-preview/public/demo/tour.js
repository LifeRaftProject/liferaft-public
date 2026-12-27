'use strict'
;(()=>{
 const scenes=[
 ['Normal operation','Share the next meeting time.'],
 ['Hurricane preparation','Share a fictional storm check-in location.'],
 ['Power outage','Announce the available charging point.'],
 ['Internet outage','Tell guests where to find offline guides.'],
 ['Community shelter','Announce a sample supply pickup.'],
 ['Camping','Share the next trail meetup.'],
 ['Evacuation','Share a fictional assembly point.'],
 ['Radio only','Explain where to ask for a radio operator.'],
 ['First-time setup','Publish a welcome message.']]
 const settings=['Apartment building','Cul-de-sac','Community center','Campsite']
 const pick=(id,options)=>{const s=find(id);for(const title of options)s.add(new Option(title));return s}
 const scene=pick('#scene',scenes.map(r=>r[0])),place=pick('#place',settings)
 const tours={},status=find('#prompt')
 const product=()=>route()[0]
 function paint(){
  const t=tours[product()]
  status.hidden=!t
  if(!t)return
  find('#instruction').textContent=t.title+' · '+(t.pos+1)+'/'+t.steps.length+' · '+t.steps[t.pos]
  find('#nextStep').textContent=t.pos===t.steps.length-1?'Finish':'Next'
  find('#prevStep').disabled=!t.pos
 }
 function start(saved){
  const mini=product()==='mini',p=product()
  const i=saved?saved.i:scene.selectedIndex,locationName=saved?saved.place:place.value
  const setup=i===8
  if(!confirm('Restart '+(mini?'Mini':'Full hub')+' with sample data? This clears changes to this product only.'))return
  const label=locationName+' · '+scenes[i][0]
  if(mini){window.miniMemory.clear();window.miniSetting=locationName}
  else drawHub=createHub({name:locationName,notice:'Practice only · '+scenes[i][1],stock:[18,24,14,32,45,8,12,16,0][i]})
  const steps=mini?[
   setup?'Finish Quick setup with fictional details. Open Admin.':'Open Admin → Notices. Mini has no Pi outage mode or radio.',
   scenes[i][1]+' Publish it in Notices.',
   'Switch to Guest and read the notice.',
   'Use the safety check-in with a made-up name.',
   'Open Admin → Messages to review the check-in.'
  ]:[
   setup?'Pi installation is outside this demo. Name the sample hub in Dashboard.':([1,2,3,6].includes(i)?'Choose Outage on the Admin dashboard.':'Review the operating mode on the dashboard.'),
   'Open Announcements. '+scenes[i][1]+' Select Publish.',
   'Switch to Guest and read the announcement.',
   'Return to Admin → Supplies. Adjust people, water and meals.',
   'Open Radio. Simulate a radio and check messaging.',
   'Queue a sample, simulate sent, then simulate acknowledgement.'
  ]
  tours[p]={title:label,i,place:locationName,steps,pos:0}
  find('#options').open=false
  const target='#'+p+'/'+(mini&&setup?'setup':'admin')
  if(location.hash===target)show()
  else location.hash=target
  paint()
 }
 find('#startTour').onclick=()=>start()
 find('#restartTour').onclick=()=>start(tours[product()])
 find('#prevStep').onclick=()=>{tours[product()].pos--;paint()}
 find('#skipTour').onclick=()=>{delete tours[product()];paint()}
 find('#nextStep').onclick=()=>{const t=tours[product()];if(++t.pos>=t.steps.length)delete tours[product()];paint()}
 find('#size').onchange=e=>find('#sim').dataset.size=e.target.value
 window.addEventListener('hashchange',()=>{find('#options').open=false;paint()})
 paint()
})()
