const fs=require('fs'),{chromium}=require('playwright'),assert=require('node:assert')
const js=name=>fs.readFileSync('liferaft-mini/frontend/src/js/'+name+'.js','utf8')
;(async()=>{
 const browser=await chromium.launch({channel:'chrome'})
 try{
 for(const lang of ['en','es']){
 const page=await browser.newPage({viewport:{width:360,height:800}})
 page.setDefaultTimeout(2500)
 await page.addScriptTag({content:js('base').split('var ICONS')[0]+js('admin-views').split('\n').find(l=>l.startsWith('function card('))+js('admin-home').slice(js('admin-home').indexOf('function meshPanel()'))+js('guest-main').slice(js('guest-main').indexOf('function publicMeshChat('))})
 await page.evaluate(lang=>{
 window.language=lang
 window.owner={token:'test'}
 const settings={on:true,chat:false,lora:false,radio_available:true,text:'',cards:[],channel:1}
 const messages=[{text:'<img onerror=fail>',hops:1,id:'1122334455667788',reply:'0000000000000000'}]
 window.fetch=async(url,opt)=>{
 const body=JSON.parse(opt.body||'{}')
 if(url.endsWith('/mesh')){
 if(body.lora && !body.us915_antenna)throw Error('Missing radio confirmation')
 Object.assign(settings,body)
 return {ok:true,json:async()=>settings}
 }
 if(body.text)messages.push({...body,id:'aaaabbbbccccdddd',hops:0})
 return {ok:true,json:async()=>({medium:settings.lora?2:settings.chat?1:0,retry_seconds:body.text?60:0,messages})}
 }
 document.body.appendChild(meshPanel())
 },lang)
 await page.locator('input[type=checkbox]').nth(1).check()
 const boxes=page.locator('input[type=checkbox]')
 const save=page.getByRole('button',{name:lang==='en'?'Save mesh settings':'Guardar ajustes de malla'})
 const mode=page.locator('#mesh-mode')
 for(const profile of ['meshtastic','meshcore','rnode']){
  await mode.selectOption(profile)
  assert(await boxes.first().isDisabled())
  assert(await boxes.nth(1).isDisabled())
  await save.click()
  await page.waitForFunction(()=>!document.querySelector('#mesh-mode').disabled)
  assert.equal(await mode.inputValue(),profile)
 }
 await mode.selectOption('lora')
 assert(await save.isDisabled())
 await boxes.nth(2).check()
 assert(await save.isEnabled())
 await mode.selectOption('wifi')
 assert(!(await boxes.nth(2).isChecked()))
 await mode.selectOption('lora')
 await boxes.nth(2).check()
 await page.getByRole('button',{name:lang==='en'?'Save mesh settings':'Guardar ajustes de malla'}).click()
 await page.evaluate(()=>publicMeshChat(document.body))
 await page.locator('summary').click()
 assert((await page.locator('summary').innerText()).includes('LoRa'))
 assert.equal(await page.locator('img').count(),0)
 await page.getByRole('button',{name:lang==='en'?'Reply':'Responder'}).click()
 await page.locator('details input').fill('Field test')
 await page.locator('details button').filter({hasText:lang==='en'?'Send publicly':'Enviar en público'}).click()
 await page.getByText('This Mini',{exact:false}).or(page.getByText('Este Mini',{exact:false})).first().waitFor()
 assert((await page.locator('details').innerText()).includes('↪ #7788'))
 const cooldown=page.locator('details button').filter({hasText:/· (60|59) s/})
 assert(await cooldown.isDisabled())
 console.log(lang,'opt-in and reply rendering passed')
 }
 }finally{await browser.close()}
})()

