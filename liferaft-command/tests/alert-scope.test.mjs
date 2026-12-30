import test from 'node:test'
import assert from 'node:assert/strict'
import { openStore } from '../src/store.mjs'
import { fleet } from '../src/fleet.mjs'
import { routes } from '../src/routes.mjs'
import { may } from '../src/accounts.mjs'

test('oldest visible open alert remains counted after newer unrelated check-ins are missed',t=>{
 let time=1800000000000
 const now=()=>time,store=openStore(':memory:',now)
 t.after(()=>store.db.close())
 const devices=fleet(store,now,{})
 const table=routes({store,fleet:devices,now,dirs:{import:'fixture'}})
 const s={user:'user',role:'operator',all:false}
 const summary=session=>table.get('get readiness').handler({},session)
 store.run("INSERT INTO users(id,name,role,salt,digest,created,all_groups) VALUES('user','fiction','operator','',X'',?,0)",now())
 store.run("INSERT INTO groups VALUES('one','one','')")
 store.run("INSERT INTO user_groups VALUES('user','one')")
 const device=id=>store.run("INSERT INTO devices(id,name,product,enrolled,seen,next_at) VALUES(?,?,'Pi',?,?,?)",id,id,now()-900000,now()-800000,now()-740000)
 device('A')
 store.run("INSERT INTO group_devices VALUES('one','A')")
 assert.equal(summary(s).alerts,1)
 time+=1000
 for(let i=0;i<300;i++)device('B'+i)
 const a=summary(s),global=summary({role:'admin',all:true}),rows=table.get('get alerts').handler({},s).items
 const open=store.get('SELECT count(*) n FROM alerts WHERE closed IS NULL').n
 console.log({open,global:global.alerts,scopedDevices:a.devices,missed:a.contact.missed,scopedAlerts:a.alerts,scopedList:rows.length})
 assert.equal(open,301);assert.equal(a.contact.missed,1);assert.equal(a.alerts,1)
 assert.deepEqual(rows.map(row=>row.device_id),['A'])
 assert.equal(global.alerts,301)
 assert.equal(table.get('get alerts').handler({},{role:'admin',all:true}).items.length,300)
 store.run("INSERT INTO groups VALUES('two','two','')")
 store.run("INSERT INTO user_groups VALUES('user','two')")
 store.run("INSERT INTO group_devices SELECT 'two',id FROM devices")
 store.run("INSERT INTO alerts(id,kind,level,opened) VALUES('general','other','info',?)",now())
 assert.equal(summary(s).alerts,301)
 assert.equal(summary({role:'admin',all:true}).alerts,302)
 assert.equal(table.get('get alerts').handler({},s).items.length,300)
 store.run("UPDATE devices SET seen=?,next_at=? WHERE id='A'",now(),now()+60000)
 assert.equal(summary(s).alerts,300)
})
