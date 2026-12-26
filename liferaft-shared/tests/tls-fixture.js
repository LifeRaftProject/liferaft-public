'use strict';
// Test-only ephemeral self-signed certificate. No embedded private key, no
// external openssl process, no certificate store changes. Never deploy this.
const {generateKeyPairSync,randomBytes,sign,X509Certificate}=require('node:crypto');
const der=(tag,...parts)=>{const data=Buffer.concat(parts);if(data.length<128)return Buffer.concat([Buffer.from([tag,data.length]),data]);const len=[];for(let n=data.length;n;n>>>=8)len.unshift(n&255);return Buffer.concat([Buffer.from([tag,128|len.length,...len]),data]);};
const seq=(...p)=>der(0x30,...p), hex=s=>Buffer.from(s,'hex');
const ecdsa=seq(der(6,hex('2a8648ce3d040302')));
const date=d=>der(0x18,Buffer.from(d.toISOString().slice(0,19).replace(/[-:T]/g,'')+'Z'));
function makeCertificate({name='test.invalid',ip=null}={}){
  if(typeof name!=='string'||!/^[A-Za-z0-9.-]{1,80}$/.test(name))throw Error('Invalid test certificate name');
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const dn=seq(der(0x31,seq(der(6,hex('550403')),der(0x0c,Buffer.from(name)))));
  const serial=randomBytes(16);serial[0]=(serial[0]&0x7f)|1;
  const names=[der(0x82,Buffer.from(name))];
  if(ip!==null){const octets=ip.split('.').map(Number);if(octets.length!==4||octets.some(n=>!Number.isInteger(n)||n<0||n>255))throw Error('Invalid test IP');names.push(der(0x87,Buffer.from(octets)));}
  const san=seq(der(6,hex('551d11')),der(4,seq(...names)));
  const now=Date.now();const tbs=seq(der(0xa0,der(2,Buffer.from([2]))),der(2,serial),ecdsa,dn,seq(date(new Date(now-3600000)),date(new Date(now+172800000))),dn,publicKey.export({format:'der',type:'spki'}),der(0xa3,seq(san)));
  const certificate=seq(tbs,ecdsa,der(3,Buffer.from([0]),sign('sha256',tbs,privateKey)));
  const parsed=new X509Certificate(certificate);if(!parsed.verify(publicKey)||!parsed.checkHost(name)||(ip&&!parsed.checkIP(ip)))throw Error('Test certificate invalid');
  return {cert:parsed.toString(),key:privateKey.export({format:'pem',type:'pkcs8'})};
}
module.exports={makeCertificate};
