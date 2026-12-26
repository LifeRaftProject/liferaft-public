import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,generateKeyPairSync,sign,createHash} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createCommand} from '../server.mjs'

const password='Synthetic test only 12345'
async function client(t,file=':memory:'){
  let time=Date.now(),cookie='',csrf=''
  const {server,setupCode}=createCommand(file,()=>time)
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const origin='http://127.0.0.1:'+server.address().port
  async function call(path,status,body,headers={}){
    const r=await fetch(origin+'/api/v1/'+path,{method:body?'POST':'GET',headers:{
      cookie,origin,'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':randomUUID(),...headers},body:JSON.stringify(body)})
    const j=await r.json()
    assert.equal(r.status,status,path+' '+j.error?.code)
    if(j.csrf){csrf=j.csrf;cookie=r.headers.get('set-cookie')?.split(';')[0]||cookie}
    return j
  }
  return {origin,call,advance:n=>time+=n,setup:()=>call('setup',200,{code:setupCode,password}),
    token:(headers)=>call('enrollment/tokens',201,{product_type:'Mini',ttl_sec:600},headers)}
}
test('static allowlist and owner isolation',async t=>{
  const {origin,call,setup}=await client(t)
  for(const path of ['/fixtures/devices.json','/js/mock-api.js','/server.mjs','/command.sqlite'])
    assert.equal((await fetch(origin+path)).status,404)
  for(const path of ['/','/tokens.css','/style.css','/app.js','/icon.png']){
    const r=await fetch(origin+path)
    assert.equal(r.status,200)
    assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/)
    await r.arrayBuffer()
  }
  await call('devices',401)
  await call('setup',403,{password,code:'wrong'})
  await setup()
  await call('setup',403,{password})
  await call('logout',403,{}, {origin:'https://elsewhere.invalid'})
  await call('logout',403,{}, {'X-CSRF-Token':'wrong'})
  await call('commands',404,{action:'emergency'})
  await call('logout',200,{})
  await call('devices',401)
})
test('login throttling and idle expiry',async t=>{
  const {call,setup,advance}=await client(t)
  await setup()
  await call('logout',200,{})
  for(let i=0;i<5;i++)await call('login',401,{password:password+'oops'})
  await call('login',429,{password})
  advance(61000)
  await call('login',200,{password})
  advance(900000)
  await call('devices',401)
})
test('pairing cancellation, idempotency, expiry and reauthentication',async t=>{
  const {call,setup,advance,token}=await client(t)
  await setup()
  const headers={'Idempotency-Key':randomUUID()}
  const p=await token(headers)
  assert.deepEqual(await token(headers),p)
  await call('enrollment/cancel',409,p,headers)
  await call('enrollment/cancel',200,p)
  await call('enrollment/commit',410,p)
  const q=await token()
  advance(600000)
  await call('enrollment/commit',410,q)
  await call('devices',200)
  advance(300000)
  await call('enrollment/tokens',403,{product_type:'Mini',ttl_sec:600})
})
test('synthetic device proof, independent approval, replay denial, persistence and revocation',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'lr-command-'))

  const file=join(dir,'test.db')
  const {call,setup,token}=await client(t,file)
  await setup()
  const {token_id,pairing_code}=await token()
  const {publicKey,privateKey}=generateKeyPairSync('ed25519')
  const der=publicKey.export({type:'spki',format:'der'})
  const fingerprint=createHash('sha256').update(der).digest('hex')
  const message=['liferaft-command-v1',token_id,pairing_code,'Mini'].join('\n')
  const b={token_id,pairing_code,public_key:der.toString('base64'),signature:sign(null,Buffer.from(message),privateKey).toString('base64')}
  await call('enrollment/claim',403,{...b,signature:'AAAA'},{cookie:''})
  await call('enrollment/claim',202,b,{cookie:''})
  await call('enrollment/claim',403,b,{cookie:''})
  const review=await call('devices',200)
  assert.equal(review.items.length,0)
  assert.equal(review.pending[0].fingerprint,fingerprint)
  assert.ok(!JSON.stringify(review).includes(pairing_code))
  const approval={token_id,name:'Test Mini',confirmed_fingerprint:fingerprint}
  await call('enrollment/commit',400,{...approval,confirmed_fingerprint:'incorrect'})
  const {device}=await call('enrollment/commit',201,approval)
  await call('enrollment/commit',410,approval)
  const other=await client(t,file)
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  await other.call('login',200,{password})
  const list=await other.call('devices',200)
  assert.equal(list.items[0].readiness,'UNKNOWN')
  await other.call('devices/revoke',200,{device_id:device.id})
  assert.ok((await call('devices',200)).items[0].revoked)
})

