'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {parse, search, mount} = require('../web/static/textbooks.js');

test('CSV with BOM, aliases, quotes, newlines, searchable formats and unknown rights', () => {
  const rows = parse('\ufeffBook ID,Title,Subject,Author,Language,Formats,metadata_license,ready\r\n' +
    '01,"Test, ""Title""\nTwo",Shapes,Example,en,"pdf; PDF|Odd",CC0,true\r\n');
  assert.deepEqual(rows, [{id:'01', title:'Test, "Title"\nTwo', details:'Example · Shapes · en',
    license:'', formats:'PDF, Odd'}]);
  assert.deepEqual(search(rows, 'SHAPES 01 pdf example'), rows);
  assert.deepEqual(search(rows, 'EPUB'), []);
  assert.equal(parse('id,title,license\nA,Example,Terms')[0].license, 'Terms');
});

test('rejects ambiguous headers, malformed rows, missing fields, duplicate IDs and excess input', () => {
  for (const text of ['', 'title', 'id,title,book_id', 'id,title\n1,', 'id,title\n""',
    'id,title\n1,"open', 'id,title\n1,"closed"x', 'id,title\n1,a,b', 'id,title\n1,a\n1,b',
    'id,title\n1,a\0', 'id,title\n1,' + 'a'.repeat(1025), 'id,title' + ',x'.repeat(63)]) {
    assert.throws(() => parse(text));
  }
  const full = 'id,title\n' + Array.from({length:10000}, (_,i) => i + ',Book').join('\n');
  assert.equal(parse(full).length, 10000);
  assert.throws(() => parse(full + '\n10000,Book'), /10,000/);
});

function fixture() {
  const node = () => ({children:[], append(...children) { this.children.push(...children); },
    replaceChildren() { this.children = []; }});
  const ui = {};
  global.document = {createElement:node};
  mount({ querySelector(selector) {
    const name = selector.split('"')[1];
    return ui[name] ??= node();
  }});
  ui.choose = (text, bytes = async () => new TextEncoder().encode(text)) => {
    ui.file.files = [{name:'example.csv', size:text.length, arrayBuffer:bytes}];
    ui.file.onchange();
  };
  ui.confirm = () => {
    ui.complete.checked = true;
    ui.complete.onchange();
    return ui.load.onclick();
  };
  return ui;
}

test('entry point requires confirmation and retains filtered results and timestamp on errors', async t => {
  t.after(() => { delete global.document; });
  const ui = fixture();
  ui.choose('id,title\nA,<em>Alpha</em>\nB,Beta');
  await ui.load.onclick();
  assert.equal(ui.list.children.length, 0);
  await ui.confirm();
  assert.equal(ui.list.children.length, 2);
  assert.equal(ui.list.children[0].children[0].textContent, '<em>Alpha</em>');
  ui.search.value = 'beta';
  ui.search.oninput();
  const stamp = ui.origin.textContent;
  const result = ui.list.children[0];
  for (const text of ['id,title\nC,Gamma\nD,', 'id,title\nC,Gamma\nC,Delta']) {
    ui.choose(text);
    await ui.confirm();
    assert.match(ui.status.textContent, /Previous results kept/);
    assert.equal(ui.origin.textContent, stamp);
    assert.deepEqual(ui.list.children, [result]);
  }
  ui.choose('id,title\r\n');
  await ui.confirm();
  assert.equal(ui.list.children.length, 0);
  assert.match(ui.count.textContent, /no books/);
});

test('later selection supersedes pending reads, paging keeps all matches reachable', async t => {
  t.after(() => { delete global.document; });
  const ui = fixture();
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  ui.choose('', () => pending);
  const old = ui.confirm();
  ui.choose('id,title\n' + Array.from({length:26}, (_,i) => i + ',Book').join('\n'));
  await ui.confirm();
  finish(new TextEncoder().encode('id,title'));
  await old;
  assert.equal(ui.list.children.length, 25);
  assert.equal(ui.more.hidden, false);
  ui.more.onclick();
  assert.equal(ui.list.children.length, 26);
  assert.equal(ui.more.hidden, true);
});

test('oversized file rejected before reading, invalid UTF-8 fails without replacing state', async t => {
  t.after(() => { delete global.document; });
  const ui = fixture();
  let read = false;
  ui.choose('', async () => { read = true; });
  ui.file.files[0].size = 8388609;
  await ui.confirm();
  assert.equal(read, false);
  assert.match(ui.status.textContent, /8 MiB/);
  ui.choose('', async () => Uint8Array.of(255));
  await ui.confirm();
  assert.match(ui.status.textContent, /UTF-8/);
});
