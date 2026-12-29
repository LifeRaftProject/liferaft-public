'use strict';
/* Source-level owner form and actual saveFile helper. Synthetic node, transport
   and download-primitive fixture; not a browser, disk download, or real backup. */
const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm');
const fs=require('node:fs'),path=require('node:path');
const LRSchema=require('../../../liferaft-shared/js/schema'),{readAll}=require('../../../liferaft-shared/js/load-schemas');
const examples=require('../../../liferaft-shared/fixtures/examples');
const clone=value=>JSON.parse(JSON.stringify(value));
const backup=examples['settings-backup.json'].good[0], state=examples['admin-state.json'].good[0];
const expected={
  en:{text:'The file is encrypted with your passphrase. It holds guest Wi-Fi settings, region and emergency number, power settings, message-board rules, the "Are you OK?" on/off setting, home page settings and notices. It does not hold owner Wi-Fi credentials, the passphrase or recovery code, supplies, notes, guest messages, check-in responses, memory card files, package approvals or the event log.',saved:"Download requested. Check your browser's downloads and confirm the settings file is there before relying on it.",failed:"The download could not be confirmed. Check your browser's downloads before requesting another backup.",event:'Settings backup generated'},
  es:{text:'El archivo está cifrado con su frase de acceso. Contiene los ajustes del Wi-Fi de invitados, la región y el número de emergencia, los ajustes de energía, las reglas del tablón, el ajuste de activación de «¿Está bien?», los ajustes de la página de inicio y los avisos. No contiene los datos de acceso del Wi-Fi del dueño, la frase ni el código de recuperación, las provisiones, las notas, los mensajes de invitados, las respuestas de «¿Está bien?», los archivos de la tarjeta de memoria, las aprobaciones de paquetes ni el registro de eventos.',saved:'Se solicitó la descarga. Compruebe que el archivo de ajustes aparece en las descargas de su navegador antes de darlo por guardado.',failed:'No se pudo confirmar la descarga. Revise las descargas de su navegador antes de solicitar otra copia de seguridad.',event:'Copia de seguridad de los ajustes generada'}
};
const refusal=(code,status)=>({status,body:{schema:'liferaft.error/1',error:code,field:null,retry_after:null}});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function harness(lang,result={status:200,body:backup},failure=''){
  const nodes=new Map(),requests=[],timers=new Map(),blobs=[],links=[],clicks=[],revoked=[],removed=[];
  let nextTimer=0,nextURL=0,reset=0,signedOut=0,fail=failure;
  const nested=children=>(Array.isArray(children)?children.flat(Infinity):[children]).filter(child=>child&&typeof child==='object');
  const descendants=node=>node.children.flatMap(child=>[child,...descendants(child)]);
  const matches=(node,s)=>s==='.problem'?node.className.split(' ').includes('problem'):s==='[aria-invalid]'?Object.hasOwn(node.attrs,'aria-invalid'):false;
  function makeNode(tag,attrs={},children){
    const n={tag,attrs:{...attrs},children:nested(children),on:attrs.on||{},className:attrs.class||'',textContent:attrs.text||'',value:attrs.value||'',hidden:!!attrs.hidden,disabled:false,isConnected:true,
      setAttribute(k,v){this.attrs[k]=String(v);},removeAttribute(k){delete this.attrs[k];},focus(){},
      querySelectorAll(s){return descendants(this).filter(child=>matches(child,s));},querySelector(s){return this.querySelectorAll(s)[0]||null;},
      reset(){reset++;for(const child of descendants(this))if(child.tag==='input')child.value='';},
      click(){assert.equal(this.tag,'a');clicks.push({href:this.attrs.href,name:this.attrs.download,passphraseAtClick:nodes.get('backup-pass').value});if(fail==='click')throw Error('synthetic link click failed');},
      remove(){removed.push(this.attrs.href);}
    };
    if(attrs.id)nodes.set(attrs.id,n);return n;
  }
  const context=vm.createContext({window:{AbortController},AbortController,Blob,document:{addEventListener(){},body:{appendChild(link){links.push(link);}}},LRSchema,SCHEMAS:readAll(),
    URL:{createObjectURL(blob){if(fail==='url')throw Error('synthetic blob URL failed');const url=`blob:synthetic/${++nextURL}`;blobs.push({url,blob});return url;},revokeObjectURL(url){revoked.push(url);}},
    setTimeout:(fn,ms)=>{timers.set(++nextTimer,{fn,ms});return nextTimer;},clearTimeout:id=>timers.delete(id),
    fetch:(uri,options)=>{requests.push({uri,options});if(result==='offline')return Promise.reject(Error('synthetic connection lost'));if(result==='invalid')return Promise.resolve({status:200,text:async()=>'{'});return Promise.resolve({status:result.status,text:async()=>JSON.stringify(result.body)});}
  });
  const src=name=>fs.readFileSync(path.join(__dirname,'../src/js',name),'utf8');
  for(const name of ['base.js','client.js','owner-shared.js','admin-main.js','admin-views.js'])vm.runInContext(src(name),context);
  context.TEXT=Object.fromEntries(['en','es'].map(id=>[id,Object.assign({},...['common','owner','admin'].map(surface=>JSON.parse(fs.readFileSync(path.join(__dirname,'../src/locales',`${surface}.${id}.json`),'utf8'))))]));
  context.language=lang;context.el=makeNode;context.byId=id=>nodes.get(id)||null;context.clear=n=>{n.children=[];return n;};context.add=(n,children)=>{n.children.push(...nested(children));return n;};
  context.owner.state=clone(state);context.owner.token='synthetic-fixture-token';context.signedOut=()=>{signedOut++;for(const n of nodes.values())n.isConnected=false;};
  const panels=context.PANELS.security();const form=nodes.get('backup-form'),pass=nodes.get('backup-pass');pass.value='fictional-test-passphrase';
  const place=form.children.find(n=>n.className.split(' ').includes('message')),button=descendants(form).find(n=>n.tag==='button'&&n.attrs.type==='submit');
  async function submit(){form.on.submit({preventDefault(){}});await tick();assert.equal(button.disabled,false,'form button recovers');}
  function cleanup(){for(const [id,entry]of [...timers])if(entry.ms===2000){timers.delete(id);entry.fn();}}
  return{context,panels,descendants,pass,form,place,button,submit,cleanup,requests,blobs,links,clicks,revoked,removed,setFailure:value=>{fail=value;},get reset(){return reset;},get signedOut(){return signedOut;}};
}
function assertMessage(h,text,kind){assert.equal(h.place.textContent,text);assert.equal(h.place.className,'message '+kind);assert.equal(h.place.attrs.role,kind==='bad'?'alert':'status');assert.equal(h.place.hidden,false);}
function assertRequest(h,expectedCount=1){assert.equal(h.requests.length,expectedCount,'only explicit user submissions');const r=h.requests.at(-1);assert.equal(r.uri,'/api/v1/admin/backup');assert.equal(r.options.method,'POST');assert.equal(r.options.headers['X-Life-Raft-Token'],'synthetic-fixture-token');assert.equal(r.options.headers['X-Life-Raft'],'1');assert.equal(r.options.credentials,'same-origin');assert.equal(r.options.redirect,'error');assert.deepEqual(JSON.parse(r.options.body),{passphrase:'fictional-test-passphrase'});}
for(const lang of ['en','es']){
  test(`backup ${lang}: settings-only scope is explicit`,()=>{
    const h=harness(lang);assert.equal(h.context.t('backup.text'),expected[lang].text);
  });
  test(`backup ${lang}: event describes generation, not completed download`,()=>{
    const h=harness(lang);assert.equal(h.context.t('event.backup_made'),expected[lang].event);
  });
  test(`backup ${lang}: actual helper requests a download and instructs verification rather than claiming completion`,async()=>{
    const h=harness(lang);await h.submit();assertMessage(h,expected[lang].saved,'good');assertRequest(h);assert.equal(h.reset,1);assert.equal(h.pass.value,'');assert.equal(h.blobs.length,1);assert.equal(h.blobs[0].blob.type,'application/json');assert.deepEqual(JSON.parse(await h.blobs[0].blob.text()),backup);
    assert.equal(h.clicks.length,1);assert.deepEqual(h.clicks[0],{href:'blob:synthetic/1',name:'life-raft-mini-settings.json',passphraseAtClick:''});assert.equal(h.links.length,1);h.cleanup();assert.deepEqual(h.revoked,['blob:synthetic/1']);assert.deepEqual(h.removed,['blob:synthetic/1']);
  });
  test(`backup ${lang}: actual helper exceptions show an explicit download warning; fresh retry is user-initiated`,async()=>{
    for(const mode of ['url','click']){
      const h=harness(lang,{status:200,body:backup},mode);await h.submit();assertMessage(h,expected[lang].failed,'bad');assertRequest(h);assert.equal(h.pass.value,'');assert.equal(h.reset,1);assert.equal(h.clicks.length,mode==='click'?1:0);assert.notEqual(h.place.textContent,expected[lang].saved);
      h.setFailure('');h.pass.value='fictional-test-passphrase';await h.submit();assertMessage(h,expected[lang].saved,'good');assertRequest(h,2);assert.equal(h.reset,2);assert.equal(h.pass.value,'');h.cleanup();
    }
  });
  test(`backup ${lang}: Mini refusals and invalid/offline responses retain existing errors and do not call saveFile`,async()=>{
    for(const result of [refusal('wrong_passphrase',401),refusal('not_stored',503),'offline','invalid']){
      const h=harness(lang,result);await h.submit();const error=result==='offline'?new h.context.Problem('offline'):result==='invalid'?new h.context.Problem('invalid'):new h.context.Problem('refused',result.status,result.body);assertMessage(h,h.context.explain(error),'bad');assertRequest(h);assert.equal(h.reset,0);assert.equal(h.pass.value,'fictional-test-passphrase');assert.equal(h.blobs.length,0);assert.equal(h.links.length,0);
    }
    const h=harness(lang,refusal('not_signed_in',401));await h.submit();assert.equal(h.signedOut,1);assert.equal(h.form.isConnected,false);assert.equal(h.blobs.length,0);assert.equal(h.reset,0);assertRequest(h);
  });
}

test('a throwing download click releases its temporary link and URL exactly once', async () => {
  const h = harness('en', {status: 200, body: backup}, 'click');
  await h.submit();
  assertMessage(h, expected.en.failed, 'bad');
  assertRequest(h);
  assert.equal(h.clicks.length, 1);
  h.cleanup();
  const url = h.clicks[0].href;
  assert.deepEqual(h.revoked, [url]);
  assert.deepEqual(h.removed, [url]);
});
