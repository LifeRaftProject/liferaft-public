const {chromium}=require('playwright'),assert=require('node:assert/strict')
const {catalog,openGuide}=require('../../liferaft-intelligence/guide-index.js')
require('node:test')('every bilingual article and local-only speech controls',async t=>{
 const b=await chromium.launch({channel:'chrome'})
 t.after(()=>b.close())
 const p=await b.newPage({offline:true,viewport:{width:320,height:760}})
 p.setDefaultTimeout(4500)
 const errors=[]
 p.on('request',r=>{if(!/^(file|data|blob):/.test(r.url()))errors.push(r.url())})
 p.on('pageerror',e=>errors.push(e.message))
 await p.addInitScript(()=>{
  const voices=[{localService:false,lang:'en-US'}],events=[]
  const mock=Object.assign(new EventTarget(),{getVoices:()=>voices,speak:u=>events.push(u.voice.localService?u.text:'REMOTE'),
   pause:()=>events.push('pause'),resume:()=>events.push('resume'),cancel:()=>events.push('cancel')})
  Object.defineProperty(window,'speechSynthesis',{value:mock})
  window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}}
  Object.assign(window,{voices,events})
 })
 await p.goto(require('url').pathToFileURL('Life-Raft-Field-Kit.html').href)
 await p.click('#guideTitle')
 assert(await p.isDisabled('#speak'))
 await p.evaluate(()=>{voices.push({lang:'en-GB',localService:true});speechSynthesis.dispatchEvent(new Event('voiceschanged'))})
 for(const k of ['speak','pauseVoice','pauseVoice','speak','endVoice'])await p.click('#'+k)
 const events=await p.evaluate(()=>window.events)
 assert.deepEqual(events,[catalog('en')[0].title,'pause','resume','cancel',catalog('en')[0].title,'cancel'])
 let checklist
 for(const lang of ['en','es']){
  const docs=catalog(lang).map(g=>openGuide(g).guide)
  const found=await p.evaluate(()=>{
   const menu=document.querySelector('#guideMenu'),body=document.querySelector('#guideBody')
   return [...menu.options].map(o=>{
    menu.value=o.value;menu.dispatchEvent(new Event('change'))
    return {id:o.value,title:body.querySelector('h2').textContent,images:body.querySelectorAll('svg.pic').length,
     citations:body.textContent.match(/https:\/\//g)?.length||0,width:document.documentElement.scrollWidth,
     bad:/\[object Object\]|\{emergency\}/.test(body.innerText)}
   })
  })
  assert.equal(found.length,61)
  docs.forEach((d,i)=>{
   assert.deepEqual(found[i],{id:d.id,title:d.title,images:d.blocks.reduce((n,b)=>n+Object.keys(b.pictures||{}).length,0),citations:d.sources.length,width:320,bad:false})
  })
  checklist=docs.find(g=>g.blocks.some(b=>b.type==='checks'))
  if(lang==='en')await p.click('#switchLang')
 }
 assert(await p.isDisabled('#speak'))
 await p.selectOption('#guideMenu',checklist.id)
 const box=p.locator('#guideBody input').first()
 await box.check()
 await p.click('#switchLang')
 assert(await box.isChecked())
 assert.equal(await p.inputValue('#guideMenu'),checklist.id)
 await p.check('#parallel')
 assert.equal(await p.locator('#guideBody section').count(),2)
 assert.equal(await p.locator('#guideBody input:checked').count(),2)
 await box.uncheck()
 assert.equal(await p.locator('#guideBody input:checked').count(),0)
 const phrase=await p.locator('#guideBody section[lang=en] li').first().innerText()
 await p.fill('#guideSearch',phrase.slice(0,30).trim())
 await p.selectOption('#guideMenu',checklist.id)
 assert(await p.locator('#guideBody section[lang=en] .foundSection').count()>0)
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),320)
 await p.click('#switchLang')
 assert.equal(await p.inputValue('#guideMenu'),checklist.id)
 assert.equal(await p.locator('#guideBody section').first().getAttribute('lang'),'es')
 await p.setViewportSize({width:960,height:760})
 assert.equal(await p.evaluate(()=>getComputedStyle(document.querySelector('#guideBody')).display),'grid')
 await p.fill('#guideSearch','xyz-no-guide')
 assert(await p.isDisabled('#guideMenu'))
 assert.equal(await p.innerText('#guideBody'),'')
 assert.deepEqual(errors,[])
})
