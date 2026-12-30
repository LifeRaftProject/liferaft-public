/* Signing in, staying signed in, and sending changes. The Mini decides about
   every request. This page only shows what the Mini has confirmed. */

var owner = { token: null, idle: 900, state: null, tab: 'overview', newCode: null, copyGeneration: 0, copiesClosed: false, pauseGeneration: 0 };
var lastTouch = Date.now();
var checkTimer = null;
var checkProblem = null;
var checkGeneration = 0;
var checkBusy = false;

function resetCheckRead() {
  clearTimeout(checkTimer);
  checkGeneration += 1;
  checkBusy = false;
  checkProblem = null;
}

/* Every signed-in request. An ended session leads back to the sign-in form. */
function send(method, path, body, answer) {
  return call(method, '/api/v1/admin/' + path, { answer: answer || 'admin-state.json', body: body, timeout: 30000, headers: owner.token ? { 'X-Life-Raft-Token': owner.token } : {} }).then(function (data) {
    if (!answer) { owner.state = data; watchChecks(); }
    return data;
  }, function (problem) {
    if (problem.code === 'not_signed_in') { signedOut(t('session.ended')); }
    throw problem;
  });
}

function begin() {
  call('GET', '/api/v1/admin/session', { answer: 'session.json' }).then(function (session) {
    if (session.signed_in) { signedIn(session); } else { showSignIn(); }
  }, function (problem) {
    /* Guest Wi-Fi and first setup both hide the owner session endpoint. */
    var missing = problem.kind === 'refused' && problem.code === 'not_found';
    var reconnect = missing || problem.kind === 'offline' || problem.kind === 'timeout';
    var heading = missing ? 'admin.unavailable' : problem.kind === 'timeout' ? 'problem.timeout' : 'admin.unreachable';
    showOutside([
      el('h1', { 'data-i18n': heading, text: t(heading) }),
      reconnect ? el('p', { role: 'status', 'data-i18n': 'admin.owner_wifi', text: t('admin.owner_wifi') })
        : el('p', { role: 'status', text: explain(problem) }),
      missing ? el('p', { 'data-i18n': 'admin.first_setup', text: t('admin.first_setup') }) : null,
      el('button', { type: 'button', 'class': 'btn', 'data-i18n': 'again', text: t('again'), on: { click: begin } })
    ]);
  });
}

function showOutside(parts) {
  byId('tabs').hidden = true;
  byId('sign-out').hidden = true;
  add(clear(byId('panel')), el('section', { 'class': 'card narrow' }, parts));
}

function signedIn(session) {
  owner.pauseGeneration += 1;
  owner.copyGeneration += 1;
  owner.copiesClosed = false;
  resetCheckRead();
  owner.token = session.token;
  owner.idle = session.idle_seconds;
  lastTouch = Date.now();
  return send('GET', 'state').then(function () {
    byId('sign-out').hidden = false;
    if (session.recovery_code) { showNewCode(session.recovery_code); } else { showTab(readTab()); }
  }, function (problem) { if (problem.code !== 'not_signed_in') { showOutside([el('p', { role: 'alert', text: explain(problem) }), el('button', { type: 'button', 'class': 'btn', text: t('again'), on: { click: begin } })]); } });
}

function signedOut(text) {
  owner.copyGeneration += 1;
  owner.copiesClosed = true;
  stopSending();
  owner.token = null;
  owner.state = null;
  resetCheckRead();
  showSignIn(text);
}

function phoneTime() { return Math.floor(Date.now() / 1000); }

/* A form that sends once, shows the result and never pretends. */
function sendForm(id, parts, label, action, extra) {
  var place = el('p', { 'class': 'message', hidden: true });
  var button = el('button', { type: 'submit', 'class': 'btn', text: label });
  var form = el('form', { id: id, novalidate: true, on: {
    submit: function (event) {
      event.preventDefault();
      clearProblems(form);
      say(place, '');
      var work = action(form, place);
      if (!work) { return; }
      button.disabled = true;
      say(place, t('working'), 'busy');
      work.then(function (text) { button.disabled = false; if (text !== undefined) { say(place, text, 'good'); } }, function (problem) { button.disabled = false; if (form.isConnected) { showProblem(form, problem, place); } });
    }
  } }, parts.concat([place, el('p', { 'class': 'row' }, [button].concat(extra || []))]));
  return form;
}

