'use strict'
// Based on preview/library-21. Use the same validated guides and art as Mini.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const {build} = require('../liferaft-mini/content/tools/build-guides.js')
const read = name => fs.readFileSync(path.join(__dirname,name),'utf8').replaceAll('\r','')
const escape = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
function assemble() {
  const {documents,pictures,problems} = build()
  if (problems.length) throw Error(problems.join('\n'))
  const docs = {}
  for (const language of ['en','es']) {
    const d = documents.find(item => item.language === language)
    docs[language] = d.guides.map(g => ({...g,version:d.version,documentDate:d.verified}))
    for (const guide of d.guides) for (const block of guide.blocks) {
      if (!['warning','note','text','heading','table','list','checks','steps'].includes(block.type))
        throw Error('Unsupported guide block')
      for (const [i,pic] of Object.entries(block.pictures || {})) {
        if (!pictures[pic.id] || !pic.alt || !block.items[i]) throw Error('Missing illustration')
      }
    }
  }
  const ids = lang => docs[lang].map(g => g.id).sort().join('|')
  if (!docs.en.length || ids('en') !== ids('es')) throw Error('Incomplete translation')
  const data = JSON.stringify({docs,pictures}).replaceAll('<','\\u003c')
  const files = ['../liferaft-pi/web/static/power.js','planner.js','field.js','kit/kit.js','modes.js','kit/compare.js',
    'kit/extras.js','kit/trials.js','kit/observations.js','../liferaft-shared/js/qr.js']
  const scripts = [...files.map(read), read('kit/reader.js'),read('kit/panel.js'),
    'const guideContent = '+data+'; reader(guideContent); panel(guideContent)']
  const hashes = scripts.map(s => "'sha256-"+crypto.createHash('sha256').update(s).digest('base64')+"'").join(' ')
  const legal=['NOTICE','LICENSE','THIRD_PARTY_NOTICES.md'].map(n=>escape(read('../'+n))).join('\n')
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src ${hashes};style-src 'unsafe-inline';img-src data:;connect-src 'none';form-action 'none';base-uri 'none'">
<title>Life Raft · Offline field kit</title>
<style>${read('style.css')}${read('../liferaft-mini/frontend/src/css/offline-pictures.css')}${read('kit/kit.css')}
pre{white-space:pre-wrap;overflow-wrap:anywhere}main{overflow-wrap:anywhere}summary{cursor:pointer}
</style><style id="sheet-css" media="not all">${read('../liferaft-pi/web/static/energy.css')}</style></head>
<body><header><a class="brand" href="#plan">Life Raft</a><b>Offline field kit</b><a href="#ready">Readiness</a></header>
<main id="plan"><h1>Plan for an outage</h1>
<p>Practice with examples or enter measured values. This file works offline and controls no equipment. Keep exported files private. Check local guidance and maintain other emergency resources.</p>
<noscript>The interactive tools and reader need JavaScript. Connection help below remains available.</noscript>
${read('kit/reader.html')}${read('kit/kit.html')}${read('kit/panel.html')}
<h2 id="power">How long will power last?</h2>
<p>Illustrative hourly estimates. Enter your actual battery, charging and power consumption.</p>
${read('planner.html')}
<section id="ready" class="card"><h2>Readiness</h2><lr-field></lr-field></section>
${read('kit/extras.html')}${read('kit/trials.html')}${read('kit/observations.html')}</section>
<details class="card"><summary>Credits and licensing</summary><pre>${legal}</pre></details>
</main>${scripts.map(code=>'<script>'+code+'</script>').join('\n')}</body></html>`
  if (/<script[^>]+src=|<link |<img |@import|\burl\(/i.test(html)) throw Error('Unexpected dependency')
  return html
}
module.exports = assemble
if (require.main === module) {
  const file = process.argv[2] || 'Life-Raft-Field-Kit.html'
  fs.writeFileSync(file,assemble(),{flag:'wx'})
  console.log('Built',file)
}
