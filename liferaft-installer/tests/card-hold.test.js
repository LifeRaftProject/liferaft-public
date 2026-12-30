'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

// Capture the actual handler without a listener, real assets, or any device adapter.
function fixture() {
  let handle, calls = 0, reads = 0;
  const mod = {}, hit = () => { calls++; return {}; };
  const deps = {
    'node:http': { createServer(fn) { handle = fn; return { address: () => ({ port: 1234 }) }; } },
    'node:fs': { readFileSync: () => 'fixture' }, 'node:path': path, 'node:crypto': require('node:crypto'),
    './lib/tools': { Plain: Error }, './cards': { styles: '' }
  };
  vm.runInNewContext(source('server.js'), { module: mod, Buffer, __dirname: '/fictional', require: k => deps[k] });
  const memory = { actions: () => ({ 'card-drives': hit, 'card-write': hit }), receive: async () => hit() };
  const app = mod.exports.server({ key: 'test', memory, tools: {}, mini: null });
  return async (name, type = 'application/json', key = 'test', method = 'POST') => {
    let code, body;
    const req = { method, url: '/api/' + name, resume() {},
      headers: { host: '127.0.0.1:1234', 'x-life-raft-key': key, 'content-type': type,
        'x-life-raft-collection': 'stale', 'x-life-raft-name': 'fiction.txt' },
      async *[Symbol.asyncIterator]() { reads++; yield JSON.stringify({ yes: true, drive: 'X:', collection: 'stale' }); } };
    await handle(req, { setHeader() {}, writeHead(n) { code = n; return this; }, end(data) { body = data; } });
    return { code, body: body && JSON.parse(body), calls, reads, busy: app.busy() };
  };
}

for (const name of ['card-drives', 'card-file', 'card-write']) {
  test(name + ' refuses even confirmed stale requests before staging or dispatch', async () => {
    const request = fixture();
    for (const type of ['application/json', 'application/octet-stream']) {
      const r = await request(name, type);
      assert.equal(r.code, 409);
      assert.match(r.body.error.title, /writing is paused/);
      assert.equal(r.calls, 0);
      assert.equal(r.reads, 0);
      assert.equal(r.busy, false);
    }
    assert.equal((await request(name, undefined, 'wrong')).code, 403);
    assert.equal((await request(name, undefined, 'test', 'GET')).code, 404);
    assert.equal((await request(name, undefined, 'test', 'PUT')).code, 405);
    assert.equal((await request('about')).body.installer, 'fixture');
  });
}

test('card page only explains the hold and offers a way back', () => {
  let page;
  const window = { liferaftUi: { show: (...args) => { page = args.flat(Infinity); },
    el: (...args) => args, box: (...args) => args, p: x => x, home: () => 'Back to the start' } };
  vm.runInNewContext(source('web/card.js'), { window });
  window.liferaftCard();
  assert.match(page.join(' '), /writing is paused.*No documents.*built-in guides/);
  assert.equal(page.at(-1), 'Back to the start');
  assert.ok(!page.includes('input'));
  assert.match(source('web/app.js'), /Mini memory card availability.*writing is paused.*cardPage/);
});

test('neither startup nor portable packaging includes the memory adapter', () => {
  for (const file of ['main.js', 'tools/make-installer.js']) assert.doesNotMatch(source(file), /lib\/memory|fictional-memory/);
});
