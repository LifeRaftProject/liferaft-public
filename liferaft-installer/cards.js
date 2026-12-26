'use strict';
// No network, storage or serial access. Call only with the owner's verified guest-access response.
const {checker} = require('../liferaft-shared/js/load-schemas');
const qr = require('../liferaft-shared/js/qr');
const fs = require('node:fs');
const path = require('node:path');
const checks = checker();
const logo = fs.readFileSync(path.join(__dirname,'../liferaft-shared/brand/kit-v1/LifeRaft-Brand/lockups/mini-print.png')).toString('base64');
const escape = text => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const style = (width,height) => '@page{size:'+width+'mm '+height+'mm;margin:0}*{box-sizing:border-box}body{margin:0;padding:4mm;width:'+width+'mm;font:11pt Arial,sans-serif;color:#16222c}img{display:block;width:48mm;margin-bottom:2mm}h1{font-size:14pt;margin:1mm 0;overflow-wrap:anywhere}small{font-size:9pt}svg{display:block;width:32mm;height:32mm;margin:1mm auto}section{display:flex;gap:4mm}aside{position:absolute;right:4mm;top:4mm;width:26mm;text-align:center;font-size:7pt}aside svg{width:26mm;height:26mm;margin:0}h1.beside{max-width:50mm}ul{padding-left:5mm}li{margin-bottom:2mm}article{flex:1;text-align:center}p{margin:2mm 0;overflow-wrap:anywhere}';
// The installer's page allows these styles and no others, by their checksum.
const styles = [[90,40],[120,100],[100,70],[148,210]].map(([w,h]) => "'sha256-"+require('node:crypto').createHash('sha256').update(style(w,h)).digest('base64')+"'").join(' ');
function page(title,body,width,height) {
  return '<!doctype html><html lang="en"><meta charset="utf-8"><title>'+title+'</title>'+
    '<style>'+style(width,height)+'</style>'+
    '<body><img alt="Life Raft Mini" src="data:image/png;base64,'+logo+'">'+body+'<small>Created by Robel</small></body></html>';
}
// A label for the device. With open, a code leads to the guest page. Neither holds a password.
function label(publicName, open) {
  if(!/^[\p{L}\p{N} -]{1,22}$/u.test(publicName) || !publicName.trim()) throw Error('Use a short public device name');
  return page('Device label', open ? '<h1 class="beside">'+escape(publicName)+'</h1><aside>'+qr.svg('http://liferaft/')+'On its Wi-Fi: http://liferaft/</aside>' : '<h1>'+escape(publicName)+'</h1>',90,40);
}
// How to get back in. It holds no password and no code, so it can be kept next to the device.
function recovery() {
  const url = 'http://'+require('../liferaft-mini/profiles/network').read()+'/admin';
  const part = (title, items) => '<h1>'+title+'</h1><ul>'+items.map(i=>'<li>'+i+'</li>').join('')+'</ul>';
  return page('Getting back into your Life Raft Mini',
    part('Life Raft Mini: getting back in', [
      '<b>Forgot the passphrase?</b> Join the owner Wi-Fi, open this page, choose &quot;Use the recovery code&quot; and type the code you wrote down. Nothing is erased.',
      '<b>Forgot the owner Wi-Fi password?</b> Connect the Mini by USB to a computer, open Life Raft Installer and choose &quot;Recover access&quot;, then &quot;Show the owner Wi-Fi&quot;. Nothing is erased.',
      '<b>Lost the passphrase and the recovery code?</b> In &quot;Recover access&quot;, choose to erase the owner and settings. The program, the guides and a memory card stay.']) +
    '<section><article>'+qr.svg(url)+escape(url)+'</article></section>' +
    part('Life Raft Mini: volver a entrar', [
      '<b>&iquest;Olvid&oacute; la frase de acceso?</b> Con&eacute;ctese al Wi-Fi del due&ntilde;o, abra esta p&aacute;gina, elija &quot;Usar el c&oacute;digo de recuperaci&oacute;n&quot; y escriba el c&oacute;digo que anot&oacute;. No se borra nada.',
      '<b>&iquest;Olvid&oacute; la contrase&ntilde;a del Wi-Fi del due&ntilde;o?</b> Conecte el Mini por USB a un ordenador, abra Life Raft Installer (en ingl&eacute;s), elija &quot;Recover access&quot; y despu&eacute;s &quot;Show the owner Wi-Fi&quot;. No se borra nada.',
      '<b>&iquest;Perdi&oacute; la frase y el c&oacute;digo?</b> En &quot;Recover access&quot;, elija borrar el due&ntilde;o y los ajustes. El programa, las gu&iacute;as y la tarjeta de memoria se conservan.']),
    148,210);
}
function guest(access) {
  if(!checks.isValid('guest-access.json',access) ||
    (access.access==='open' ? access.password!==null : typeof access.password!=='string')) throw Error('Invalid guest settings');
  const join = access.access==='open' ? '<article>'+qr.svg(qr.wifi(access))+'Join Wi-Fi</article>' : '';
  return page('Guest access','<h1>Connect to '+escape(access.ssid)+'</h1><p>'+
    (join?'Scan to join, then open the library.':'Ask the host for the guest password, then open the library.')+
    '</p><section>'+join+'<article>'+qr.svg(access.name_url)+'Open library</article></section><p>'+access.name_url+' or '+access.number_url+'</p>',120,100);
}
function owner() {
  return page('Private owner card','<h1>Private &middot; keep separate</h1><p>Owner network ____________________</p><p>Recovery kit location ______________</p><p>Store this card securely. Never post it with the guest instructions.</p>',100,70);
}
// For the person who gets a Mini. The password on it only works until that person has chosen a passphrase.
function gift(w) {
  const url='http://'+w.address+'/', facts='<p>Wi-Fi: <b>'+escape(w.ssid)+'</b><br>Password &middot; Contrase&ntilde;a: <b>'+escape(w.password)+'</b><br>'+escape(url)+'</p>';
  const steps=(title,lines,private_)=>'<div><h1>'+title+'</h1><ol>'+lines.map(l=>'<li>'+l+'</li>').join('')+'</ol><p><b>'+private_+'</b></p></div>';
  return page('Your Life Raft Mini',
    steps('Your Life Raft Mini',['Connect it to USB power and wait one minute.','Scan the first code with your phone. If the phone says that there is no internet, stay connected.','Scan the second code. Choose your own passphrase and write down the recovery code.'],'Keep this card private until you have done this. The password on it stops working then.')+
    '<section><article>'+qr.svg(qr.wifi({ssid:w.ssid,access:'password',password:w.password}))+'1. Wi-Fi</article><article>'+qr.svg(url)+'2. http</article></section>'+facts+
    steps('Tu Life Raft Mini',['Con&eacute;ctalo a la corriente por USB y espera un minuto.','Escanea el primer c&oacute;digo con tu tel&eacute;fono. Si el tel&eacute;fono dice que no hay internet, sigue conectado.','Escanea el segundo c&oacute;digo. Elige tu propia frase de acceso y anota el c&oacute;digo de recuperaci&oacute;n.'],'No muestres esta tarjeta a nadie hasta terminar. Despu&eacute;s, esa contrase&ntilde;a deja de servir.'),148,210);
}
// Codes for the installer's own page. The Wi-Fi code holds the password, so it only goes to the person at this PC.
const picture = text => 'data:image/svg+xml;base64,'+Buffer.from(qr.svg(text)).toString('base64');
const wifiCode = w => picture(qr.wifi({ssid:w.ssid,access:'password',password:w.password}));
const pageCode = url => picture(url);
module.exports = {styles,label,guest,owner,recovery,gift,wifiCode,pageCode};