function showSignIn(text) {
  showOutside([
    el('h1', { text: t('signin.title') }), text ? el('p', { 'class': 'callout', role: 'status', text: text }) : null,
    sendForm('sign-in-form', [field({ id: 'sign-in-pass', name: 'passphrase', label: t('passphrase'), type: 'password', attrs: { autocomplete: 'current-password', maxlength: '128' } })], t('signin.button'), function (form) {
      var typed = byId('sign-in-pass').value;
      if (!typed) { return fieldProblem(form, 'passphrase', t('check.empty')) || null; }
      return call('POST', '/api/v1/admin/session', { answer: 'session.json', timeout: 30000, body: { passphrase: typed, client_time: phoneTime() } }).then(function (session) { signedIn(session); });
    }, el('button', { type: 'button', 'class': 'btn quiet', id: 'forgot', text: t('signin.forgot'), on: { click: showRecover } }))
  ]);
}

function showRecover() {
  showOutside([
    el('h1', { text: t('recover.title') }), el('p', { text: t('recover.text') }),
    sendForm('recover-form', [
      field({ id: 'recover-code', name: 'recovery_code', label: t('recover.code'), attrs: { autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: '40' } }),
      field({ id: 'recover-pass', name: 'passphrase', label: t('passphrase.new'), type: 'password', hint: t('passphrase.hint'), attrs: { autocomplete: 'new-password', maxlength: '128' } }),
      field({ id: 'recover-pass2', label: t('passphrase.repeat'), type: 'password', attrs: { autocomplete: 'new-password', maxlength: '128' } })
    ], t('recover.button'), function (form) {
      var code = byId('recover-code').value.trim();
      if (code.replace(/[^0-9A-Za-z]/g, '').length !== 24) { return fieldProblem(form, 'recovery_code', t('check.code')) || null; }
      var problem = passphraseProblem(byId('recover-pass').value);
      if (problem) { return fieldProblem(form, 'passphrase', problem) || null; }
      if (byId('recover-pass').value !== byId('recover-pass2').value) { return fieldProblem(form, 'recover-pass2', t('check.repeat')) || null; }
      return call('POST', '/api/v1/admin/recover', { answer: 'session.json', timeout: 30000, body: { recovery_code: code.length < 24 ? code : code.slice(0, 40), passphrase: byId('recover-pass').value, client_time: phoneTime() } }).then(function (session) { signedIn(session); });
    }, el('button', { type: 'button', 'class': 'btn quiet', text: t('back'), on: { click: function () { showSignIn(); } } })),
    el('p', { 'class': 'hint', text: t('recovery.lost') })
  ]);
}

function showNewCode(code) {
  byId('tabs').hidden = true;
  add(clear(byId('panel')), el('section', { 'class': 'card narrow' }, [
    el('h1', { text: t('recovery.title') }), el('p', { text: t('recovery.text') }), secretValue(code, 'new-recovery-code'), el('p', { text: t('recovery.lost') }),
    el('button', { type: 'button', 'class': 'btn', id: 'code-written', text: t('recovery.written'), on: { click: function () { showTab(readTab()); } } })
  ]));
}

/* ---- Tabs. The address after # names the tab. ---- */
var TABS = ['overview', 'hotspot', 'notices', 'home', 'messages', 'plan', 'content', 'update', 'security', 'diagnostics'];
function readTab() { var name = location.hash.slice(1); return TABS.indexOf(name) === -1 ? 'overview' : name; }

function showTab(name, keepPlace) {
  if (!owner.state) { return; }
  /* Redrawing after a save must not pull the owner back from a page they have gone to meanwhile. */
  if (keepPlace && owner.tab !== name) { paintTabs(); return; }
  owner.tab = name;
  byId('tabs').hidden = false;
  paintTabs();
  add(clear(byId('panel')), [el('h1', { id: 'tab-title', tabindex: '-1', text: t('tab.' + name) })].concat(PANELS[name]()));
  if (!keepPlace) { byId('tab-title').focus({ preventScroll: true }); window.scrollTo(0, 0); byId('tab-title').scrollIntoView({ block: 'nearest' }); }
}

