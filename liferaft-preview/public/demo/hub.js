'use strict'
function createHub(seed={}){
 const state={name:'Harbor Point',notice:'Water pickup at 4 PM in the school courtyard.',map:true,document:true,mode:'Normal',radio:'Disconnected',log:[],stock:18,...seed}
 const lists={guest:{lang:'en',done:new Set()},admin:{lang:'en',done:new Set()}}
 const board={mode:'Moderated',posts:[{name:'River',message:'The hall has charging outlets.',visible:true}]}
 let refreshAdminBoard=null
 const worksheet=document.createElement('lr-field')
 const household={people:3,meals:27}
 const radios={Meshtastic:{stage:'Disconnected',published:false},MeshCore:{stage:'Disconnected',published:false}}
 let active='Meshtastic',backup=null,pairing='Off'
 const station=()=>radios[active]
 const waterDays=()=>state.stock/(4*household.people)
 const foodDays=()=>household.meals/(3*household.people)
 function changeRadio(stage){
  station().stage=stage
  if(['Disconnected','Detected'].includes(stage))station().published=false
  if(stage==='Disconnected'){
   const other=Object.keys(radios).find(k=>radios[k].stage!=='Disconnected')
   if(other){active=other;stage=station().stage}
  }
  state.radio=stage==='Disconnected'?'Disconnected':active+' · '+stage
 }
 const resources=[
 ['Local directory','Community hall · Oak Street. The library is across the pedestrian bridge.'],
 ['Meeting checklist','Choose a meeting place. Write down who will collect supplies. Agree on the next check-in time.'],
 ['Power outage','Use the community notice board for pickup hours. Bring a flashlight and your own water bottle.']
 ]
 const book=[
  ['The old ferry','Before the bridge opened, the first ferry crossed Harbor Point at sunrise. A bell on the library steps marked its arrival.'],
  ['The reading room','When the ferry retired, neighbors carried its benches into the library. Today they face the windows overlooking the water.']
 ]
 state.book=true
 state.media=true
 const plans={guest:null,admin:null}
 let piLanguage='en'
 function display(root,role,requested,mirror=false){
 const admin=role==='admin'
 root.innerHTML='<small id="mode"></small><h1 id="name"></h1><div id="tabs" class="row"></div><section id="body"></section>'
 const prefix=mirror?'compare-':''
 if(mirror)for(const item of root.querySelectorAll('[id]'))item.id=prefix+item.id
 const q=id=>root.querySelector('#'+prefix+id), body=q('body')
 function heading(){q('name').textContent=state.name;q('mode').textContent=(admin?'OWNER DASHBOARD':'GUEST LIBRARY')+'  /  '+state.mode.toUpperCase()}
 heading()
 const pages=admin?['Dashboard','Announcements','Board','Library','Checklists','Supplies','Readiness','Incident log','Radio','Recovery']:['Home','Library','Checklists',...(board.mode==='Off'?[]:['Board']),...(state.map?['Map']:[]),'Radio']
 pages.splice(2,0,'Power planner')
 pages.splice(1,0,admin?'Pi supplies':'Pi home')
 if(admin)pages.splice(1,0,'Pi dashboard')
 if(!admin&&!Object.values(radios).some(r=>r.published))pages.splice(pages.indexOf('Radio'),1)
 function bindPlan(view){
  if(!view)return
  view.restorePreview(plans[role])
  view.onEstimate=estimate=>{plans[role]=estimate}
 }
 function render(tab,topic){
 if(!mirror)refreshAdminBoard=admin&&tab==='Board'?()=>{
  if(body.isConnected&&root.contains(body))render('Board')
 }:null
 if(!admin&&!mirror){
  const suffix=['Map','Directory','Book'].includes(tab)?'/'+tab.toLowerCase():''
  history.replaceState(null,'','#hub/guest'+suffix)
 }
 root.scrollTop=0
 body.replaceChildren()
 for(const b of q('tabs').children)b.setAttribute('aria-pressed',String(b.textContent===tab))
 function card(title,copy,kind=''){
  const el=document.createElement('div');el.className='card '+kind
  const h=document.createElement('h2');h.textContent=title;el.append(h)
  if(copy){const p=document.createElement('p');p.textContent=copy;el.append(p)}
  body.append(el);return el
 }
 function button(el,text,run){
  const b=document.createElement('button');b.textContent=text;b.onclick=run;el.append(b);return b
 }
 function input(el,text,value,kind='text'){
  const l=document.createElement('label');l.textContent=text;const i=document.createElement('input');i.type=kind;i.value=value;i.maxLength=200;i.autocomplete='off';l.append(i);el.append(l);return i
 }
 function toggle(el,label,key){const i=input(el,label,'','checkbox');i.checked=state[key];i.onchange=()=>{state[key]=i.checked;demoNote('Guest access updated.')}}
 if(tab==='Pi home'||tab==='Pi supplies'||tab==='Pi tools'||tab==='Pi dashboard'){
  const es=!admin&&piLanguage==='es'
  const page=tab==='Pi dashboard'?'now':admin?'supplies':tab==='Pi home'?'home':'tools'
  const intro=document.createElement('p')
  intro.textContent=admin?'Pi owner template · Power planner preview. Use Supplies to edit the sample inventory.':
    es?'Plantilla de Pi · Datos de ejemplo. Las herramientas se limitan a energía.':'Pi guest template · Sample data. Only the energy tools are enabled.'
  body.append(intro)
  const frame=document.createElement('iframe')
  frame.className='pi-screen'
  frame.title=admin?'Pi owner view':es?'Vista de visitante':'Pi guest view'
  frame.onload=()=>{
   const doc=frame.contentDocument
   if(!doc?.getElementById('main'))return
   const remove=sel=>doc.querySelectorAll(sel).forEach(n=>n.remove())
   remove('.foot,.return,.quick-topics,.only-paper,button[data-print],#looks-button,#looks')
   if(!state.map)remove('[data-destination="#map"]')
   if(!state.book)remove('[data-destination$="/books"]')
   if(state.mode==='Power saver'||!state.media)remove('[data-destination$="/media"]')
   bindPlan(doc.querySelector('lr-energy'))
   if(page==='now'){
    const main=doc.querySelector('main'),vitals=main.querySelector('.harbor-vitals')
    main.replaceChildren(main.querySelector('.desk-link'),main.querySelector('.mode-line'),vitals,main.querySelector('.state'))
    remove('form,header,.owner-rail,.owner-tabs,footer')
    main.querySelector('.mode-line b').textContent=state.mode
    main.querySelector('.state p b').textContent=state.name
    const tiles=vitals.querySelectorAll('.vital-val')
    tiles[0].textContent='All clear'
    tiles[1].textContent=state.stock+' L · '+waterDays().toFixed(1)+' days'
    tiles[2].textContent=state.radio==='Disconnected'?'Offline':state.radio.split(' · ')[0]
    tiles[2].nextElementSibling.textContent=state.radio.split(' · ')[1]||'No radio connected'
    tiles[3].textContent=[state.map,state.media,state.document,state.book].filter(Boolean).length+' shared'
   }else if(page==='home'){
    const notice=doc.querySelector('section.notice')
    if(state.notice){
     notice.querySelector('p').textContent=state.notice
     doc.querySelector('#main h1').after(notice)
    }
    const search=doc.querySelector('form.find')
    search.inert=false
    search.onsubmit=event=>{
     event.preventDefault()
     const value=doc.getElementById('q').value
     lists.guest.lang=piLanguage;render('Home',value)
    }
   }else if(page==='tools'){
    remove('.steps:not(#battery)')
    const form=doc.querySelector('#battery form')
    form.inert=false
    const answer=doc.createElement('p')
    answer.setAttribute('role','status');form.after(answer)
    form.onsubmit=event=>{
     event.preventDefault()
     const read=key=>Number(form.elements[key].value.trim().replace(',','.'))
     const wh=read('wh'),w=read('w'),hours=wh*.8/w
     answer.textContent=wh>0&&w>0&&Number.isFinite(hours)?hours.toLocaleString(piLanguage,{maximumFractionDigits:1})+' h · 80%':es?'Revisa los valores.':'Check the inputs.'
    }
   }else{
    const panel=doc.querySelector('lr-energy')
    const main=doc.querySelector('main')
    const stock=doc.createElement('p')
    stock.textContent=state.stock+' L · '+waterDays().toFixed(1)+' days for '+household.people+' '+(household.people===1?'person':'people')
    const food=doc.createElement('p')
    food.textContent=household.meals+' meals · '+foodDays().toFixed(1)+' days'
    const edit=doc.createElement('button')
    edit.textContent='Edit inventory'
    edit.onclick=()=>render('Supplies')
    main.replaceChildren(main.querySelector('h1'),stock,food,edit,panel,doc.querySelector('lr-field')||'')
    remove('header,.owner-rail,.owner-tabs,footer')
   }
   doc.querySelectorAll('[data-destination]').forEach(a=>{
    const dest=a.dataset.destination.split('/').pop().replace(/^#/,'')
    const target={map:'Map',library:'Library',guides:'Checklists',checklists:'Checklists',media:'Library',books:'Book',tools:'Pi tools',supplies:'Pi supplies',incident:'Incident log',mode:'Dashboard',messages:'Radio',share:'Library',condition:'Dashboard'}[dest]
    a.onclick=event=>{
     event.preventDefault()
     if(dest==='language'){piLanguage=es?'en':'es';render(tab);return}
     if(target==='Checklists')lists.guest.lang=piLanguage
     render(target||(admin?'Supplies':'Pi home'))
    }
   })
  }
  frame.src='pi/'+page+'-'+(es?'es':'en')+'.html?v=practice4'
  body.append(frame)
 }else if(tab==='Home'){
  if(state.notice)card('Community notice',state.notice,'alert')
  if(state.mode==='Outage')button(card('Power outage',resources[2][1]),'Open outage checklist',()=>render('Checklists','check-power'))
  const search=card('Find a guide')
  const query=input(search,'Search offline','', 'search')
  const options=document.createElement('div');options.className='row';search.append(options)
  const grid=document.createElement('div');grid.className='grid';body.append(grid)
  const tile=(title,summary,label,route)=>{
   const el=card(title,summary)
   button(el,label,()=>render(route))
   grid.append(el)
  }
  tile('Checklists','Work through a situation one step at a time.','Choose a checklist','Checklists')
  tile('Library','Browse the offline collection.'+(state.document?' Download a local directory.':''),'Browse the library','Library')
  if(state.map)tile('Neighborhood map','Find meeting points on a fictional local map.','Open map','Map')
  if(board.mode!=='Off')tile('Community board','Read updates from nearby guests.','Read posts','Board')
  function results(){
   options.replaceChildren()
   const term=query.value.toLocaleLowerCase().trim()
   grid.hidden=!!term
   if(!term)return
   for(const g of checklistData[lists.guest.lang])if([g.title,g.summary,...g.keywords].join(' ').toLowerCase().includes(term))button(options,g.title,()=>render('Checklists',g.id))
   if(resources.some(([name,desc],index)=>(index||state.document)&&(name+' '+desc).toLowerCase().includes(term)))button(options,'Search library',()=>render('Library',term))
   if(!options.childNodes.length)options.textContent='No matching resources.'
  }
  query.oninput=results
  if(topic){query.value=topic;results();query.focus()}
 }else if(tab==='Checklists'){
  const session=lists[role],es=session.lang==='es',all=checklistData[session.lang]
  const g=all.find(item=>item.id===topic)
  const el=card(g?g.title:es?'Listas de emergencia':'Emergency checklists',g?g.summary:'Sample content from Mini · Progress stays in this role until reset.')
  const actions=document.createElement('div');actions.className='row';el.append(actions)
  button(actions,es?'English':'Español',()=>{session.lang=es?'en':'es';render(tab,topic)})
  if(!g){
   for(const item of all)button(actions,item.title,()=>render(tab,item.id))
   return
  }
  button(actions,es?'Todas las listas':'All checklists',()=>render(tab))
  let group=el
  for(const block of g.blocks){
   if(block.type==='heading'){group=card(block.text);continue}
   for(const item of block.items){
    const key=g.id+'/'+item.id
    const tick=input(group,item.text,'','checkbox')
    tick.checked=session.done.has(key)
    tick.onchange=()=>tick.checked?session.done.add(key):session.done.delete(key)
   }
  }
  card(es?'Fuentes':'Sources',g.sources.map(s=>s.name+' ('+s.date+')').join(' · '))
 }else if(tab==='Board'){
  if(admin){
   const el=card('Board settings','Pending and reported posts stay here until reviewed.')
   for(const mode of ['Moderated','Open','Read only','Off'])button(el,mode,()=>{board.mode=mode;render(tab)}).setAttribute('aria-pressed',String(board.mode===mode))
  }else if(['Moderated','Open'].includes(board.mode)){
   const el=card('Post an update',board.mode==='Moderated'?'An administrator reviews new posts.':'Posts appear immediately.')
   const alias=input(el,'Fictional nickname',''),message=input(el,'Board message','')
   button(el,'Post message',()=>{
    if(!alias.value.trim()||!message.value.trim())return demoNote('Add a fictional name and a message.')
    board.posts.unshift({name:alias.value.trim(),message:message.value.trim(),visible:board.mode==='Open'})
    render(tab);if(mirror)refreshAdminBoard?.()
    demoNote(board.mode==='Open'?'Posted.':'Submitted for review.')
   })
  }else card('Read only','Posting is paused.')
  for(const post of board.posts){
   if(!admin&&!post.visible)continue
   const el=card(post.name,post.message)
   if(admin){
    if(post.reported)el.prepend('Reported by a guest')
    button(el,post.visible?'Hide':'Approve',()=>{post.visible=!post.visible;post.reported=false;render(tab)})
    if(post.reported)button(el,'Dismiss report',()=>{post.reported=false;render(tab)})
   }else button(el,'Report',()=>{post.reported=true;if(mirror)refreshAdminBoard?.();demoNote('Report sent to the simulated administrator.')})
  }
 }else if(tab==='Dashboard'){
  card('Hub health','Simulated · Services online · 3 guests · 22 GB free · '+state.radio)
  const el=card('Hub settings','The guest page changes immediately. No real settings are affected.')
  const name=input(el,'Hub name',state.name)
  button(el,'Save name',()=>{if(name.value.trim()){state.name=name.value.trim();heading();demoNote('Name saved.')}})
  const mode=card('Operating mode','Outage highlights the power guide. Power saver pauses the sample media view.')
  for(const modeName of ['Normal','Outage','Power saver'])button(mode,modeName,()=>{state.mode=modeName;heading();render(tab)}).setAttribute('aria-pressed',String(state.mode===modeName))
 }else if(tab==='Announcements'){
  const el=card('Guest announcement','Visible to all simulated guests.')
  const message=input(el,'Message',state.notice)
  button(el,'Publish',()=>{if(message.value.trim()){state.notice=message.value.trim();demoNote('Published. Switch to Guest to read the update.')}})
  button(el,'Withdraw',()=>{state.notice='';message.value='';demoNote('Notice withdrawn.');render(tab)})
  const share=card('Public QR card','The code contains only the public text shown here. Use fictional information. Printed copies cannot be recalled.')
  const area=document.createElement('div');share.append(area)
  function showCode(payload){
   area.replaceChildren()
   const copy=document.createElement('p');copy.textContent=payload;area.append(copy)
   const image=new DOMParser().parseFromString(LRQr.svg(payload),'image/svg+xml').documentElement
   image.setAttribute('role','img');image.setAttribute('aria-label','Sample public QR code')
   area.append(image)
  }
  button(share,'Share published notice',()=>{
   area.replaceChildren()
   if(!state.notice||message.value.trim()!==state.notice){demoNote('Publish this notice first.');return}
   if(new TextEncoder().encode(state.notice).length>180){demoNote('Shorten the notice to 180 UTF-8 bytes for a readable card.');return}
   showCode('Life Raft demo · Notice · '+state.notice)
  })
  button(share,'Share sample contact',()=>showCode('Life Raft demo · Public contact · Community hall, Oak Street'))
  message.addEventListener('input',()=>area.replaceChildren())
 }else if(tab==='Library'){
  if(admin){
   const el=card('Guest permissions','Private items stay on the owner dashboard.')
   toggle(el,'Publish neighborhood map','map');toggle(el,'Publish local directory','document')
   toggle(el,'Publish sample book','book')
   toggle(el,'Publish walking route video','media')
   card('Private vault · fictional record','Emergency contact card · Sample household A')
  }
  const el=card('Offline library','A small fictional collection for exploring search and sharing.')
  const i=input(el,'Find a resource','','search'),list=document.createElement('div');el.append(list)
  function refresh(){
   list.replaceChildren()
   for(const [j,[title,copy]] of resources.entries()){
    if((!j&&!admin&&!state.document)||!(title+' '+copy).toLowerCase().includes(i.value.toLowerCase()))continue
    const d=document.createElement('details'),h=document.createElement('summary'),p=document.createElement('p')
    h.textContent=title;p.textContent=copy;d.append(h,p);list.append(d)
    if(j===0)button(d,'Open directory',()=>render('Directory'))
   }
   if(!list.children.length)list.textContent='No matching resources.'
  }
  i.value=topic||'';i.oninput=refresh;refresh()
  if(admin||state.book)button(card('A Harbor Point story','Two pages · Fiction'),'Read sample book',()=>render('Book',0))
  if(state.mode!=='Power saver'&&(admin||state.media)){
   const route=card('Walk to the hall','Six seconds · Silent · From the park, cross the bridge east and turn south at the library junction.')
   const clip=document.createElement('video')
   clip.controls=true;clip.playsInline=true;clip.preload='none'
   clip.setAttribute('aria-label','Fictional walking route from the park to the hall')
   clip.onerror=()=>{clip.replaceWith('Sample unavailable. You can still use the written directions.')}
   clip.src='route.webm';route.append(clip)
  }else if(state.mode==='Power saver')card('Power saver','Videos and photos are paused. Text guides still work.')
  if(state.mode!=='Power saver'){
   const media=card('Photo collection','Neighborhood illustration')
   const img=document.createElement('img');img.src='../assets/block.webp';img.alt='Illustrated neighborhood';img.width=270;media.append(img)
  }
 }else if(tab==='Directory'&&(admin||state.document)){
  const el=card(...resources[0])
  const link=document.createElement('a');link.download='sample-directory.txt';link.href='data:text/plain;charset=utf-8,'+encodeURIComponent(resources[0][1]);link.textContent='Save sample';el.append(link)
  button(el,'Back to library',()=>render('Library'))
 }else if(tab==='Book'&&(admin||state.book)){
  const page=topic||0,el=card(...book[page])
  el.append('Page '+(page+1)+' of '+book.length+' ')
  button(el,page?'Previous page':'Next page',()=>render('Book',1-page))
  button(el,'Back to library',()=>render('Library'))
 }else if(tab==='Map'&&state.map){
  const el=card('Harbor Point','Fictional sample map · Select a location for details.')
  el.insertAdjacentHTML('beforeend','<svg viewBox="0 0 320 155" role="img" aria-label="Park west of the river, library and hall to the east"><rect width="320" height="155" fill="#e0eee4"/><path stroke="#94d1df" stroke-width="22" fill="none" d="M140 0Q180 80 130 160"/><path stroke="white" stroke-width="12" d="M0 75H320M230 0V155"/><g fill="#083f42" font-size="14"><text x="22" y="62">1 · Park</text><text x="238" y="42">2 · Library</text><text x="238" y="121">3 · Hall</text></g></svg>')
  for(const [i,t] of ['Park · West trailhead','Library · Footbridge entrance','Hall · Oak Street'].entries())button(el,String(i+1)+' '+t.split(' · ')[0],()=>demoNote(t))
 }else if(tab==='Radio'){
  if(!admin){
   for(const [kind,r] of Object.entries(radios))if(r.published)
    card('Ask by radio · '+kind,'Sample contact · Harbor Point. A compatible radio is required. This preview cannot send messages.')
  }else{
   const el=card('Radio status',state.radio)
   for(const kind of Object.keys(radios))button(el,'Simulate '+kind,()=>{
    active=kind;changeRadio(station().stage==='Disconnected'?'Detected':station().stage);render(tab)
   }).setAttribute('aria-pressed',String(kind===active&&station().stage!=='Disconnected'))
   const stage=station().stage
   if(stage==='Detected')button(el,'Check messaging',()=>{changeRadio('Ready');render(tab)})
   if(!['Detected','Disconnected'].includes(stage)){
    const share=card('Guest permissions','Publish only a fictional radio contact. Delivery history stays with the owner.')
    const pub=input(share,'Publish '+active+' contact','','checkbox')
    pub.checked=station().published
    pub.onchange=()=>{station().published=pub.checked;demoNote('Guest access updated.')}
    const msg=card('Practice a delivery','Sample only · “Supplies arrived at the hall.” No radio transmission occurs.')
    if(stage==='Queued'){
     button(msg,'Simulate sent',()=>{changeRadio('Queued → Sent');render(tab)})
     button(msg,'Simulate failure',()=>{changeRadio('Queued → Failed');render(tab)})
    }else if(stage==='Queued → Sent'){
     for(const outcome of ['Acknowledged','Expired'])button(msg,'Simulate '+outcome.toLowerCase(),()=>{changeRadio('Queued → Sent → '+outcome);render(tab)})
    }else button(msg,'Queue sample',()=>{changeRadio('Queued');render(tab)})
   }
   if(stage!=='Disconnected')button(el,'Disconnect',()=>{changeRadio('Disconnected');render(tab)})
  }
 }else if(tab==='Power planner'){
  const el=card('Power planner','Proposed tool · Separate guest and owner examples. No device readings.')
  function showPlan(lang){
   el.querySelector('lr-energy')?.remove()
   const view=document.createElement('lr-energy')
   view.lang=lang;view.setAttribute('expanded','')
   el.append(view)
   bindPlan(view)
  }
  button(el,'English',()=>showPlan('en'))
  button(el,'Español',()=>showPlan('es'))
  showPlan('en')
 }else if(tab==='Supplies'){
  const el=card('Household supplies','Example rates from the Pi screen · 4 L of water and 3 meals per person per day. Adjust the sample inventory below.')
  const result=document.createElement('output');el.append(result)
  const fields=[['People',household.people,1,999,1],['Liters available',state.stock,0,1000000,'any'],['Meals available',household.meals,0,1000000,1]].map(([label,value,min,max,step])=>{
   const field=input(el,label,value,'number')
   Object.assign(field,{min,max,step,required:true,oninput:refreshStock});return field
  })
  function refreshStock(){
   if(!fields.every(f=>f.validity.valid)){result.textContent='Check the highlighted quantities. Last valid values retained.';return}
   ;[household.people,state.stock,household.meals]=fields.map(f=>f.valueAsNumber)
   result.textContent='Water · '+waterDays().toFixed(1)+' days   /   Food · '+foodDays().toFixed(1)+' days'
  }
  refreshStock()
 }else if(tab==='Readiness'){
  body.append(worksheet);worksheet.shadowRoot.querySelector('details').open=true
 }else if(tab==='Incident log'){
  const el=card('Private incident notes','Use fictional notes only.')
  const i=input(el,'Add an entry','')
  button(el,'Save entry',()=>{if(i.value.trim()){state.log.unshift(i.value);render(tab)}})
  state.log.forEach(t=>card('Owner note',t))
 }else if(tab==='Recovery'){
  const el=card('Practice recovery','A sample copy holds the hub name, announcement, inventory and incident notes in this tab. It excludes radios, sharing permissions and plan codes. Reload clears everything.')
  function capture(){
   backup={name:state.name,notice:state.notice,stock:state.stock,log:[...state.log],...household}
   render(tab);demoNote('Sample backup created in this tab.')
  }
  button(el,backup?'Replace backup':'Create backup',()=>{if(!backup||confirm('Replace the sample backup?'))capture()})
  if(backup){
   const saved=card('Saved sample',backup.name+' · '+backup.stock+' L · '+backup.meals+' meals · '+backup.log.length+' notes')
   button(saved,'Restore backup',()=>{
    if(!confirm('Replace the current sample name, announcement, inventory and notes with the saved copy?'))return
    const {people,meals,name,notice,stock,log}=backup
    Object.assign(household,{people,meals});Object.assign(state,{name,notice,stock,log:[...log]})
    heading();render(tab);demoNote('Sample restored. Review Supplies and Incident log.')
   })
  }
  const pair=card('Command pairing · '+pairing,'Practice only. No codes, keys, network requests or actual server connections.')
  const step=(title,next)=>button(pair,title,()=>{pairing=next;render(tab)})
  if(pairing==='Off')step('Start sample pairing','Waiting for approval')
  else if(pairing==='Waiting for approval'){step('Simulate approval','Joined');step('Cancel','Off')}
  else step('Forget sample server','Off')
 }
 }
 for(const page of pages){const b=document.createElement('button');b.textContent=page;b.onclick=()=>{demoNote('');render(page)};q('tabs').append(b)}
 if(mirror&&requested==='board'&&board.mode!=='Off')render('Board')
 else if(!admin&&requested){
  const resource={map:state.map&&'Map',directory:state.document&&'Directory',book:state.book&&'Book'}[requested]
  if(typeof resource==='string')render(resource)
  else{render('Home');demoNote('This resource is unavailable. Other guides remain available.')}
 }else render(pages[0])
 }
 // Only changes to shared content should interrupt a guest using the second pane.
 display.guestState=()=>JSON.stringify([state.name,state.notice,state.mode,state.map,state.document,
  state.book,state.media,board.mode,board.posts.filter(post=>post.visible).map(post=>[post.name,post.message]),
  Object.keys(radios).filter(kind=>radios[kind].published)])
 return display
}
let drawHub=createHub()
