/* "Are you OK?" and "Find each other": what helps people stay together. Only the owner of the Mini sees an answer to the
   first; the card of the second never leaves this phone. */

function safetyOn() { return known.catalog && known.catalog.safety ? known.catalog.safety.on : null; }

var mySafety = null;
function safetyMine() {
  if (!mySafety) {
    var saved = keep.get('safety');
    mySafety = saved && typeof saved === 'object' ? saved : { name: keep.get('board_name') || '', note: '', status: null, time: null };
  }
  return mySafety;
}

/* 32 hex digits that this phone makes up once, so that its next answer replaces this one. */
function safetyToken() {
  var mine = safetyMine();
  if (!/^[0-9a-f]{32}$/.test(mine.token)) {
    var bytes = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) { window.crypto.getRandomValues(bytes); } else { for (var i = 0; i < 16; i += 1) { bytes[i] = Math.floor(Math.random() * 256); } }
    mine.token = Array.prototype.map.call(bytes, function (one) { return (one + 256).toString(16).slice(1); }).join('');
  }
  return mine.token;
}

function safetyWords(mine) {
  if (!mine.status) { return ''; }
  var words = t(mine.status === 'help' ? 'safety.sent.help' : 'safety.sent.ok');
  return words + (mine.time ? ' ' + t('safety.at', { time: formatTime(mine.time) }) : '') + ' ' + t('safety.again');
}

function showSafety(words) {
  var place = byId('safety-status');
  if (!place) { return; }
  place.hidden = !words;
  place.textContent = words;
}

var safetySending = false;
function sendSafety(status) {
  if (safetySending) { return; }
  var mine = safetyMine();
  var name = String(mine.name || '').replace(/\s+/g, ' ').trim();
  var note = String(mine.note || '').replace(/\s+/g, ' ').trim();
  var field = byId('safety-name');
  field.removeAttribute('aria-invalid');
  if (!name) { field.setAttribute('aria-invalid', 'true'); field.focus(); showSafety(t('board.need_name')); return; }
  safetySending = true;
  showSafety(t('safety.sending'));
  call('POST', '/api/v1/public/safety', { answer: 'safety-posted.json', timeout: 15000, body: { schema: 'liferaft.safety-post/1', token: safetyToken(), name: name, status: status, note: note } })
    .then(function (answer) {
      mine.status = answer.status;
      mine.time = answer.time;
      keep.set('safety', mine);
      showSafety(safetyWords(mine));
    }, function (problem) { showSafety(explain(problem)); })
    .then(function () { safetySending = false; });
}

function safetyState() {
  var on = safetyOn();
  return on === null ? (known.state === 'loading' ? 'loading' : 'unreachable') : on ? 'on' : 'off';
}

function safetyView() {
  var title = t('topic.safety');
  var state = safetyState();
  if (state !== 'on') {
    return { title: title, parts: [el('p', { 'class': 'card', role: 'status', 'data-safety': state, text: t(state === 'loading' ? 'loading' : state === 'off' ? 'safety.off' : 'safety.unreachable') })] };
  }
  var mine = safetyMine();
  function field(id, label, key, most) {
    var input = el('input', { id: id, type: 'text', maxlength: most, autocomplete: key === 'name' ? 'nickname' : 'off', value: mine[key] || '', on: { input: function (event) { mine[key] = event.target.value; keep.set('safety', mine); } } });
    return el('div', { 'class': 'field' }, [el('label', { 'for': id, text: label }), input]);
  }
  return { title: title, parts: [
    el('p', { 'class': 'callout warning', text: t('safety.warning', { number: emergencyNumber() || t('emergency.unknown') }) }),
    el('form', { 'class': 'card', id: 'safety-form', 'data-safety': state, 'data-testid': 'safety-form', novalidate: true, on: { submit: function (event) { event.preventDefault(); } } }, [
      el('p', { text: t('safety.intro') }),
      field('safety-name', t('board.name'), 'name', '24'),
      field('safety-note', t('safety.note'), 'note', '120'),
      el('p', { 'class': 'row' }, [
        el('button', { type: 'button', 'class': 'btn', 'data-testid': 'safety-ok', text: t('safety.ok'), on: { click: function () { sendSafety('ok'); } } }),
        el('button', { type: 'button', 'class': 'btn danger', 'data-testid': 'safety-help', text: t('safety.help'), on: { click: function () { sendSafety('help'); } } })
      ]),
      el('p', { 'class': 'result', id: 'safety-status', role: 'status', hidden: !mine.status, text: safetyWords(mine) })
    ])
  ] };
}

/* ---- Find each other ---- */
var MEET_FIELDS = ['name', 'where', 'second', 'times', 'outside', 'radio', 'no_reply'];

function meetView() {
  var saved = keep.get('meet');
  var card = saved && typeof saved === 'object' ? saved : {};
  var form = el('form', { 'class': 'card', id: 'meet-card', 'data-testid': 'meet-card', on: { submit: function (event) { event.preventDefault(); } } }, MEET_FIELDS.map(function (id) {
    return el('div', { 'class': 'field' }, [
      el('label', { 'for': 'meet-' + id, text: t('meet.' + id) }),
      el('input', { id: 'meet-' + id, type: 'text', maxlength: '200', autocomplete: 'off', value: card[id] || '', on: { input: function (event) { card[id] = event.target.value; keep.set('meet', card); } } })
    ]);
  }));
  return { title: t('topic.meet'), parts: [
    el('p', { 'class': 'lead', text: t('meet.lead') }),
    form,
    el('p', { 'class': 'hint', text: t('meet.private') }),
    el('p', { 'class': 'row no-print' }, [
      el('button', { type: 'button', 'class': 'btn quiet', text: t('guide.print'), on: { click: function () { window.print(); } } }),
      el('button', { type: 'button', 'class': 'btn quiet', 'data-testid': 'meet-clear', text: t('meet.clear'), on: { click: function () {
        card = {};
        keep.remove('meet');
        Array.prototype.forEach.call(form.querySelectorAll('input'), function (input) { input.value = ''; });
      } } })
    ])
  ] };
}
