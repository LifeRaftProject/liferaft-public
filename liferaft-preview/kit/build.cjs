// Build a single offline page from the same forecast and drill code as the website.
const fs=require('node:fs'),path=require('node:path')
const read=n=>fs.readFileSync(path.join(__dirname,n),'utf8').replaceAll('\r','')
const demo=n=>read('../public/demo/'+n)
const field=read('../field.js').replace("Object.assign(make(root,'link'),{rel:'stylesheet',href:cssUrl})","make(root,'style',"+JSON.stringify(read('../energy.css'))+")")
 .replace('Nothing is synced or saved. Leaving this view may clear entries.','Only a manual export keeps entries after closing.')
 .replace('const ready=section', "const budget=make(box,'output');const ready=section")
 .replace("if(status==='Verified'&&(!date",`if(i===0){
      let verdict='Unknown'
      try{
       const r=forecast(p), hours=target.valueAsNumber*24
       if(valid(target))verdict=(r.breach!==null&&r.breach<hours||r.unmet>0&&hours===r.rows.length)?'Below target':
        hours>r.rows.length?'Extend the forecast':p.limit&&r.running>p.limit||p.peak&&r.startup>p.peak?'Check output limits':'Energy target met'
       budget.textContent='Power · '+runtime(r)+' · '+verdict+'. Verify loads and equipment separately.'
      }catch{budget.textContent='Power · Correct the energy inputs.'}
      if(status==='Verified'&&verdict!=='Energy target met')status=verdict
    }
    if(status==='Verified'&&(!date`)
 .replace("box.addEventListener('input'", "this.recalculate=update;box.addEventListener('input'")
const planner=demo('planner.js').replace('function update(){',"function update(){document.querySelector('lr-field')?.recalculate?.()")
const extra=fs.existsSync(path.join(__dirname,'extras.html'))
const reader=require('./reader.cjs')(demo,read)
const profiles={open:read('../mini-open.yaml'),password:read('../mini-password.yaml')}
reader.script+=';('+read('join.js')+')('+JSON.stringify(profiles).replaceAll('<','\\u003c')+')'
const html=demo('planner.html').replace(/<link rel="stylesheet".*?<\/head>/,'<style>'+demo('style.css')+reader.css+read('kit.css')+'</style></head>')
 .replace("style-src 'self';script-src 'self';img-src 'self'", "style-src 'unsafe-inline';script-src 'unsafe-inline';img-src data:;base-uri 'none';object-src 'none'")
 .replace(/<header>.*?<\/header>/,'<header><a class="brand" href="#plan">Life Raft</a><b>OFFLINE KIT</b><a href="#ready">Readiness</a></header>')
 .replace('Power planner ·','Field kit ·')
 .replace('<small>OFFLINE TOOLS</small>','<small>FIELD KIT · PREVIEW</small><h1>Plan for an outage.</h1>'+read('reader.html')+read('kit.html')+read('panel.html'))
 .replace('<h1>How long will power last?</h1>','<h2 id="power">How long will power last?</h2>')
 .replace('</main></body>',()=>'<section id="ready" class="card"><h2>Readiness</h2><lr-field></lr-field></section>'+(extra?read('extras.html').replace('</section>',read('trials.html')+read('observations.html')+'</section>'):'')+'</main>'+[demo('power.js'),planner,field,read('kit.js'),read('../modes.js').split('module.exports=')[0].replace("const forecast=require('./power')",''),read('compare.js'),...(extra?[read('extras.js'),read('trials.js'),read('observations.js'),demo('qr.js'),reader.script]:[])].map(s=>'<script>\n'+s+'\n</script>').join('')+'</body>')
if(/<script[^>]+src=|<link |<img |@import|\burl\(/i.test(html))throw Error('Unexpected dependency')
const notice=['NOTICE','LICENSE','THIRD_PARTY_NOTICES.md'].map(n=>read('../../'+n)).join('\n')
const legal='<details class="card"><summary>Credits and licensing</summary><p>Offline adaptation of Life Raft Mini guides and planning tools.</p><pre style="white-space:pre-wrap">'+notice.replaceAll('&','&amp;').replaceAll('<','&lt;')+'</pre></details>'
fs.writeFileSync('Life-Raft-Field-Kit.html',html.replace('</main>',()=>legal+'</main>'))
