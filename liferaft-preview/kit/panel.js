function panel({docs}){
 const canvas=$('lcd'),c=canvas.getContext('2d'),keys=$('keys')
 const deep='#083f42',orange='#ff6b27',paper='#f7f4ef',pale='#e0f0ee',white='#fff',muted='#435464'
 const tiles=[['Join Wi-Fi','Conectar'],['First aid','Auxilios'],['Water','Agua'],['Notices','Avisos'],['Checklists','Listas'],['Power','Energía']]
 const groups={
  5:[['cpr-adult','Adult CPR','RCP adultos'],['choking','Choking','Atragantamiento'],['bleeding','Bleeding','Sangrado'],['burns','Burns','Quemaduras'],['stroke','Stroke','Derrame cerebral'],['fracture','Fracture','Fractura']],
  6:[['water-safe','Safe drinking water','Agua potable'],['water-store','Storing water','Almacenar agua'],['check-water','Water trouble','Problemas de agua'],['water-advisory','Water advisory','Aviso de agua']],
  7:[['check-power','Power outage','Apagón'],['phone-battery','Charging devices','Cargar dispositivos'],['generator-co','Generator safety','Generadores'],['check-solar','Solar','Energía solar']],
  8:[['check-power','Power outage','Apagón'],['check-water','Water trouble','Problemas de agua'],['check-storm','Severe weather','Tiempo severo'],['check-leave','Evacuation','Evacuación'],['check-nophone','No phone','Sin teléfono']]
 }
 let state=1,es=false,group=5,offset=0,part=0,pages=[],title='',dim=false,armed=null,timer
 const t=(a,b)=>es?b:a
 const wifi=()=>$('wireless').checked
 const allow=()=>$('shareQR').checked
 function box(x,y,w,h,color,r=8){
  c.fillStyle=color;c.beginPath();c.roundRect(x,y,w,h,r);c.fill()
 }
 function label(text,x,y,size=16,color=deep,align='center',max=305,bold=true){
  c.font=(bold?'bold ':'')+size+'px "Segoe UI",sans-serif'
  c.fillStyle=color;c.textAlign=align;c.textBaseline='middle';c.fillText(text,x,y,max)
 }
 function home(){offset=part=0;go(1)}
 function go(n){state=n;draw()}
 function touch(x,y,w,h,text,fn,color=pale,icon=false){
  box(x,y,w,h,fn?color:'#d9dfdc')
  label(text,x+w/2,y+h/2+(icon?12:0),icon?14:16,!fn?muted:color===deep?white:deep,'center',w-10)
  if(!fn)return
  const b=document.createElement('button')
  b.type='button';b.setAttribute('aria-label',text)
  Object.assign(b.style,{left:x/3.2+'%',top:y/2.4+'%',width:w/3.2+'%',height:h/2.4+'%'})
  b.onpointerdown=e=>{
   if(!e.isPrimary||e.button!==0)return
   armed=dim?null:b
   if(dim){dim=false;draw();return}
   b.setPointerCapture(e.pointerId)
  }
  b.onpointermove=e=>{
   const r=b.getBoundingClientRect()
   if(e.clientX<r.left||e.clientX>=r.right||e.clientY<r.top||e.clientY>=r.bottom)armed=null
  }
  b.onpointercancel=()=>armed=null
  b.onpointerup=e=>{b.onpointermove(e);if(armed===b){armed=null;fn()}}
  b.onclick=e=>{if(!e.detail){if(dim){dim=false;draw()}else fn()}}
  keys.append(b)
 }
 function header(text,right=''){
  box(0,0,320,27,deep,0)
  for(const [r,color] of [[10,orange],[7,white],[5,deep]]){c.fillStyle=color;c.beginPath();c.arc(16,13, r,0,2*Math.PI);c.fill()}
  c.save();c.translate(16,13);c.fillStyle=white
  for(let i=0;i<4;i++){c.rotate(Math.PI/2);c.fillRect(-2,6,4,4)}
  c.restore()
  label(text,32,14,16,white,'left',right?162:277)
  label(right,314,14,13,white,'right',114)
 }
 function lines(s,width,size){
  c.font=size+'px "Segoe UI",sans-serif'
  const a=[]
  let text=''
  for(const word of s.split(/\s+/)){
   if(text&&c.measureText(text+' '+word).width>width){a.push(text);text=''}
   for(const ch of (text?' ':'')+word){
    if(c.measureText(text+ch).width>width){a.push(text);text=''}
    text+=ch
   }
  }
  if(text)a.push(text)
  return a
 }
 function guide(row){
  const g=docs[es?'es':'en'].find(g=>g.id===row[0])
  title=row[es?2:1];pages=[];part=0
  let head=t('Guide','Guía')
  function add(text,h=head){
   const all=lines(text.replaceAll('{emergency}',t('the emergency number','número de emergencia')),296,17)
   while(all.length)pages.push([h,all.splice(0,5)])
  }
  for(const b of g.blocks){
   if(b.type==='heading')head=b.text
   else if(b.type==='table')for(const cells of b.rows)add(cells.map((v,i)=>b.columns[i]+' '+v).join(' · '))
   else if(b.items)for(const item of b.items)add(item.text||item)
   else add(b.text,b.type==='warning'?t('Warning','Atención'):head)
  }
  go(9)
 }
 function qr(which){
  box(6,32,180,180,white)
  const matrix=LRQr.encode('Life Raft demo only '+which)
  const n=Math.floor(180/(matrix.size+8)),start=Math.floor((180-matrix.size*n)/2)
  c.fillStyle='black'
  for(let y=0;y<matrix.size;y++)for(let x=0;x<matrix.size;x++)if(matrix.get(x,y))c.fillRect(6+start+n*x,32+start+n*y,n,n)
 }
 function draw(){
  clearTimeout(timer);armed=null;keys.replaceChildren()
  if(!dim&&$('display').open)timer=setTimeout(sleep,120000)
  box(0,0,320,240,paper,0)
  const screen=state===1&&!wifi()?12:state===9&&part?10:state
  canvas.dataset.screen=screen
  const homeText=t('Home','Inicio'),more=t('Next','Sig.')
  if(state===1){
   header('Life Raft Mini',wifi()?t('Guest Wi-Fi on','Wi-Fi activo'):t('Guest Wi-Fi off','Sin Wi-Fi'))
   const ids=[2,5,6,11,8,7]
   tiles.forEach((tile,i)=>{
    const x=6+i%3*106,y=i<3?30:92
    touch(x,y,96,58,t(...tile),i||wifi()?()=>{offset=0;go(ids[i])}:null,i?white:orange,true)
    const shapes=['M2 9 Q12 1 22 9 M5 12 Q12 6 19 12 M8 15 Q12 12 16 15 M12 18v1',
     'M9 3h6v6h6v6h-6v6H9v-6H3V9h6Z',
     'M12 2 Q5 11 5 15 a7 7 0 0 0 14 0 Q19 11 12 2Z',
     'M3 9h4l7-5v16l-7-5H3Z M7 15l2 5 M18 8q5 4 0 8',
     'M8 5H4v16h16V5h-4 M9 3h6v4H9Z M8 13l3 3 5-6',
     'M14 2L5 14h6l-1 8 9-12h-6Z']
    c.save();c.translate(x+36,y+5);c.lineWidth=1.8;c.lineJoin=c.lineCap='round'
    c.strokeStyle=!wifi()&&!i?muted:deep;c.stroke(new Path2D(shapes[i]));c.restore()
    if(i===3&&$('bulletin').selectedIndex<2)box(x+79,y+7,9,9,orange,5)
   })
   touch(6,156,150,44,t('Open on phone','Abrir en móvil'),wifi()?()=>go(3):null,deep)
   touch(164,156,150,44,t('Language','Idioma'),()=>go(4))
   const n=$('bulletin').selectedIndex
   box(6,206,308,32,n<2&&wifi()?'#ffede4':pale)
   label(!wifi()?t('Offline guides still work here','Guías disponibles sin Wi-Fi'):[t('New notice · Water pickup at 4 PM','Agua disponible a las 16 h'),t('Urgent · Gate closed','Urgente · Puerta cerrada'),t('No current notices','Sin avisos'),t('Check clock','Verifica la hora')][n],160,222,14)
  }else if(state===2||state===3){
   const join=state===2,shown=!join||allow()
   header(join?t('Join Wi-Fi','Conectar'):t('Open on phone','Abrir en móvil'),join?'1 / 2':'2 / 2')
   if(shown)qr(join?'join':'portal')
   else label(t('Code hidden','Código oculto'),96,116,16)
   label(join?'Life Raft Guest':'liferaft.invalid',96,226,14)
   label(t('Demo only','Solo demo'),254,52,16)
   lines(join?t('Stay connected without internet.','Mantén la conexión sin internet.'):t('Use your browser after joining.','Abre el navegador al conectarte.'),116,14).forEach((s,i)=>label(s,196,77+i*16,14,muted,'left',116,false))
   touch(194,143,120,44,join?'Portal':'Wi-Fi',()=>go(join?3:2),orange)
   touch(194,191,120,44,homeText,home,deep)
  }else if(state===4){
   header(t('Language','Idioma'))
   label(t('For this session only','Solo durante esta sesión'),160,61,17)
   touch(6,98,150,58,(es?'':'✓ ')+'English',()=>{es=false;draw()},es?white:pale)
   touch(164,98,150,58,(es?'✓ ':'')+'Español',()=>{es=true;draw()},es?pale:white)
   touch(6,190,308,44,homeText,home,deep)
  }else if(groups[state]){
   group=state
   const g=groups[group]
   header(t(...tiles[[1,2,5,4][group-5]]),(offset/3+1)+' / '+Math.ceil(g.length/3))
   g.slice(offset,offset+3).forEach((r,i)=>{
    touch(6,33+51*i,308,46,r[es?2:1],()=>guide(r),white)
    box(12,39+51*i,34,34,pale)
    label(String(offset+i+1),29,56+51*i,16)
    label('›',294,56+51*i,22)
   })
   touch(6,190,150,44,homeText,home,deep)
   const next=offset+3<g.length
   touch(164,190,150,44,next?t('More','Más'):t('First page','Primera'),()=>{offset=next?offset+3:0;draw()},orange)
  }else if(state===9){
   header(title,(part+1)+' / '+pages.length)
   box(8,35,304,5,pale,2);box(8,35,304*(part+1)/pages.length,5,deep,2)
   label(pages[part][0],10,58,15,'#a13b10','left',298)
   pages[part][1].forEach((s,i)=>label(s,10,82+21*i,17,deep,'left',298,false))
   touch(6,190,96,44,part?t('Back','Atrás'):t('List','Lista'),()=>{if(part){part--;draw()}else go(group)})
   touch(112,190,96,44,homeText,home,deep)
   const last=part===pages.length-1
   touch(218,190,96,44,last?t('Done','Listo'):more,()=>{if(last)go(group);else{part++;draw()}},orange)
  }else{
   const n=$('bulletin').selectedIndex
   header(t('Notices','Avisos'),n<2?'1 / 1':'')
   box(6,33,308,148,white)
   label([t('Community','Comunidad'),t('Urgent','Urgente'),t('No current notices','Sin avisos'),t('Time unknown','Hora desconocida')][n],16,60,16,'#9b3912','left')
   if(n<2){
    label(n?t('Gate closed','Puerta cerrada'):t('Water pickup · 4 PM','Recogida de agua · 16 h'),16,99,21,deep,'left',284)
    label(n?t('Use the east entrance.','Usa la entrada este.'):t('Meet at the community center.','En el centro comunitario.'),16,139,16,muted,'left',283,false)
   }
   touch(6,190,308,44,homeText,home,deep)
  }
  if(dim)box(0,0,320,240,'rgba(6,32,33,.8)',0)
  $('panelState').textContent=dim?t('Tap to wake','Toca para activar'):t('Screen ','Pantalla ')+String(screen).padStart(2,'0')+' · '+(es?'ES':'EN')
 }
 function sleep(){dim=true;es=false;home()}
 keys.addEventListener('pointerdown',e=>{if(dim&&e.target===keys){dim=false;draw()}})
 $('sleepPanel').onclick=sleep
 $('resetPanel').onclick=()=>{dim=es=false;$('wireless').checked=$('shareQR').checked=true;$('bulletin').selectedIndex=0;home()}
 $('shareQR').onchange=$('wireless').onchange=()=>{if(state===2||state===3)home();else draw()}
 $('bulletin').onchange=draw
 $('display').ontoggle=()=>{dim=es=false;home()}
 draw()
}
