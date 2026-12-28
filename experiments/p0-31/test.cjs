const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('path')
const {start}=require('./source/liferaft-mini/frontend/tools/test-device')
;(async()=>{
const d=await start(path.resolve(__dirname,'front'))
const browser=await chromium.launch({channel:process.argv[2]||'chrome'})
try{
 const page=await browser.newPage({viewport:{width:360,height:740}})
 page.setDefaultTimeout(6000)
 await page.goto(d.owner+'/')
 for(const id of ['#wiz-pass','#wiz-pass2'])await page.locator(id).fill('synthetic training example')
 await page.locator('#setup-next').click()
 await page.locator('#recovery-code').waitFor()
 await page.goto(d.guest+'/')
 const live=()=>page.waitForFunction(()=>document.querySelector('#state')?.dataset.state==='live')
 await live()
 for(const method of ['focus','timer']){
  d.control.down.guest=true
  await page.evaluate(()=>window.dispatchEvent(new Event('online')))
  await page.getByText(/select this Mini/).first().waitFor()
  const before=d.control.log.length
  d.control.down.guest=false
  if(method==='focus')await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await live()
  assert(!d.control.log.slice(before).some(x=>x.includes('POST')))
  console.log('PASS guest recovery without resubmission',method)
 }
}finally{d.stop();await browser.close()}
})()
