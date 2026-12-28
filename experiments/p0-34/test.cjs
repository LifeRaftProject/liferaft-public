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
 await page.goto(d.guest+'/#view=safety')
 await page.locator('#safety-name').fill('Practice')
 await page.locator('#safety-note').fill('Synthetic note')
 const posts=[]
 page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/public/safety'))posts.push(r.postDataJSON())})
 await page.getByTestId('safety-help').click()
 await page.waitForFunction(()=>JSON.parse(localStorage.getItem('lrm_safety')||'{}').status==='help')
 const saved=await page.evaluate(()=>localStorage.getItem('lrm_safety'))
 await page.locator('#unnamed-ok').click()
 await page.getByText(/Sent without a name/).waitFor()
 assert.equal(posts.length,2)
 assert.notEqual(posts[0].token,posts[1].token)
 assert.equal(posts[1].name,'Anonymous')
 assert.equal(posts[1].note,'')
 assert.equal(posts[1].status,'ok')
 assert.equal(await page.evaluate(()=>localStorage.getItem('lrm_safety')),saved)
 assert.equal(d.backend.state().safety.answers.length,2)
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 console.log('PASS unnamed OK separate from prior help, no draft or token reuse')
 const flip=()=>page.evaluate(()=>{for(let n=0;n<20;n++)navigator.connection.dispatchEvent(new Event('change'))})
 await page.evaluate(()=>{const read=window.fetch.bind(window);window.requests=0;window.fetch=(url,...args)=>{if(String(url).includes('/public/bootstrap'))window.requests++;return read(url,...args)}})
 d.control.down.guest=true
 await flip()
 await page.getByText(/Auto reconnect/).first().waitFor()
 assert.equal(await page.evaluate(()=>window.requests),1)
 d.control.down.guest=false
 await page.evaluate(()=>window.dispatchEvent(new Event('online')))
 await live()
 assert.equal(posts.length,2)
 console.log('PASS switch while online, 20 events coalesced, no duplicate check-in')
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

