'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { latestDir, compareVersions, load } = require('../lib/firmware');
const { HOME } = require('../lib/tools');

test('compareVersions orders pre-releases and releases numerically', () => {
  assert(compareVersions('0.1.0-alpha.7', '0.1.0-alpha.5') > 0);
  assert(compareVersions('0.1.0-alpha.10', '0.1.0-alpha.7') > 0);
  assert(compareVersions('0.1.0', '0.1.0-alpha.10') > 0);
});

test('latestDir selects newest valid signed package without modifying either', t => {
  const installerRoot=fs.mkdtempSync(path.join(os.tmpdir(),'lr-firmware-choice-'));
  t.after(()=>fs.rmSync(installerRoot,{recursive:true,force:true}));
  const {make,trust}=require('./signed-fixture').factory();
  make(path.join(installerRoot,'firmware'),'0.1.0-alpha.5');
  make(path.join(installerRoot,'firmware-0.1.0-alpha.7'),'0.1.0-alpha.7');
  const chosen=latestDir(installerRoot,'',trust),pack=load(chosen,trust);
  assert.equal(pack.version,'0.1.0-alpha.7');
  assert.equal(latestDir(installerRoot,path.join(os.tmpdir(),'custom-fw'),trust),path.join(os.tmpdir(),'custom-fw'));
});
