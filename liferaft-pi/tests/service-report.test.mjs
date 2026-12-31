import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const {card} = createRequire(import.meta.url)('../web/static/report-review.js')
const now = Date.UTC(2034,3,8,12)
const iso = n => new Date(n).toISOString()
const report = Object.freeze({component:'post', source:'reed', status:'limited',
  incident:'ongoing', reportedAt:now-120000, retrievedAt:now-60000})
const received = patch => ({latest:{kind:'received',report:{...report,...patch}}})
const show = (reed, other={}, options={}) =>
  card({enabled:true,component:'post',now,feeds:{reed,...other},...options})
const first = patch => show(received(patch)).rows[0]

test('off by default and empty when explicitly enabled without reports',()=>{
  for(const enabled of [undefined,false,1,'true']) assert.equal(card({enabled}),null)
  const empty=card({enabled:true,component:'calls',now,feeds:{}})
  assert.deepEqual(empty.rows,[])
  assert.equal(empty.summary,'Current status unknown')
})
test('reported time, retrieval and evaluation remain distinct',()=>{
  const c=show(received())
  assert.equal(c.asOf,iso(now))
  assert.equal(c.rows[0].reportedAt,iso(report.reportedAt))
  assert.equal(c.rows[0].retrievedAt,iso(report.retrievedAt))
  assert.equal(c.summary,'Limited service reported')
  assert.equal(c.rows[0].freshness,'Recent')
  assert.match(c.note,/Local connectivity and service reachability are unknown/)
})
test('resolved is separate from component recovery',()=>{
  const r=first({incident:'resolved'})
  assert.equal(r.incident,'Incident reported resolved')
  assert.equal(r.reported,'Limited service reported')
  assert.equal(first({status:'normal'}).incident,'Incident reported ongoing')
})
test('malformed states, component mismatch and wrong source fail closed',()=>{
  for(const patch of [{status:null},{status:'OK'},{status:1},{status:['limited']},
    {status:'constructor'},{incident:'complete'},{source:'oak'},{component:'calls'}]){
    const c=show(received(patch))
    assert.equal(c.summary,'Current status unknown')
    assert.equal(c.rows[0].update,'Invalid report')
  }
})
test('no invented timestamp and no promotion of undated reports',()=>{
  for(const key of ['reportedAt','retrievedAt']){
    const c=show(received({[key]:undefined}))
    assert.equal(c.rows[0][key],null)
    assert.equal(c.rows[0].freshness,'Age unknown')
    assert.equal(c.summary,'Current status unknown')
  }
})
test('invalid and contradictory dates cannot count as recent',()=>{
  for(const patch of [{retrievedAt:NaN},{reportedAt:'123'},{reportedAt:now},
    {retrievedAt:now+1},{expiresAt:report.reportedAt},{reportedAt:-1}])
    assert.equal(first(patch).update,'Invalid report')
  for(const options of [{now:null},{maxAge:0},{maxAge:Infinity}])
    assert.throws(()=>show(received(),{},options),RangeError)
})
test('exact expiry and stale cutoff suppress normal report even after recent retrieval',()=>{
  assert.equal(first({expiresAt:now+1}).freshness,'Recent')
  assert.equal(first({reportedAt:now-3599999}).freshness,'Recent')
  for(const [patch,state] of [[{expiresAt:now},'Expired'],[{reportedAt:now-3600000},'Stale']]){
    const c=show(received({...patch,status:'normal',retrievedAt:now}))
    assert.equal(c.summary,'Current status unknown')
    assert.equal(c.rows[0].freshness,state)
    assert.equal(c.rows[0].reported,'Normal reported')
  }
})
test('conflicting status or incident stays visible regardless of source order',()=>{
  for(const patch of [{status:'normal'},{incident:'resolved'}]){
    const oak=received({source:'oak',...patch})
    const c=show(received(),{oak})
    assert.equal(c.summary,'Reports disagree')
    assert.deepEqual(c,card({enabled:true,now,component:'post',feeds:{oak,reed:received()}}))
    assert.equal(c.rows.length,2)
  }
})
test('unknown and stale sources limit summary, never outvote or hide a current report',()=>{
  for(const patch of [{status:'unknown'},{status:'normal',expiresAt:now}]){
    const c=show(received(),{oak:received({source:'oak',...patch})})
    assert.equal(c.summary,'Partial reports')
    assert.equal(c.rows.length,2)
  }
  assert.equal(show(received(),{oak:received({source:'oak'})}).summary,'Limited service reported')
})
test('failure keeps older report without resetting age or implying local connectivity',()=>{
  const prior=Object.freeze({...report,reportedAt:now-3900000})
  const c=show({prior,latest:{kind:'failed',at:now,reason:'private sample detail'}})
  const r=c.rows[0]
  assert.equal(r.update,'Refresh failed')
  assert.equal(r.attemptedAt,iso(now))
  assert.equal(r.retrievedAt,iso(prior.retrievedAt))
  assert.equal(r.reportedAt,iso(prior.reportedAt))
  assert.equal(r.freshness,'Stale')
  assert.equal(r.retained,true)
  assert.equal(c.summary,'Current status unknown')
  assert.ok(!JSON.stringify(c).includes('private sample detail'))
  assert.equal(show({latest:{kind:'failed'}}).rows[0].freshness,'No report')
})
test('bad, older, contradictory and incomplete updates preserve prior identity',()=>{
  for(const patch of [{status:'bad'},{reportedAt:now-130000},{retrievedAt:null},{status:'normal'}]){
    const c=show({prior:report,...received(patch)})
    assert.equal(c.rows[0].retained,true)
    assert.equal(c.rows[0].reported,'Limited service reported')
    assert.equal(c.summary,patch.status==='normal'?'Reports disagree':'Current status unknown')
  }
})
test('later report can resolve an incident, with no side effects',()=>{
  const c=show({prior:report,...received({reportedAt:now-1000,retrievedAt:now,incident:'resolved'})})
  assert.equal(c.rows[0].retained,false)
  assert.equal(c.rows[0].incident,'Incident reported resolved')
  assert.equal(report.incident,'ongoing')
})
