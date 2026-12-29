/* The message board as the owner sees it: the rules, then every message with
   what can be done about it. Messages are shown as plain text. The Mini keeps
   which phone wrote what in memory only, and never says which phone it was. */

var BOARD_HOURS = [1, 6, 24, 48, 72, 168, 720];
var BOARD_LETTERS = [80, 140, 200, 280, 400];
var boardRound = 0;

function choicesWith(list, current, label) {
  var values = list.indexOf(current) === -1 ? list.concat([current]).sort(function (a, b) { return a - b; }) : list;
  return values.map(function (n) { return [String(n), label(n)]; });
}

/* Every page of the board, newest first. The Mini holds 48 messages, ten per answer.
   Refuse inconsistent pagination rather than querying endlessly or calling a partial list complete. */
function allMessages() {
  var all = [], seen = Object.create(null);
  function page(before, pages) {
    return send('GET', before ? 'messages-before/' + before : 'messages', undefined, 'admin-messages.json').then(function (data) {
      if (all.length + data.messages.length > 48) { throw new Problem('invalid'); }
      data.messages.forEach(function (one) {
        if (seen[one.id]) { throw new Problem('invalid'); }
        seen[one.id] = true;
      });
      all = all.concat(data.messages);
      if (data.older === null) { return all; }
      if (pages >= 5 || !Number.isInteger(data.older) || data.older < 1 || data.older > 999999999 || before !== null && data.older >= before) { throw new Problem('invalid'); }
      return page(data.older, pages + 1);
    });
  }
  return page(null, 1);
}

function loadBoardItems() {
  boardRound += 1;
  var mine = boardRound;
  return allMessages().then(function (list) {
    if (mine !== boardRound || !byId('board-items')) { return; }
    say(byId('board-load-error'), '');
    countOnTab(list);
    add(clear(byId('board-items')), boardRows(list));
  }, function (problem) {
    if (mine !== boardRound || !byId('board-items')) { return; }
    if (byId('board-loading')) { clear(byId('board-items')); }
    say(byId('board-load-error'), explain(problem), 'bad');
  });
}

/* The tab's number follows what the list shows. */
function countOnTab(list) {
  owner.state.board.waiting = list.filter(function (one) { return one.state === 'waiting'; }).length;
  owner.state.board.reported = list.filter(function (one) { return one.reports > 0; }).length;
  paintTabs();
}

function boardAction(method, path, body, done) {
  var place = byId('board-message');
  press(place, send(method, path, body, 'admin-messages.json')).then(function () {
    say(place, done, 'good');
    loadBoardItems();
  }, function () { loadBoardItems(); });
}

function boardRow(one, names) {
  var ask = el('div', {});
  var marks = [t('messages.state.' + one.state)];
  if (one.reports) { marks.push(t2('messages.reports', one.reports)); }
  var about = [t('board.category.' + one.category), one.posted === null ? t('time.unknown') : formatTime(one.posted)];
  if (one.reply_to) { about.push(names[one.reply_to] === undefined ? t('messages.reply') : t('messages.reply_to', { name: names[one.reply_to] })); }
  function button(name, label, style, action) { return el('button', { type: 'button', 'class': 'btn ' + style, 'data-action': name, text: label, on: { click: action } }); }
  function set(state, done) { return function () { boardAction('PUT', 'messages/' + one.id, { state: state }, done); }; }
  return el('article', { 'class': 'package', 'data-message': one.id, 'data-state': one.state }, [
    el('p', {}, el('span', { 'class': 'tag' + (one.state === 'waiting' || one.reports ? ' urgent' : ''), text: marks.join(' · ') })),
    el('h3', { dir: 'auto', text: one.name }),
    el('p', { 'class': 'notice-text', dir: 'auto', text: one.text }),
    el('p', { 'class': 'hint', text: about.join(' · ') }),
    one.sender === 'stopped' ? el('p', { 'class': 'hint', text: t('messages.is_stopped') }) : null,
    el('p', { 'class': 'row' }, [
      one.state !== 'visible' ? button('show', t('messages.show'), '', set('visible', t('messages.shown'))) : null,
      one.state === 'visible' && one.reports ? button('keep', t('messages.keep'), 'quiet', set('visible', t('messages.kept'))) : null,
      one.state !== 'hidden' ? button('hide', t('messages.hide'), 'quiet', set('hidden', t('messages.hidden'))) : null,
      button('delete', t('messages.delete'), 'quiet', function () {
        askFirst(ask, t('messages.delete.ask'), t('messages.delete'), function () { boardAction('DELETE', 'messages/' + one.id, undefined, t('messages.deleted')); });
      }),
      one.sender === 'known' ? button('stop', t('messages.stop'), 'quiet', function () {
        askFirst(ask, t('messages.stop.ask'), t('messages.stop'), function () { boardAction('POST', 'stop-sender/' + one.id, undefined, t('messages.stopped')); });
      }) : null
    ]),
    ask
  ]);
}

