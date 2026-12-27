'use strict'
const host=document.querySelector('#host'),guest=document.querySelector('#visitor')
let round=0
function add(parent,tag,text){
 const e=document.createElement(tag)
 e.textContent=text
 parent.append(e)
 return e
}
function page(parent,title,text,focus=true){
 parent.replaceChildren()
 const h=add(parent,'h2',title)
 h.tabIndex=-1
 add(parent,'p',text)
 if(focus)h.focus()
}
function button(parent,text,run){add(parent,'button',text).onclick=run}
function reset(focus=true){
 round=0
 page(host,'Life Raft','Use a spare Android phone or tablet to share nearby.',focus)
 page(guest,'Waiting for Wi-Fi','Start on the host phone. The guest needs only a browser.',false)
 button(host,'Start a Life Raft',setup)
}
function setup(){
 page(host,'Set up your Life Raft','Practice hub · Harbor Point. Guests can read the sample guide.')
 add(host,'h3','Your Admin passphrase')
 add(host,'p','In the app, generate and keep it private. This demo skips credential entry.')
 button(host,'Start sharing',permission)
}
function permission(){
 page(host,'Allow local sharing?','Android 13 and later may ask for Nearby devices. Older versions may require precise Location permission and Location turned on. Some devices cannot start a local hotspot.')
 button(host,'Simulate permission granted',broadcast)
 button(host,'Simulate permission denied',()=>{
  page(host,'Sharing unavailable','Check app permissions and hotspot availability. Nothing is being shared.')
  button(host,'Try again',permission)
 })
}
function broadcast(){
 round++
 page(host,'Sharing now','Harbor Point · Local only. The Wi-Fi name may differ from the hub name.')
 page(guest,'Look for the guest codes','Ask the host to show the current network and address.',false)
 button(host,'Show codes to guests',codes)
 button(host,'Stop sharing',stop)
}
function stop(){
 page(host,'Sharing stopped','The old network and address no longer work.')
 page(guest,'Disconnected','Check the new details after the host restarts sharing.',false)
 button(host,'Start sharing',permission)
}
function codes(){
 const name='Practice-'+String(round).padStart(2,'0')
 page(host,'Guest instructions','The real app shows two QR codes. These sample details cannot connect a phone.')
 add(host,'h3','1. Join this Wi-Fi')
 add(host,'p',name+' · Demo key only · sample-'+round)
 add(host,'h3','2. Open the address')
 add(host,'p','http://192.0.2.1:8080/')
 button(host,'Stop sharing',stop)
 page(guest,'Join the host network','Use the current guest Wi-Fi password. Never ask for the Admin passphrase.',false)
 button(guest,'Join '+name,()=>{
  page(guest,'No internet','Local guides are available without internet. Stay connected to the hotspot.')
  button(guest,'Stay connected',()=>{
   page(guest,'Open the local address','Scan the second code or enter the full address, including http:// and the port.')
   button(guest,'Open guest page',library)
  })
  button(guest,'Disconnect',codes)
 })
}
function library(){
 page(guest,'Harbor Point','Offline guides · Sample content')
 button(guest,'Meeting checklist',()=>{
  page(guest,'Meeting checklist','Choose a meeting place, agree on a backup location and decide when to check in again.')
  button(guest,'Back to guides',library)
 })
}
document.querySelector('#again').onclick=()=>reset()
reset(false)
