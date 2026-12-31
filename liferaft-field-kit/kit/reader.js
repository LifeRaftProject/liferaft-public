function reader({docs,pictures}){
 const root=$('guides'),article=$('guideBody'),menu=$('guideMenu'),query=$('guideSearch')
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
  article.replaceChildren();lines=[]
  $('voiceRow').hidden=!id
  $('parallel').disabled=!id
  $('parallelLabel').textContent=t('Show both languages','Mostrar ambos idiomas')
  $('guideResults').textContent=id?menu.length+t(' matching guides',' guías encontradas'):t('No matching guide. Try fewer words.','No se encontró una guía. Prueba con menos palabras.')
  if(!id)return
  const primary=lang
  const both=$('parallel').checked
  article.classList.toggle('paired',both)
  for(const language of both?[primary,primary==='en'?'es':'en']:[primary]){
   lang=language
   const body=el(article,'section')
   body.lang=lang
   const narration=lines
   if(lang!==primary)lines=[]
   renderGuide(body,docs[lang].find(g=>g.id===id))
   lines=narration
  }
  lang=primary
 }
 function renderGuide(body,g){
  el(body,'h2',g.title)
  el(body,'small','Mini · '+g.version+' · '+t('Guide date ','Fecha de la guía ')+(g.verified||g.documentDate))
  el(body,'p',g.summary)
  lines.push(g.title,g.summary)
  for(const [number,b] of g.blocks.entries()){
   const before=body.childElementCount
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
      input.dataset.task=key
      input.onchange=()=>{
       if(input.checked)completed.add(key);else completed.delete(key)
       article.querySelectorAll('input[data-task]').forEach(other=>{if(other.dataset.task===key)other.checked=input.checked})
      }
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
   if(body.childElementCount>before){
    const block=body.lastElementChild
    block.id='guide-'+lang+'-'+g.id+'-'+(number+1)
    if(query.value.trim()&&terms().some(term=>norm(block.textContent).includes(term))){
     block.classList.add('foundSection')
     const label=el(body,'small',g.id+' · '+t('Section ','Sección ')+(number+1))
     block.before(label)
    }
   }
  }
  el(body,'h3',t('References','Referencias'))
  for(const src of g.sources)el(body,'p',src.name+' · '+src.date+' · '+src.url)
 }
 const norm=s=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
 const terms=()=>norm(query.value).trim().split(/\s+/).filter(Boolean)
 // Only the bundled public guide text is indexed. Keep results tied to the full article.
 const index=new Map(docs.en.map(g=>{
  const pair=[g,docs.es.find(h=>h.id===g.id)]
  const words=pair.flatMap(h=>[h.title,h.summary,...h.keywords,...h.blocks.flatMap(b=>
   b.text?[b.text]:b.items?b.items.map(i=>i.text||i):[...b.columns,...b.rows.flat()])])
  return [g.id,norm(words.join(' '))]
 }))
 function list(keep){
  root.lang=lang
  $('guideTitle').textContent=t('Offline guides','Guías sin conexión')
  $('switchLang').textContent=t('Español','English')
  $('guidePrompt').textContent=t('Search both languages','Buscar en ambos idiomas')
  $('guideNote').textContent=t('Mini reference copy. Check local guidance and dates. Checklist marks clear when closed or reloaded.','Copia de Mini. Consulta las indicaciones locales y las fechas. Las marcas se borran al cerrar o recargar el archivo.')
  const tokens=terms()
  const matches=docs[lang].filter(g=>tokens.every(s=>index.get(g.id).includes(s)))
  menu.replaceChildren()
  for(const m of matches)menu.add(new Option(m.title,m.id))
  if(keep&&matches.some(m=>m.id===id))menu.value=id
  if(!matches.length)menu.add(new Option(t('No matches','Sin resultados'),''))
  menu.disabled=!matches.length
  id=menu.value;show()
 }
 query.oninput=()=>list(false)
 $('parallel').onchange=show
 menu.onchange=()=>{id=menu.value;show()}
 $('switchLang').onclick=()=>{lang=lang==='en'?'es':'en';list(true)}
 list(false)
}
