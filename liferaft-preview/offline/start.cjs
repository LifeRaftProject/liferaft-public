'use strict'
// Only the packaged, hash-checked assets are served. The simulator never accepts uploads.
const fs=require('node:fs'),crypto=require('node:crypto'),http=require('node:http'),path=require('node:path')
const mime={webm:'video/webm',html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',json:'application/json',png:'image/png',ico:'image/x-icon',webp:'image/webp',webmanifest:'application/manifest+json'}
function start(){
 const files=new Map()
 const index=JSON.parse(fs.readFileSync(path.join(__dirname,'assets.json'),'utf8'))
 for(const [name,sha] of Object.entries(index)){
  if(!/^(demo|assets)\/[A-Za-z0-9._/-]+$/.test(name)||name.split('/').some(x=>!x||x.startsWith('.')))throw Error('Bad asset name')
  const file=path.join(__dirname,'public',name)
  const bytes=fs.readFileSync(file)
  if(crypto.createHash('sha256').update(bytes).digest('hex')!==sha)throw Error('Changed asset '+name)
  files.set('/'+name,bytes)
 }
 const server=http.createServer((req,res)=>{
  function reject(code){res.writeHead(code);res.end()}
  if(req.headers.host!=='127.0.0.1:'+server.address().port||req.headers['sec-fetch-site']==='cross-site')return reject(403)
  if(!['HEAD','GET'].includes(req.method))return reject(405)
  let key=req.url.split('?')[0]
  if(key==='/'){res.writeHead(302,{Location:'/demo/'});return res.end()}
  if(key.endsWith('/'))key+='index.html'
  if(!files.has(key)&&files.has(key+'.html'))key+='.html'
  const data=files.get(key)
  if(!data)return reject(404)
  const type=mime[key.split('.').pop()]
  if(!type)return reject(404)
  const frame=/^\/demo\/(mini\/|pi\/)/.test(key)
  res.writeHead(200,{
   'Content-Type':type,'Content-Length':data.length,
   'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
   'Permissions-Policy':'usb=(), serial=(), bluetooth=(), geolocation=(), microphone=(), camera=()',
   'Content-Security-Policy':"default-src 'none'; script-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'none'; manifest-src 'self'; frame-src 'self'; form-action 'none'; base-uri 'self'; style-src 'self'"+(key.endsWith('/offline.html')?" 'unsafe-inline'":"")+"; frame-ancestors "+(frame?"'self'":"'none'")
  })
  res.end(req.method==='HEAD'?undefined:data)
 })
 return server
}
module.exports=start
if(require.main===module){
 const server=start()
 server.listen(0,'127.0.0.1',()=>console.log('Open http://127.0.0.1:'+server.address().port+'/demo/ on this computer. Press Ctrl+C to stop.'))
}
