'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function board(language) {
  const document = {
    createElement(tag) {
      return { tag, children: [], get firstChild() { return this.children[0]; },
        appendChild(child) { this.children.push(child); }, removeChild(child) { this.children.splice(this.children.indexOf(child), 1); },
        setAttribute(key, value) { this[key] = value; }, getAttribute(key) { return this[key]; },
        addEventListener(event, handler) { this[event] = handler; } };
    }
  };
  const ui = vm.createContext({ window: {}, document, TEXT: { [language]: require('../src/locales/guest.' + language + '.json') } });
  for (const file of ['base.js', 'guest-tools.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), ui);
  }
  ui.language = language;
  const [, , place, reset] = ui.games()[1].children;
  return { place, reset, t: ui.t };
}

for (const language of ['en', 'es']) {
  for (const [outcome, moves] of [['won', [0, 3, 1, 4, 2]], ['draw', [0, 1, 2, 4, 3, 5, 7, 6, 8]]]) {
    test(language + ' / Three in a row exposes unavailable moves through ' + outcome + ' and reset', () => {
      const { place, reset, t } = board(language);
      const [status, grid] = place.children;
      const cells = grid.children;
      for (const control of [reset, ...cells]) {
        assert.equal(control.tag, 'button');
        assert.equal(control.disabled, undefined);
        assert.ok(control.tabindex === undefined || Number(control.tabindex) >= 0);
      }
      for (const [turn, index] of moves.entries()) {
        const cell = cells[index];
        assert.notEqual(cell['aria-disabled'], 'true');
        cell.click();
        assert.equal(cell['aria-label'], t('game.line.taken', { n: index + 1, player: turn % 2 ? 'O' : 'X' }));
        assert.equal(cell['aria-disabled'], 'true');
        assert.equal(cell.disabled, undefined);
        const message = status.textContent;
        cell.click();
        assert.equal(status.textContent, message);
      }
      assert.equal(status.textContent, t('game.line.' + outcome, { player: 'X' }));
      assert.ok(cells.every(cell => cell['aria-disabled'] === 'true'));
      reset.click();
      const [nextStatus, nextGrid] = place.children;
      assert.equal(nextStatus.textContent, t('game.line.turn', { player: 'X' }));
      assert.equal(nextGrid.children.length, 9);
      nextGrid.children.forEach((cell, index) => {
        assert.notEqual(cell['aria-disabled'], 'true');
        assert.equal(cell['aria-label'], t('game.line.free', { n: index + 1 }));
      });
    });
  }
}
