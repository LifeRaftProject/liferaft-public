'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');

const name = 'sample_fractions_2026-01.zim';
const book = {
  provider: 'kiwix', title: 'Sample fractions', subject: 'Math',
  links: [{ rel: 'http://opds-spec.org/acquisition/open-access', type: 'application/x-zim',
    href: 'https://lb.download.kiwix.org/zim/example/' + name, length: '4096' }],
  checksum: 'a'.repeat(64) + '  ' + name
};
const channel = {
  provider: 'kolibri', title: 'Story hour', subject: 'Reading',
  id: 'b'.repeat(32), public: true, version: 3, published_size: 8000
};

function run(records, query = '') {
  return spawnSync(process.execPath, [join(__dirname, 'preview-sources.js'), query], {
    input: Array.isArray(records) ? JSON.stringify(records) : records, encoding: 'utf8'
  });
}

test('filter by subject and distinguish expected digest from verified bytes', () => {
  const result = run([book, channel], 'math');
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Sample fractions/);
  assert.match(result.stdout, /4096 bytes/);
  assert.ok(result.stdout.includes(book.links[0].href));
  assert.ok(result.stdout.includes('a'.repeat(64)));
  assert.match(result.stdout, /unverified/);
  assert.match(result.stdout, /Rights review required/);
  assert.doesNotMatch(result.stdout, /Story hour/);
});

test('channel selection gives only a whole-channel estimate and reader handoff', () => {
  const result = run([book, channel], 'story');
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Kolibri.*version 3/);
  assert.match(result.stdout, /Whole channel.*8000 bytes/);
  assert.match(result.stdout, /No file digest/);
  assert.doesNotMatch(result.stdout, /https:|4096/);
  assert.match(run([book], 'geometry').stdout, /No matching sources/);
});

test('reject the whole batch even when a bad row is outside the filter', () => {
  for (const bad of [{ ...channel, public: false }, { ...channel, rights: 'redistributable' },
    { ...channel, title: 'Hidden\ntext' }, { ...channel, published_size: '8000' },
    { ...book, checksum: 'bad' }, { ...book, links: [null] }, { ...book, approvedIds: [] }]) {
    const result = run([book, bad], 'math');
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Check record 2/);
  }
});

test('malformed or oversized input gives no choices', () => {
  for (const input of ['{', '{}', ' '.repeat(65537), Array(65).fill(book)]) {
    const result = run(input);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /source list/);
  }
});

function preview(records,...args) {
  return spawnSync(process.execPath, [join(__dirname, 'preview-sources.js'), ...args], {input:JSON.stringify(records),encoding:'utf8'});
}
test('exact normalized metadata filters preserve original preparation numbers',()=>{
  const rows=[book,{...channel,language:'EN-gb'},{...book,language:'en'}];
  const a=preview(rows,'--provider','KOLIBRI','Story','--language','en-GB');
  assert.equal(a.status,0);
  assert.match(a.stdout,/\[2\] Reading/);
  assert.doesNotMatch(a.stdout,/Kiwix/);
  assert.match(preview(rows,'--language','EN').stdout,/\[3\] Math/);
  assert.doesNotMatch(preview(rows,'--language','EN').stdout,/\[1\]|\[2\]/);
  assert.match(preview(rows,'--prepare','2').stdout,/Use Kolibri separately/);
  assert.match(preview(rows,'--language','zh').stdout,/No matching/);
});
test('unknown language is never guessed and bad rows cannot hide outside the filter',()=>{
  for(const args of [['--language'],['--language','en_uk'],['--provider','any'],['--language','en','--language','es']]){
    assert.equal(preview([book],...args).status,1);
  }
  for(const language of ['xx--abc',null,'en\n','en_us']){
    const a=preview([book,{...channel,language}],'--provider','kiwix');
    assert.equal(a.status,1);assert.equal(a.stdout,'');
  }
});
