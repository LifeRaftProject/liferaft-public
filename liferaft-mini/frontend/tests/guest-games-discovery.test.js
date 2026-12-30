'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

for (const language of ['en', 'es']) {
  test(language + ' / the Games summary names both built-in games and either title finds the page without a card', () => {
    const words = {
      ...require('../src/locales/common.' + language + '.json'),
      ...require('../src/locales/guest.' + language + '.json')
    };
    const ui = vm.createContext({ window: {}, document: { readyState: 'loading', addEventListener() {} },
      TEXT: { [language]: words } });
    for (const file of ['base.js', 'guest-data.js']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), ui);
    }
    ui.language = language;
    ui.known.state = 'live';
    ui.known.catalog = { content: { storage: 'none' }, packages: [], announcements: [], time: { unix: null } };
    for (const title of [words['game.memory'], words['game.line']]) {
      const games = ui.search(title).find(entry => entry.href === '#view=games');
      assert.ok(games, title);
      assert.equal(games.summary, words['topic.games.about']);
      assert.ok(games.summary.includes(title));
      assert.equal(ui.search(title, { format: 'pdf' }).length, 0);
    }
  });
}
