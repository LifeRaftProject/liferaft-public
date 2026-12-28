'use strict';
/* Source-level owner form fixture, not a browser. Actual notice forms,
   confirmation, client/schema handling, translations and message code. */
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const LRSchema=require('../../../liferaft-shared/js/schema'),{readAll}=require('../../../liferaft-shared/js/load-schemas');
const examples=require('../../../liferaft-shared/fixtures/examples');const clone=v=>JSON.parse(JSON.stringify(v));
const initial=clone(examples['admin-state.json'].good[0]);initial.announcements[0].posted=null;initial.announcements[0].expires=null;
const notice=initial.announcements[0];
const expected={en:'Notice change could not be confirmed. The saved notices may differ from the current list and may appear differently after a restart. Review the notices before making another change.',es:'No se pudo confirmar el cambio del aviso. Los avisos guardados pueden ser distintos de la lista actual y pueden aparecer de otra manera después de un reinicio. Revise los avisos antes de hacer otro cambio.'};
const refusal=(error,status)=>({status,body:{schema:'liferaft.error/1',error,field:null,retry_after:null}});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function harness(lang,result,edit=false){
  const nodes=new Map(),requests=[],timers=new Map(),redraws=[];let nextTimer=0,signedOut=0;
  const nested=children=>(Array.isArray(children)?children.flat(Infinity):[children]).filter(child=>child&&typeof child==='object');
  const desc=node=>node.children.flatMap(child=>[child,...desc(child)]);
  function matches(node,s){
    if(s==='.problem')return node.className.split(' ').includes('problem');
    if(s==='[aria-invalid]')return Object.hasOwn(node.attrs,'aria-invalid');
    const attr=/^\[(data-field|data-testid)="([^"]+)"\]$/.exec(s);if(attr)return node.attrs[attr[1]]===attr[2];
    const radio=/^input\[name="([^"]+)"\]:checked$/.exec(s);return !!radio&&node.tag==='input'&&node.attrs.name===radio[1]&&node.checked;
  }
  function makeNode(tag,attrs={},children){
    const n={tag,attrs:{...attrs},children:nested(children),on:attrs.on||{},className:attrs.class||'',textContent:attrs.text||'',value:attrs.value==null?'':String(attrs.value),checked:!!attrs.checked,hidden:!!attrs.hidden,disabled:false,isConnected:true,
      setAttribute(k,v){this.attrs[k]=String(v);},removeAttribute(k){delete this.attrs[k];},focus(){this.focused=true;},querySelectorAll(s){return desc(this).filter(child=>matches(child,s));},querySelector(s){return this.querySelectorAll(s)[0]||null;}
    };if(attrs.id)nodes.set(attrs.id,n);return n;
  }
  const context=vm.createContext({window:{AbortController},AbortController,document:{addEventListener(){}},LRSchema,SCHEMAS:readAll(),
    setTimeout:fn=>{timers.set(++nextTimer,fn);return nextTimer;},clearTimeout:id=>timers.delete(id),
    fetch:(uri,options)=>{requests.push({uri,options});if(result==='offline')return Promise.reject(Error('synthetic connection lost'));if(result==='timeout')return new Promise(()=>{});if(result==='invalid')return Promise.resolve({status:200,text:async()=>'{'});return Promise.resolve({status:result.status,text:async()=>JSON.stringify(result.body)});}
  });
  const src=name=>fs.readFileSync(path.join(__dirname,'../src/js',name),'utf8');
  for(const name of ['base.js','client.js','owner-shared.js','notice-card.js','admin-main.js','admin-views.js'])vm.runInContext(src(name),context);
  context.TEXT=Object.fromEntries(['en','es'].map(id=>[id,Object.assign({},...['common','owner','admin'].map(surface=>JSON.parse(fs.readFileSync(path.join(__dirname,'../src/locales',`${surface}.${id}.json`),'utf8'))))]));
  context.language=lang;context.el=makeNode;context.byId=id=>nodes.get(id)||null;context.clear=n=>{n.children=[];return n;};context.add=(n,children)=>{n.children.push(...nested(children));return n;};
  context.owner.state=clone(initial);context.owner.token='synthetic-fixture-token';context.owner.tab='notices';context.watchChecks=()=>{};context.signedOut=()=>{signedOut++;for(const n of nodes.values())n.isConnected=false;};context.showTab=(tab,keep)=>redraws.push({tab,keep});
  const panels=context.PANELS.notices();
  if(edit){const editButton=desc(panels[1]).find(n=>n.attrs['data-edit']===notice.id);editButton.on.click();}
  const form=nodes.get('notice-form'),title=nodes.get('notice-title-en'),message=nodes.get('notice-message-en');title.value='Fictional draft title';message.value='Fictional draft message';
  const place=form.children.find(n=>n.className.split(' ').includes('message')),button=desc(form).find(n=>n.tag==='button'&&n.attrs.type==='submit'),list=nodes.get('notice-list'),listPlace=nodes.get('notice-message');
  async function flush(){await tick();if(result==='timeout'){for(const[id,fn]of[...timers]){timers.delete(id);fn();}await tick();}}
  async function submit(){form.on.submit({preventDefault(){}});await flush();assert.equal(button.disabled,false,'form control recovers');}
  async function remove(confirm=true){const removeButton=desc(list).find(n=>n.attrs['data-remove']===notice.id);removeButton.on.click();assert.equal(requests.length,0,'confirmation is required');const confirmButton=list.querySelector(`[data-testid="confirm-${confirm?'yes':'no'}"]`);assert.ok(confirmButton);confirmButton.on.click();await flush();}
  return{context,requests,redraws,form,button,place,listPlace,title,message,submit,remove,get signedOut(){return signedOut;}};
}
function request(h,method){assert.equal(h.requests.length,1,'one explicit request only');const r=h.requests[0];assert.equal(r.options.method,method);assert.equal(r.uri,'/api/v1/admin/announcements'+(method==='POST'?'':'/'+notice.id));assert.equal(r.options.headers['X-Life-Raft-Token'],'synthetic-fixture-token');assert.equal(r.options.headers['X-Life-Raft'],'1');assert.equal(r.options.credentials,'same-origin');assert.equal(r.options.redirect,'error');if(method!=='DELETE'){const b=JSON.parse(r.options.body);assert.equal(b.title.en,'Fictional draft title');assert.equal(b.message.en,'Fictional draft message');}}
function alert(place,text){assert.equal(place.textContent,text);assert.equal(place.className,'message bad');assert.equal(place.attrs.role,'alert');assert.equal(place.hidden,false);}
function preserved(h){assert.equal(h.title.value,'Fictional draft title');assert.equal(h.message.value,'Fictional draft message');assert.equal(h.redraws.length,0);assert.deepEqual(clone(h.context.owner.state),initial);}
for(const lang of ['en','es']){
  test(`notice ${lang}: dispatched create and edit storage refusal cannot promise old notices unchanged`,async()=>{for(const edit of [false,true]){const h=harness(lang,refusal('not_stored',503),edit);await h.submit();alert(h.place,expected[lang]);request(h,edit?'PUT':'POST');preserved(h);}});
  test(`notice ${lang}: dispatched edit response uncertainty warns without resubmission`,async()=>{for(const problem of [refusal('internal',500),'timeout','offline','invalid']){const h=harness(lang,problem,true);await h.submit();alert(h.place,expected[lang]);request(h,'PUT');preserved(h);}});
  test(`notice ${lang}: confirmed delete uncertainty warns without another deletion or list redraw`,async()=>{for(const problem of [refusal('not_stored',503),refusal('internal',500),'timeout','offline','invalid']){const h=harness(lang,problem);await h.remove();alert(h.listPlace,expected[lang]);request(h,'DELETE');preserved(h);}});
  test(`notice ${lang}: actual pre-write refusals and cancellation retain ordinary behavior`,async()=>{for(const [code,status] of [['bad_value',400],['not_found',404],['forbidden',403],['busy',429]]){const h=harness(lang,refusal(code,status),true);await h.submit();const text=h.context.explain(new h.context.Problem('refused',status,{error:code}));alert(h.place,text);request(h,'PUT');preserved(h);const d=harness(lang,refusal(code,status));await d.remove();alert(d.listPlace,text);request(d,'DELETE');preserved(d);}const empty=harness(lang,refusal('not_stored',503));empty.title.value='';await empty.submit();assert.equal(empty.requests.length,0);assert.equal(empty.title.attrs['aria-invalid'],'true');const cancel=harness(lang,refusal('not_stored',503));await cancel.remove(false);assert.equal(cancel.requests.length,0);});
  test(`notice ${lang}: valid state response retains normal create, edit and remove success`,async()=>{for(const method of ['POST','PUT','DELETE']){const changed=clone(initial);changed.announcements=method==='DELETE'?[]:[{...notice,title:{en:'Fictional draft title'},message:{en:'Fictional draft message'}}];const h=harness(lang,{status:200,body:changed},method==='PUT');if(method==='DELETE')await h.remove();else await h.submit();request(h,method);assert.deepEqual(clone(h.context.owner.state),changed);assert.deepEqual(h.redraws,[{tab:'notices',keep:true}]);assert.equal(h.listPlace.textContent,h.context.t(method==='DELETE'?'notice.removed':method==='PUT'?'saved':'notice.published'));assert.equal(h.listPlace.className,'message good');}});
  test(`notice ${lang}: sign-out boundary and unrelated generic error remain unchanged`,async()=>{const signed=harness(lang,refusal('not_signed_in',401),true);await signed.submit();assert.equal(signed.signedOut,1);assert.equal(signed.form.isConnected,false);assert.notEqual(signed.place.textContent,expected[lang]);request(signed,'PUT');const generic=harness(lang,refusal('not_stored',503));const place=generic.context.el('p',{});await generic.context.press(place,Promise.reject(new generic.context.Problem('refused',503,{error:'not_stored'}))).catch(()=>{});alert(place,generic.context.t('error.not_stored'));});
}
