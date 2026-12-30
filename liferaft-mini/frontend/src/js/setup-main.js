/* First setup. The Mini shows this page only on its owner network and only while
   it has no owner. Nothing is stored until the Mini confirms all of it at once. */

var STEPS = ['welcome', 'passphrase', 'hotspot', 'place', 'review'];
var step = 0;
var device = null;
var wish = null;
var done = null;
var refreshSetupMessage = null;

function begin() {
  call('GET', '/api/v1/setup/status', { answer: 'setup-status.json' }).then(function (status) {
    refreshSetupMessage = null;
    device = status;
    if (!wish) {
      wish = {
        passphrase: '', repeat: '', ssid: status.suggested.ssid, access: status.suggested.access, password: status.suggested.password,
        session_minutes: status.suggested.session_minutes, max_guests: status.suggested.max_guests, region: guessRegion(), power_mode: status.suggested.power_mode
      };
    }
    show();
  }, function (problem) {
    var owned = problem.kind === 'refused' && problem.code === 'not_found';
    message(function () { return owned ? t('setup.owned') : explain(problem); }, owned ? el('a', { 'class': 'btn', href: CONFIG.pages.admin, 'data-i18n': 'setup.to_owner', text: t('setup.to_owner') }) : el('button', { type: 'button', 'class': 'btn', 'data-i18n': 'again', text: t('again'), on: { click: begin } }));
  });
}

function message(text, action) {
  var status = el('p', { role: 'status', 'data-testid': 'setup-message' });
  refreshSetupMessage = function () { status.textContent = text(); };
  refreshSetupMessage();
  add(clear(byId('wizard')), [status, action]);
  byId('steps').hidden = true;
}

/* A suggestion from the phone's language, such as en-US. The owner sees and checks it. */
function guessRegion() {
  var match = /-([A-Z]{2})\b/.exec(navigator.language || '');
  var found = match && COUNTRIES.filter(function (one) { return one[0] === match[1]; })[0];
  return found ? { country: found[0], emergency_number: found[1] || null } : { country: null, emergency_number: null };
}

function showSteps() {
  byId('steps').hidden = false;
  add(clear(byId('steps')), STEPS.map(function (name, at) {
    return el('li', { 'class': at < step ? 'done' : at === step ? 'now' : '', 'aria-current': at === step ? 'step' : null }, [el('span', { 'class': 'visually-hidden', text: t('setup.step', { n: at + 1, all: STEPS.length }) + ' ' }), t('setup.' + STEPS[at] + '.short')]);
  }));
}

function show() {
  showSteps();
  var problemPlace = el('p', { 'class': 'message', id: 'setup-problem', hidden: true });
  var form = el('form', { id: 'setup-form', novalidate: true, on: { submit: next } }, [
    el('h1', { id: 'step-title', tabindex: '-1', text: t('setup.' + STEPS[step] + '.title') })
  ].concat(VIEWS[STEPS[step]](), [
    problemPlace,
    el('p', { 'class': 'row' }, [
      el('button', { type: 'submit', 'class': 'btn', id: 'setup-next', text: t(step === STEPS.length - 1 ? 'setup.finish' : 'next') }),
      step ? el('button', { type: 'button', 'class': 'btn quiet', id: 'setup-back', text: t('back'), on: { click: function () { READ[STEPS[step]](true); step -= 1; show(); focusTitle(); } } }) : null
    ])
  ]));
  add(clear(byId('wizard')), form);
}
function focusTitle() { var title = byId('step-title'); if (title) { title.focus({ preventScroll: true }); window.scrollTo(0, 0); title.scrollIntoView({ block: 'nearest' }); } }

