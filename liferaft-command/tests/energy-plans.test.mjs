import test from 'node:test'
import assert from 'node:assert/strict'
import {command,PASS} from './pretend.mjs'
const plan={wh:2048,soc:100,usable:90,efficiency:100,reserve:0,idle:0,start:18,days:1,panels:0,panelWatts:200,sun:5,yield:75,charging:0,chargeStart:0,chargeHours:24,cap:800,limit:0,peak:0,loads:[{name:'Server',watts:110,hours:24,duty:100,start:0,surge:0}]}
const save='power/save',read='power/plans',remove='power/remove',copy={name:'Winter',plan}
test('copies belong to one administrator and survive a restart',async t=>{
 const c=await command(t,{old:true})
 await c.owner.post('setup',{name:'Owner',code:c.setupCode,password:PASS})
 const {id}=await c.owner.post(save,copy)
 for(const role of ['operator','admin']){
  const name=role+' two',password='Another synthetic pass 893'
  await c.owner.post('users/add',{name,role,password,all_groups:true,groups:[]},201)
  const user=c.person()
  await user.post('login',{name,password})
  await user.post('account/password',{password,new_password:'A fresh example password 398'})
  if(role==='admin'){
   assert.deepEqual((await user.get(read)).items,[])
   await user.post(remove,{id},404)
  }else{
   await user.get(read,403);await user.post(save,copy,403);await user.post(remove,{id},403)
  }
 }
 await c.stop()
 const second=await command(t,{old:true,dir:c.dir})
 await second.owner.post('login',{name:'Owner',password:PASS})
 assert.deepEqual((await second.owner.get(read)).items[0].plan,plan)
 await second.owner.post(remove,{id})
 assert.deepEqual((await second.owner.get(read)).items,[])
 await second.stop()
})
test('reject malformed or excessive records without overwriting earlier saves',async t=>{
 const c=await command(t)
 for(const bad of [{extra:true},{start:0.5},{wh:-1},{days:2},{loads:[null]},{loads:Array(101).fill(plan.loads[0])},{loads:[{...plan.loads[0],surge:1}]}])
  await c.owner.post(save,{...copy,plan:{...plan,...bad}},400)
 for(let i=0;i<10;i++)await c.owner.post(save,copy)
 await c.owner.post(save,copy,400)
 assert.equal((await c.owner.get(read)).items.length,10)
})

import {restore} from '../src/system.mjs'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
test('a deliberate Command backup retains saved inputs in a separate restore',async t=>{
 const c=await command(t),passphrase='Practice backup test phrase'
 await c.owner.post(save,copy)
 const b=await c.owner.post('backups/make',{passphrase},201)
 const dir=mkdtempSync(join(tmpdir(),'lr-plan-restore-'))
 try{
  restore(join(c.dir,'backups',b.file),passphrase,dir)
  const other=await command(t,{dir,old:true})
  try{
   await other.owner.post('login',{password:PASS})
   assert.deepEqual((await other.owner.get(read)).items[0].plan,plan)
  }finally{await other.stop()}
 }finally{rmSync(dir,{recursive:true,force:true,maxRetries:5})}
})
