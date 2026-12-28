const {chromium}=require('playwright'),assert=require('node:assert/strict'),{pathToFileURL}=require('url'),path=require('path'),fs=require('fs')
const {start}=require('./source/liferaft-mini/frontend/tools/test-device')
const url=n=>pathToFileURL(path.resolve(__dirname,'site',n)).href
;(async()=>{
const browser=await chromium.launch({channel:process.argv[2]||'chrome'})
try{
const errors=[]
const page=await browser.newPage({viewport:{width:Number(process.argv[3]||320),height:820}})
page.on('pageerror',e=>errors.push(e.message))
page.setDefaultTimeout(3500)
const q=s=>page.locator(s)
const click=s=>q(s).first().click()
const btn=name=>page.getByRole('button',{name,exact:true}).first().click()
const fits=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
await page.context().setOffline(true)
await page.goto(url('releases/mini-guest-card.html'))
await q('#ssid').fill('Life Raft Owner ABCD');await click('#show');assert(await q('#card').isHidden())
await q('#ssid').fill('Lab "A";,');await click('#show');await q('#qr svg').waitFor()
await q('#qr svg').screenshot({path:path.join(__dirname,'open.png')})
assert((await q('#card').innerText()).includes('on Samsung'))
assert((await q('#card').innerText()).includes('misma pestaña'))
await page.emulateMedia({media:'print'})
assert(await q('#card').isVisible())
await page.emulateMedia({media:'screen'})
const svg=await q('#qr').innerHTML()
await click('#locked');assert(await q('#card').isHidden())
await q('#pw').fill('practice123');await click('#show');assert.notEqual(svg,await q('#qr').innerHTML())
await fits()
await q('#qr svg').screenshot({path:path.join(__dirname,'locked.png')})
await click('#locked');await click('#show');assert.equal(svg,await q('#qr').innerHTML())
await click('#clear');assert.equal(await q('#qr').innerHTML(),'')
console.log('PASS offline card, owner refusal, QR changes, stale key cleared')
await page.context().setOffline(false)
for(const mode of ['open','password']){
 const d=await start(path.resolve(__dirname,'front'))
 try{
 await page.goto(d.owner+'/')
 await q('#wiz-pass').waitFor()
 assert(await q('input[name=access][value=open]').first().isChecked())
 if(mode==='password')await q('input[name=access][value=password]').first().check({force:true})
 for(const id of ['#wiz-pass','#wiz-pass2'])await q(id).fill('synthetic training example')
 await click('#setup-next');await q('#recovery-code').waitFor()
 assert.equal(d.backend.state().hotspot.access,mode)
 console.log('PASS quick setup',mode)
if(mode==='open'){
  await click('#setup-open-owner')
  await page.waitForURL(/admin/)
  if(await q('#sign-in-pass').count()){await q('#sign-in-pass').fill('synthetic training example');await click('#sign-in-form [type=submit]')}
  await click('[data-tab="hotspot"]')
  for(const desired of ['password','open']){
   await q('#hotspot-form input[value="'+desired+'"]').check({force:true})
   if(desired==='password')await q('#hotspot-password').fill('practice-key-29')
   const updated=page.waitForResponse(r=>r.url().endsWith('/admin/hotspot')&&r.request().method()==='PUT')
   await click('#hotspot-form [type=submit]')
   assert((await updated).ok())
   assert.equal(d.backend.state().hotspot.access,desired)
   await page.reload()
   await q('#hotspot-form input[value="'+desired+'"]:checked').waitFor({state:'attached'})
  }
  console.log('PASS owner open to password to open across page reloads')
 }

 await page.goto(d.guest+'/')
 await q('.shortcut').first().waitFor()
 await click('#join-help summary');assert((await q('#join-help').innerText()).includes('192.168.219.1'))
 await click('#lang-toggle');await page.getByText('Cómo volver sin internet').waitFor()
 await click('#display-toggle');await click('[data-pref="text=large"]');await click('[data-pref="contrast=high"]');await click('[data-pref="theme=dark"]');await fits()
 await click('.shortcut');assert(page.url().includes('guide='))

 await page.goto(d.guest+'/#view=calculators');await q('#solar-result').waitFor()
 assert((await q('#solar-result').innerText()).includes('750'))
 for(let i=1;i<12;i++)await click('#add-load')
 assert(await q('#add-load').isDisabled())
 await q('#solar-count').fill('1.5');assert.equal(await q('#solar-count').getAttribute('aria-invalid'),'true')

 await page.goto(d.guest+'/changes.html')
 for(const v of ['0.1.5','0.1.4','0.1.3'])assert((await q('body').innerText()).includes(v))
 console.log('PASS bilingual reconnect, shortcut, large text, high contrast, dark, solar, limits, history')
 }finally{d.stop()}
 await page.context().clearCookies()
}
assert.deepEqual(errors,[])
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})


