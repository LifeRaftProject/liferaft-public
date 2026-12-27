const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs')
require('node:test')('guest recovery is local and both new Mini profile downloads match the tested inputs',async t=>{
 const b=await chromium.launch({channel:'chrome'})
 t.after(()=>b.close())
 const p=await b.newPage({offline:true,viewport:{width:320,height:740}})
 p.setDefaultTimeout(3500)
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.on('request',r=>{if(!/^(file|blob|data):/.test(r.url()))errors.push(r.url())})
 await p.goto(require('url').pathToFileURL('Life-Raft-Field-Kit.html').href)
 await p.click('#joinTitle')
 const terms=['liferaft','192.168.219.1','192.168.50.1','Android','Share Windows Host','Command','YAML']
 for(const [index,term] of terms.entries()){
  await p.selectOption('#kind',{index})
  for(let lang=0;lang<2;lang++){
   assert((await p.innerText('#steps')).includes(term))
   assert.equal(await p.isVisible('#saveYaml'),index===6)
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),320)
   await p.click('#joinLanguage')
   assert.equal(await p.$eval('#kind',s=>s.selectedIndex),index)
  }
 }
 assert.equal(await p.inputValue('#guestMode'),'open')
 for(const access of ['open','password']){
  await p.selectOption('#guestMode',access)
  await p.click('#joinLanguage')
  assert.equal(await p.inputValue('#guestMode'),access)
  const [file]=await Promise.all([p.waitForEvent('download'),p.click('#saveYaml')])
  assert.equal(file.suggestedFilename(),'mini-'+access+'.yaml')
  assert.equal(fs.readFileSync(await file.path(),'utf8'),fs.readFileSync(require('path').join(__dirname,'../mini-'+access+'.yaml'),'utf8').replaceAll('\r',''))
 }
 assert.deepEqual(errors,[])
})