function randomBytes(bytes) {
  if (!window.crypto || !window.crypto.getRandomValues) throw Error('Randomness unavailable');
  window.crypto.getRandomValues(bytes);
}
function privateOwnerCode(network) {
  var code = el('div', {});
  var details = el('details', { id: 'setup-owner-qr' }, [
    el('summary', { text: t('setup.ownerqr') }),
    el('p', { text: t('setup.ownerqr.hint') }), code
  ]);
  details.addEventListener('toggle', function () {
    clear(code);
    if (details.open) add(code, codePicture(LRQr.wifi({access:'password',ssid:network.ssid,password:network.password}),t('setup.ownerqr')));
  });
  return details;
}
function importProfile() {
  var profile = el('textarea', { id: 'setup-profile', rows: '5', maxlength: '8192', autocomplete: 'off', placeholder: t('setup.profile.example') });
  var secrets = el('textarea', { id: 'setup-secrets', rows: '3', maxlength: '8192', autocomplete: 'off', spellcheck: 'false' });
  var status = el('p', { role: 'status' });
  var faults = el('ul', { id: 'setup-profile-faults', hidden: true });
  function tell(text, problems) {
    status.textContent = text;
    add(clear(faults), (problems || []).map(function (one) {
      var said = t('setup.profile.e.' + one.code, one);
      return el('li', { text: one.line ? t('setup.profile.line', { line: one.line, text: said }) : said });
    }));
    faults.hidden = !(problems && problems.length);
  }
  function apply(text, secretText) {
    try {
      var candidate = LRSetupConfig.resolveProfile(text, secretText, wish, randomBytes, { board: device.device.board });
      if (passphraseProblem(candidate.passphrase) || wifiNameProblem(candidate.ssid)) throw Error('Invalid profile');
      wish = candidate;
      profile.value = ''; secrets.value = '';
      step = 1; show(); focusTitle();
    } catch (problem) { tell(t('setup.profile.error'), problem.problems); secrets.value = ''; }
  }
  function fileFor(id, box) {
    var file = el('input', { type: 'file', id: id, accept: '.yaml,.yml,text/plain' });
    file.addEventListener('change', function () {
      var selected = file.files && file.files[0];
      if (!selected) return;
      if (selected.size > 8192) { file.value = ''; tell(t('setup.profile.error'), [{ code: 'too_large' }]); return; }
      selected.text().then(function (text) { box.value = text; tell(t('setup.profile.loaded')); }, function () { tell(t('setup.profile.error')); }).finally(function () { file.value = ''; });
    });
    return file;
  }
  return el('details', {}, [
    el('summary', { text: t('setup.profile') }),
    el('p', { text: t('setup.profile.hint') }),
    el('button', { type:'button', id:'setup-default-profile', 'class':'btn quiet', text:t('setup.profile.defaults'), on:{click:function(){apply('schema_version: 2','');}} }),
    el('label', {}, [t('setup.profile.file'), fileFor('setup-profile-file', profile)]),
    el('label', {}, [t('setup.profile'), profile]),
    el('label', {}, [t('setup.secretfile'), fileFor('setup-secrets-file', secrets)]),
    el('label', {}, [t('setup.secretinput'), secrets]),
    el('button', { type: 'button', id: 'setup-import', 'class': 'btn quiet', text: t('setup.apply'), on: { click: function () {
      apply(profile.value,secrets.value);
    } } }), status, faults
  ]);
}

