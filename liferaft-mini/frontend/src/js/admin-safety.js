/* "Are you OK?": what guests answered, for the owner's eyes only. Those who need help come first. */
var safetyRound = 0;

function loadSafety() {
  safetyRound += 1;
  var mine = safetyRound;
  return send('GET', 'safety', undefined, 'admin-safety.json').then(function (data) {
    if (mine === safetyRound && byId('safety-items')) { paintSafety(data.answers); }
  }, function (problem) {
    if (mine === safetyRound && byId('safety-message')) { say(byId('safety-message'), explain(problem), 'bad'); }
  });
}

/* The tab's number and the overview follow what the list shows. */
function paintSafety(answers) {
  owner.state.safety.help = answers.filter(function (one) { return one.status === 'help'; }).length;
  owner.state.safety.ok = answers.length - owner.state.safety.help;
  paintTabs();
  var rank = function (one) { return one.status === 'help' ? 0 : 1; };
  add(clear(byId('safety-items')), answers.length ? answers.map(function (one, at) { return { one: one, at: at }; })
    .sort(function (a, b) { return rank(a.one) - rank(b.one) || a.at - b.at; })
    .map(function (entry) { return safetyRow(entry.one); }) : [el('p', { text: t('safety.none') })]);
}

function safetyAction(path, done) {
  var place = byId('safety-message');
  press(place, send('DELETE', path, undefined, 'admin-safety.json')).then(function (data) {
    say(place, done, 'good');
    paintSafety(data.answers);
  }, function () { loadSafety(); });
}

function safetyRow(one) {
  return el('article', { 'class': 'package', 'data-answer': one.id, 'data-status': one.status }, [
    el('p', {}, el('span', { 'class': 'tag' + (one.status === 'help' ? ' urgent' : ''), text: t('safety.status.' + one.status) })),
    el('h3', { dir: 'auto', text: one.name }),
    one.note ? el('p', { 'class': 'notice-text', dir: 'auto', text: one.note }) : null,
    el('p', { 'class': 'hint', text: one.time === null ? t('time.unknown') : formatTime(one.time) }),
    el('p', { 'class': 'row' }, el('button', { type: 'button', 'class': 'btn quiet', 'data-action': 'remove', text: t('safety.remove'), on: { click: function () { safetyAction('safety/' + one.id, t('safety.removed')); } } }))
  ]);
}

function safetyCard() {
  var ask = el('div', {});
  setTimeout(loadSafety, 0);
  return card(t('topic.safety'), [
    el('p', { text: t('safety.about') }),
    sendForm('safety-rules', [
      choiceCards('on', t('safety.switch'), [['yes', t('safety.switch.on')], ['no', t('safety.switch.off')]], owner.state.safety.on ? 'yes' : 'no')
    ], t('save'), function (form) {
      return send('PUT', 'safety', { on: chosen(form, 'on') === 'yes' }).then(function () { showTab('messages', true); say(byId('safety-message'), t('saved'), 'good'); });
    }),
    el('p', { 'class': 'message', id: 'safety-message', hidden: true }),
    el('p', { 'class': 'row' }, [
      el('button', { type: 'button', 'class': 'btn quiet', id: 'safety-refresh', text: t('safety.refresh'), on: { click: loadSafety } }),
      el('button', { type: 'button', 'class': 'btn danger', id: 'safety-clear', text: t('safety.clear'), on: { click: function () {
        askFirst(ask, t('safety.clear.ask'), t('safety.clear'), function () { safetyAction('safety', t('safety.cleared')); });
      } } })
    ]),
    ask,
    el('div', { 'class': 'rows', id: 'safety-items' }, el('p', { text: t('loading') }))
  ]);
}
