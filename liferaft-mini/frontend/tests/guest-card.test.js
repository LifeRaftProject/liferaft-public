'use strict';
/* Real browser against the synthetic Mini. No device, access point or printer is needed. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch, CONTRAST } = require('./browser.js');
const { start } = require('../tools/test-device.js');
const { build } = require('../tools/build.js');
const { readPicture } = require('../../../liferaft-shared/tests/read-qr.js');

const PASS = 'fixture admin passphrase 9Z';
const GUEST = 'Fixture Guest';
const GUEST_KEY = 'fixture-guest-7';
const OWNER_KEY = 'fixture-admin-wifi';
const COPY = {
  en: { heading:'Guest access', choice:'Without Internet', conditional:'if', stay:'stay connected', manual:'open your browser and type', none:'None' },
  es: { heading:'Acceso para visitantes', choice:'Sin Internet', conditional:'si aparece', stay:'seguir conectado', manual:'abra el navegador y escriba', none:'Ninguna' },
};

async function openCard(page, device, lang, theme='light', contrast='normal') {
  await page.go(device.owner + '/admin');
  await page.until("document.querySelector('#sign-in-form') || document.querySelector('.tabs a')");
  await page.eval(`localStorage.setItem('lrm_prefs', JSON.stringify({ theme: '${theme}', contrast: '${contrast}', text:'normal', lang:'${lang}' }))`);
  await page.go(device.owner + '/admin#overview');
  await page.send('Page.reload');
  await page.until(`document.documentElement.lang === '${lang}' && (document.querySelector('#sign-in-form') || document.querySelector('.tabs a'))`);
  if (await page.eval("Boolean(document.querySelector('#sign-in-form'))")) {
    await page.type('#sign-in-pass', PASS);
    await page.click('#sign-in-form [type=submit]');
  }
  await page.until("document.querySelector('.tabs [aria-current]') && document.querySelector('#show-card')");
  await page.click('#show-card');
  await page.until("document.querySelector('.guest-card')");
}

async function decode(page) {
  const boxes = await page.eval(`[...document.querySelectorAll('.guest-card svg')].map(e => { e.scrollIntoView({block:'center'}); const r=e.getBoundingClientRect(); return {x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height}; })`);
  const result=[];
  for (const b of boxes) {
    const shot=await page.send('Page.captureScreenshot',{format:'png',clip:{...b,scale:2},captureBeyondViewport:true});
    result.push(readPicture(Buffer.from(shot.data,'base64')).text);
  }
  return result;
}

test('Mini guest card gives accessible offline and manual joining instructions without owner secrets', async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lr-guest-card-'));
  let device, browser;
  try {
    build({out:dir,version:fs.readFileSync(path.join(__dirname,'../../VERSION'),'utf8').trim()});
    device=await start(dir);
    const state=device.backend.state(); device.stop(); device=null;
    state.provisioned=true; state.passphrase=PASS; state.recovery='AAAA-BBBB-CCCC-DDDD-EEEE-FFFF';
    state.owner_network={ssid:'Fixture Admin Network',password:OWNER_KEY};
    state.hotspot={...state.hotspot,ssid:GUEST,access:'password'}; state.password=GUEST_KEY;
    device=await start(dir,{state});
    browser=await launch();
    const page=await browser.tab(); page.origins=[device.guest,device.owner];
    const address='http://'+device.table.address+'/';
    let attribution=null;
    for (const lang of ['en','es']) {
      const copy=COPY[lang];
      for (const [width,height,theme,contrast] of [[320,568,'dark','high'],[390,844,'light','normal']]) {
        await page.size(width,height);
        await openCard(page,device,lang,theme,contrast);
        const result=await page.eval(`(() => {
          const card=document.querySelector('.guest-card'), heading=card.querySelector('h3'), r=card.getBoundingClientRect(), items=[...card.querySelectorAll('.card-instructions p')];
          const styles=[card,...items,...(heading?[heading]:[])].map(e=>getComputedStyle(e).color);
          return { heading:heading?.textContent, texts:items.map(e=>e.textContent), content:card.textContent, attribution:card.querySelector('p.hint')?.textContent,
            black:styles.every(s=>s==='rgb(0, 0, 0)'), white:getComputedStyle(card).backgroundColor==='rgb(255, 255, 255)',
            fit:r.left>=0 && r.right<=innerWidth+1 && card.scrollWidth<=card.clientWidth+1 && [...card.querySelectorAll('svg, .facts dd, .card-instructions p')].every(e=>{ const x=e.getBoundingClientRect(); return x.left>=r.left-1 && x.right<=r.right+1; }),
            qrNames:[...card.querySelectorAll('svg')].map(e=>[e.getAttribute('role'),e.getAttribute('aria-label')]) };
        })()`);
        assert.equal(result.heading,copy.heading);
        assert.equal(result.texts.length,3);
        assert.match(result.texts[1],/iPhone.*iPad/);
        assert.ok(result.texts[1].includes(copy.choice)&&result.texts[1].includes(copy.conditional)&&result.texts[1].includes(copy.stay));
        assert.ok(result.texts[2].includes(copy.manual));
        for(const expected of [GUEST,GUEST_KEY,'http://liferaft/',address]) assert.ok(result.content.includes(expected));
        assert.ok(typeof result.attribution==='string' && result.attribution.trim().length>0);
        if(attribution===null) attribution=result.attribution;
        else assert.equal(result.attribution,attribution);
        for(const omitted of [PASS,OWNER_KEY,state.owner_network.ssid,state.recovery]) assert.ok(!result.content.includes(omitted));
        assert.ok(result.black&&result.white&&result.fit,`${lang} ${width} card contrast and layout`);
        assert.equal(result.qrNames.length,2);
        assert.ok(result.qrNames.every(([role,name])=>role==='img'&&name.length>3));
        const contrastResult=await page.eval(CONTRAST);
        assert.deepEqual(contrastResult.bad,[]);
      }
      assert.deepEqual(await decode(page),['WIFI:T:WPA;S:'+GUEST+';P:'+GUEST_KEY+';;',address]);
      await page.send('Emulation.setEmulatedMedia',{media:'print'});
      await page.eval(`window.print=function(){const card=document.querySelector('.guest-card');window.fixturePrint={ active:document.body.classList.contains('print-card'),card:getComputedStyle(card).visibility,outside:getComputedStyle(document.querySelector('.tabs')).visibility, paragraphs:[...card.querySelectorAll('.card-instructions p')].map(p=>getComputedStyle(p).visibility),content:card.textContent };}`);
      await page.click('#print-card');
      const printed=await page.eval('window.fixturePrint');
      assert.ok(printed.active); assert.equal(printed.card,'visible'); assert.equal(printed.outside,'hidden');
      assert.deepEqual(printed.paragraphs,['visible','visible','visible']);
      assert.ok(printed.content.includes(copy.choice)&&printed.content.includes(attribution)&&!printed.content.includes(OWNER_KEY)&&!printed.content.includes(PASS));
      await page.send('Emulation.setEmulatedMedia',{media:'screen'});
      await page.until("!document.body.classList.contains('print-card')");
    }
    // Open access must not print or encode the admin key or the saved guest key.
    const openState=device.backend.state(); device.stop(); device=null;
    openState.hotspot.access='open';
    device=await start(dir,{state:openState});
    const openPage=await browser.tab(); openPage.origins=[device.guest,device.owner];
    await openPage.size(390,844); await openCard(openPage,device,'en');
    const text=await openPage.eval("document.querySelector('.guest-card').textContent");
    assert.ok(text.includes(COPY.en.none) && !text.includes(GUEST_KEY) && !text.includes(OWNER_KEY) && !text.includes(PASS));
    assert.deepEqual(await decode(openPage),['WIFI:T:nopass;S:'+GUEST+';;',address]);
    assert.equal((await fetch(device.guest+'/admin')).status,404);
  } finally {
    if(browser) await browser.close();
    if(device) device.stop();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
