'use strict';
/* Source-level owner-form V8 fixture, not a browser or device. Real form,
   client, schema, message and translation code; only UI nodes/transport are synthetic. */
const test = require('node:test'), assert = require('node:assert/strict'), vm = require('node:vm');
const fs = require('node:fs'), path = require('node:path');
const LRSchema = require('../../../liferaft-shared/js/schema'), { readAll } = require('../../../liferaft-shared/js/load-schemas');
const examples = require('../../../liferaft-shared/fixtures/examples');
const clone = value => JSON.parse(JSON.stringify(value));
const backup = examples['settings-backup.json'].good[0];
const adminState = examples['admin-state.json'].good[0];
const expected = {
  en: 'Restore could not be confirmed. Some settings may have changed. Keep your backup and reload the owner page to check the settings before trying again.',
  es: 'No se pudo confirmar la recuperación. Es posible que algunos ajustes hayan cambiado. Conserve su copia de seguridad y vuelva a cargar la página del dueño para comprobar los ajustes antes de intentarlo de nuevo.'
};
const refusal = (code, status = 400) => ({ status, body: { schema: 'liferaft.error/1', error: code, field: null, retry_after: null } });
const tick = () => new Promise(resolve => setImmediate(resolve));
function harness(lang, result) {
  const nodes = new Map(), requests = [], timers = new Map();
  let timerID = 0, signedOut = 0, reset = 0, reads = 0;
  const nodeChildren = children => (Array.isArray(children) ? children.flat(Infinity) : [children]).filter(child => child && typeof child === 'object');
  const descendants = node => node.children.flatMap(child => [child, ...descendants(child)]);
  const matches = (node, selector) => {
    if (selector === '.problem') return node.className.split(' ').includes('problem');
    if (selector === '[aria-invalid]') return Object.hasOwn(node.attrs, 'aria-invalid');
    const field = /^\[data-field="([^"]+)"\]$/.exec(selector);
    return field ? node.attrs['data-field'] === field[1] : false;
  };
  function makeNode(tag, attrs = {}, children) {
    const n = { tag, attrs: {...attrs}, children: nodeChildren(children), on: attrs.on || {}, className: attrs.class || '', textContent: attrs.text || '', value: attrs.value || '', hidden: !!attrs.hidden, disabled: false, isConnected: true,
      setAttribute(k,v) { this.attrs[k]=String(v); }, removeAttribute(k) { delete this.attrs[k]; }, focus() { this.focused=true; },
      querySelectorAll(s) {return descendants(this).filter(child=>matches(child,s));}, querySelector(s) {return this.querySelectorAll(s)[0] || null;},
      reset() { reset++; for(const child of descendants(this)) if(child.tag==='input') { child.value=''; if(child.attrs.type==='file') child.files=[]; } }
    };
    if(attrs.id) nodes.set(attrs.id,n);
    return n;
  }
  const context = vm.createContext({ window:{AbortController}, AbortController, document:{addEventListener(){}}, LRSchema, SCHEMAS:readAll(),
    setTimeout: fn => { timers.set(++timerID,fn); return timerID; }, clearTimeout: id => timers.delete(id),
    fetch: (uri,options) => { requests.push({uri,options}); if(result==='offline') return Promise.reject(Error('synthetic connection lost')); if(result==='timeout') return new Promise(()=>{}); if(result==='invalid') return Promise.resolve({status:200,text:async()=>'{'}); return Promise.resolve({status:result.status,text:async()=>JSON.stringify(result.body)}); }
  });
  const src = name => fs.readFileSync(path.join(__dirname,'../src/js',name),'utf8');
  for(const name of ['base.js','client.js','owner-shared.js','admin-main.js','admin-views.js']) vm.runInContext(src(name),context);
  context.TEXT=Object.fromEntries(['en','es'].map(id=>[id,Object.assign({},...['common','owner','admin'].map(surface=>JSON.parse(fs.readFileSync(path.join(__dirname,'../src/locales',`${surface}.${id}.json`),'utf8'))))]));
  context.language=lang; context.el=makeNode; context.byId=id=>nodes.get(id)||null;
  context.clear=n=>{n.children=[];return n;}; context.add=(n,children)=>{n.children.push(...nodeChildren(children));return n;};
  context.owner.state=clone(adminState); context.owner.token='synthetic-fixture-token';
  context.watchChecks=()=>{}; context.signedOut=()=>{signedOut++;for(const n of nodes.values())n.isConnected=false;};
  const panels = context.PANELS.security();
  const restoreCard = panels.find(panel => panel.children.includes(nodes.get('restore-form')));
  const warning = restoreCard.children.find(child => child.tag === 'p').textContent;
  const file=nodes.get('restore-file'), pass=nodes.get('restore-pass');
  const selected={size:100,text:async()=>{reads++;return JSON.stringify(backup);}};
  file.files=[selected]; pass.value='fictional-test-passphrase'; nodes.get('backup-pass').value='fictional-test-passphrase';
  function parts(id) {const form=nodes.get(id);return {form,place:form.children.find(n=>n.className.split(' ').includes('message')),button:descendants(form).find(n=>n.tag==='button'&&n.attrs.type==='submit')};}
  async function submit(id='restore-form') {const {form,button,place}=parts(id);form.on.submit({preventDefault(){}});await tick();if(result==='timeout' && button.disabled){for(const [id,fn] of [...timers]){timers.delete(id);fn();}await tick();}assert.equal(button.disabled,false,'form button recovers');return {form,button,place};}
  return {warning,context,file,pass,selected,requests,submit,parts,get reset(){return reset;},get signedOut(){return signedOut;},get reads(){return reads;}};
}
function assertPreserved(h) { assert.equal(h.reset,0,'failed operation does not reset');assert.equal(h.file.files[0],h.selected,'same selected file');assert.equal(h.pass.value,'fictional-test-passphrase'); }
function assertAlert(place,text) {assert.equal(place.textContent,text);assert.equal(place.className,'message bad');assert.equal(place.attrs.role,'alert');assert.equal(place.hidden,false);}
function assertRequest(h,path='restore') {assert.equal(h.requests.length,1,'no automatic resubmission');const r=h.requests[0];assert.equal(r.uri,`/api/v1/admin/${path}`);assert.equal(r.options.method,'POST');assert.equal(r.options.headers['X-Life-Raft-Token'],'synthetic-fixture-token');assert.equal(r.options.headers['X-Life-Raft'],'1');assert.equal(r.options.credentials,'same-origin');assert.equal(r.options.redirect,'error');}
for(const lang of ['en','es']) {
  test(`restore ${lang}: show the limits of a settings file before submission`, () => {
    const h = harness(lang, 'offline');
    assert.match(h.warning, lang === 'en' ? /guest Wi-Fi.*cannot restore supplies, notes, guest messages or check-in responses/i :
      /Wi-Fi de invitados.*no recupera las provisiones, las notas, los mensajes de invitados ni las respuestas/i);
    assert.equal(h.reads, 0);
    assert.equal(h.requests.length, 0);
  });
  test(`restore ${lang}: unconfirmed storage and internal failures warn without promising unchanged settings`,async()=>{
    for(const result of [refusal('not_stored',503),refusal('internal',500)]){
      const h=harness(lang,result), {place}=await h.submit();assertAlert(place,expected[lang]);assertPreserved(h);assertRequest(h);
    }
  });
  test(`restore ${lang}: timeout, offline or unreadable response cannot prove unchanged settings`,async()=>{
    for(const result of ['timeout','offline','invalid']){
      const h=harness(lang,result),{place}=await h.submit();assertAlert(place,expected[lang]);assertPreserved(h);assertRequest(h);
    }
  });
  test(`restore ${lang}: explicit pre-write refusals retain existing error behavior`,async()=>{
    for(const [code,status] of [['wrong_passphrase',401],['damaged',400],['bad_value',400],['too_many_tries',429],['forbidden',403],['busy',429]]){
      const h=harness(lang,refusal(code,status)),{place}=await h.submit();const message=h.context.explain(new h.context.Problem('refused',status,{error:code}));assertAlert(place,message);assertPreserved(h);assertRequest(h);
    }
  });
  test(`restore ${lang}: valid response alone resets and retains success wording`,async()=>{
    const h=harness(lang,{status:200,body:clone(adminState)}),{place}=await h.submit();assert.equal(place.textContent,h.context.t('restore.done'));assert.equal(place.className,'message good');assert.equal(place.attrs.role,'status');assert.equal(h.reset,1);assert.equal(h.file.files.length,0);assert.equal(h.pass.value,'');assertRequest(h);assert.deepEqual(clone(h.context.owner.state),adminState);
  });
  test(`restore ${lang}: local file rejection never sends and unrelated backup behavior is unchanged`,async()=>{
    const h=harness(lang,refusal('not_stored',503));h.file.files=[{size:65001,text:async()=>assert.fail('oversized file read')}];await h.submit();assert.equal(h.requests.length,0);assert.equal(h.file.attrs['aria-invalid'],'true');
    h.file.files=[{size:4,text:async()=>'{'}];const {place}=await h.submit();assert.equal(h.requests.length,0);assert.equal(h.file.attrs['aria-invalid'],'true');assertAlert(place,h.context.t('error.bad_value'));
    const other=harness(lang,refusal('not_stored',503));const status=await other.submit('backup-form');assertAlert(status.place,other.context.t('error.not_stored'));assertRequest(other,'backup');assertPreserved(other);
  });
  test(`restore ${lang}: signed-out response preserves existing owner boundary without stale form message`,async()=>{
    const h=harness(lang,refusal('not_signed_in',401));const {form,place}=await h.submit();assert.equal(h.signedOut,1);assert.equal(form.isConnected,false);assert.notEqual(place.textContent,expected[lang]);assertPreserved(h);assertRequest(h);
  });
}