/* The messages tab says how many messages wait for the owner. */
function paintTabs() {
  if (!owner.state || byId('tabs').hidden) { return; }
  var waiting = owner.state.board.waiting + owner.state.safety.help;
  add(clear(byId('tabs')), TABS.map(function (tab) {
    var text = t('tab.' + tab) + (tab === 'messages' && waiting ? ' (' + formatNumber(waiting) + ')' : '');
    return el('a', { href: '#' + tab, 'data-tab': tab, 'aria-current': tab === owner.tab ? 'page' : null, text: text });
  }));
}

/* Draws the packages again, unless the owner is being asked about one right now. */
function refillQuietly() {
  var list = byId('package-list');
  if (owner.tab === 'content' && list && !list.querySelector('[role="alertdialog"]')) { fillPackages(); }
  if (owner.tab === 'content' && byId('upload-checking')) { fillIncoming(); }
}

/* Unlike send(), a delayed status read must check ownership before it
   can replace a newer state, restart polling or end the current session. */
function readCheckState() {
  var before = owner.state, token = owner.token;
  if (checkBusy || !before || !token) { return; }
  var mine = ++checkGeneration;
  checkBusy = true;
  var button = byId('check-retry');
  if (button) { button.disabled = true; }
  function current() {
    if (mine !== checkGeneration) { return false; }
    checkBusy = false;
    return owner.state === before && owner.token === token;
  }
  call('GET', '/api/v1/admin/state', { answer: 'admin-state.json', timeout: 30000, headers: { 'X-Life-Raft-Token': token } }).then(function (data) {
    if (!current()) { return; }
    owner.state = data;
    watchChecks();
    refillQuietly();
  }, function (problem) {
    if (!current()) { return; }
    if (problem.code === 'not_signed_in') { signedOut(t('session.ended')); return; }
    checkProblem = problem;
    if (owner.tab === 'overview') { updateOverviewContent(); }
    showCheckProblem(byId('check-message'), byId('check-retry'));
  });
}

/* Poll only during verification so an idle session can expire. */
function watchChecks() {
  var hadProblem = checkProblem;
  resetCheckRead();
  if (owner.tab === 'overview') { updateOverviewContent(); }
  if (hadProblem) { showCheckProblem(byId('check-message'), byId('check-retry')); }
  var arrival = owner.state.content.incoming;
  if (!(arrival && arrival.state === 'checking') && !owner.state.content.packages.some(function (one) { return one.state === 'checking'; })) { return; }
  var generation = checkGeneration;
  checkTimer = setTimeout(function () {
    if (generation === checkGeneration) { readCheckState(); }
  }, 1500);
}

function signOut(text) {
  owner.pauseGeneration += 1;
  owner.copyGeneration += 1;
  owner.copiesClosed = true;
  resetCheckRead();
  send('DELETE', 'session', undefined, 'session.json').then(null, function () { return; }).then(function () { signedOut(text || t('session.out')); });
}

/* The connection ends on purpose: restart, update, start of the hotspot, reset. */
function goodbye(result, title, parts) {
  owner.pauseGeneration += 1;
  owner.copyGeneration += 1;
  owner.copiesClosed = true;
  resetCheckRead();
  owner.token = null;
  owner.state = null;
  showOutside([el('h1', { text: title })].concat(parts));
  if (result.action === 'guest_mode' || result.action === 'reset' || result.action === 'owner_wifi') { return; }
  var place = el('p', { role: 'status', id: 'restart-state', text: t('restart.waiting') });
  byId('panel').firstChild.appendChild(place);
  waitForMini(180, function (catalog) {
    add(clear(place), [t('restart.back', { version: catalog.firmware }) + ' ', el('button', { type: 'button', 'class': 'btn', text: t('signin.button'), on: { click: begin } })]);
  }, function () { place.textContent = t('restart.gave_up'); });
}

document.addEventListener('DOMContentLoaded', function () {
  loadPreferences();
  translatePage();
  setUpDisplayControls();
  byId('skip').addEventListener('click', function (event) { event.preventDefault(); byId('main').focus(); });
  byId('sign-out').addEventListener('click', function () { signOut(); });
  window.addEventListener('hashchange', function () { showTab(readTab()); });
  languageListeners.push(function () { if (owner.state) { showTab(owner.tab, true); } else if (byId('sign-in-form')) { showSignIn(); } });
  ['pointerdown', 'keydown'].forEach(function (type) { document.addEventListener(type, function () { lastTouch = Date.now(); }); });
  setInterval(function () { if (owner.token && Date.now() - lastTouch > owner.idle * 1000) { signOut(t('session.ended')); } }, 10000);
  begin();
});
