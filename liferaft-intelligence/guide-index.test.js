'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict')
const {lookup,catalog}=require('./guide-index')
test('all bilingual Mini references have matching identifiers and sources',()=>{
 const ids=lang=>catalog(lang).map(g=>g.id).sort()
 assert.deepEqual(ids('en'),ids('es'))
 assert.equal(new Set(ids('en')).size,61)
 for(const lang of ['en','es'])for(const g of catalog(lang)){
  assert(g.sources.length>0&&g.section&&g.verified&&g.sourceHash)
  assert(lookup(g.title,lang,{limit:10}).some(row=>row.id===g.id),g.id)
 }
})
test('only pinned public references and full query matches',()=>{
 assert.equal(lookup('water storage')[0].id,'water-store')
 assert.equal(lookup('apagon','es')[0].id,'check-power')
 assert.equal(lookup('power outage')[0].section,'checklists')
 assert.deepEqual(lookup('water secret private note'),[])
 assert.deepEqual(lookup('invent an answer'),[])
 assert.throws(()=>catalog('../private'),/language/)
 assert.throws(()=>catalog('en',f=>{const bytes=require('fs').readFileSync(f);bytes[12]^=1;return bytes}),/unreviewed/)
})
test('review age is distinct from validity of the advice',()=>{
 const review=now=>lookup('water','en',{now:Date.parse(now)})[0].review
 assert.equal(review('2028-01-01'),'review due')
 assert.equal(review('2026-12-27'),'within review window')
 assert.equal(review('2000-01-01'),'date unknown')
})
