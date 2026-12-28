'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { makeDraft, validateDraft, sourceInventory, canonicalLocale, parse, readCatalogs, MAX_BYTES } = require('../tools/locale-pack');

const sample = () => ({
  setup: { 'ready': 'Ready' },
  owner: { 'count': '{n} of {total}: {n}' },
  guest: { 'welcome': 'Welcome', 'duplicate': 'Ready' },
  common: { 'done': 'Done', 'attribution': 'Fictional creator', 'footer': 'Created by Fictional Person' },
  admin: { 'warning': 'Keep {name} safe' }
});
const clone = value => JSON.parse(JSON.stringify(value));
const run = (args, input) => spawnSync(process.execPath, [path.join(__dirname, '../tools/locale-pack.js'), ...args], { input, encoding: 'utf8', maxBuffer: MAX_BYTES * 2 });

test('deterministic static ids and hashes; omit attribution fields and their text', () => {
  const a = makeDraft(sample(), 'PT-br');
  const b = makeDraft(Object.fromEntries(Object.entries(sample()).reverse().map(([k,v]) => [k,Object.fromEntries(Object.entries(v).reverse())])), 'pt-BR');
  assert.deepEqual(a,b);
  assert.equal(a.targetLocale,'pt-BR');
  assert.deepEqual(a.entries.map(e=>e.id), ['admin:warning','common:done','guest:duplicate','guest:welcome','owner:count','setup:ready']);
  assert.equal(a.sourceSetSha256.length,64);
  assert.equal(a.entries.find(e=>e.id==='guest:duplicate').sourceSha256,a.entries.find(e=>e.id==='setup:ready').sourceSha256);
  assert.doesNotMatch(JSON.stringify(a), /Fictional|attribution|footer/i);
  assert.equal(sourceInventory(sample()).excludedCount,2);
  assert.equal(validateDraft(sample(),a).missing,6);
});

test('accept partial and reordered draft translations, never claim review', () => {
  const d=makeDraft(sample(),'zh-hant');
  d.entries.find(e=>e.id==='owner:count').translation='{total} 中的 {n}：{n}';
  d.entries.find(e=>e.id==='guest:welcome').translation='歡迎';
  d.entries.reverse();
  assert.deepEqual(validateDraft(sample(),d), {
    schema:d.schema,targetLocale:'zh-Hant',status:'draft',sourceSetSha256:d.sourceSetSha256,total:6,filled:2,missing:4,excludedCount:2
  });
});

test('reject malformed, noncanonical, unsupported and extension tags', () => {
  for (const tag of ['fr','AR','zh-hans','PT-br','es-419','sr-Latn-RS','en-GB','sl-rozaj-biske']) assert.ok(canonicalLocale(tag));
  for (const tag of ['en','und','und-Latn','mul','mul-Latn','zxx','zxx-US','mis','mis-Latn','qaa','qtz','qaa-Latn','qtz-US','../fr','fr_FR','fr--CA','fr-u-ca-gregory','x-private','fr-x-test','']) assert.throws(()=>canonicalLocale(tag));
  const draft=makeDraft(sample(),'fr'); draft.targetLocale='FR';
  assert.throws(()=>validateDraft(sample(),draft), /envelope/);
});

test('reject missing, duplicate, unknown ids and extra or forged envelope/entry fields', () => {
  const original=makeDraft(sample(),'fr');
  for (const mutate of [
    d=>d.entries.pop(), d=>d.entries.push(clone(d.entries[0])),
    d=>d.entries[1]=clone(d.entries[0]), d=>d.entries[0].id='owner:unknown',
    d=>d.entries[0].reviewed=true, d=>delete d.entries[0].translation,
    d=>d.status='reviewed', d=>d.sourceLocale='es', d=>d.schema='other',
    d=>d.reviewed=true, d=>d.sourceSetSha256='0'.repeat(64),
    d=>d.entries[0].sourceSha256='0'.repeat(64), d=>d.entries[0].source='Changed'
  ]) { const d=clone(original); mutate(d); assert.throws(()=>validateDraft(sample(),d)); }
  for (const mutate of [c=>c.guest.welcome+='!', c=>c.guest.new='New', c=>delete c.setup.ready]) {
    const c=sample(); mutate(c); assert.throws(()=>validateDraft(c,original), /source set/);
  }
});

