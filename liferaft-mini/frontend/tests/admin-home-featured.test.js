'use strict';
// Real Home panel, form, label and message helpers; synthetic structural DOM,
// fictional guide/package text, and explicit deferred local request outcomes.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const src = name => fs.readFileSync(path.join(__dirname, '../src/js', name), 'utf8');
function between(text, a, b) {
  const start = text.indexOf(a), end = text.indexOf(b, start);
  assert.ok(start >= 0 && end > start); return text.slice(start, end);
}
const texts = Object.fromEntries(['en','es'].map(id => [id, Object.assign({}, ...['common','owner','admin'].map(surface =>
  JSON.parse(fs.readFileSync(path.join(__dirname,'../src/locales',surface+'.'+id+'.json'),'utf8'))))]));
function fixture(lang) {
  let document;
  class Node {
    constructor(tag, text='') { this.tagName=tag;this.text=String(text);this.children=[];this.attrs={};this.events={};this.parent=null;this.value='';this.checked=false;this.disabled=false;this.hidden=false;this.className=''; }
    get isConnected() { return this===root || Boolean(this.parent && this.parent.isConnected); }
    get firstChild() { return this.children[0] || null; }
    get textContent() { return this.text+this.children.map(child=>child.textContent).join(''); }
    set textContent(text) { this.children.forEach(child=>child.parent=null);this.children=[];this.text=String(text); }
    appendChild(child) { child.parent=this;this.children.push(child);return child; }
    removeChild(child) { this.children.splice(this.children.indexOf(child),1);child.parent=null;return child; }
    setAttribute(k,v) { this.attrs[k]=String(v);if(k==='id')this.id=String(v);if(k==='class')this.className=String(v);if(k==='hidden')this.hidden=true;if(k==='disabled')this.disabled=true; }
    removeAttribute(k) { delete this.attrs[k]; }
    addEventListener(type,fn) { this.events[type]=fn; }
    focus() { document.activeElement=this; }
    querySelectorAll(selector) {
      function matches(n) {
        if(selector==='select')return n.tagName==='select';
        if(selector==='.problem')return n.className.split(' ').includes('problem');
        if(selector==='[aria-invalid]')return Object.hasOwn(n.attrs,'aria-invalid');
        const input=/^input\[name="([^"]+)"\](?:(?::checked)|(?:\[value="([^"]+)"\]))$/.exec(selector);
        if(input)return n.tagName==='input'&&n.attrs.name===input[1]&&(input[2]===undefined?n.checked:n.value===input[2]);
        return false;
      }
      return this.children.flatMap(n=>[...(matches(n)?[n]:[]),...n.querySelectorAll(selector)]);
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0]||null; }
  }
  const root=new Node('main'), requests=[], writes=[];
  function find(node,id){if(node.id===id)return node;for(const child of node.children){const match=find(child,id);if(match)return match;}return null;}
  document={activeElement:null,body:root,createElement:tag=>new Node(tag),createTextNode:text=>new Node('#text',text),getElementById:id=>find(root,id)};
  const state={home:{theme:'harbor',hidden:[],featured:['guide:retired','package:sample']},content:{packages:[{id:'sample',title:{en:'Sample package',es:'Paquete de ejemplo'},state:'private'}]}};
  const c=vm.createContext({document,window:{},TEXT:texts,PANELS:{},owner:{state},CONFIG:{guides:{en:'synthetic-en',es:'synthetic-es'},pages:{guest:'synthetic-guest'}},
    call:(method,url,opts)=>{assert.equal(method,'GET');assert.ok(['synthetic-en','synthetic-es'].includes(url));assert.equal(opts.answer,'guide-document.json');return new Promise((resolve,reject)=>requests.push({resolve,reject}));},
    send:(method,route,body)=>{writes.push({method,route,body});return Promise.resolve(state);},
    showTab:()=>{},explain:()=> 'Fictional error'});
  vm.runInContext(src('base.js'),c);vm.runInContext(src('owner-shared.js'),c);
  vm.runInContext(between(src('admin-main.js'),'function sendForm(','\n\nfunction showSignIn')+'\n'+between(src('admin-views.js'),'function card(','\nfunction undo'),c);
  vm.runInContext(src('admin-home.js'),c);c.language=lang;
  function open(){c.clear(root);c.add(root,c.PANELS.home());return document.getElementById('home-featured');}
  const get=id=>document.getElementById(id);const featured=open();
  const picks=()=>get('home-featured').querySelectorAll('select').map(n=>n.value);
  const select=i=>get('home-featured-'+i);
  const labels=i=>select(i).children.map(n=>[n.value,n.textContent]);
  const load=()=>requests.at(-1).resolve({guides:[{id:'sample-guide',title:lang==='en'?'Sample guide':'Guía de ejemplo'}]});
  const fail=()=>requests.at(-1).reject(new Error('Fictional guide read failure'));
  const body=()=>JSON.parse(JSON.stringify(c.homeBody(get('home-form'))));
  return{c,get,root,document,requests,writes,featured,open,picks,select,labels,load,fail,body};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