var VIEWS = {
  welcome: function () {
    var card = { ok: t('setup.card.ok'), none: t('setup.card.none'), error: t('setup.card.error') }[device.storage];
    return [
      el('p', { text: t('setup.welcome.text') }),
      el('dl', { 'class': 'facts' }, [
        el('dt', { text: t('fact.mini') }), el('dd', { text: device.device.label }),
        el('dt', { text: t('fact.version') }), el('dd', { text: device.device.firmware }),
        el('dt', { text: t('fact.card') }), el('dd', { text: card }),
        el('dt', { text: t('fact.phone_time') }), el('dd', { text: formatTime(Math.floor(Date.now() / 1000)) })
      ]),
      el('p', { 'class': 'hint', text: t('setup.time') }),
      importProfile(),
      el('details', {}, [
        el('summary', { text: t('setup.library') }),
        el('p', { text: t('setup.library.guides') }),
        el('p', { text: device.storage === 'ok' ? t('setup.library.pack') : t('setup.library.card') }),
        el('p', { text: t('setup.library.hub') })
      ])
    ];
  },
  passphrase: function () {
    return [
      el('p', { text: t('setup.passphrase.text') }),
      field({ id: 'wiz-pass', name: 'passphrase', label: t('passphrase.new'), type: 'password', value: wish.passphrase, hint: t('passphrase.hint'), attrs: { autocomplete: 'new-password', maxlength: '128' } }),
      field({ id: 'wiz-pass2', label: t('passphrase.repeat'), type: 'password', value: wish.repeat, attrs: { autocomplete: 'new-password', maxlength: '128' } }),
      el('button', { type: 'button', 'class': 'btn quiet', id: 'setup-generate', text: t('setup.generate'), on: { click: function () {
        try { var value = LRSetupConfig.generate(randomBytes); byId('wiz-pass').value = value; byId('wiz-pass2').value = value; byId('wiz-pass').type = 'text'; }
        catch (_) { say(byId('setup-problem'), t('setup.random.error'), 'bad'); }
      } } }),
      el('button', { type: 'button', 'class': 'btn quiet', id: 'setup-reveal', text: t('setup.reveal'), on: { click: function () {
        var input = byId('wiz-pass'); input.type = input.type === 'password' ? 'text' : 'password';
      } } }),
      el('p', { 'class': 'hint', text: t('setup.keep') })
    ];
  },
  hotspot: function () {
    var password = field({ id: 'wiz-hotspot-password', name: 'hotspot/password', label: t('hotspot.password'), value: wish.password, hint: t('hotspot.password.hint'), attrs: { autocomplete: 'off', maxlength: '63' } });
    var access = choiceCards('access', t('hotspot.access'), [['password', t('access.password'), t('access.password.about')], ['open', t('access.open'), t('access.open.about')]], wish.access);
    function toggle() { password.hidden = chosen(access, 'access') === 'open'; }
    access.addEventListener('change', toggle);
    toggle();
    return [
      el('p', { text: t('setup.hotspot.text') }),
      field({ id: 'wiz-ssid', name: 'hotspot/ssid', label: t('hotspot.name'), value: wish.ssid, hint: t('hotspot.name.hint'), attrs: { autocomplete: 'off', maxlength: '32' } }),
      access, password,
      el('button', { type: 'button', 'class': 'btn quiet', text: t('setup.generate'), on: { click: function () {
        try { byId('wiz-hotspot-password').value = LRSetupConfig.generate(randomBytes); }
        catch (_) { say(byId('setup-problem'), t('setup.random.error'), 'bad'); }
      } } }),
      el('div', { 'class': 'fields' }, [
        field({ id: 'wiz-session', name: 'hotspot/session_minutes', label: t('hotspot.session'), value: wish.session_minutes, choices: sessionChoices(wish.session_minutes) }),
        field({ id: 'wiz-guests', name: 'hotspot/max_guests', label: t('hotspot.guests'), value: wish.max_guests, choices: guestChoices() })
      ])
    ];
  },
  place: function () {
    return [
      el('p', { text: t('setup.place.text') }), regionFields(wish.region, 'wiz'),
      choiceCards('power', t('power.mode'), ['EMERGENCY', 'CONSERVATION', 'TRAVEL'].map(function (mode) { return [mode, t('mode.' + mode), t('mode.' + mode + '.about')]; }), wish.power_mode)
    ];
  },
  review: function () {
    return [
      el('p', { text: t('setup.review.text') }),
      el('dl', { 'class': 'facts', id: 'setup-review' }, [
        el('dt', { text: t('hotspot.name') }), el('dd', { text: wish.ssid }),
        el('dt', { text: t('hotspot.access') }), el('dd', { text: t('access.' + wish.access) }),
        wish.access === 'password' ? el('dt', { text: t('hotspot.password') }) : null, wish.access === 'password' ? el('dd', { text: wish.password }) : null,
        el('dt', { text: t('hotspot.session') }), el('dd', { text: sessionText(wish.session_minutes) }),
        el('dt', { text: t('hotspot.guests') }), el('dd', { text: formatNumber(wish.max_guests) }),
        el('dt', { text: t('region.number') }), el('dd', { text: wish.region.emergency_number || t('region.unset') }),
        el('dt', { text: t('power.mode') }), el('dd', { text: t('mode.' + wish.power_mode) }),
        el('dt', { text: t('passphrase') }), el('dd', { text: t('setup.hidden') })
      ])
    ];
  }
};

/* Takes over what was typed. keep: going back, so nothing is refused. */
var READ = {
  welcome: function () { return true; },
  passphrase: function (keepOnly) {
    var form = byId('setup-form');
    wish.passphrase = byId('wiz-pass').value;
    wish.repeat = byId('wiz-pass2').value;
    if (keepOnly) { return true; }
    var problem = passphraseProblem(wish.passphrase);
    if (problem) { return fieldProblem(form, 'passphrase', problem); }
    if (wish.passphrase !== wish.repeat) { return fieldProblem(form, 'wiz-pass2', t('check.repeat')); }
    return true;
  },
  hotspot: function (keepOnly) {
    var form = byId('setup-form');
    wish.ssid = byId('wiz-ssid').value.trim();
    wish.access = chosen(form, 'access');
    wish.password = byId('wiz-hotspot-password').value;
    wish.session_minutes = Number(byId('wiz-session').value);
    wish.max_guests = Number(byId('wiz-guests').value);
    if (keepOnly) { return true; }
    var problem = wifiNameProblem(wish.ssid);
    if (problem) { return fieldProblem(form, 'hotspot/ssid', problem); }
    if (wish.access === 'password') {
      problem = wifiPasswordProblem(wish.password) || (wish.password === wish.passphrase ? t('check.same') : null);
      if (problem) { return fieldProblem(form, 'hotspot/password', problem); }
    }
    return true;
  },
  place: function (keepOnly) {
    var form = byId('setup-form');
    wish.power_mode = chosen(form, 'power') || wish.power_mode;
    var region = readRegion(form, 'wiz');
    if (region) { wish.region = region; }
    return keepOnly || Boolean(region);
  },
  review: function () { return true; }
};

