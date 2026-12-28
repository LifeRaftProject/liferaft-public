'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');
const { launch, CONTRAST, LAYOUT, NAMES } = require('../../liferaft-mini/frontend/tests/browser.js');

function pdfText(bytes, command, args) {
  const result=spawnSync(command,args,{input:bytes,encoding:'utf8',maxBuffer:2*1024*1024});
  assert.equal(result.status,0,(result.error||result.stderr||command).toString());
  return result.stdout;
}

test('standalone recovery reference renders, navigates, and prints four complete pages in actual Chrome', async () => {
  const browser=await launch();
  try {
    const page=await browser.tab();
    // No page target may make a remote HTTP request during this test.
    await page.send('Network.setBlockedURLs',{urls:['http://*','https://*']});
    const url=pathToFileURL(path.join(__dirname,'reference.html')).href;
    await page.go(url);
    assert.equal(await page.eval('document.documentElement.lang'),'en');
    for(const [w,h] of [[320,640],[390,844],[1100,800]]) {
      await page.size(w,h,w<768);
      assert.deepEqual((await page.eval(CONTRAST)).bad,[],w+' text contrast');
      const layout=await page.eval(LAYOUT);
      assert.deepEqual(layout.wide,[],w+' overflow');
      assert.equal(layout.scroll,false,w+' horizontal scroll');
      assert.deepEqual(await page.eval(NAMES),[],w+' accessible names');
    }
    await page.key('Tab');
    assert.equal(await page.eval('document.activeElement.className'),'skip');
    assert.ok(await page.eval('document.activeElement.getBoundingClientRect().left >= 0'));
    await page.key('Enter');
    assert.equal(await page.eval('location.hash'),'#main');
    for(const id of ['mini','hub','command']) {
      await page.click('nav a[href="#'+id+'"]');
      assert.equal(await page.eval('location.hash'),'#'+id);
    }
    const text=await page.eval('document.body.innerText');
    assert.match(text,/Keep the legacy unencrypted device listener on port 4318 disabled/);
    assert.match(text,/Settings may not survive/);
    assert.match(text,/Public prerelease evidence reviewed 2026-12-28/);
    assert.doesNotMatch(text,/There are no released builds yet|Nothing was installed on a server/i);
    await page.send('Emulation.setEmulatedMedia',{media:'print'});
    assert.equal(await page.eval('getComputedStyle(document.querySelector("nav")).display'),'none');
    for(const [name,width,height] of [['A4',8.2677,11.6929],['Letter',8.5,11]]) {
      const output=await page.send('Page.printToPDF',{paperWidth:width,paperHeight:height,
        marginTop:0,marginBottom:0,marginLeft:0,marginRight:0,displayHeaderFooter:false,printBackground:true,preferCSSPageSize:true,generateTaggedPDF:true});
      const pdf=Buffer.from(output.data,'base64');
      const info=pdfText(pdf,'pdfinfo',['-']);
      assert.match(info,/Pages:\s+4\b/,name+' page count');
      assert.match(info,/Tagged:\s+yes/i,name+' accessible document tags');
      const raw=pdfText(pdf,'pdftotext',['-layout','-','-']);
      const pages=raw.split('\f').filter(p=>p.trim());
      assert.equal(pages.length,4,name+' no blank or orphan page');
      const headings=['Life Raft offline quick start and recovery','Life Raft Mini','Raspberry Pi 4 full hub','Life Raft Command (optional)'];
      pages.forEach((p,i)=>{assert.ok(p.trim().startsWith(headings[i]),name+' page '+(i+1)+' section starts');assert.ok(p.trim().length>500,name+' page '+(i+1)+' substantive text');});
      assert.match(pages[0],/p0-preview\.39/);
      assert.match(pages[1].replace(/\s+/g,' '),/Settings may not survive/);
      assert.match(pages[2].replace(/\s+/g,' '),/does not encrypt the entire card/);
      assert.match(pages[3].replace(/\s+/g,' '),/legacy unencrypted device listener on port 4318 disabled/);
      assert.match(pages[3],/No secrets on this sheet/);
      console.log(name+' print: '+info.split('\n').find(line=>line.startsWith('Page size:'))+'; 4 complete tagged pages; SHA256 '+require('node:crypto').createHash('sha256').update(pdf).digest('hex'));
      if (process.env.LR_QUICK_START_PDF_DIR) {
        // The optional output path is explicitly supplied by the test caller.
        const fs=require('node:fs');const file=path.join(process.env.LR_QUICK_START_PDF_DIR,'quick-start-'+name+'.pdf');
        fs.writeFileSync(file,pdf,{flag:'wx'});
      }
    }
    assert.deepEqual(page.errors,[]);
    assert.deepEqual(page.requests.filter(u=>u!==url&&!u.startsWith(url+'#')&&!u.startsWith('data:')),[]);
  } finally { await browser.close(); }
});
