/* The message board. It is off until the owner turns it on. Guests read, post,
   reply and report. Everything typed by somebody else is shown as plain text,
   and no message is saved on this phone: only the name this person chose, so
   that they don't type it twice. */

var BOARD_CATEGORIES = ['general', 'information', 'supplies', 'looking_for', 'help', 'safety', 'community'];
var BOARD_PROBLEMS = ['not_available', 'forbidden', 'busy', 'full', 'not_found', 'not_stored', 'bad_value'];
var BOARD_BYTES = 800;
var BOARD_LINES = 12;

var board = { list: [], older: null, pages: 1, loading: false, again: false, loaded: false, problem: null, letters: 280, replyTo: null, reported: {}, mode: null };
var draft = { name: null, text: '', category: 'general', status: null, sending: false };

function boardMode() { return known.catalog && known.catalog.board ? known.catalog.board.mode : null; }
function boardShown() { var route = readRoute(); return route.name === 'view' && route.value === 'messages'; }

/* As many pages as this person opened, so that removed messages disappear too. */
function loadBoard() {
  if (board.loading) { board.again = true; return; }
  board.loading = true;
  var list = [];
  var wanted = board.pages;
  function page(before, n) {
    var path = before ? '/api/v1/public/messages-before/' + before : '/api/v1/public/messages';
    return call('GET', path, { answer: 'messages.json', timeout: 10000 }).then(function (answer) {
      list = list.concat(answer.messages);
      board.letters = answer.letters;
      if (answer.older !== null && n < wanted) { return page(answer.older, n + 1); }
      board.older = answer.older;
      board.pages = n;
      return null;
    });
  }
  page(null, 1).then(function () {
    board.list = list;
    board.loaded = true;
    board.problem = null;
  }, function (problem) {
    board.problem = problem;
  }).then(function () {
    board.loading = false;
    paintBoard();
    if (board.again) { board.again = false; loadBoard(); }
  });
}

/* Called when the Mini sent its catalog again while this page is open. */
function boardChanged() {
  if (boardMode() !== board.mode) { render(false); return; }
  if (board.mode && board.mode !== 'off') { loadBoard(); }
}

function boardProblem(problem) {
  if (problem.kind !== 'refused' || BOARD_PROBLEMS.indexOf(problem.code) === -1) { return explain(problem); }
  var text = t('board.problem.' + problem.code);
  if (problem.retryAfter) { text += ' ' + t('problem.wait', { time: problem.retryAfter < 60 ? t2('seconds', problem.retryAfter) : t2('minutes', Math.ceil(problem.retryAfter / 60)) }); }
  return text;
}

function boardStatus(text) {
  draft.status = text;
  var line = byId('board-status');
  if (line) { line.textContent = text || ''; line.hidden = !text; }
}

function makeNickname() {
  function any(words) {
    var list = words.split('|');
    var n = window.crypto && crypto.getRandomValues ? crypto.getRandomValues(new Uint32Array(1))[0] : Math.floor(Math.random() * 4294967296);
    return list[n % list.length];
  }
  return any(t('board.nick.first')) + ' ' + any(t('board.nick.second'));
}

function replyTo(message) {
  board.replyTo = message ? { id: message.id, name: message.name, text: message.text } : null;
  paintReplying();
  var box = byId('board-text');
  if (box) { box.focus(); if (message) { box.scrollIntoView({ block: 'center' }); } }
}

function paintReplying() {
  var place = byId('board-replying');
  if (!place) { return; }
  clear(place);
  if (!board.replyTo) { return; }
  var excerpt = Array.from(board.replyTo.text.replace(/\s+/g, ' ')).slice(0, 60).join('');
  add(place, [el('div', { 'class': 'callout', 'data-testid': 'board-replying' }, [
    el('p', {}, [el('strong', { dir: 'auto', text: t('board.replying', { name: board.replyTo.name }) })]),
    el('p', { 'class': 'hint', dir: 'auto', text: excerpt }),
    el('p', {}, el('button', { type: 'button', 'class': 'btn quiet', text: t('board.cancel_reply'), on: { click: function () { replyTo(null); } } }))
  ])]);
}

function countLetters() {
  var line = byId('board-count');
  if (!line) { return; }
  var n = Array.from(draft.text).length;
  line.textContent = t('board.count', { n: formatNumber(n), most: formatNumber(board.letters) });
  line.classList.toggle('over', n > board.letters);
}

/* What the Mini will refuse is said here first. It checks everything again. */
function wrongWithDraft(name, text) {
  if (!name) { return ['board-name', t('board.need_name')]; }
  if (!text) { return ['board-text', t('board.need_text')]; }
  if (Array.from(text).length > board.letters || new TextEncoder().encode(text).length > BOARD_BYTES) { return ['board-text', t('board.too_long')]; }
  if (text.split('\n').length - 1 > BOARD_LINES) { return ['board-text', t('board.too_many_lines')]; }
  return null;
}

