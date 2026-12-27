function reader({docs,pictures}){
 const root=$('guides'),body=$('guideBody'),menu=$('guideMenu'),query=$('guideSearch')
 const synth=window.speechSynthesis,play=$('speak'),pause=$('pauseVoice'),stop=$('endVoice'),status=$('voiceStatus')
 let lang='en',id=null,generation=0,active=false,paused=false,lines=[]
 const completed=new Set()
 const t=(a,b)=>lang==='es'?b:a
 const clean=s=>s.replaceAll('{emergency}',t('the emergency number','número de emergencia'))
 const el=(p,tag,txt)=>{const x=document.createElement(tag);if(txt)x.textContent=clean(txt);p.append(x);return x}
 const local=()=>synth?.getVoices().find(v=>v.localService===true&&v.lang.toLowerCase().split(/[-_]/)[0]===lang)
 function controls(){
  const ok=!!local()
  play.disabled=!ok;stop.disabled=pause.disabled=!active
  play.textContent=active?t('Replay','Repetir'):t('Read aloud','Leer en voz alta')
  pause.textContent=paused?t('Resume','Continuar'):t('Pause','Pausa')
  stop.textContent=t('Stop','Detener')
  status.textContent=!ok?t('No matching local voice. Read the text below.','Sin voz local compatible. Lee el texto.') :
   paused?t('Paused','En pausa'):active?t('Reading','Leyendo'):t('Local voice available','Voz local disponible')
 }
 function silence(){
  generation++
  if(active){synth.cancel();if(paused)synth.resume()}
  active=paused=false;controls()
 }
 function read(){
  silence()
  const voice=local()
  if(!voice)return
  const key=generation
  let i=0
  function next(){
   if(key!==generation)return
   if(i>=lines.length){silence();return}
   if(!voice.localService||!synth.getVoices().some(v=>v===voice)){silence();return}
   const u=new SpeechSynthesisUtterance(clean(lines[i++]))
   u.voice=voice;u.lang=voice.lang
   u.onend=next
   u.onerror=()=>{if(key===generation){silence();status.textContent=t('Playback unavailable. Use text.','Audio no disponible. Lee el texto.')}}
   active=true;controls();synth.speak(u)
  }
  next()
 }
 play.onclick=read;stop.onclick=silence
 pause.onclick=()=>{if(!active)return;paused=!paused;if(paused)synth.pause();else synth.resume();controls()}
 synth?.addEventListener('voiceschanged',controls)
 window.addEventListener('pagehide',silence)
 root.ontoggle=()=>{if(!root.open)silence()}
 function show(){
  silence()
  const g=docs[lang].find(g=>g.id===id)
  $('voiceRow').hidden=!g
  body.replaceChildren();lines=[]
  if(!g)return
  el(body,'h2',g.title)
  el(body,'small','Mini · '+g.version+' · '+t('Reviewed ','Revisión ')+(g.verified||g.documentDate))
  el(body,'p',g.summary)
  lines.push(g.title,g.summary)
  for(const b of g.blocks){
   if(b.text){
    const x=el(body,b.type==='heading'?'h3':'p',b.text)
    if(b.type==='warning')x.className='caution'
    lines.push(b.text)
   }else if(b.type==='table'){
    const table=el(body,'table')
    for(const row of [b.columns,...b.rows]){
     const tr=el(table,'tr')
     row.forEach(v=>el(tr,row===b.columns?'th':'td',v))
     if(row!==b.columns)lines.push(row.map((v,i)=>b.columns[i]+' '+v).join('. '))
    }
   }else{
    const list=el(body,b.type==='steps'?'ol':'ul')
    b.items.forEach((item,i)=>{
     const li=el(list,'li')
     if(b.type==='checks'){
      const key=id+'/'+item.id,label=el(li,'label'),input=el(label,'input')
      input.type='checkbox';input.checked=completed.has(key)
      input.onchange=()=>input.checked?completed.add(key):completed.delete(key)
      label.append(clean(item.text));lines.push(item.text)
     }else{li.textContent=clean(item);lines.push(item)}
     const pic=b.pictures?.[i]
     if(pic){
      const doc=new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" class="pic" role="img"><rect class="bg" width="320" height="200" rx="12"/>'+pictures[pic.id]+'</svg>','image/svg+xml')
      const svg=doc.documentElement
      svg.setAttribute('aria-label',pic.alt);li.append(svg);lines.push(pic.alt)
     }
    })
   }
  }
  el(body,'h3',t('References','Referencias'))
  for(const src of g.sources)el(body,'p',src.name+' · '+src.date+' · '+src.url)
 }
 const norm=s=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
 function list(keep){
  root.lang=lang
  $('guideTitle').textContent=t('Offline guides','Guías sin conexión')
  $('switchLang').textContent=t('Español','English')
  $('guidePrompt').textContent=t('Search both languages','Buscar en ambos idiomas')
  $('guideNote').textContent=t('Mini reference copy. Check local guidance and dates. Checklist marks clear when closed or reloaded.','Copia de Mini. Consulta las indicaciones locales y las fechas. Las marcas se borran al cerrar o recargar el archivo.')
  const terms=norm(query.value).trim().split(/\s+/)
  const matches=docs[lang].filter(g=>{
   const h=docs[lang==='en'?'es':'en'].find(h=>h.id===g.id)
   const text=norm([g,h].flatMap(e=>[e.title,e.summary,...e.keywords]).join(' '))
   return terms.every(s=>text.includes(s))
  })
  menu.replaceChildren()
  for(const m of matches)menu.add(new Option(m.title,m.id))
  if(keep&&matches.some(m=>m.id===id))menu.value=id
  if(!matches.length)menu.add(new Option(t('No matches','Sin resultados'),''))
  menu.disabled=!matches.length
  id=menu.value;show()
 }
 query.oninput=()=>list(false)
 menu.onchange=()=>{id=menu.value;show()}
 $('switchLang').onclick=()=>{lang=lang==='en'?'es':'en';list(true)}
 list(false)
}
