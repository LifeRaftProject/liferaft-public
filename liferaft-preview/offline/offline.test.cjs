// Pass the extracted package folder in LR_PACKAGE.
const {chromium}=require('playwright'),assert=require('node:assert/strict')
require('node:test')('cold local startup and four primary entries',async t=>{
 const server=require(require('path').resolve(process.env.LR_PACKAGE,'start.cjs'))()
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 t.after(()=>server.close())
 const origin='http://127.0.0.1:'+server.address().port
 assert.equal((await fetch(origin+'/start.cjs')).status,404)
 assert.equal((await fetch(origin+'/demo/',{method:'POST'})).status,405)
 const browser=await chromium.launch({channel:'chrome'})
 t.after(()=>browser.close())
 for(const product of ['mini','hub'])for(const role of ['guest','admin']){
  const ctx=await browser.newContext({serviceWorkers:'block'})
  const errors=[]
  await ctx.route('**/*',r=>{
   const u=new URL(r.request().url())
   if(u.origin===origin&&r.request().method()==='GET'&&/^\/(demo|assets)\//.test(u.pathname))return r.continue()
   errors.push(u.pathname);return r.abort()
  })
  const p=await ctx.newPage()
  p.setDefaultTimeout(5000)
  p.on('response',r=>{if(!r.ok())errors.push(r.status())})
  p.on('pageerror',e=>errors.push(e.message))
  await p.goto(origin+'/demo/')
  await p.locator('[data-go="'+product+'/'+role+'"]').click()
  const view=product==='mini'?p.frameLocator('#phone'):p.locator('#hub')
  await view.locator('button:visible').first().waitFor()
  assert.equal(new URL(p.url()).hash,'#'+product+'/'+role)
  await Promise.all([p.waitForEvent('load'),p.click('#reset')])
  await view.locator('button:visible').first().waitFor()
  await p.click('#get')
  await p.getByText('Open the field kit',{exact:true}).waitFor()
  assert.deepEqual(errors,[])
  assert.deepEqual(await ctx.storageState({indexedDB:true}),{cookies:[],origins:[]})
  await ctx.close()
 }
})
