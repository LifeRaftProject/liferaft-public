'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readCatalogs, makeDraft, validateDraft, parse, MAX_BYTES } = require('../tools/locale-pack');
const { runDraftAdapter, fakeDraftProvider, MAX_RESPONSE_BYTES } = require('../tools/locale-draft-adapter');
const bytes = value => Buffer.from(JSON.stringify(value,null,2)+'\n');
const response = (request,status,extra={}) => Buffer.from(JSON.stringify({id:request.id,targetLocale:request.targetLocale,status,...extra}));
const catalog = readCatalogs();
const selected = makeDraft(catalog,'fr');
const macroId = selected.entries.find(e=>e.source.includes('{{address}}')).id;
const ids = selected.entries.filter(e=>!e.source.includes('{')).slice(0,14).map(e=>e.id);
function draftFor(keep) {
  const draft=makeDraft(catalog,'fr');
  for(const entry of draft.entries) if(!keep.includes(entry.id)) entry.translation=entry.source;
  return draft;
}
const resultEntry = (result,id) => parse(result.draftBytes).entries.find(e=>e.id===id);
const outcome = (result,id) => result.report.outcomes.find(e=>e.id===id).status;

test('deterministic fake adapter sees only immutable static segments, preserves exact hashes and draft identity', async()=>{
  const initial=draftFor([ids[0],macroId]); initial.entries.reverse();
  const requests=[];
  const provider=request=>{
    assert.ok(Object.isFrozen(request));
    assert.deepEqual(Object.keys(request).sort(),['id','source','sourceLocale','sourceSha256','targetLocale']);
    assert.equal(request.sourceLocale,'en'); assert.equal(request.targetLocale,'fr');
    requests.push(request.id); return fakeDraftProvider(request);
  };
  const result=await runDraftAdapter(bytes(initial),provider);
  const other=await runDraftAdapter(bytes(initial),fakeDraftProvider);
  assert.deepEqual(result.draftBytes,other.draftBytes); assert.deepEqual(result.report,other.report);
  assert.deepEqual(requests,[ids[0],macroId].sort());
  const parsed=parse(result.draftBytes), before=new Map(initial.entries.map(e=>[e.id,e]));
  assert.equal(parsed.status,'draft'); assert.equal(result.report.status,'draft');
  assert.equal(parsed.sourceSetSha256,initial.sourceSetSha256);
  assert.equal(validateDraft(catalog,parsed).filled,parsed.entries.length);
  for(const e of parsed.entries){
    assert.equal(e.source,before.get(e.id).source);
    assert.equal(e.sourceSha256,before.get(e.id).sourceSha256);
  }
  assert.match(resultEntry(result,macroId).translation,/\{\{address\}\}/);
  assert.match(resultEntry(result,ids[0]).translation,/^\[FICTIONAL DRAFT fr\]/);
  assert.equal(result.report.counts.translated,2);
  assert.equal(result.report.counts.existing,initial.entries.length-2);
});

test('partial and explicit no-translation remain missing; retry only unresolved IDs',async()=>{
  const initial=draftFor([ids[0],macroId]);
  const partial=await runDraftAdapter(bytes(initial), r=>r.id===macroId?response(r,'missing'):fakeDraftProvider(r));
  assert.equal(outcome(partial,macroId),'missing');
  assert.equal(resultEntry(partial,macroId).translation,null);
  assert.equal(outcome(partial,ids[0]),'translated');
  assert.equal(validateDraft(catalog,parse(partial.draftBytes)).missing,1);
  let calls=[];
  const retry=await runDraftAdapter(partial.draftBytes,r=>{calls.push(r.id);return fakeDraftProvider(r);});
  assert.deepEqual(calls,[macroId]); assert.equal(retry.report.counts.translated,1);
  assert.equal(resultEntry(retry,ids[0]).translation,resultEntry(partial,ids[0]).translation);
  assert.match(resultEntry(retry,macroId).translation,/\{\{address\}\}/);
});

