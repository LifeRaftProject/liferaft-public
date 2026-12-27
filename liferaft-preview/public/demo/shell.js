'use strict'
const find=s=>document.querySelector(s)
window.miniMemory=new Map()
const phone=find('#phone')
const wide=matchMedia('(min-width: 1080px)')
const side=find('#mirror'),guestPhone=find('#guestPhone'),guestHub=find('#guestHub')
const split=document.createElement('button')
split.textContent='Side by side'
find('#bar').insertBefore(split,find('#reset'))
let comparing=false,updateTimer
function compare(preserve=false){
 clearTimeout(updateTimer)
 const [p,role]=route()
 split.hidden=!wide.matches||role!=='admin'
 side.hidden=split.hidden||!comparing
 split.setAttribute('aria-pressed',String(!side.hidden))
 guestPhone.hidden=side.hidden||p!=='mini'
 guestHub.hidden=side.hidden||p!=='hub'
 guestPhone.removeAttribute('src')
 const board=preserve===true&&guestHub.querySelector('#compare-tabs [aria-pressed=true]')?.textContent==='Board'
 const draft=board?[...guestHub.querySelectorAll('#compare-body input')].map(i=>i.value):[]
 guestHub.replaceChildren()
 if(!guestHub.hidden){
  drawHub(guestHub,'guest',board?'board':null,true)
  if(board&&guestHub.querySelector('#compare-tabs [aria-pressed=true]')?.textContent==='Board')
   guestHub.querySelectorAll('#compare-body input').forEach((e,i)=>{if(draft[i]!==undefined)e.value=draft[i]})
 }
 if(!guestPhone.hidden&&window.miniMemory.has('lrdemo_state'))guestPhone.src=(review?'mini/app/':'mini/released/')+'index.html'
}
split.onclick=()=>{comparing=!comparing;compare()}
wide.addEventListener('change',compare)
window.refreshGuest=()=>{
 if(side.hidden||window.guestWriting)return
 clearTimeout(updateTimer)
 updateTimer=setTimeout(()=>compare(true),120)
}
for(const type of ['click','change']){
 const before=new WeakMap()
 find('#hub').addEventListener(type,event=>{
  if(!guestHub.hidden)before.set(event,drawHub.guestState())
 },true)
 find('#hub').addEventListener(type,event=>{
  if(before.has(event)&&before.get(event)!==drawHub.guestState())compare(true)
 })
}
const review=new URLSearchParams(location.search).get('review')==='1'
if(review)find('[data-go="mini/guest"]').closest('article').querySelector('small').textContent='ESP32 · UNRELEASED PREVIEW'
const switchBuild=find('#edition')
switchBuild.textContent=review?'Return to Mini 0.1.3':'Preview proposed Mini changes'
switchBuild.href=review?'./#mini/guest':'./?review=1#mini/guest'
switchBuild.onclick=e=>{
 if(!confirm('Switch Mini versions? This restarts the demo and clears both sample households.'))e.preventDefault()
}
window.demoNote=text=>{find('#note').textContent=text}
function route(){
 const [p,role]=location.hash.slice(1).split('/')
 if(['mini','hub'].includes(p)&&['guest','admin','setup'].includes(role)&&(role!=='setup'||p==='mini'))return [p,role]
 const slug=location.pathname.split('/').filter(Boolean).pop()
 return !location.hash&&['hub','mini'].includes(slug)?[slug,'guest']:[]
}
function show(){
 const [p,role]=route()
 demoNote('')
 find('#chooser').hidden=!!p
 find('#sim').hidden=!p
 phone.hidden=p!=='mini'
 find('#hub').hidden=p!=='hub'
 find('#hub').replaceChildren()
 find('#get').href='https://liferaft.page/'+(p?'?product='+(p==='hub'?'pi':p):'')+'#setup'
 phone.removeAttribute('src')
 compare()
 if(!p)return
 find('#product').value=p
 document.querySelectorAll('[data-role]').forEach(b=>{
  b.hidden=b.dataset.role==='setup'&&p!=='mini'
  b.setAttribute('aria-pressed',String(b.dataset.role===role))
 })
 find('#label').textContent=(p==='mini'?(review?'Mini · Proposed changes after 0.1.3 · Unreleased':'Mini 0.1.3 · Classic ESP32'):'Pi 4 · Beta.8 templates and proposed tools')+'  /  Simulated · Use fictional data only'
 if(p==='mini'){
  if(role==='setup'){
   if(window.miniMemory.has('lrdemo_state')&&!confirm('Start a fresh fictional Mini? Changes to this Mini will be cleared.')){
    location.replace('#mini/guest')
    return
   }
   window.miniMemory.clear()
   demoNote('Practice setup uses a prefilled demo passphrase. Do not enter real credentials.')
  }
  phone.src=(review?'mini/app/':'mini/released/')+(role==='guest'?'index':role)+'.html'
 }else drawHub(find('#hub'),role,location.hash.split('/')[2])
}
document.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>location.hash=b.dataset.go)
document.querySelectorAll('[data-role]').forEach(b=>b.onclick=()=>{
 location.hash=route()[0]+'/'+b.dataset.role
})
find('#product').onchange=e=>location.hash=e.target.value+'/guest'
find('#exit').onclick=()=>location.hash='products'
find('#reset').onclick=()=>location.reload()
find('#help').onclick=()=>demoNote('Publish a sample notice in Admin, then switch to Guest. Admin access is simulated. Use “demonstration only” if prompted. Real devices require sign-in. Reset clears both products.')
find('#full').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await find('#sim').requestFullscreen()}catch{demoNote('Full screen unavailable in this browser.')}}
document.onfullscreenchange=()=>find('#full').textContent=document.fullscreenElement?'Exit full screen':'Full screen'
window.onhashchange=show
show()
