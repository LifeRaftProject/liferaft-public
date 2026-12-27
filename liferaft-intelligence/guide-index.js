'use strict'
// This directory contains only the two public, versioned Mini guest catalogs.
// Do not crawl owner documents or treat query text as a file name.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const root=path.join(__dirname,'../liferaft-preview/public/demo/mini/released')
const pins=require('./guide-pins.json')
const digest=data=>crypto.createHash('sha256').update(data).digest('hex')
const words=text=>new Set(text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[])
function catalog(language,read=fs.readFileSync){
 if(!['en','es'].includes(language))throw Error('language')
 const pin=pins[language]
 const data=read(path.join(root,pin.file))
 if(!Buffer.isBuffer(data)||data.length!==pin.size||digest(data)!==pin.sha256)throw Error('unreviewed catalog')
 const doc=JSON.parse(data.toString('utf8'))
 if(doc.language!==language||doc.schema!=='liferaft.guide-document/1')throw Error('incompatible')
 return doc.guides.map(g=>{
  if(!g.sources.length||!g.sources.every(s=>s.url.startsWith('https://')&&s.date&&s.name))throw Error('citation')
  return {id:g.id,section:g.section,title:g.title,language,version:doc.version,verified:doc.verified,
   sourceFile:pin.file,sourceHash:pin.sha256,sources:g.sources,
   index:words([g.title,g.summary,...g.keywords].join(' '))}
 })
}
function lookup(query,language='en',{now=Date.now(),limit=5}={}){
 if(typeof query!=='string'||query.length>256||!Number.isInteger(limit)||limit<1||limit>10||!Number.isFinite(now))throw Error('request')
 const terms=[...words(query)].map(t=>language==='en'&&t==='storage'?'store':t)
 if(!terms.length||terms.length>20)return []
 return catalog(language).filter(g=>terms.every(t=>g.index.has(t))).map(({index,...g})=>{
  const title=words(g.title),age=now-Date.parse(g.verified+'T00:00:00Z')
  return {...g,review:!Number.isFinite(age)||age<0?'date unknown':age>=365*86400000?'review due':'within review window',
   score:terms.filter(t=>title.has(t)).length}
 }).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)).slice(0,limit)
}
module.exports={catalog,lookup}
if(require.main===module){
 const [language,...terms]=process.argv.slice(2)
 const result=lookup(terms.join(' '),language)
 console.log(JSON.stringify({mode:'offline references only',result},null,2))
}
