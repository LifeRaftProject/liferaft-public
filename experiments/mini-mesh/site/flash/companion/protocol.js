// Local USB identification only. Never retain a configuration, PIN or message.
function varint(n) {
  const out=[]
  while(n>=128){out.push((n&127)|128);n>>>=7}
  return [...out,n]
}
function complete(bytes,id) {
  let pos=0
  function read(){
    let value=0
    for(let i=0;i<5 && pos<bytes.length;i++){
      const byte=bytes[pos++]
      if(i===4 && byte>15)throw Error('Overflow')
      value+=(byte&127)*2**(7*i)
      if(!(byte&128))return value
    }
    throw Error('Incomplete field')
  }
  try{
    while(pos<bytes.length){
      const field=read()
      if(!field)return false
      if(field===56)return read()===id && pos===bytes.length
      if(field===8)read()
      else return false
    }
  }catch{return false}
  return false
}
export function session(mode,nonce=crypto.getRandomValues(new Uint32Array(1))[0]||1){
  if(!['meshtastic','meshcore','rnode'].includes(mode))throw Error('Select a companion')
  const body=[24,...varint(nonce)]
  const query=Uint8Array.from(mode==='meshtastic'?[148,195,0,body.length,...body]:
    mode==='meshcore'?[60,2,0,22,3]:[192,8,115,192])
  const marker=mode==='meshtastic'?148:mode==='meshcore'?62:192
  let frame=[]
  function feed(bytes){
    for(const b of bytes){
      if(!frame.length && b!==marker)continue
      frame.push(b)
      if(mode==='rnode'){
        if(b===192 && frame.length>1){
          const ok=frame.length===4 && frame[1]===8 && frame[2]===70
          frame=[192]
          if(ok)return true
        }
        if(frame.length>4)frame=[]
        continue
      }
      const mesh=mode==='meshtastic', header=mesh?4:3
      if(mesh && frame.length===2 && b!==195){frame=b===marker?[marker]:[];continue}
      if(frame.length<header)continue
      const len=mesh?frame[2]*256+frame[3]:frame[1]+frame[2]*256
      if(!len||len>512){frame=[];continue}
      if(frame.length===len+header){
        const ok=mesh?complete(frame.slice(header),nonce):
          frame[3]===13 && len>=2 && frame[4]>0 && (frame[4]<3 || len>=8)
        frame.fill(0)
        frame=[]
        if(ok)return true
      }
    }
    return false
  }
  return {query,feed}
}
