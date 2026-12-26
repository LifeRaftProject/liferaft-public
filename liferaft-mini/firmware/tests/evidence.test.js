'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {complete,CONTRACT_AT_LEAST:C,TOTAL_AT_LEAST:T}=require('../tools/evidence');
const results=[
  `contract: ${C} of ${C} in 30 s`,
  '[PASS] reset reboot complete before load',
    '[PASS] direct WSL guest bursts',
    '[PASS] 12 requests at once',
  '[PASS] nine silent connections block nobody for long, round 1',
    '[PASS] nine silent connections block nobody for long, round 2',
    '[PASS] nine silent connections block nobody for long, round 3',
    '[PASS] update: the same version again is refused',
  '[PASS] update: it stays after a restart',
  '[PASS] update: the log tells what happened',
  '[PASS] no crash except the planned one',
  `Firmware in the emulator: ${T} passed, 0 failed`
];
test('accept a single successful report on Windows or Linux',()=>{
  for(const nl of ['\r\n','\n'])assert(complete(results.join(nl)));
});
test('missing final summary or required stage fails even after exit zero',()=>{
  for(let i=0;i<results.length;i++)assert(!complete(results.filter((_,j)=>j!==i).join('\n')));
  assert(!complete('S3 emulator passed\nRegression complete. No hardware installation.'));
});
test('any failed, duplicated or inconsistent result stops packaging',()=>{
  const log=results.join('\n');
  for(const bad of [log+'\n[FAIL] interrupted',log+'\n'+log,log.replace('0 failed','1 failed'),log.replace(`${C} of`,`${C-1} of`),log.replace(`of ${C}`,`of ${C+1}`),log.replace(`${T} passed`,`${T-1} passed`)])
    assert(!complete(bad));
});
