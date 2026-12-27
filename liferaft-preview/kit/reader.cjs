const {catalog,openGuide}=require('../../liferaft-intelligence/guide-index.js')
const crypto=require('node:crypto')
module.exports=function bundle(demo,read){
 const docs={}
 for(const lang of ['en','es']){
  docs[lang]=catalog(lang).map(record=>{
   const {guide,version,documentDate}=openGuide(record)
   return {...guide,version,documentDate}
  })
 }
 const app=demo('mini/released/guest.3d59e128ba.js')
 if(crypto.createHash('sha256').update(app).digest('hex')!=='3d59e128baacc3cb2c2f58f0a35b09a534c5774f352a85424784f10dca06fa9f')throw Error('Mini revision changed')
 const {pictures}=JSON.parse(app.split('CONFIG = ')[1].split('\n')[0].trim().slice(0,-1))
 const css=demo('mini/released/guest.5cc7230f2f.css').split('\n').filter(l=>l.startsWith('.pic ')).join('\n')
 for(const lang of Object.values(docs))for(const guide of lang){
  if(!docs.es.some(g=>g.id===guide.id)||!docs.en.some(g=>g.id===guide.id))throw Error('missing translation')
  for(const b of guide.blocks){
   if(!['warning','note','text','heading','table','list','checks','steps'].includes(b.type))throw Error('unsupported block')
   for(const [i,p] of Object.entries(b.pictures||{}))if(!pictures[p.id]||!p.alt||!b.items[i])throw Error('missing picture')
  }
 }
 const data=JSON.stringify({docs,pictures}).replaceAll('<','\\u003c')
 return {css,script:';(()=>{const content='+data+';('+read('reader.js')+')(content);('+read('panel.js')+')(content)})()'}
}
