import test from 'node:test'
import assert from 'node:assert/strict'
import {command} from './pretend.mjs'
const path='integrations/read',body={id:'home_assistant'}
const config={enabled:true,url:'http://example.invalid',secret:'synthetic-key-only',entities:['binary_sensor.wan','binary_sensor.grid','sensor.battery','sensor.battery']}
test('read only snapshot distinguishes old state, missing time and recovery',async t=>{
 const time=Date.parse('2026-12-01T00:00:00Z')
 let mode=0,reads=0
 const c=await command(t,{time,options:{fetcher:async(url,o)=>{
  assert.equal(o.method??'GET','GET');assert.equal(o.redirect,'error');reads++
  const id=url.split('.').pop()
  if(mode===2)throw Error('offline')
  const state=mode===1?'unknown':id==='battery'?'9':'off'
  const last_updated=mode===3?new Date(time).toISOString():id==='wan'?new Date(time-(mode===4?900000:0)).toISOString():id==='grid'?null:new Date(time+1800000).toISOString()
  return Response.json({state,last_updated,attributes:{secret:'must stay private'}})
 }}})
 await c.owner.post('integrations/home',config)
 const read=async()=> (await c.owner.post(path,body)).items
 const initial=await read()
 assert.equal(reads,3)
 assert.deepEqual(initial.map(x=>x.freshness),['recent','unknown','unknown'])
 assert(!JSON.stringify(initial).includes('must stay private'))
 mode=4
 assert.equal((await read())[0].freshness,'stale')
 mode=1;assert((await read()).every(x=>x.freshness==='unavailable'))
 mode=2;assert.equal(await c.owner.code(path,body),'home_assistant_unreachable')
 mode=3;assert((await read()).every(x=>x.freshness==='recent'))
})
test('disabling access cancels the batch and discards a late response',async t=>{
 const begun=Promise.withResolvers(),pending=Promise.withResolvers()
 let count=0
 const c=await command(t,{options:{fetcher:async(url,o)=>{count++;begun.resolve(o.signal);return pending.promise}}})
 await c.owner.post('integrations/home',config)
 const read=c.owner.code(path,body)
 const signal=await begun.promise
 await c.owner.post('integrations/home',{...config,enabled:false,secret:''})
 pending.resolve(Response.json({state:'late'}))
 assert(signal.aborted);assert.equal(await read,'integration_off')
 assert.equal(await c.owner.code(path,body),'integration_off')
 assert.equal(count,1)
})
test('simulated WAN, grid, reserve and hub outage do not initiate any actions',async t=>{
 const time=Date.parse('2026-12-01T00:00:00Z')
 let sample=time,values=['on','on','95','on'],count=0
 const entities=['binary_sensor.wan','binary_sensor.grid','sensor.battery','binary_sensor.hub']
 const c=await command(t,{time,options:{fetcher:async(url,options)=>{
  const i=entities.indexOf(url.split('/').pop())
  assert(i>=0);assert.equal(options.method??'GET','GET');count++
  return Response.json({state:values[i],last_updated:new Date(sample).toISOString()})
 }}})
 await c.owner.post('integrations/home',{...config,entities})
 const read=async()=> (await c.owner.post(path,body)).items
 assert.deepEqual((await read()).map(x=>x.state),values)
 values=['off','off','9','off']
 c.advance(1000);sample=c.now()
 assert.deepEqual((await read()).map(x=>x.state),values)
 c.advance(899999)
 assert((await read()).every(x=>x.freshness==='recent'))
 c.advance(1)
 assert((await read()).every(x=>x.freshness==='stale'&&x.checked===c.now()))
 values=['on','on','60','unavailable'];sample=c.now()
 assert.deepEqual((await read()).map(x=>x.freshness),['recent','recent','recent','unavailable'])
 values[3]='on'
 assert((await read()).every(x=>x.freshness==='recent'))
 assert.equal(count,24)
})
test('malformed date and streamed size limit',async t=>{
 let stream=false,cancelled=false
 const time=Date.parse('2026-03-01T00:00:00Z')
 const c=await command(t,{time,options:{fetcher:async()=>stream?
  new Response(new ReadableStream({pull(controller){controller.enqueue(new Uint8Array(33000))},cancel(){cancelled=true}})):
  Response.json({state:'on',last_updated:'2026-02-29T00:00:00Z'})}})
 await c.owner.post('integrations/home',{...config,entities:['binary_sensor.wan']})
 assert.equal((await c.owner.post(path,body)).items[0].freshness,'unknown')
 stream=true
 assert.equal(await c.owner.code(path,body),'answer_too_large')
 assert(cancelled)
})
