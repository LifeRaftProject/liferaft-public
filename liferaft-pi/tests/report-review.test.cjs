const {test} = require('node:test')
const assert = require('node:assert/strict')
const {review,attach} = require('../web/static/report-review.js')
const now = Date.UTC(2041,3,17,9,35)
const at = minute => now + (minute-35)*60000
const key = (identifier,min,sender='Lark') => ({sender, identifier, sent:at(min)})
const a = {...key('a',0),kind:'Alert',refs:[],summary:'First',expiresAt:at(60)}
const b = {...key('b',10),kind:'Update',refs:[key('a',0)],summary:'Changed'}
const c = {...key('c',20),kind:'Cancel',refs:[key('b',10)],summary:'Withdrawn'}
const input = {schema:'liferaft-report-v1',type:'weather',area:'Paper Bay',coverage:'partial',
  maxAge:900000,retrievedAt:at(30),messages:[a,b,c]}
const show = (messages,options={})=>review({...input,messages,...options},now).join('\n')

test('arrival order independent and exact repeat collapses',()=>{
  const ordered=show([a,b,c])
  assert.equal(ordered,show([c,b,a,b]))
  assert.match(ordered,/First.*Update referenced/)
  assert.match(ordered,/Changed.*Cancellation referenced/)
  assert.match(ordered,/Current conditions unknown/)
})
test('missing predecessor and mismatched sender or sent cannot close another notice',()=>{
  for(const patch of [{sender:'Finch'},{sent:at(11)}]){
    const result=show([a,{...b,...patch},c])
    assert.match(result,/Earlier message missing/)
    assert.doesNotMatch(result,/Cancellation referenced/)
  }
  assert.match(show([c]),/Earlier message missing/)
  assert.doesNotMatch(show([a,c]),/Cancellation referenced/)
})
test('older target, mixed references, competing successors and missing flood links',()=>{
  const older={...c,refs:[key('a',0)]}
  assert.doesNotMatch(show([a,b,older]),/Changed.*Cancellation referenced/)
  assert.match(show([a,b,older]),/Competing references/)
  const mixed=show([a,b,{...c,refs:[key('b',10),key('h',3)]}])
  assert.match(mixed,/Earlier message missing/)
  assert.match(mixed,/Changed.*Cancellation referenced/)
  assert.match(show([a,{...b,refs:[]}]),/Relationship unknown/)
})
test('same triple with incompatible text never selects a winner',()=>{
  const result=show([b,{...b,summary:'Other'},c])
  assert.match(result,/Conflicting copies/)
  assert.doesNotMatch(result,/Changed|Other|Cancellation referenced/)
})
test('empty and incomplete snapshots, failure and freshness boundaries',()=>{
  assert.match(show([]),/No messages/)
  assert.match(show([]),/partial/)
  assert.match(show([a],{retrievedAt:at(20),failedAt:at(31)}),/09:20.*Stale[\s\S]*failed: .*09:31/)
  for(const opts of [{retrievedAt:null},{retrievedAt:at(36)},{maxAge:null}])
    assert.match(show([a],opts),/Freshness unknown/)
  assert.match(show([{...a,expiresAt:now}]),/Report expired/)
  assert.match(show([{...a,effectiveAt:at(36)}]),/Not yet effective/)
  assert.match(show([b]),/Validity unknown/)
})
test('invalid types, oversized lists and impossible references',()=>{
  assert.throws(()=>show(Array(65).fill(a)))
  assert.throws(()=>show([{...a,kind:'Clear'}]))
  assert.throws(()=>show([{...b,refs:[{}]}]))
  assert.match(show([{...b,refs:[key('b',10)]}]),/Relationship uncertain/)
  assert.match(show([{...a,sent:at(31)}]),/Time inconsistent/)
})
test('optional service review carries forward only the supplied prior report',()=>{
  const config={schema:input.schema,type:'service',component:'Paper Link'}
  assert.deepEqual(review(config,now),['Service display off'])
  const prior={component:config.component,source:'Desk',reportedAt:at(-30),retrievedAt:at(29),status:'limited',incident:'resolved'}
  const result=review({...config,enabled:true,feeds:{Desk:{prior,latest:{kind:'failed',at:now}}}},now).join(' ')
  assert.match(result,/Previous report.*Limited service reported.*resolved.*Stale.*Refresh failed/)
  assert.match(result,/08:30.*09:29.*09:35/)
})
test('file panel renders text only, clears on close, rejects oversized and delayed files',async()=>{
  const elements={}
  const doc={getElementById:id=>elements[id]??={addEventListener(k,f){this[k]=f},
    replaceChildren(){this.lines=[]},append(p){this.lines.push(p.textContent)}},createElement:()=>({})}
  attach(doc)
  const panel=elements['report-review'],file=elements['report-file'],status=elements['report-status']
  panel.open=true
  const bytes=new TextEncoder().encode(JSON.stringify({...input,area:'<example>'}))
  file.files=[{size:bytes.length,arrayBuffer:async()=>bytes}]
  await file.change()
  const output=elements['report-results']
  assert.match(output.lines[0],/<example>/)
  file.files=[{size:65537}]
  await file.change()
  assert.deepEqual(output.lines,[])
  assert.match(status.textContent,/Cannot read/)
  let done
  file.files=[{size:bytes.length,arrayBuffer:()=>new Promise(resolve=>{done=resolve})}]
  const pending=file.change()
  panel.open=false
  panel.toggle()
  done(bytes)
  await pending
  assert.deepEqual(output.lines,[])
  assert.equal(status.textContent,'')
})

test('both documented example files render',()=>{
  const fs=require('node:fs')
  const examples=Array.from(fs.readFileSync(require('node:path').join(__dirname,'../REPORTS.md'),'utf8').matchAll(/```json\n([^]*?)\n```/g),m=>JSON.parse(m[1]))
  assert.equal(examples.length,2)
  assert.match(review(examples[0],now).join(' '),/Previous report.*Refresh failed/)
  assert.match(review(examples[1],now).join(' '),/Report expired.*Cancellation referenced/)
})
