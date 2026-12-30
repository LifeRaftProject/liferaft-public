'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../src/js/admin-upload.js'), 'utf8');

for (const [received, previous] of [[50, 'upload.go_on'], [100, 'content.scan']]) {
  test('invalid replacement clears ' + previous + ' and describes the file error', async () => {
    const manifest = { id: 'example', version: '1', title: { en: 'Example' } };
    const incoming = { ...manifest, state: 'partial', total: 100, received };
    const message = { id: 'upload-message' };
    const nodes = { 'upload-message': message };
    const ui = vm.createContext({
      owner: { pauseGeneration: 0, state: { content: { incoming, packages: [] } } },
      t: key => key, pick: title => title.en, formatBytes: String, byId: id => nodes[id],
      el(tag, attrs) { if (attrs.id) nodes[attrs.id] = attrs; return attrs; },
      say(node, text) { node.textContent = text; },
      FileReader: class {
        readAsArrayBuffer(bytes) { this.result = bytes; this.onload(); }
      },
      TextDecoder
    });
    vm.runInContext(source, ui);
    ui.toSend = { manifest, file: { size: 100 } };
    ui.incomingParts();
    const input = nodes['upload-file'], button = nodes['upload-send'];
    assert.equal(button.textContent, previous);
    input.files = [new ArrayBuffer(16)]; // Invalid package header.
    input.on.change();
    assert.equal(button.disabled, true);
    assert.equal(button.textContent, 'upload.send');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(message.textContent, 'upload.not_pack');
    assert.equal(input['aria-describedby'], message.id);
    assert.equal(button.textContent, 'upload.send');
    assert.equal(button.disabled, true);
    assert.equal(ui.toSend, null);
    assert.equal(incoming.received, received);
  });
}