function next(event) {
  event.preventDefault();
  clearProblems(byId('setup-form'));
  if (!READ[STEPS[step]]()) { return; }
  if (step < STEPS.length - 1) { step += 1; show(); focusTitle(); return; }
  commit();
}

var STEP_OF = { passphrase: 1, 'hotspot/ssid': 2, 'hotspot/password': 2, 'region/country': 3, 'region/emergency_number': 3, power_mode: 3 };

function commit() {
  var button = byId('setup-next');
  var place = byId('setup-problem');
  button.disabled = true;
  say(place, t('setup.storing'), 'busy');
  var hotspot = { ssid: wish.ssid, access: wish.access, session_minutes: wish.session_minutes, max_guests: wish.max_guests };
  if (wish.access === 'password') { hotspot.password = wish.password; }
  call('POST', '/api/v1/setup/commit', {
    answer: 'setup-result.json', timeout: 30000,
    body: { schema: 'liferaft.setup-request/1', passphrase: wish.passphrase, hotspot: hotspot, region: wish.region, power_mode: wish.power_mode, client_time: Math.floor(Date.now() / 1000) }
  }).then(function (result) { done = result; wish.passphrase = ''; wish.repeat = ''; finished(); }, function (problem) {
    button.disabled = false;
    if (problem.field && STEP_OF[problem.field] !== undefined) {
      step = STEP_OF[problem.field];
      show();
      fieldProblem(byId('setup-form'), problem.field, t('error.bad_value'));
      return;
    }
    say(byId('setup-problem'), explain(problem) + ' ' + t('setup.unsure'), 'bad');
  });
}

/* Shown once. The Mini keeps only a check value of the recovery code. */
function finished() {
  byId('steps').hidden = true;
  var proof = field({ id: 'wiz-proof', label: t('setup.proof'), hint: t('setup.proof.hint'), attrs: { maxlength: '4', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' } });
  var after = el('div', { id: 'setup-after', hidden: true }, [
    el('h2', { text: t('setup.guests') }), guestCard(done.guest_network),
    el('p', { 'class': 'row' }, [
      el('button', { type: 'button', 'class': 'btn quiet', text: t('card.print'), on: { click: printGuestCard } }),
      el('a', { 'class': 'btn', href: CONFIG.pages.admin, id: 'setup-open-owner', text: t('setup.to_owner') }),
      el('button', { type: 'button', 'class': 'btn quiet', id: 'setup-start', text: t('guest_mode.start'), on: { click: startGuests } })
    ]),
    el('p', { 'class': 'message', id: 'setup-start-message', hidden: true })
  ]);
  proof.querySelector('input').addEventListener('input', function (event) {
    if (event.target.value.trim().toUpperCase() === done.recovery_code.slice(-4)) { after.hidden = false; event.target.setAttribute('aria-invalid', 'false'); }
  });
  add(clear(byId('wizard')), [
    el('h1', { id: 'step-title', tabindex: '-1', text: t('setup.done') }),
    el('section', { 'class': 'callout caution' }, [
      el('strong', { text: t('recovery.title') }), el('p', { text: t('recovery.text') }), secretValue(done.recovery_code, 'recovery-code'), el('p', { text: t('recovery.lost') })
    ]),
    el('section', { 'class': 'callout' }, [
      el('strong', { text: t('owner_network.title') }), el('p', { text: t('owner_network.text') }),
      el('dl', { 'class': 'facts' }, [el('dt', { text: 'Wi-Fi' }), el('dd', { text: done.owner_network.ssid }), el('dt', { text: t('card.password') }), el('dd', {}, secretValue(done.owner_network.password, 'owner-key'))]),
      privateOwnerCode(done.owner_network)
    ]),
    proof, after
  ]);
  focusTitle();
}

function startGuests() {
  var place = byId('setup-start-message');
  call('POST', '/api/v1/admin/guest-mode', { answer: 'accepted.json', headers: { 'X-Life-Raft-Token': done.token } }).then(function () {
    say(place, t('guest_mode.started'), 'good');
  }, function (problem) { say(place, explain(problem), 'bad'); });
}

document.addEventListener('DOMContentLoaded', function () {
  loadPreferences();
  translatePage();
  setUpDisplayControls();
  byId('skip').addEventListener('click', function (event) { event.preventDefault(); byId('main').focus(); });
  languageListeners.push(function () { if (refreshSetupMessage) { refreshSetupMessage(); return; } if (done || !device) { return; } READ[STEPS[step]](true); show(); });
  begin();
});

