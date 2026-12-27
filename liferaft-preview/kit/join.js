function joinHelp(profiles){
 const root=$('connect'),selector=$('kind'),mode=$('guestMode'),panel=$('steps')
 let es=false
 const t=(en,spanish)=>es?spanish:en
 function show(){
  root.lang=es?'es':'en'
  $('joinLanguage').textContent=t('Español','English')
  $('joinTitle').textContent=t('Trouble joining Wi-Fi?','¿Problemas con el Wi-Fi?')
  $('kindLabel').textContent=t('What are you joining?','¿A qué quieres conectarte?')
  const index=selector.selectedIndex
  const products=[t('I’m not sure','No lo sé'),'Mini 0.1.3','Full hub · Pi','Android','Windows Host','Command',t('New Mini setup','Configurar Mini')]
  selector.replaceChildren(...products.map(s=>new Option(s,s)))
  selector.selectedIndex=Math.max(index,0)
  const k=selector.selectedIndex
  panel.replaceChildren()
  function line(en,spanish){
   const li=document.createElement('li');li.textContent=t(en,spanish);panel.append(li)
  }
  if(k===0)line('Check the guest card. On a Pi, Life Raft by itself is private. If several networks have the same name, ask the owner to identify the right one.','Consulta la tarjeta de invitados. En una Pi, Life Raft sin Guest es privada. Si hay nombres repetidos, pide al propietario que identifique la red.')
  if(k===1)line('Owner on the private network? In Admin → Wi-Fi and power → Guest Wi-Fi, choose Open for everybody nearby or With a password. Save, then choose Open the Mini for guests.','En la red privada, el propietario elige en Admin → Wi-Fi y energía → Wi-Fi de invitados el acceso abierto o con contraseña. Guarda y activa el acceso de invitados.')
  if(k===2)line('Owner on the private network? Choose Turn on guest Wi-Fi, select Anyone nearby, without a password and confirm, or choose People who have the password. Select a duration and start.','En la red privada, el propietario activa el Wi-Fi de invitados, elige acceso abierto y confirma, o elige acceso con contraseña. Selecciona la duración e inicia la sesión.')
  if(k<=2){
   line('Join Life Raft Guest unless renamed. If the password changed, forget only that guest network and rejoin. Stay connected even without internet.','Conéctate a Life Raft Guest si no cambió el nombre. Si cambió la clave, olvida solo esa red y vuelve a conectarte. Mantén la conexión aunque no haya internet.')
   const ip=[k!==2?'Mini http://192.168.219.1/':'',k!==1?'Pi http://192.168.50.1/':''].filter(Boolean).join(' · ')
   line('Open http://liferaft/ in a browser. Other addresses — '+ip,'Abre http://liferaft/ en el navegador. Otras direcciones — '+ip)
   line('Open access lets anyone nearby see guest content. Keep the owner password private.','Con acceso abierto cualquiera cerca puede ver el contenido de invitados. Protege la clave privada.')
  }
  if(k===3)line('Use Show codes to guests on the sharing phone. Android supplies a new network name and key on restart. Use the current codes and include the port.','En el teléfono anfitrión muestra los códigos para invitados. Android puede cambiar la red y la clave al reiniciar. Usa los códigos actuales e incluye el puerto.')
  if(k===4)line('Start Windows Host runs on one computer. Share Windows Host uses an existing trusted private network. Join that network and enter the Guest address with its port. Guest traffic uses HTTP. No new hotspot appears.','Start Windows Host funciona en un solo equipo. Share Windows Host usa una red privada de confianza. Conéctate a esa red y abre la dirección de invitados con el puerto. Usa HTTP. No se crea otra red.')
  if(k===5)line('Command has no hotspot. Select the Mini, Pi or host that serves guests.','Command no crea una red. Elige Mini, Pi o el anfitrión que atiende a los invitados.')
  if(k===6){
   line('For an unconfigured original 4 MB ESP32 only. Quick Setup in 0.1.3 starts protected. To choose open access, download the profile below and use Advanced setup → Import setup YAML. Review the settings before finishing.','Solo para el ESP32 original de 4 MB sin configurar. La configuración rápida 0.1.3 usa contraseña. Para acceso abierto descarga el perfil y usa la importación YAML avanzada. Revisa los ajustes.')
   line('Separate generated owner password · 8 guests · 120 minutes. Anyone nearby can see guest content while open. Keep the owner sheet private.','Clave privada generada por separado · 8 invitados · 120 minutos. Con acceso abierto, cualquiera cerca puede ver el contenido. Protege la hoja privada.')
   line('If you need first-time Wi-Fi details, close the flasher and use the USB setup helper from the Life Raft releases page on a private screen. This page never accesses USB.','Si necesitas los datos iniciales, cierra el instalador y usa la herramienta USB de la página de descargas de Life Raft en una pantalla privada. Esta página no accede al USB.')
  }
  $('profileOptions').hidden=k!==6
  $('accessLabel').textContent=t('Guest access','Acceso de invitados')
  mode.options[0].textContent=t('Open','Abierto')
  mode.options[1].textContent=t('Generated guest password','Clave de invitados generada')
  $('saveYaml').textContent=t('Download setup YAML','Descargar perfil YAML')
 }
 $('saveYaml').onclick=()=>{
  if(selector.selectedIndex!==6)return
  const key=mode.value
  const a=document.createElement('a');a.download='mini-'+key+'.yaml'
  a.href=URL.createObjectURL(new Blob([profiles[key]],{type:'text/plain'}))
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
 }
 $('joinLanguage').onclick=()=>{es=!es;show()}
 selector.onchange=show
 show()
}
