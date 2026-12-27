import {session} from './protocol.js'
const byId=id=>document.getElementById(id)
const button=byId('connect'),mode=byId('network'),status=byId('result')
function select(){
  byId('scope').textContent={
    meshtastic:'Requests local configuration and checks the matching completion ID.',
    meshcore:'Requests companion device information. The reply may contain a Bluetooth PIN.',
    rnode:'Checks the RNode modem response. Reticulum runs on a separate host.'
  }[mode.value]
  if(navigator.serial){button.disabled=false;status.textContent='Ready for a local USB check.'}
}
mode.onchange=select
select()
button.onclick=async()=>{
  let port,reader,writer,timer,timeout=false
  button.disabled=mode.disabled=true
  try{
    const probe=session(mode.value)
    port=await navigator.serial.requestPort()
    await port.open({baudRate:115200,bufferSize:65536})
    status.textContent='Waiting for the radio to start…'
    await new Promise(resolve=>setTimeout(resolve,1800))
    reader=port.readable.getReader()
    writer=port.writable.getWriter()
    await writer.write(probe.query)
    status.textContent='Checking the protocol response…'
    timer=setTimeout(()=>{timeout=true;reader.cancel().catch(()=>{})},15000)
    let matched=false
    while(!timeout){
      const {done,value}=await reader.read()
      if(done)break
      if(probe.feed(value)){matched=true;break}
    }
    status.textContent=matched?'Matching USB reply received. Network reachability is untested.':'No matching reply. Check the selected firmware, port and baud rate.'
  }catch(e){status.textContent=e.name==='NotFoundError'?'Cancelled.':'USB check stopped. Close other serial apps and check the device.'}
  finally{
    clearTimeout(timer)
    if(reader){await reader.cancel().catch(()=>{});reader.releaseLock()}
    writer?.releaseLock()
    if(port)await port.close().catch(()=>{})
    button.disabled=mode.disabled=false
  }
}
