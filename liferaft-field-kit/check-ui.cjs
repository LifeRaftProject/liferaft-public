const {JSDOM,VirtualConsole}=require("jsdom"),assert=require("node:assert/strict")
const issues=[]
const vc=new VirtualConsole()
vc.on("jsdomError",e=>{issues.push(e.message); console.log(e.message.slice(0,140),e.detail?.stack?.slice(0,210))})
const page=new JSDOM(require('./build.cjs')(),{virtualConsole:vc,runScripts:"dangerously",beforeParse(w){
 w.HTMLCanvasElement.prototype.getContext=()=>new Proxy({measureText:s=>({width:s.length*9})},{get:(o,k)=>o[k]??(()=>{})})
 w.Path2D=class{}
 w.TextEncoder=TextEncoder;w.TextDecoder=TextDecoder
}})
const w=page.window,d=w.document,$=id=>d.getElementById(id)
async function test(){
 const {documents}=require('../liferaft-mini/content/tools/build-guides.js').build()
 const fire=(el,k='change')=>el.dispatchEvent(new w.Event(k,{bubbles:true}))
 const click=id=>$(id).click()
 for(const lang of ['en','es']){
   const doc=documents.find(x=>x.language===lang)
   if(lang==='es')click('switchLang')
   assert.equal($('guideMenu').length,doc.guides.length)
   for(const g of doc.guides){
     $('guideMenu').value=g.id;fire($('guideMenu'))
     const body=$('guideBody')
     assert.equal(body.querySelector('h2').textContent,g.title)
     assert.equal(body.querySelectorAll('svg.pic').length,g.blocks.reduce((n,b)=>n+Object.keys(b.pictures||{}).length,0))
     for(const src of g.sources)assert.ok(body.textContent.includes(src.url))
     assert.doesNotMatch(body.textContent,/\[object Object\]|\{emergency\}/)
   }
 }
 console.log('All 122 guide renderings including sources, emergency placeholders and picture counts passed')
 $('guideMenu').value='check-power';fire($('guideMenu'))
 $('guideBody').querySelector('input').click()
 click('parallel');assert.equal($('guideBody').querySelectorAll(':checked').length,2)
 click('switchLang');assert.equal($('guideBody').querySelectorAll(':checked').length,2)
 $('guideSearch').value='zzz-no-matches';fire($('guideSearch'),'input')
 assert.equal($('guideBody').textContent,'')
 assert.equal($('guideMenu').disabled,true)
 assert.equal($('speak').disabled,true)
 assert.match($('result').textContent,/16 h 45 min/)
 const mode=$('priority').querySelector('select')
 mode.value='Deferrable';fire(mode)
 assert.match($('modes').textContent,/2,640 Wh saved/)
 const water=d.querySelector('lr-field').shadowRoot
 const set=(el,v)=>{el.value=v;fire(el,'input')}
 ;['10.5','1.5','1.5','2099-01-01','3'].forEach((v,i)=>set(water.querySelectorAll('fieldset input')[i],v))
 set(water.querySelector('input'),'2')
 assert.match(water.querySelector('fieldset').textContent,/4 days/)
 click('receive');click('lost');assert.match($('weatherState').textContent,/Reception lost/)
 click('advance');click('advance');assert.match($('weatherState').textContent,/Expired/)
 set($('reading'),'23');click('recordReading');assert.match($('guestReading').textContent,/No reading shared/)
 click('publishReading');assert.match($('guestReading').textContent,/23/)
 // Advance the simulated clock beyond the reading limit.
 const clock=w.Date.now()
 w.Date.now=()=>clock+900000
 d.dispatchEvent(new w.Event('visibilitychange'))
 assert.match($('valueNow').textContent,/Stale/)
 assert.equal($('publishReading').disabled,true)
 w.URL.createObjectURL=blob=>{saved=blob;return 'blob:local'}
 w.HTMLAnchorElement.prototype.click=function(){}
 let saved
 click('download')
 assert.ok(saved)
 const raw=await new Promise(resolve=>{
   const reader=new w.FileReader()
   reader.onload=()=>resolve(reader.result)
   reader.readAsText(saved)
 })
 const load=async text=>{
   Object.defineProperty($('source'),'files',{configurable:true,value:[{size:text.length,text:async()=>text}]})
   await $('source').onchange()
 }
 await load('{}')
 assert.ok($('choice').hidden)
 await load(raw)
 assert.ok(!$('choice').hidden)
 click('cancel')
 assert.ok($('choice').hidden)
 await load(raw)
 click('apply')
 assert.match($('review').textContent,/Plan restored/)
 assert.equal(d.querySelector('lr-field').shadowRoot.querySelector('input').value,'2')
 click('lostSensor');assert.match($('guestReading').textContent,/No reading shared/)
 console.log('Checklist, search, power comparison, reserves, weather drill and reading reset passed')
 assert.deepEqual(issues,[])
}
test().catch(e=>{console.log(e.stack.slice(0,350));process.exitCode=1}).finally(()=>page.window.close())

for (const lang of ['en','es']) {
 const fs=require('node:fs'),path=require('node:path')
 const asset=name=>fs.readFileSync(path.join(__dirname,'../liferaft-pi/web/static',name),'utf8')
 const html='<html lang="'+lang+'"><body><lr-energy></lr-energy><script>'+asset('power.js')+'</script><script>'+asset('energy.js')+'</script>'
 const hub=new JSDOM(html,{url:'https://example.invalid/',runScripts:'dangerously',virtualConsole:vc})
 try {
   const root=hub.window.document.querySelector('lr-energy').shadowRoot
   assert.ok(root)
   assert.match(root.querySelector('strong').textContent,/16 h 45 min/)
   assert.equal(root.querySelectorAll('tr').length,25)
   const [create,restore]=[...root.querySelectorAll('button')].filter(el=>/code|código/.test(el.textContent))
   create.click()
   const box=root.querySelector('textarea'),saved=box.value
   assert.equal(JSON.parse(saved).plan.wh,2048)
   box.value='{}';restore.click()
   assert.match(root.querySelector('[role=status]').textContent,/Invalid|no válido/)
   box.value=saved;restore.click()
   assert.match(root.querySelector('[role=status]').textContent,/Plan restored|Plan restaurado/)
   console.log(lang,'Hub planner code round trip passed')
 } finally {hub.window.close()}
}