test('reject broken, extra, duplicated placeholders, controls, malformed text and markup', () => {
  for (const bad of ['{n} of {total}', '{n} {n} {n} {total}', '{n} {n} {other}', '{n} {n} {total} {}',
    '{n} {n} {total}\u0000', '{n} {n} {total}\u202e', '{n} {n} {total}\uD800', '<b>{n} {n} {total}</b>',
    '', ' '.repeat(5), 'x'.repeat(4097), 7]) {
    const d=makeDraft(sample(),'fr'); d.entries.find(e=>e.id==='owner:count').translation=bad;
    assert.throws(()=>validateDraft(sample(),d));
  }
  const d=makeDraft(sample(),'ar'); d.entries.find(e=>e.id==='owner:count').translation='{total} من {n} إلى {n}';
  assert.equal(validateDraft(sample(),d).filled,1);
});

test('preserve the existing build-time address macro distinctly from runtime placeholders', () => {
  const c=sample(); c.guest.link='Visit http://{{address}}/ ({name})';
  const newDraft=()=>makeDraft(c,'fr');
  const valid=newDraft(); valid.entries.find(e=>e.id==='guest:link').translation='Visitez http://{{address}}/ ({name})';
  assert.equal(validateDraft(c,valid).filled,1);
  for (const v of ['Visitez http://{address}/ ({name})','Visitez http://{{other}}/ ({name})','Visitez http://{{address}}/']) {
    const d=newDraft(); d.entries.find(e=>e.id==='guest:link').translation=v;
    assert.throws(()=>validateDraft(c,d));
  }
});

test('strict bounded UTF-8 JSON rejects duplicate keys including escaped aliases', () => {
  for (const text of ['{"x":1,"x":2}','{"x":1,"\\u0078":2}','{"x":[{"a":1,"a":2}]}','[', '[[[[[[[[[0]]]]]]]]]']) {
    assert.throws(()=>parse(Buffer.from(text)));
  }
  assert.throws(()=>parse(Buffer.from([0xc3,0x28])),/UTF-8/);
  assert.throws(()=>parse(Buffer.alloc(MAX_BYTES+1)),/size/);
  assert.deepEqual(parse(Buffer.from('{"a":[{"b":"a,{}:[]","c":2},{"b":"x","c":3}],"b":true}')), {a:[{b:'a,{}:[]',c:2},{b:'x',c:3}],b:true});
});

test('actual fixed catalog inventory and local CLI round trip; no arbitrary path', () => {
  const catalogs=readCatalogs(), inventory=sourceInventory(catalogs);
  assert.ok(inventory.entries.length > 500);
  const a=run(['export','fr']);
  assert.equal(a.status,0,a.stderr);
  assert.deepEqual(JSON.parse(a.stdout),makeDraft(catalogs,'fr'));
  const b=run(['validate'],a.stdout);
  assert.equal(b.status,0,b.stderr);
  assert.equal(JSON.parse(b.stdout).total,inventory.entries.length);
  assert.equal(JSON.parse(b.stdout).missing,inventory.entries.length);
  assert.equal(JSON.parse(b.stdout).status,'draft');
  assert.equal(run(['export','fr','/arbitrary/path']).status,1);
  assert.equal(run(['validate','/arbitrary/path']).status,1);
  assert.equal(run(['validate'],'{"x":1,"x":2}').status,1);
  assert.equal(run(['validate'],Buffer.alloc(MAX_BYTES+1,32)).status,1);
});
