'use strict';
// Existing owner power form and clock helpers, fictional local state only.
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const src=name=>fs.readFileSync(path.join(__dirname,'../src/js',name),'utf8');
function between(text,a,b) { const start=text.indexOf(a),end=text.indexOf(b,start);assert.ok(start>=0&&end>start);return text.slice(start,end); }
const TEXT=Object.fromEntries(['en','es'].map(id=>[id,Object.assign({},...['common','owner','admin'].map(surface=>JSON.parse(fs.readFileSync(path.join(__dirname,'../src/locales',surface+'.'+id+'.json'),'utf8'))))]));
function fixture(lang,offset=0,period=120) {
  let document;
  class Node {
    constructor(tag,text=''){this.tagName=tag;this.text=String(text);this.children=[];this.attrs={};this.events={};this.parent=null;this.value='';this.checked=false;this.disabled=false;this.hidden=false;this.className='';}
    get isConnected(){return this===root||Boolean(this.parent&&this.parent.isConnected);}
    get firstChild(){return this.children[0]||null;}
    get textContent(){return this.text+this.children.map(n=>n.textContent).join('');}
    set textContent(t){this.children.forEach(n=>n.parent=null);this.children=[];this.text=String(t);}
    appendChild(n){n.parent=this;this.children.push(n);return n;}
    removeChild(n){this.children.splice(this.children.indexOf(n),1);n.parent=null;return n;}
    setAttribute(k,v){this.attrs[k]=String(v);if(k==='id')this.id=String(v);if(k==='class')this.className=String(v);if(k==='hidden')this.hidden=true;if(k==='disabled')this.disabled=true;}
    removeAttribute(k){delete this.attrs[k];}
    addEventListener(k,fn){this.events[k]=fn;}
    focus(){document.activeElement=this;}
    querySelectorAll(sel){
      const matches=n=>{
        if(sel==='.problem'||sel==='.message')return n.className.split(' ').includes(sel.slice(1));
        if(sel==='[aria-invalid]')return Object.hasOwn(n.attrs,'aria-invalid');
        const field=/^\[data-field="([^"]+)"\]$/.exec(sel);if(field)return n.attrs['data-field']===field[1];
        const name=/^input\[name="([^"]+)"\]:checked$/.exec(sel);if(name)return n.tagName==='input'&&n.attrs.name===name[1]&&n.checked;
        return false;
      };
      return this.children.flatMap(n=>[...(matches(n)?[n]:[]),...n.querySelectorAll(sel)]);
    }
    querySelector(sel){return this.querySelectorAll(sel)[0]||null;}
  }
  const root=new Node('main'), writes=[];
  function find(n,id){if(n.id===id)return n;for(const child of n.children){const result=find(child,id);if(result)return result;}return null;}
  document={activeElement:null,body:root,createElement:t=>new Node(t),createTextNode:t=>new Node('#text',t),getElementById:id=>find(root,id)};
  class FixedOffsetDate extends Date { getTimezoneOffset(){return offset;} }
  const modulo=n=>(n+2880)%1440;
  let power={mode:'SCHEDULED',conservation_on_minutes:10,conservation_period_minutes:30,standby_checkin_minutes:30,storage_checkin_hours:24,schedule_start_minute:modulo(1380+offset),schedule_minutes:period};
  const c=vm.createContext({document,window:{},TEXT,Date:FixedOffsetDate,owner:{tab:'hotspot'},send:(method,route,body)=>{
    assert.equal(method,'PUT');assert.equal(route,'power');writes.push(JSON.parse(JSON.stringify(body)));power=JSON.parse(JSON.stringify(body));return Promise.resolve({});
  },showTab:()=>{},explain:()=> 'Fictional problem'});
  vm.runInContext(src('base.js'),c);vm.runInContext(src('owner-shared.js'),c);
  vm.runInContext(between(src('admin-main.js'),'function sendForm(','\n\nfunction showSignIn')+'\n'+between(src('admin-views.js'),'function card(','\n\nfunction reading'),c);
  const view=src('admin-views.js'), start=view.indexOf("card(t('power.title'), [sendForm('power-form'");
  const marker='}, undo())])',end=view.indexOf(marker,start);assert.ok(start>=0&&end>start);
  vm.runInContext('function powerCard(power){return '+view.slice(start,end+marker.length)+';}',c);
  c.language=lang;
  const get=id=>document.getElementById(id);
  function open(){c.clear(root);c.add(root,c.powerCard(power));return get('power-form');}
  const form=open();
  const submit=()=>form.events.submit({preventDefault(){}});
  return {c,get,form,open,submit,writes,power:()=>power,localTime:n=>c.clockOfMinute(n),offset};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const WORDS={
  en:{hint:'Use the same start and end time for a full 24-hour period. Other periods must be at least 5 minutes.',time:'Enter a valid time.',short:'The daily period must be at least 5 minutes. Use the same start and end time for all day.'},
  es:{hint:'Use la misma hora de inicio y fin para un período completo de 24 horas. Los demás períodos deben durar al menos 5 minutos.',time:'Escriba una hora válida.',short:'El período diario debe durar al menos 5 minutos. Use la misma hora de inicio y fin para todo el día.'}
};
for(const lang of ['en','es']){
  test(`power ${lang}: overnight and fixed-offset clock helper roundtrip, saved mode and status`,async()=>{
    for(const offset of [330,-330,0]){
      const f=fixture(lang,offset);
      assert.equal(f.get('power-from').value,'23:00');assert.equal(f.get('power-to').value,'01:00');
      assert.equal(f.c.chosen(f.form,'power'),'SCHEDULED');
      assert.equal(f.c.minuteOfClock('23:00'),f.power().schedule_start_minute);
      assert.equal(f.c.clockOfMinute(f.c.minuteOfClock('01:00')),'01:00');
      f.submit();await settle();assert.equal(f.writes.length,1);
      assert.equal(f.writes[0].schedule_minutes,120);assert.equal(f.writes[0].mode,'SCHEDULED');
      assert.equal(f.writes[0].schedule_start_minute,f.c.minuteOfClock('23:00'));
      assert.equal(Object.hasOwn(f.writes[0],'maintenance_start_minute'),false);
      assert.equal(f.form.querySelector('.message').textContent,f.c.t('saved'));
      const again=f.open();assert.equal(f.get('power-from').value,'23:00');assert.equal(f.get('power-to').value,'01:00');assert.equal(f.c.chosen(again,'power'),'SCHEDULED');
      assert.equal(f.writes.length,1);
    }
  });
  test(`power ${lang}: identical start/end persists existing all-day interval`,async()=>{
    const f=fixture(lang,330,1440);
    assert.equal(f.get('power-from').value,'23:00');assert.equal(f.get('power-to').value,'23:00');
    f.submit();await settle();assert.equal(f.writes.length,1);
    assert.equal(f.writes[0].schedule_minutes,1440);
    f.open();assert.equal(f.get('power-to').value,f.get('power-from').value);
  });
  test(`power ${lang}: all-day meaning is explicitly described next to end time`,()=>{
    const f=fixture(lang,330,1440),hint=f.get('power-to-hint');
    assert.ok(hint,'the user cannot infer all-day meaning from equal clocks alone');
    assert.equal(hint.textContent,WORDS[lang].hint);
    assert.ok(f.get('power-to').attrs['aria-describedby'].split(' ').includes('power-to-hint'));
  });
  test(`power ${lang}: missing/invalid time is rejected without mentioning a short interval`,()=>{
    for(const [id,value] of [['power-from',''],['power-to',''],['power-maintenance','25:00'],['power-from','12:99']]){
      const f=fixture(lang);f.get(id).value=value;f.submit();
      assert.equal(f.writes.length,0);assert.equal(f.get(id).attrs['aria-invalid'],'true');
      assert.equal(f.get(id+'-problem').hidden,false);assert.equal(f.get(id+'-problem').textContent,WORDS[lang].time);
    }
  });
  test(`power ${lang}: short nonzero daily interval is rejected with the actual existing rule`,()=>{
    const f=fixture(lang);f.get('power-to').value='23:04';f.submit();
    assert.equal(f.writes.length,0);assert.equal(f.get('power-to').attrs['aria-invalid'],'true');
    assert.equal(f.get('power-to-problem').textContent,WORDS[lang].short);
  });
  test(`power ${lang}: valid five-minute period, optional maintenance and unchanged non-schedule values`,async()=>{
    const f=fixture(lang,-330);f.get('power-to').value='23:05';f.get('power-maintenance').value='05:00';
    f.submit();await settle();assert.equal(f.writes.length,1);
    const wish=f.writes[0];
    assert.equal(wish.schedule_minutes,5);assert.equal(wish.maintenance_start_minute,f.c.minuteOfClock('05:00'));
    assert.deepEqual([wish.mode,wish.conservation_on_minutes,wish.conservation_period_minutes,wish.standby_checkin_minutes,wish.storage_checkin_hours],['SCHEDULED',10,30,30,24]);
    f.open();assert.equal(f.get('power-to').value,'23:05');assert.equal(f.get('power-maintenance').value,'05:00');
  });
}