/* What waits for the owner comes first, then what was reported. */
function boardRows(list) {
  if (!list.length) { return [el('p', { text: t('messages.none') })]; }
  var names = {};
  list.forEach(function (one) { names[one.id] = one.name; });
  function rank(one) { return one.state === 'waiting' ? 0 : one.reports ? 1 : 2; }
  return list.map(function (one, at) { return { one: one, at: at }; })
    .sort(function (a, b) { return rank(a.one) - rank(b.one) || a.at - b.at; })
    .map(function (entry) { return boardRow(entry.one, names); });
}

function exportBoard() {
  var place = byId('board-message');
  var token = owner.token, generation = owner.copyGeneration;
  if (!place || !token || owner.copiesClosed) { return; }
  press(place, allMessages()).then(function (list) {
    if (owner.copyGeneration !== generation || owner.token !== token || byId('board-message') !== place) { return; }
    try { saveFile('life-raft-mini-messages.json', JSON.stringify({ messages: list }, null, 2)); }
    catch (e) { say(place, t('backup.download_failed'), 'bad'); return; }
    say(place, t('messages.exported'), 'good');
  }, quietly);
}

function boardRulesForm(rules) {
  return sendForm('board-form', [
    choiceCards('mode', t('messages.mode'), ['off', 'read_only', 'on'].map(function (mode) { return [mode, t('messages.' + mode), t('messages.' + mode + '.about')]; }), rules.mode),
    choiceCards('approve', t('messages.approve'), [['no', t('messages.approve.no'), t('messages.approve.no.about')], ['yes', t('messages.approve.yes'), t('messages.approve.yes.about')]], rules.approve ? 'yes' : 'no'),
    el('div', { 'class': 'fields' }, [
      field({ id: 'board-hours', name: 'hours', label: t('messages.hours'), value: rules.hours, choices: choicesWith(BOARD_HOURS, rules.hours, function (hours) { return hours >= 48 && hours % 24 === 0 ? t2('messages.days', hours / 24) : formatMinutes(hours * 60); }) }),
      field({ id: 'board-letters', name: 'letters', label: t('messages.letters'), value: rules.letters, choices: choicesWith(BOARD_LETTERS, rules.letters, function (n) { return t('messages.letters.n', { n: formatNumber(n) }); }) })
    ])
  ], t('save'), function (form) {
    var body = { mode: chosen(form, 'mode'), approve: chosen(form, 'approve') === 'yes', hours: Number(byId('board-hours').value), letters: Number(byId('board-letters').value) };
    return send('PUT', 'board', body).then(function () { showTab('messages', true); say(byId('board-message'), t('saved'), 'good'); });
  });
}

PANELS.messages = function () {
  var ask = el('div', { id: 'board-ask' });
  setTimeout(loadBoardItems, 0);
  return [
    safetyCard(),
    card(t('messages.rules'), [el('p', { text: t('messages.about') }), el('p', { 'class': 'hint', text: t('messages.mesh') }), boardRulesForm(owner.state.board)]),
    card(t('messages.list'), [
      el('p', { 'class': 'message', id: 'board-message', hidden: true }),
      el('p', { 'class': 'row' }, [
        el('button', { type: 'button', 'class': 'btn quiet', id: 'board-refresh', text: t('messages.refresh'), on: { click: loadBoardItems } }),
        el('button', { type: 'button', 'class': 'btn quiet', id: 'board-export', text: t('messages.export'), on: { click: exportBoard } }),
        el('button', { type: 'button', 'class': 'btn danger', id: 'board-clear', text: t('messages.clear'), on: { click: function () {
          askFirst(ask, t('messages.clear.ask'), t('messages.clear'), function () { boardAction('DELETE', 'messages', undefined, t('messages.cleared')); });
        } } })
      ]),
      ask,
      el('p', { 'class': 'message', id: 'board-load-error', hidden: true }),
      el('div', { 'class': 'rows', id: 'board-items' }, el('p', { id: 'board-loading', text: t('loading') }))
    ])
  ];
};