for(const lang of ['en','es']){
 test(`home featured ${lang}: failed title read is explicit, offers retry and preserves existing choices`,async()=>{
  const f=fixture(lang);
  assert.equal(f.requests.length,1);
  assert.deepEqual(f.picks(),['guide:retired','package:sample','','']);
  f.select(0).value='';f.select(2).value='guide:retired';
  f.fail();await settle();
  const status=f.get('home-featured-status'), retry=f.get('home-featured-retry');
  assert.equal(status.attrs.role,'alert');assert.equal(status.textContent,f.c.t('home.featured.load_failed'));
  assert.equal(retry.hidden,false);assert.equal(retry.attrs.type,'button');assert.equal(retry.textContent,f.c.t('again'));
  assert.deepEqual(f.picks(),['','package:sample','guide:retired','']);assert.equal(f.requests.length,1);assert.equal(f.writes.length,0);
  retry.focus();retry.events.click();retry.events.click();assert.equal(f.requests.length,2);assert.equal(retry.disabled,true);
  // A browser may move focus to body when the focused button becomes disabled.
  f.document.activeElement=f.document.body;
  assert.equal(status.attrs.role,'status');assert.equal(status.textContent,f.c.t('loading'));
  f.select(1).value='guide:retired';f.select(3).value='package:sample';f.load();await settle();
  assert.equal(status.hidden,true);assert.equal(retry.hidden,true);
  assert.deepEqual(f.picks(),['','guide:retired','guide:retired','package:sample']);
  assert.ok(f.labels(0).some(([v,label])=>v==='guide:sample-guide'&&label.includes(lang==='en'?'Sample guide':'Guía de ejemplo')));
  assert.ok(f.labels(0).some(([v])=>v==='guide:retired'));assert.equal(f.document.activeElement,f.select(0));
  const retired=f.labels(2).filter(([value])=>value==='guide:retired');
  assert.equal(retired.length,1);
  const fallback=retired[0][1].trim();
  assert.ok(fallback && !/^(undefined|null)$/i.test(fallback));
  assert.ok(!f.labels(2).some(([value,label])=>value==='' && label.trim()===fallback));
  assert.deepEqual(f.body().featured,['guide:retired','package:sample']);assert.equal(f.writes.length,0);
 });
 test(`home featured ${lang}: delayed initial response keeps selections, focus and four slots`,async()=>{
  const f=fixture(lang);const chosen=f.select(1);chosen.value='guide:retired';chosen.focus();
  f.select(2).value='package:sample';f.load();await settle();
  assert.deepEqual(f.picks(),['guide:retired','guide:retired','package:sample','']);
  assert.ok(f.document.activeElement===f.select(1),'focused select remains focused after async label load');assert.equal(f.picks().length,4);
  assert.deepEqual(f.body().featured,['guide:retired','package:sample']);assert.equal(f.requests.length,1);assert.equal(f.writes.length,0);
 });
 test(`home featured ${lang}: repeated read failure permits one explicit retry, no silent resend`,async()=>{
  const f=fixture(lang);f.fail();await settle();const retry=f.get('home-featured-retry');
  retry.events.click();assert.equal(f.requests.length,2);f.fail();await settle();
  assert.equal(retry.hidden,false);assert.equal(retry.disabled,false);assert.equal(f.get('home-featured-status').attrs.role,'alert');
  assert.equal(f.requests.length,2);assert.equal(f.writes.length,0);
 });
 test(`home featured ${lang}: detached old response/retry never changes replacement panel`,async()=>{
  const f=fixture(lang);f.fail();await settle();const retry=f.get('home-featured-retry');retry.events.click();
  const old=f.requests[1];f.open();const replacement=f.get('home-featured-status');
  assert.equal(f.requests.length,3);retry.events.click();assert.equal(f.requests.length,3);
  old.reject(new Error('Fictional old failure'));await settle();assert.equal(replacement.attrs.role,'status');assert.equal(replacement.textContent,f.c.t('loading'));
  f.load();await settle();assert.equal(replacement.hidden,true);assert.equal(f.writes.length,0);
 });
 test(`home featured ${lang}: old detached success never fills replacement; cache reused after current success`,async()=>{
  const f=fixture(lang),old=f.requests[0];f.open();assert.equal(f.requests.length,2);
  old.resolve({guides:[{id:'old-guide',title:'Old guide'}]});await settle();
  assert.ok(!f.labels(0).some(([v])=>v==='guide:old-guide'));
  f.load();await settle();assert.ok(f.labels(0).some(([v])=>v==='guide:sample-guide'));
  f.open();await settle();assert.equal(f.requests.length,2);assert.ok(f.labels(0).some(([v])=>v==='guide:sample-guide'));assert.equal(f.writes.length,0);
 });
}

