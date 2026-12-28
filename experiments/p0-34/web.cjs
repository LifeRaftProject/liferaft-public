const {chromium}=require('playwright'),fs=require('fs'),path=require('path'),crypto=require('crypto'),assert=require('assert/strict')
const {pathToFileURL}=require('url')
const p=__dirname,source=path.resolve(p,'../p031/site/releases/mini-v3-offline.html')
const files=['bootloader.bin','partition-table.bin','ota_data_initial.bin','liferaft-mini.bin']
const binary=files.map(n=>fs.readFileSync(path.join(p,'review',n)))
const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519')
const pub=publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex')
const board='heltec-v3-us915-8mb',version='0.1.5-alpha.34'
const manifest={board,version,flash:8388608,files:files.map((name,i)=>({name,address:[0,32768,61440,131072][i],size:binary[i].length,sha256:crypto.createHash('sha256').update(binary[i]).digest('hex')}))}
const html=fs.readFileSync(source,'utf8')
const local=path.join(p,'test-only-'+crypto.randomUUID()+'.html')
;(async()=>{
const b=await chromium.launch({channel:process.argv[2]||'chrome'})
try{
const page=await b.newPage()
page.setDefaultTimeout(6000)
const errors=[]
page.on('pageerror',e=>errors.push(e.message))
const base='http://127.0.0.1:42034'
let mode
await page.route('**/*',async r=>{
 const u=new URL(r.request().url())
 const allowed=['/flash/v3/','/flash/v3/setup.js','/flash/loader.js','/flash/installer.js','/flash/radio-check.js','/assets/release-trust.js','/site.css']
 if(u.origin!==base||!allowed.includes(u.pathname))return r.abort()
 const n=u.pathname.endsWith('/')?u.pathname+'index.html':u.pathname
 let body=fs.readFileSync(path.resolve(p,'../p031/site','.'+n),'utf8')
 if(mode!=='original'&&n!=='/flash/loader.js')body=body.replace(/const LR_RELEASE_KEY = "[a-f0-9]+"/,'const LR_RELEASE_KEY = "'+pub+'"').replaceAll('0.1.4',version)
 await r.fulfill({contentType:n.endsWith('.js')?'text/javascript':n.endsWith('.css')?'text/css':'text/html',body})
})
for(mode of ['original','positive','altered','wrongBoard','wrongVersion','offset','signature']){
 await page.goto(base+'/flash/v3/')
 const m=structuredClone(manifest)
 if(mode==='wrongBoard')m.board='other'
 if(mode==='wrongVersion')m.version='0.1.4'
 if(mode==='offset')m.files[3].address=0
 const payload=Buffer.from(JSON.stringify(m)),sig=crypto.sign(null,payload,privateKey)
 if(mode==='signature')sig[0]^=1
 const inputs=[payload,Buffer.from(sig.toString('base64')),...binary.map(x=>Buffer.from(x))]
 if(mode==='altered')inputs[5][2048]^=1
 await page.locator('#files').setInputFiles(['manifest.json','manifest.sig',...files].map((name,i)=>({name,mimeType:'application/octet-stream',buffer:inputs[i]})))
 await page.waitForFunction(()=>/Verified V3|Package unavailable/.test(document.querySelector('#state').textContent)).catch(async e=>{console.log(errors,await page.locator('#state').textContent());throw e})
 assert(await page.locator('#install').isDisabled())
 assert.equal(await page.locator('#ready').isVisible(),mode==='positive')
 if(mode==='positive'){
 await page.locator('#board').check()
 assert(await page.locator('#install').isDisabled())
 await page.locator('#phrase').fill('INSTALL '+board)
 assert(await page.locator('#install').isEnabled())
 // Replacing the file selection must discard both confirmation and permission to write.
 await page.locator('#files').setInputFiles([])
 await page.getByText(/Package unavailable or invalid/).waitFor()
 assert(await page.locator('#install').isDisabled())
 assert.equal(await page.locator('#phrase').inputValue(),'')
 assert(!await page.locator('#board').isChecked())
 }
 console.log('PASS',mode)
}
assert.deepEqual(errors,[])
}finally{await b.close();if(fs.existsSync(local))fs.unlinkSync(local)}
})()




