#!/usr/bin/env node
/* For tests: a pretend Mini on this computer. Serves a finished build with real HTTP,
   one port for the guest network and one for the owner network.
     node test-device.js BUILD_FOLDER [guest port] [owner port]                      */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { checker } = require('../../../liferaft-shared/js/load-schemas.js');
const { create } = require('../demo/backend.js');
const fixtures = require('../demo/fixtures.js');

async function start(folder, options = {}) {
  const table = JSON.parse(fs.readFileSync(path.join(folder, 'assets.json'), 'utf8'));
  const files = new Map();
  for (const file of table.files) for (const at of file.served_at) files.set(at, file);
  /* A publisher's key for this run, so that signed packages can be tried. */
  const keys = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const verify = (text, signature) => crypto.verify('sha256', text, keys.publicKey, signature);
  const backend = create({ verify, schemas: checker(), packages: options.packages || fixtures.packages(), content: { version: table.content, verified: '2026-12-24' }, version: table.version, address: table.address, hosts: ['127.0.0.1'], state: options.state, save: options.save });
  /* What a test can break: fault(request) may return {status, body}, 'hang' or 'drop'. */
  const control = { delay: 0, fault: null, log: [], down: { guest: false, owner: false } };
  const sign = (text) => crypto.sign('sha256', Buffer.from(text), keys.privateKey);

  const serve = (network) => http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    /* A package upload that is cut off keeps what arrived. */
    req.on('aborted', () => {
      const at = req.url.split('?')[0];
      if (!at.startsWith('/api/v1/admin/incoming/') || control.down[network]) return;
      backend.handle({ network, method: req.method, path: at, headers: req.headers, body: Buffer.concat(chunks), declared: Number(req.headers['content-length']) });
      backend.settle();
    });
    req.on('end', () => setTimeout(() => {
      const at = req.url.split('?')[0];
      control.log.push(`${network} ${req.method} ${at}`);
      if (control.down[network] || (network === 'owner' && !backend.ownerNetworkOpen())) { req.socket.destroy(); return; }
      const fault = control.fault && control.fault({ network, method: req.method, path: at });
      if (fault === 'drop') { req.socket.destroy(); return; }
      if (fault === 'hang') return;
      if (fault) { res.writeHead(fault.status, { 'Content-Type': fault.type || 'application/json' }); res.end(fault.body); return; }
      const surface = backend.surface(network);
      const common = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      if (at.startsWith('/api/') || at.startsWith('/content/')) {
        const body = Buffer.concat(chunks);
        const answer = backend.handle({ network, method: req.method, path: at, headers: req.headers, from: req.socket.remoteAddress, body: /json/.test(req.headers['content-type'] || '') ? body.toString('utf8') : body });
        res.writeHead(answer.status, { ...common, ...answer.headers });
        res.end(answer.body, () => backend.settle());
        return;
      }
      if (network === 'owner' && at === '/') { res.writeHead(302, { ...common, Location: `/${surface}` }); res.end(); return; }
      const file = files.get(at);
      const allowed = file && (file.surfaces.includes(surface) || (network === 'owner' && file.surfaces.includes('guest')));
      if (!allowed || req.method !== 'GET') { res.writeHead(404, { ...common, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end('{"schema":"liferaft.error/1","error":"not_found","field":null,"retry_after":null}'); return; }
      const etag = `"${file.sha256.slice(0, 16)}"`;
      const headers = { ...common, 'Content-Type': file.type, ETag: etag, 'Cache-Control': file.cache === 'forever' ? 'public, max-age=31536000, immutable' : 'no-cache' };
      if (file.csp) headers['Content-Security-Policy'] = file.csp;
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return; }
      let body = fs.readFileSync(path.join(folder, 'www', file.path));
      if (file.packed_size) { body = zlib.gzipSync(body, { level: 9 }); headers['Content-Encoding'] = 'gzip'; }
      res.writeHead(200, headers); res.end(body);
    }, control.delay));
  });
  const listen = (server, port) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => resolve(server.address().port)); });
  const servers = { guest: serve('guest'), owner: serve('owner') };
  const guest = await listen(servers.guest, options.guestPort || 0);
  const owner = await listen(servers.owner, options.ownerPort || 0);
  return { guest: `http://127.0.0.1:${guest}`, owner: `http://127.0.0.1:${owner}`, backend, control, sign, table, stop: () => Object.values(servers).forEach((s) => { s.closeAllConnections(); s.close(); }) };
}
module.exports = { start };
if (require.main === module) {
  start(path.resolve(process.argv[2]), { guestPort: Number(process.argv[3]) || 0, ownerPort: Number(process.argv[4]) || 0 }).then((d) => console.log(`Pretend Mini. Guests: ${d.guest}  Owner: ${d.owner}`));
}
