const {chromium}=require('playwright'),assert=require('node:assert/strict')
require('node:test')('Revocation closes open resources and blocks old guest links',async t=>{
 let origin='https://liferaft.page'
 if(process.env.LR_PUBLIC!=='1'){
  const server=require(require('path').resolve(process.env.LR_PACKAGE,'start.cjs'))()
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>server.close())
  origin='http://127.0.0.1:'+server.address().port
 }
 const b=await chromium.launch({channel:process.env.LR_BROWSER||'chrome'})
 t.after(()=>b.close())
 const p=await b.newPage({viewport:{width:1220,height:850}})
 p.setDefaultTimeout(4000)
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 await p.route('**/*',r=>{
  const req=r.request(),url=new URL(req.url())
  if(url.origin===origin&&req.method()==='GET'&&/^\/(assets|demo)\//.test(url.pathname))return r.continue()
  errors.push(url.pathname);return r.abort()
 })
 const main=p.locator('#hub'),second=p.locator('#guestHub')
 const tap=(view,name)=>view.getByRole('button',{name,exact:true}).first().click()
 const route=async path=>{await p.goto(origin+'/demo/#hub/'+path)}
 await route('admin')
 await tap(p,'Side by side')
 for(const [key,label,marker] of [['map','neighborhood map','2 Library'],['directory','local directory','Save sample'],['book','sample book','Next page']]){
  await tap(main,'Library')
  const box=main.getByLabel('Publish '+label)
  assert(await box.isChecked())
  if(key==='map')await tap(second,'Map')
  else{
   await tap(second,'Library')
   if(key==='directory')await second.getByText('Local directory',{exact:true}).click()
   await tap(second,key==='book'?'Read sample book':'Open directory')
  }
  const item=view=>view.getByText(marker,{exact:true}).first()
  await item(second).waitFor()
  await tap(main,'Dashboard')
  await tap(main,'Library')
  await p.waitForTimeout(200)
  assert(await item(second).isVisible())
  await box.uncheck()
  await item(second).waitFor({state:'detached'})
  await route('guest/'+key)
  await p.getByText(/This resource is unavailable/).first().waitFor()
  assert.equal(await item(main).count(),0)
  await tap(main,'Checklists')
  await tap(main,'Power outage')
  await route('admin')
  await tap(main,'Library')
  await box.check()
  await route('guest/'+key)
  await item(main).waitFor()
  await route('admin')
  if(!await second.isVisible())await tap(p,'Side by side')
 }
 await tap(main,'Radio')
 for(const kind of ['Meshtastic','MeshCore']){
  await tap(main,'Simulate '+kind)
  await tap(main,'Check messaging')
  const pub=main.getByLabel('Publish '+kind+' contact')
  assert(!await pub.isChecked())
  await pub.check()
  await tap(second,'Radio')
  await second.getByText('Ask by radio · '+kind).waitFor()
  await tap(main,'Disconnect')
  await second.getByRole('button',{name:'Radio',exact:true}).waitFor({state:'detached'})
  assert(!/Ask by radio|Private vault|Recovery/.test(await second.innerText()))
 }
 assert.deepEqual(errors,[])
})
