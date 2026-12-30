'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

for (const language of ['en', 'es']) {
  for (const outcome of ['damaged', 'partial', 'unreadable']) {
    test(language + ' / interrupted replacement check recovers ' + outcome + ' without sending or publishing', async () => {
      const labels = Object.assign({}, ...['common', 'owner', 'admin'].map(name => require('../src/locales/' + name + '.' + language)));
      const installed = { id: 'fixture', title: { en: 'Earlier' }, version: '1.0.0', state: 'public', files: 2,
        checked_files: 2, size_bytes: 500, signature: 'valid', manifest_sha256: 'a'.repeat(64), publisher: 'Fixture', created: '2026-01-01' };
      const upload = { id: installed.id, title: { en: 'Replacement' }, version: '2.0.0', state: 'checking',
        files: 2, checked_files: 1, received: 900, total: 900 };
      const state = (incoming, readable = true) => ({
        device: { capabilities: { card: 'yes' } }, status: { storage: { state: readable ? 'ok' : 'error', total_bytes: null, free_bytes: null } },
        content: { core_version: 'fixture', core_verified: installed.created, incoming, packages: readable ? [installed] : [] }
      });
      const nodes = {}, requests = [], timers = new Map();
      const ui = vm.createContext({ PANELS: {}, window: {}, document: { addEventListener() {} }, TEXT: { [language]: labels } });
      for (const file of ['base.js', 'admin-main.js', 'admin-upload.js', 'admin-content.js']) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), ui);
      }
      Object.assign(ui, {
        language, byId: id => nodes[id], card() {}, facts() {}, explain: () => labels['problem.offline'],
        el(tag, attrs, children) {
          const node = { tag, ...attrs, children: [].concat(children || []), querySelector: () => null };
          if (attrs.id) nodes[attrs.id] = node;
          return node;
        },
        clear(n) { n.children = []; return n; }, add(n, children) { n.children = children; },
        say(n, text) { n.text = text; n.hidden = !text; },
        setTimeout(fn, ms) { timers.set(fn, ms); return fn; }, clearTimeout(fn) { timers.delete(fn); },
        async call(method, url) {
          requests.push([method, url]);
          if (requests.length === 1) throw { kind: 'offline' };
          return outcome === 'unreadable' ? state(null, false) : state({ ...upload, state: outcome });
        }
      });
      Object.assign(ui.owner, { tab: 'content', token: 'fixture', state: state(upload) });
      ui.arriving = { id: upload.id, version: upload.version };
      ui.packageLists[installed.manifest_sha256] = { items: [] };
      ui.PANELS.content();
      assert.match(nodes['upload-checking'].text, /Replacement/);
      ui.watchChecks();
      const poll = [...timers.keys()].find(fn => timers.get(fn) === 1500);
      timers.delete(poll);
      poll();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(nodes['check-message'].text, labels['problem.offline']);
      assert.equal(nodes['check-retry'].text, labels.again);
      assert.equal(nodes['check-retry'].hidden, false);
      nodes['check-retry'].on.click();
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(requests, Array(2).fill(['GET', '/api/v1/admin/state']));
      assert.equal(nodes['check-retry'].hidden, true);
      assert.ok(![...timers.values()].includes(1500));
      const parts = nodes.incoming.children;
      assert.ok(!parts.some(n => n.id === 'upload-added' || n.id === 'upload-checking'));
      assert.ok(nodes['upload-send'].disabled);
      const rows = nodes['package-list'].children;
      if (outcome === 'unreadable') {
        assert.equal(rows[0].text, labels['storage.error']);
        assert.ok(!rows.some(n => n['data-package']));
      } else {
        const warning = parts.find(n => n.id === 'upload-unfinished');
        if (outcome === 'damaged') {
          assert.equal(warning.text, ui.t('upload.bad', { title: 'Replacement' }));
          assert.equal(warning.text, language === 'en'
            ? 'The Mini found a problem with Replacement and did not add it. Check the package list before sending it again.'
            : 'La Mini encontró un problema con Replacement y no lo añadió. Revise la lista de paquetes antes de volver a enviarlo.');
        } else {
          assert.match(warning.text, /Replacement 2\.0\.0/);
          const total = ui.formatBytes(upload.total);
          assert.equal(warning.text, language === 'en'
            ? `The Mini reports all ${total} received for Replacement 2.0.0, but has not confirmed it was added. Choose the same file to check it again, or discard it.`
            : `La Mini indica que recibió los ${total} de Replacement 2.0.0, pero no ha confirmado que se haya añadido. Elija el mismo archivo para volver a comprobarlo o descártelo.`);
          ui.toSend = { file: { size: upload.total }, manifest: { ...upload, id: 'other' } };
          ui.fillIncoming();
          assert.equal(nodes['upload-send'].textContent, labels['upload.send']);
          ui.toSend.manifest.id = upload.id;
          const storage = ui.owner.state.status.storage;
          storage.total_bytes = 128 * 1024 * 1024;
          storage.free_bytes = 8 * 1024 * 1024 - 1;
          ui.owner.state.content.incoming.received = 899;
          ui.fillIncoming();
          assert.equal(nodes['upload-send'].textContent, labels['upload.go_on']);
          assert.ok(nodes['upload-chosen'].textContent.includes(ui.t('upload.short', { size: '2 B' })));
          assert.equal(nodes['upload-unfinished'].text, ui.t('upload.partial', { title: 'Replacement 2.0.0', ...ui.uploadAmounts(899, 900) }));
          ui.owner.state.content.incoming.received = upload.total;
          ui.fillIncoming();
          assert.equal(nodes['upload-send'].textContent, labels['content.scan']);
          // With nothing left to send, the action only checks the card.
          const chosen = nodes['upload-chosen'].textContent;
          assert.match(chosen, /Replacement 2\.0\.0/);
          assert.ok(!chosen.includes(ui.t('upload.short', { size: '1 B' })), chosen);
          storage.free_bytes += 1024;
          ui.fillIncoming();
          assert.equal(nodes['upload-chosen'].textContent, chosen);
          assert.equal(nodes['upload-send'].textContent, labels['content.scan']);
          assert.equal(requests.length, 2);
          nodes['upload-send'].on.click();
          await new Promise(resolve => setImmediate(resolve));
          assert.deepEqual(requests.slice(2), [['POST', '/api/v1/admin/packages/scan']]);
        }
        assert.equal(rows[0]['data-state'], 'public');
        assert.match(rows[0].children[0].text, /Earlier 1\.0\.0/);
        assert.ok(!JSON.stringify(rows).includes('data-publish'));
      }
    });
  }
}