function sendMessage(event) {
  event.preventDefault();
  if (draft.sending) { return; }
  var name = (draft.name || '').replace(/\s+/g, ' ').trim();
  var text = draft.text.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').trim();
  Array.prototype.forEach.call(document.querySelectorAll('#board-compose [aria-invalid]'), function (one) { one.removeAttribute('aria-invalid'); });
  var wrong = wrongWithDraft(name, text);
  if (wrong) {
    byId(wrong[0]).setAttribute('aria-invalid', 'true');
    byId(wrong[0]).focus();
    boardStatus(wrong[1]);
    return;
  }
  draft.sending = true;
  var button = byId('board-send');
  button.disabled = true;
  boardStatus(t('board.sending'));
  call('POST', '/api/v1/public/messages', {
    answer: 'message-posted.json', timeout: 15000,
    body: { schema: 'liferaft.message-post/1', name: name, text: text, category: draft.category, reply_to: board.replyTo ? board.replyTo.id : null }
  }).then(function (answer) {
    draft.text = '';
    board.replyTo = null;
    var box = byId('board-text');
    if (box) { box.value = ''; }
    countLetters();
    paintReplying();
    boardStatus(t(answer.state === 'waiting' ? 'board.sent.waiting' : 'board.sent'));
    loadBoard();
  }, function (problem) {
    if (problem.code === 'not_found') { board.replyTo = null; paintReplying(); loadBoard(); }
    boardStatus(boardProblem(problem));
  }).then(function () {
    draft.sending = false;
    var again = byId('board-send');
    if (again) { again.disabled = false; }
  });
}

function reportMessage(id, button) {
  button.disabled = true;
  call('POST', '/api/v1/public/reports/' + id, { answer: 'message-reported.json', timeout: 10000 }).then(function () {
    board.reported[id] = true;
    paintBoard();
  }, function (problem) {
    button.disabled = false;
    boardStatus(boardProblem(problem));
    if (problem.code === 'not_found') { loadBoard(); }
  });
}

function postCard(message, replies, orphan) {
  var meta = t('board.category.' + message.category) + ' · ' + (message.posted ? formatTime(message.posted) : t('board.time.unknown'));
  return el('article', { 'class': 'post', 'data-message': message.id }, [
    orphan ? el('p', { 'class': 'hint', text: t('board.older_parent') }) : null,
    el('p', { 'class': 'post-head' }, [el('strong', { 'class': 'post-name', dir: 'auto', text: message.name }), ' ', el('span', { 'class': 'post-meta', text: meta })]),
    el('p', { 'class': 'post-text', dir: 'auto', text: message.text }),
    el('p', { 'class': 'row post-actions no-print' }, [
      board.mode === 'on' ? el('button', { type: 'button', 'class': 'btn quiet', 'data-testid': 'board-reply', text: t('board.reply'), on: { click: function () { replyTo(message); } } }) : null,
      board.reported[message.id] ? el('span', { 'class': 'hint', role: 'status', text: t('board.reported') }) : el('button', { type: 'button', 'class': 'btn quiet', 'data-testid': 'board-report', text: t('board.report'), on: { click: function (event) { reportMessage(message.id, event.currentTarget); } } })
    ]),
    replies && replies.length ? el('div', { 'class': 'replies' }, replies.map(function (reply) { return postCard(reply, null, false); })) : null
  ]);
}

/* Newest first. Replies sit under their message, oldest first. */
function paintBoard() {
  var place = byId('board-list');
  if (!place || !boardShown()) { return; }
  var picture = JSON.stringify([board.list, board.older, board.loaded, board.mode, board.reported, board.problem ? explain(board.problem) : null, language]);
  if (place.lrPicture === picture) { return; }
  place.lrPicture = picture;
  clear(place);
  var here = {};
  board.list.forEach(function (message) { here[message.id] = true; });
  var replies = {};
  board.list.forEach(function (message) { if (message.reply_to && here[message.reply_to]) { (replies[message.reply_to] = replies[message.reply_to] || []).unshift(message); } });
  if (board.problem) {
    add(place, el('div', { 'class': 'card', role: 'alert' }, [
      el('p', { text: board.loaded ? t('board.stale') + ' ' + boardProblem(board.problem) : boardProblem(board.problem) }),
      el('p', { 'class': 'row' }, el('button', { type: 'button', 'class': 'btn', text: t('again'), on: { click: loadBoard } }))
    ]));
  }
  if (!board.loaded) {
    if (!board.problem) { add(place, el('p', { 'class': 'card', role: 'status', text: t('loading') })); }
    return;
  }
  if (!board.list.length) { add(place, el('p', { 'class': 'card', 'data-testid': 'board-empty', text: t('board.empty') })); }
  add(place, board.list.filter(function (message) { return !message.reply_to || !here[message.reply_to]; }).map(function (message) {
    return postCard(message, replies[message.id], Boolean(message.reply_to));
  }));
  if (board.older !== null) {
    add(place, el('p', { 'class': 'row' }, el('button', { type: 'button', 'class': 'btn quiet', 'data-testid': 'board-older', text: t('board.older'), on: { click: function () { board.pages += 1; loadBoard(); } } })));
  }
}