test('home featured: delayed older title response cannot replace the newer cached guide list',async()=>{
 const f=fixture('en'),old=f.requests[0];f.open();assert.equal(f.requests.length,2);
 f.load();await settle();assert.ok(f.labels(0).some(([v])=>v==='guide:sample-guide'));
 old.resolve({guides:[{id:'old-guide',title:'Old guide'}]});await settle();
 f.open();await settle();assert.equal(f.requests.length,2);
 assert.ok(f.labels(0).some(([v])=>v==='guide:sample-guide'));assert.ok(!f.labels(0).some(([v])=>v==='guide:old-guide'));
});
test('home featured: delayed English titles cached while Spanish is displayed use current English label on return',async()=>{
 const f=fixture('en'),old=f.requests[0];f.c.language='es';f.open();assert.equal(f.requests.length,2);
 old.resolve({guides:[{id:'sample-guide',title:'Sample guide'}]});await settle();
 f.requests[1].resolve({guides:[{id:'sample-guide',title:'Guía de ejemplo'}]});await settle();
 f.c.language='en';f.open();await settle();assert.equal(f.requests.length,2);
 assert.ok(f.labels(0).some(([v,label])=>v==='guide:sample-guide'&&label==='Guide: Sample guide'));
});

test('home featured: initial guide read has accessible loading status and no repeat control',()=>{
 const f=fixture('en');const status=f.get('home-featured-status'),retry=f.get('home-featured-retry');
 assert.ok(status);assert.equal(status.attrs.role,'status');assert.equal(status.textContent,f.c.t('loading'));assert.equal(retry.hidden,true);assert.equal(f.requests.length,1);
});

test('home featured: explicit healthy save sends one normal body, without background save',async()=>{
 const f=fixture('en');f.load();await settle();
 f.get('home-name').value='Fictional hall';f.get('home-welcome-en').value='Fictional welcome';
 f.select(0).value='guide:sample-guide';f.select(1).value='guide:sample-guide';f.select(2).value='package:sample';
 assert.equal(f.writes.length,0);
 f.get('home-form').events.submit({preventDefault(){}});await settle();
 assert.equal(f.writes.length,1);
 assert.deepEqual(JSON.parse(JSON.stringify(f.writes[0])),{method:'PUT',route:'home',body:{theme:'harbor',name:'Fictional hall',welcome:{en:'Fictional welcome'},hidden:[],featured:['guide:sample-guide','package:sample']}});
 assert.equal(f.requests.length,1);
});
test('home featured: retry success does not steal focus when the owner moved to another form control',async()=>{
 const f=fixture('en');f.fail();await settle();const retry=f.get('home-featured-retry');
 retry.focus();retry.events.click();f.get('home-name').focus();f.load();await settle();
 assert.equal(f.document.activeElement,f.get('home-name'));assert.equal(f.writes.length,0);
});

for (const lang of ['en', 'es']) {
  test('home featured ' + lang + ': distinguish matching titles without publishing a package', async () => {
    const f = fixture(lang);
    const packages = f.c.owner.state.content.packages;
    packages[0].version = '1.0.0';
    packages.push({ ...packages[0], id: 'other' });
    f.open();
    const choices = () => f.labels(1).filter(([value]) => value.startsWith('package:'));
    const before = choices();
    assert.equal(before.length, 2);
    assert.notEqual(before[0][1], before[1][1]);
    for (const [value, label] of before) {
      assert.ok(label.includes('[' + value.slice(8) + ']'));
      assert.ok(label.includes('1.0.0'));
      assert.ok(label.includes(packages[0].title[lang]));
      assert.ok(label.includes(f.c.t('state.private')));
    }
    f.select(1).value = 'package:other';
    f.select(1).focus();
    packages[1] = { ...packages[1], version: '2.0.0' };
    f.load();
    await settle();
    assert.ok(choices()[1][1].includes('2.0.0'));
    assert.equal(f.document.activeElement, f.select(1));
    assert.equal(f.select(1).value, 'package:other');
    assert.equal(f.writes.length, 0);
    f.get('home-form').events.submit({ preventDefault() {} });
    await settle();
    assert.deepEqual(f.writes.map(w => [w.method, w.route]), [['PUT', 'home']]);
    assert.deepEqual(Array.from(f.writes[0].body.featured), ['guide:retired', 'package:other']);
    assert.ok(packages.every(one => one.state === 'private'));
  });
}

for (const lang of ['en', 'es']) {
  test(lang + ' / featuring an existing private package explains publication and offline copies', async () => {
    const f = fixture(lang);
    const group = f.featured.parent;
    assert.equal(group.tagName, 'fieldset');
    const hint = f.get(group.attrs['aria-describedby']);
    assert.ok(hint && hint.parent === group);
    assert.equal(hint.textContent, texts[lang]['home.featured.hint']);
    assert.ok(hint.textContent.includes(texts[lang]['tab.content']));
    assert.ok(hint.textContent.includes(texts[lang]['state.public']));
    assert.match(hint.textContent, lang === 'en' ? /does not publish.*save.*separately/i : /no lo publica.*guardar.*por separado/i);
    f.load();
    await settle();
    assert.ok(f.labels(1).some(([ref, label]) => ref === 'package:sample' && label.includes(texts[lang]['state.private'])));
    assert.equal(f.get(group.attrs['aria-describedby']), hint);
    assert.equal(f.picks()[1], 'package:sample');
    assert.equal(f.writes.length, 0);
  });
}
