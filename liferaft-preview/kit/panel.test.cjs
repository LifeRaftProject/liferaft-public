const {chromium}=require('playwright'),assert=require('node:assert/strict')
require('node:test')('Mini design preview, all screen numbers, permissions and touch geometry',async t=>{
 const b=await chromium.launch({channel:'chrome'})
 t.after(()=>b.close())
 const p=await b.newPage({offline:true,viewport:{width:1040,height:940}})
 p.setDefaultTimeout(3500)
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.on('request',r=>{if(!/^(file|blob|data):/.test(r.url()))errors.push(r.url())})
 await p.goto(require('url').pathToFileURL('Life-Raft-Field-Kit.html').href)
 await p.click('#display>summary')
 const screen=p.locator('#lcd'),key=name=>p.locator('#keys').getByRole('button',{name,exact:true})
 const saved=new Set()
 const check=async n=>{
  assert.equal(Number(await screen.getAttribute('data-screen')),n)
  if(process.env.PANEL_SHOTS&&!saved.has(n))require('fs').writeFileSync('panel-'+n+'.png',Buffer.from(await screen.evaluate(e=>e.toDataURL().split(',')[1]),'base64'))
  saved.add(n)
 }
 const click=async(name,n)=>{await key(name).click();await check(n)}
 const coords=async(x,y)=>{
  const r=await screen.boundingBox()
  await p.mouse.move(r.x+r.width*x/320,r.y+r.height*y/240)
 }
 for(const width of [1040,320]){
  await p.setViewportSize({width,height:940})
  await screen.scrollIntoViewIfNeeded()
  await coords(106,54);await p.mouse.down();await p.mouse.up();await check(1)
  await coords(50,54);await p.mouse.down();await coords(165,54);await coords(50,54);await p.mouse.up();await check(1)
  await click('Join Wi-Fi',2);await click('Portal',3);await click('Home',1)
  await click('Open on phone',3);await click('Wi-Fi',2);await click('Home',1)
  await click('Language',4);await click('Español',4);await click('Inicio',1);await click('Energía',7)
  await click('Apagón',9);await click('Sig.',10);await click('Atrás',9);await click('Lista',7);await click('Inicio',1)
  await click('Idioma',4);await click('English',4);await click('Home',1)
  for(const [label,n] of [['First aid',5],['Water',6],['Power',7],['Checklists',8]]){
   await click(label,n);await click('More',n);await click('First page',n)
   if(n===7||n===8){await click('Power outage',9);await click('Next',10);await click('Back',9);await click('List',n)}
   await click('Home',1)
  }
  await click('Notices',11);await click('Home',1)
  await p.click('#phoneControls>summary')
  await click('Join Wi-Fi',2);await p.uncheck('#shareQR');await check(1)
  await click('Open on phone',3);await p.uncheck('#wireless');await check(12)
  assert.equal(await key('Join Wi-Fi').count(),0)
  await click('Power',7);await click('Home',12)
  await p.click('#sleepPanel');await click('Water',12);await click('Water',6)
  await p.click('#resetPanel');await p.click('#phoneControls>summary')
 }
 assert.equal(saved.size,12)
 assert.deepEqual(errors,[])
})
