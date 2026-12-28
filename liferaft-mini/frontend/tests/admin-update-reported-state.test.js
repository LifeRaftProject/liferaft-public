'use strict';
// Ordinary reported-state labels only. Fictional state and inert forms;
// no action callback, request, device or actual browser is exercised.
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const src=name=>fs.readFileSync(path.join(__dirname,'../src/js',name),'utf8');
const TEXT=Object.fromEntries(['en','es'].map(id=>[id,Object.assign({},...['common','owner','admin'].map(surface=>JSON.parse(fs.readFileSync(path.join(__dirname,'../src/locales',surface+'.'+id+'.json'),'utf8'))))]));
const STATES=['none','receiving','ready','trial'];
const WORDS={
 en:{none:'Reported update status: none.',receiving:'Reported update status: receiving.',ready:'Reported update status: ready.',trial:'Reported update status: trial.',unknown:'Update reported ready; version not reported.'},
 es:{none:'Estado de actualización indicado: ninguno.',receiving:'Estado de actualización indicado: en recepción.',ready:'Estado de actualización indicado: lista.',trial:'Estado de actualización indicado: en prueba.',unknown:'Actualización indicada como lista; versión no indicada.'}
};
function between(text,a,b){
 const start=text.indexOf(a),end=text.indexOf(b,start);assert.ok(start>=0&&end>start);return text.slice(start,end);
}
class Node {
 constructor(tag,text=''){this.tagName=tag;this.text=String(text);this.children=[];this.attrs={};this.hidden=false;}
 get firstChild(){return this.children[0]||null;}
 get textContent(){return this.text+this.children.map(child=>child.textContent).join('');}
 set textContent(text){this.text=String(text);this.children=[];}
 appendChild(child){this.children.push(child);return child;}
 removeChild(child){this.children.splice(this.children.indexOf(child),1);}
 setAttribute(key,value){this.attrs[key]=String(value);if(key==='id')this.id=String(value);if(key==='hidden')this.hidden=true;}
 addEventListener(){}
}
function render(lang,state,version){
 const root=new Node('main'),forms=[];
 const find=(node,id)=>node.id===id?node:node.children.map(child=>find(child,id)).find(Boolean)||null;
 const document={createElement:tag=>new Node(tag),createTextNode:text=>new Node('#text',text),getElementById:id=>find(root,id)};
 const c=vm.createContext({document,window:{},TEXT,owner:{state:{device:{firmware:'fictional-current',board:'fictional-board'},update:{state,version}}},
  // Record construction only. Never invoke any callback or emulate its operation.
  sendForm:(_id,parts,label,_action)=>{forms.push(true);return c.el('form',{},[parts,c.el('button',{text:label})].flat());},
  passphraseField:()=>new Node('input'),
  send:()=>{throw Error('unexpected action');},call:()=>{throw Error('unexpected request');}
 });
 vm.runInContext(src('base.js'),c);c.language=lang;
 const view=src('admin-views.js');
 vm.runInContext(between(view,'function facts(','\nfunction undo'),c);
 const start=view.indexOf('  update: function () {'),end=view.indexOf('\n  },',start)+5;
 assert.ok(start>=0&&end>start);const cards=vm.runInContext('({'+view.slice(start,end)+'}).update()',c);
 c.add(root,cards);
 return {root,c,cards,forms,get:id=>document.getElementById(id)};
}
for(const lang of ['en','es']){
 test(`Update ${lang}: all four reported states have distinct visible neutral labels`,()=>{
   const seen=[];
   for(const state of STATES){
     const f=render(lang,state,state==='ready'?'fictional-pending':null);
     const line=f.get('update-reported-state');
     assert.ok(line,`missing visible reported state: ${state}`);assert.equal(line.hidden,false);
     assert.equal(line.attrs.role,'status');assert.equal(line.textContent,WORDS[lang][state]);seen.push(line.textContent);
     assert.ok(f.cards[0].textContent.includes('fictional-current'));
   }
   assert.equal(new Set(seen).size,4);
 });
 test(`Update ${lang}: receiving/trial labels do not substitute a pending version for the reported current version`,()=>{
   for(const state of ['receiving','trial']){
     const f=render(lang,state,'fictional-pending');
     assert.equal(f.get('update-reported-state')?.textContent,WORDS[lang][state]);
     assert.ok(f.cards[0].textContent.includes('fictional-current'));
     assert.ok(!f.cards[0].textContent.includes('fictional-pending'));
   }
 });
 test(`Update ${lang}: ready with an unreported version has a truthful title`,()=>{
   const f=render(lang,'ready',null);
   assert.equal(f.cards[2].firstChild.textContent,WORDS[lang].unknown);
   assert.ok(!f.cards[2].firstChild.textContent.includes('null'));
   assert.ok(f.cards[0].textContent.includes('fictional-current'));
 });
 test(`Update ${lang}: known reported ready version and displayed current version remain separate`,()=>{
   const f=render(lang,'ready','fictional-pending');
   assert.equal(f.cards[2].firstChild.textContent,f.c.t('update.ready',{version:'fictional-pending'}));
   assert.ok(f.cards[0].textContent.includes('fictional-current'));
   assert.ok(!f.cards[0].textContent.includes('fictional-pending'));
 });
 test(`Update ${lang}: existing inert form construction remains unchanged for all states`,()=>{
   for(const state of STATES){
     const f=render(lang,state,null);
     assert.equal(f.forms.length,state==='ready'?2:1);
     assert.equal(f.cards.length,state==='ready'?3:2);
     assert.equal(f.cards[0].firstChild.textContent,f.c.t('update.now'));
     assert.ok(f.cards[0].textContent.includes('fictional-current'));
   }
 });
}