function composeForm() {
  if (board.mode === 'read_only') { return el('p', { 'class': 'card', 'data-testid': 'board-readonly', text: t('board.readonly') }); }
  if (draft.name === null) { var saved = keep.get('board_name'); draft.name = typeof saved === 'string' ? saved : ''; }
  var helpNote = el('p', { 'class': 'callout warning', hidden: draft.category !== 'help', text: t('board.help_note', { number: emergencyNumber() || t('emergency.unknown') }) });
  function setName(value) { draft.name = value; keep.set('board_name', value); }
  var name = el('input', { id: 'board-name', type: 'text', maxlength: '24', autocomplete: 'nickname', value: draft.name, on: { input: function (event) { setName(event.target.value); } } });
  return el('form', { 'class': 'card no-print', id: 'board-compose', 'data-testid': 'board-compose', novalidate: true, on: { submit: sendMessage } }, [
    el('h2', { text: t('board.new') }),
    el('div', { 'class': 'field' }, [
      el('label', { 'for': 'board-name', text: t('board.name') }), name,
      el('p', { 'class': 'row' }, el('button', { type: 'button', 'class': 'btn quiet', 'data-testid': 'board-nickname', text: t('board.nickname'), on: { click: function () { name.value = makeNickname(); setName(name.value); } } }))
    ]),
    el('div', { 'class': 'field' }, [
      el('label', { 'for': 'board-category', text: t('board.category') }),
      el('select', { id: 'board-category', value: draft.category, on: { change: function (event) { draft.category = event.target.value; helpNote.hidden = draft.category !== 'help'; } } },
        BOARD_CATEGORIES.map(function (one) { return el('option', { value: one, text: t('board.category.' + one) }); }))
    ]),
    helpNote,
    el('div', { id: 'board-replying' }),
    el('div', { 'class': 'field' }, [
      el('label', { 'for': 'board-text', text: t('board.text') }),
      el('textarea', { id: 'board-text', rows: '4', maxlength: String(board.letters * 2), 'aria-describedby': 'board-count', value: draft.text, on: { input: function (event) { draft.text = event.target.value; countLetters(); } } }),
      el('small', { 'class': 'hint', id: 'board-count' })
    ]),
    el('p', { 'class': 'row' }, el('button', { type: 'submit', 'class': 'btn', id: 'board-send', 'data-testid': 'board-send', disabled: draft.sending, text: t('board.send') })),
    el('p', { 'class': 'result', id: 'board-status', role: 'status', hidden: !draft.status, text: draft.status || '' })
  ]);
}

function boardView() {
  board.mode = boardMode();
  var title = t('topic.messages');
  if (board.mode === null) { return { title: title, parts: [el('p', { 'class': 'card', role: 'status', text: known.state === 'loading' ? t('loading') : t('board.unreachable') })] }; }
  if (board.mode === 'off') { return { title: title, parts: [el('p', { 'class': 'card', 'data-testid': 'board-off', text: t('board.off') })] }; }
  var urgent = currentNotices('urgent');
  return {
    title: title, parts: [
      el('div', { 'class': 'callout caution' }, [el('strong', { text: t('board.not_emergency.title') }), el('p', { text: t('board.not_emergency', { number: emergencyNumber() || t('emergency.unknown') }) })]),
      el('p', { 'class': 'hint', text: t('board.who') }),
      urgent.length ? el('div', { 'class': 'notices' }, urgent.map(function (notice) { return noticeCard(notice, true); })) : null,
      composeForm(),
      el('h2', { text: t('board.messages') }),
      el('p', { 'class': 'row no-print' }, el('button', { type: 'button', 'class': 'btn quiet', 'data-testid': 'board-check', text: t('board.check'), on: { click: loadBoard } })),
      el('div', { id: 'board-list', 'data-testid': 'board-list' }),
      function () { paintReplying(); countLetters(); paintBoard(); loadBoard(); }
    ]
  };
}
