import { refuse, id, name, number, whole, one, list, fields } from './check.mjs'
import { randomUUID } from 'node:crypto'
const load = {
  name: one('Refrigerator','Starlink','Life Raft','Phone','Laptop','CPAP','Fan','Radio','Lighting','Server','Custom','Radio standby','Radio receive','Radio transmit'),
  watts: number(0,1e6), hours: number(0,24), duty: number(0,100), start: whole(0,23), surge: number(0,1e7)
}
const plan = {
  wh: number(1,1e7), soc: number(0,100), usable: number(1,100), efficiency: number(1,100),
  reserve: number(0,100), idle: number(0,1e5), start: whole(0,23), days: one(1,3,7),
  panels: whole(0,999), panelWatts: number(0,5000), sun: number(0,12), yield: number(0,100),
  charging: number(0,1e6), chargeStart: whole(0,23), chargeHours: number(0,24), cap: number(0,1e6),
  limit: number(0,1e7), peak: number(0,1e7),
  loads: list(item => { fields(item,load); return !item.surge || item.surge >= item.watts },100)
}
export function energyPlans(on,{get,all,run},now){
  const permission='settings.manage'
  on('get power/plans',permission,{},(_,s)=>({
    items:all('SELECT id,name,created,inputs FROM energy_plans WHERE owner=? ORDER BY created DESC,rowid DESC',s.user)
      .map(({inputs,...item})=>({...item,plan:JSON.parse(inputs)}))
  }))
  on('power/save',permission,{shape:{name,plan:p=>!!fields(p,plan)}},(b,s)=>{
    if(get('SELECT count(*) n FROM energy_plans WHERE owner=?',s.user).n>=10)
      refuse(400,'check_these_fields',{name:'invalid'})
    const key=randomUUID()
    run('INSERT INTO energy_plans(id,owner,name,created,inputs) VALUES(?,?,?,?,?)',key,s.user,b.name.trim(),now(),JSON.stringify(b.plan))
    return {id:key}
  })
  on('power/remove',permission,{shape:{id}},(b,s)=>{
    if(!run('DELETE FROM energy_plans WHERE id=? AND owner=?',b.id,s.user).changes)refuse(404,'missing')
    return {deleted:true}
  })
}
