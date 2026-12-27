import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { command, PASS } from './pretend.mjs'
test('independent servers and restart in a path with spaces and Unicode',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'Life Raft estación 安全 '))
 const first=await command(t,{dir})
 try{
  await first.owner.post('integrations/home',{enabled:false,url:'http://example.invalid',entities:['sensor.demo_water']})
  const other=await command(t)
  assert.notEqual(first.origin,other.origin)
  const read=async c=>(await c.owner.get('integrations')).items.find(x=>x.id==='home_assistant')
  assert(!JSON.stringify(await read(other)).includes('demo_water'))
  await first.stop()
  const next=await command(t,{dir,old:true})
  try{
   await next.owner.post('login',{password:PASS})
   assert.deepEqual((await read(next)).config.entities,['sensor.demo_water'])
  }finally{await next.stop()}
 }finally{await first.stop();rmSync(dir,{recursive:true,force:true,maxRetries:5})}
})