test('malformed or mismatched responses are explicit and never overwrite earlier draft choices',async()=>{
  const invalidIds=[...ids.slice(0,8),macroId];
  const all=[...invalidIds,ids[8],ids[9],ids[10]];
  const initial=draftFor(all);
  const methods=new Map([
    [ids[0],r=>response(r,'translated',{id:'other:unknown',translation:'bad'})],
    [ids[1],r=>response(r,'translated',{targetLocale:'de',translation:'bad'})],
    [ids[2],r=>response(r,'translated',{translation:'bad',extra:true})],
    [ids[3],r=>Buffer.from('{"id":"x","id":"y"}')],
    [ids[4],r=>Buffer.alloc(MAX_RESPONSE_BYTES+1)],
    [ids[5],r=>({id:r.id,targetLocale:r.targetLocale,status:'translated',translation:'bad'})],
    [ids[6],r=>response(r,'translated',{translation:'<b>bad</b>'})],
    [ids[7],r=>response(r,'translated',{translation:null})],
    [macroId,r=>response(r,'translated',{translation:r.source.replace('{{address}}','{address}')})],
    [ids[8],r=>response(r,'error')],
    [ids[9],r=>{throw Error('fictional provider detail');}],
    [ids[10],r=>Promise.reject(Error('fictional async detail'))]
  ]);
  const result=await runDraftAdapter(bytes(initial),r=>methods.get(r.id)(r));
  for(const id of invalidIds){assert.equal(outcome(result,id),'invalid');assert.equal(resultEntry(result,id).translation,null);}
  for(const id of ids.slice(8,11)){assert.equal(outcome(result,id),'error');assert.equal(resultEntry(result,id).translation,null);}
  assert.doesNotMatch(JSON.stringify(result.report),/fictional provider detail|fictional async detail/);
  assert.equal(validateDraft(catalog,parse(result.draftBytes)).missing,all.length);
  assert.equal(result.report.counts.invalid,invalidIds.length);
  assert.equal(result.report.counts.error,3);
});

test('cancelled before dispatch and during asynchronous provider; no late mutation and explicit retry',async()=>{
  const initial=draftFor([ids[0],ids[1]]);
  const pre=new AbortController(); pre.abort();
  const stopped=await runDraftAdapter(bytes(initial),()=>assert.fail('provider should not run'),pre.signal);
  assert.equal(stopped.report.counts.cancelled,2);
  const controller=new AbortController(); let resolveLate, observed, calls=0;
  const cancelled=await runDraftAdapter(bytes(initial),(request,signal)=>{
    assert.equal(signal,controller.signal); calls++; observed=request;
    queueMicrotask(()=>controller.abort());
    return new Promise(resolve=>{resolveLate=resolve;});
  },controller.signal);
  assert.equal(calls,1); assert.equal(cancelled.report.counts.cancelled,2);
  const snapshot=Buffer.from(cancelled.draftBytes);
  resolveLate(fakeDraftProvider(observed)); await Promise.resolve();
  assert.deepEqual(cancelled.draftBytes,snapshot);
  const retry=await runDraftAdapter(cancelled.draftBytes,fakeDraftProvider);
  assert.equal(retry.report.counts.translated,2);
  assert.equal(validateDraft(catalog,parse(retry.draftBytes)).missing,0);
});

test('reject noncatalog, stale, forged, or unsupported draft before any provider call',async()=>{
  let calls=0; const provider=()=>{calls++;return Buffer.from('{}');};
  for(const mutate of [
    d=>d.entries[0].source='fictional noncatalog text',
    d=>d.entries[0].id='owner:noncatalog',
    d=>d.entries[1]=d.entries[0],
    d=>d.sourceSetSha256='0'.repeat(64),
    d=>d.targetLocale='und-Latn',
    d=>d.status='reviewed',
    d=>d.credentials='fictional'
  ]){
    const draft=draftFor([ids[0]]);mutate(draft);
    await assert.rejects(runDraftAdapter(bytes(draft),provider));
  }
  await assert.rejects(runDraftAdapter('arbitrary-path',provider));
  await assert.rejects(runDraftAdapter(Buffer.alloc(MAX_BYTES+1),provider));
  assert.equal(calls,0);
});

test('aggregate draft output remains bounded; rejected expansion leaves missing entry',async()=>{
  const id=ids[0], initial=draftFor([id]);
  let size=bytes(initial).length;
  const limit=MAX_BYTES-100;
  for(const entry of initial.entries){
    if(entry.id===id)continue;
    const tokens=(entry.source.match(/\{\{address\}\}|\{[a-z_]+\}/g)||[]).join(' ');
    const base=Buffer.byteLength(JSON.stringify(entry.translation));
    const prefixLength=Math.min(4000-tokens.length,limit-size+base-2-Buffer.byteLength(tokens));
    if(prefixLength<0)continue;
    const expanded='x'.repeat(prefixLength)+tokens;
    const delta=Buffer.byteLength(JSON.stringify(expanded))-base;
    if(delta<0)continue;
    entry.translation=expanded;size+=delta;
    if(size>=limit-10)break;
  }
  assert.equal(bytes(initial).length,size);
  assert.ok(size>MAX_BYTES-1000 && size<=MAX_BYTES);
  validateDraft(catalog,initial);
  const result=await runDraftAdapter(bytes(initial),r=>response(r,'translated',{translation:'x'.repeat(4000)}));
  assert.equal(outcome(result,id),'invalid');assert.equal(resultEntry(result,id).translation,null);
  assert.ok(result.draftBytes.length<=MAX_BYTES);
});
