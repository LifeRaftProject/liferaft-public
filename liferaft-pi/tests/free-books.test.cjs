const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const html = readFileSync(join(__dirname,'../web/templates/owner/prepare.html'),'utf8');
const script = readFileSync(join(__dirname,'../web/static/free-books.js'),'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));
class Element {
  constructor(tag, text='', value='') {
    Object.assign(this,{tag, textContent:text, value, children:[], dataset:{}});
  }
  replaceChildren(...nodes) { this.children = nodes; }
  append(...nodes) { this.children.push(...nodes); }
  setAttribute(k,v) { this[k] = v; }
  focus() {}
  querySelectorAll(tag) {
    return this.children.flatMap(c => [...(c.tag===tag ? [c] : []),...c.querySelectorAll(tag)]);
  }
  querySelector(tag) { return this.querySelectorAll(tag)[0]; }
}
async function setup(free=100) {
  const fields = new Map([...html.matchAll(/id="(fb-[a-z]+|free-books)"/g)].map(m => [m[1],new Element('div')]));
  const get = name => fields.get('fb-'+name);
  const document = {getElementById:id=>fields.get(id),createElement:tag=>new Element(tag)};
  fields.get('free-books').dataset.key = 'fixture';
  const books = ['A','B','C'].map((id,i) => ({
    id, title:'Test '+id, author:'Writer '+id, genres:i===2?['Sea']:['Sea','Adventure'],
    page:'https://example.invalid/',source:i===0?'Standard Ebooks':'Project Gutenberg',
    formats:[{id:'epub',name:id+'.epub',exists:i===2},...(i===1?[{id:'images',name:'art.epub',exists:false}]:[])]
  }));
  const state = {free, calls:[], fail:'', sizes:{A:40,B:60}, saved:[]};
  async function fetch(url,options) {
    const args = Object.fromEntries(options.body || []);
    const route = url.split('/').pop();
    if (route==='free-books') return response({available:state.free,limit:1000,reserve:100,existing:state.existing,books:structuredClone(books)});
    assert.equal(args.key,'fixture');
    state.calls.push({route,...args});
    if (route==='index') return response(state.rows);
    if (route==='check' && state.challenge===args.id) return response({problem:'Publisher challenge'});
    if (route==='check') return response({bytes:state.sizes[args.id],available:state.free});
    if (route==='own') {
      assert.equal(url,'/library/own');
      assert.equal(options.method,'POST');
      if (state.rejectImport) return {ok:true,redirected:true,url:'https://example.invalid/library/own?done=invalid'};
      const f = state.localNames ? {name:state.localNames.shift()} : books[0].formats[0];
      assert.equal(args.file.name,f.name);
      f.exists=true;
      state.saved.push(f.name);
      state.free-=args.file.size;
      return {ok:true,redirected:true,url:'https://example.invalid/library/own?done=own-added'};
    }
    assert.equal(route,'save');
    if (args.id===state.fail) return response({problem:'Stopped by test'});
    const f = books.find(b=>b.id===args.id).formats.find(f=>f.id===args.format);
    f.exists = true;
    state.saved.push(f.name);
    state.free -= Number(args.bytes);
    return response({name:f.name,bytes:Number(args.bytes)});
  }
  function response(value) {return {ok:!value.problem,json:async()=>value};}
  const Option = class extends Element { constructor(text,value) { super('option',text,value); } };
  vm.runInNewContext(script,{window:{fetch, open:(...args)=>{state.opened=args;}},fetch,document,URL,URLSearchParams,FormData,Option,setTimeout:fn=>fn()});
  await settle();
  const filter = (id,value) => {get(id).value=value;get(id).oninput();};
  const confirm = () => {get('rights').checked=true;get('rights').onchange();};
  return {get,filter,confirm,state};
}
test('genre selection deduplicates, excludes held copies and survives filtering',async()=>{
  const {get,filter,state,confirm}=await setup();
  filter('genre','Adventure');
  assert.match(get('all').textContent,/Adventure .*2/);
  get('all').onclick();
  filter('genre','Sea');
  assert.equal(get('all').disabled,true);
  filter('source','Standard Ebooks');
  filter('search','Writer B');
  assert.match(get('count').textContent,/No matches/);
  assert.equal(state.calls.length,0);
  await get('check').onclick();
  assert.match(get('total').textContent,/100 bytes.*0 bytes left/);
  assert.equal(get('save').disabled,true);
  confirm();
  await get('save').onclick();
  assert.deepEqual(state.saved,['A.epub','B.epub']);
  assert.deepEqual(state.calls.filter(c=>c.route==='save').map(c=>c.remaining),['100','60']);
});
test('unknown size, one byte over and changed capacity stop before any file transfer',async()=>{
  const {get,state,confirm}=await setup(99);
  get('all').onclick();
  await get('check').onclick();
  assert.match(get('total').textContent,/1 byte more/);
  assert.equal(get('rights').disabled,true);
  state.free=100;
  state.sizes.B=null;
  await get('check').onclick();
  assert.match(get('total').textContent,/unknown/);
  assert.equal(get('save').disabled,true);
  state.sizes.B=60;
  await get('check').onclick();confirm();
  state.free=98;
  await get('save').onclick();
  assert.equal(state.calls.some(c=>c.route==='save'),false);
});
test('single format pick, selection changes invalidate confirmation',async()=>{
  const {get,filter,state,confirm}=await setup();
  filter('source','Project Gutenberg');filter('format','images');
  get('all').onclick();await get('check').onclick();confirm();
  assert.equal(state.calls[0].format,'images');
  assert.equal(get('save').disabled,false);
  get('reset').onclick();
  const box=get('list').querySelector('input');
  box.checked=true;box.onchange();
  assert.equal(get('rights').checked,false);
  assert.equal(get('save').disabled,true);
});
test('partial success keeps confirmed files and retries only the remainder',async()=>{
  const {get,state,confirm}=await setup();
  state.fail='B';get('all').onclick();await get('check').onclick();confirm();await get('save').onclick();
  assert.deepEqual(state.saved,['A.epub']);
  assert.match(get('total').textContent,/1 selected/);
  assert.match(get('notice').textContent,/Stopped/);
  state.fail='';await get('check').onclick();confirm();await get('save').onclick();
  assert.deepEqual(state.saved,['A.epub','B.epub']);
});
test('stop after the first transfer leaves the second selected',async()=>{
  const {get,state,confirm}=await setup();
  get('all').onclick();
  await get('check').onclick();
  confirm();
  const sending=get('save').onclick();
  // Delay the stop until the first book is actually in flight.
  for(let i=0; i<30 && !state.calls.some(c=>c.route==='save'); i++) await Promise.resolve();
  get('stop').onclick();
  await sending;
  assert.deepEqual(state.saved,['A.epub']);
  assert.match(get('total').textContent,/1 selected/);
  assert.equal(get('save').disabled,true);
});
async function choosePublisherFile() {
  const ui=await setup();
  const {get,filter,state}=ui;
  state.challenge='A';
  filter('source','Standard Ebooks');
  get('all').onclick();
  await get('check').onclick();
  const details=get('picks').querySelector('details');
  assert.equal(details.open,true);
  assert.equal(details.querySelector('a').href,'https://example.invalid/');
  assert.match(get('picks').querySelector('p').textContent,/Publisher challenge/);
  assert.equal(get('rights').disabled,true);
  const input=details.querySelector('input');
  assert.equal(input.type,'file');
  input.files=[Object.assign(new Blob(['fictional'],{type:'application/epub+zip'}),{name:'local.epub'})];
  input.onchange();
  assert.equal(get('rights').disabled,true);
  await get('check').onclick();
  assert.match(get('total').textContent,/9 bytes.*91 bytes left/);
  assert.equal(get('rights').disabled,false);
  assert.equal(get('save').disabled,true);
  assert.equal(get('save').textContent,'Add to private library');
  return ui;
}
test('Standard Ebooks challenge allows a confirmed manual EPUB without retrying the publisher',async()=>{
  const {get,state,confirm}=await choosePublisherFile();
  confirm();
  await get('save').onclick();
  assert.deepEqual(state.calls.map(c=>c.route),['check','own']);
  const {title,language,file}=state.calls[1];
  assert.equal(title,'Test A');
  assert.equal(language,'en');
  assert.equal(file.name,'A.epub');
  assert.equal(await file.text(),'fictional');
  assert.deepEqual(state.saved,['A.epub']);
  assert.equal(get('picks').children.length,0);
  assert.equal(get('list').querySelector('p').textContent,'Imported privately');
  assert.equal(get('list').querySelector('input').disabled,true);
});
test('unconfirmed manual EPUB import keeps the selection and requires a fresh check',async()=>{
  const {get,state,confirm}=await choosePublisherFile();
  state.rejectImport=true;
  confirm();
  await get('save').onclick();
  assert.deepEqual(state.calls.map(c=>c.route),['check','own']);
  assert.deepEqual(state.saved,[]);
  assert.match(get('notice').textContent,/Could not confirm the EPUB import/);
  assert.match(get('picks').querySelector('p').textContent,/local\.epub/);
  assert.equal(get('list').querySelector('p'),undefined);
  assert.equal(get('rights').checked,false);
  assert.equal(get('rights').disabled,true);
  assert.equal(get('save').disabled,true);
  assert.equal(get('check').disabled,false);
});
test('unavailable library volume never offers a transfer',async()=>{
  const {get,state}=await setup(null);
  get('all').onclick();
  await get('check').onclick();
  assert.match(get('total').textContent,/Space unknown/);
  assert.equal(get('save').disabled,true);
  assert.equal(state.saved.length,0);
});
test('checking A preserves the unselected images preference for B on Select all',async()=>{
  const {get,state}=await setup();
  const select=get('list').querySelector('select');
  select.value='images';select.onchange();
  const a=get('list').querySelector('input');
  a.checked=true;a.onchange();
  await get('check').onclick();
  assert.deepEqual(state.calls.map(c=>c.id),['A']);
  get('all').onclick();
  await get('check').onclick();
  assert.deepEqual(state.calls.map(c=>[c.route,c.id,c.format]),[
    ['check','A','epub'],['check','A','epub'],['check','B','images']
  ]);
  assert.equal(get('list').querySelector('select').value,'images');
});
test('deselecting B after clearing the images filter keeps its chosen format',async()=>{
  const {get,filter,state}=await setup();
  filter('format','images');
  get('all').onclick();
  get('reset').onclick();
  const b=get('list').querySelectorAll('input')[1];
  assert.equal(b.checked,true);
  assert.equal(get('list').querySelector('select').value,'images');
  b.checked=false;b.onchange();
  assert.equal(get('list').querySelectorAll('input')[1].checked,false);
  assert.equal(get('list').querySelector('select').value,'images');
  assert.equal(state.calls.length,0);
});
test('switching a selected edition requires new size and owner confirmation',async()=>{
  const {get,filter,state,confirm}=await setup();
  filter('source','Project Gutenberg');
  get('all').onclick();
  await get('check').onclick();confirm();
  const select=get('list').querySelector('select');
  select.value='images';select.onchange();
  assert.equal(get('rights').checked,false);
  assert.equal(get('save').disabled,true);
  await get('check').onclick();
  assert.equal(get('save').disabled,true);
  assert.deepEqual(state.saved,[]);
  confirm();await get('save').onclick();
  assert.deepEqual(state.saved,['art.epub']);
});
test('Gutenberg genre selection checks every page and excludes existing copies',async()=>{
  const {get,filter,state}=await setup(200);
  state.rows=Array.from({length:65},(_,i)=>[100+i,'Novel '+i,'Writer','fr','Category: Drama; Sea']);
  state.existing=['pg-111-epub.epub'];
  state.rows.forEach(([n])=>state.sizes['pg-'+n]=n===164?null:2);
  assert.equal(state.calls.length,0);
  await get('index').onclick();
  filter('genre','Drama');
  assert.equal(get('list').children.length,30);
  get('next').onclick();
  assert.match(get('count').textContent,/31–60 of 65/);
  get('all').onclick();
  assert.equal(get('picks').children.length,30);
  assert.match(get('total').textContent,/64 selected/);
  get('later').onclick();
  assert.match(get('range').textContent,/31–60 of 64/);
  filter('search','Novel 64');
  assert.equal(get('list').children.length,1);
  await get('check').onclick();
  assert.equal(state.calls.filter(c=>c.route==='check').length,64);
  assert.equal(state.calls.some(c=>c.id==='pg-111'),false);
  assert.equal(state.calls.at(-1).id,'pg-164');
  assert.equal(get('rights').disabled,true);
  assert.equal(get('skip').hidden,false);
  get('skip').onclick();
  assert.equal(get('rights').disabled,false);
  assert.equal(state.calls.filter(c=>c.route==='check').length,64);
  assert.match(get('total').textContent,/63 selected.*126 bytes/);
  assert.equal(get('save').disabled,true);
});
test('Standard Ebooks public search and multiple local EPUBs never trigger a bulk request',async()=>{
  const {get,filter,state,confirm}=await setup();
  get('query').value='Blue & Gold';
  get('tag').value='science-fiction';
  assert.equal(state.opened,undefined);
  get('external').onclick();
  assert.deepEqual([...state.opened.slice(1)],['_blank','noopener,noreferrer']);
  const url=new URL(state.opened[0]);
  assert.equal(url.origin+url.pathname,'https://standardebooks.org/ebooks');
  assert.equal(url.searchParams.get('tags[]'),'science-fiction');
  assert.equal(url.searchParams.get('query'),'Blue & Gold');
  const file=get('files');
  file.files=['Red.epub','Blue.epub','Blue.epub','Other.zip'].map(name=>Object.assign(new Blob([new Uint8Array(30)]),{name}));
  file.onchange();
  assert.match(get('imported').textContent,/2 added.*2 skipped/);
  await get('check').onclick();
  assert.match(get('total').textContent,/2 selected.*60 bytes.*40 bytes left/);
  assert.equal(get('save').disabled,true);
  assert.equal(state.calls.length,0);
  state.localNames=['Red.epub','Blue.epub'];
  confirm(); await get('save').onclick();
  assert.deepEqual(state.saved,['Red.epub','Blue.epub']);
  assert.deepEqual(state.calls.map(c=>c.route),['own','own']);
  assert.match(get('notice').textContent,/Saved privately/);
});
