/* The tabs of the administration page. */

function facts(rows) {
  var list = el('dl', { 'class': 'facts' });
  rows.forEach(function (row) { if (row) { add(list, [el('dt', { text: row[0] }), el('dd', { text: row[1], id: row[2] })]); } });
  return list;
}
function card(title, parts, id) { return el('section', { 'class': 'card', id: id }, [title ? el('h2', { text: title }) : null].concat(parts)); }
function undo() { return el('button', { type: 'button', 'class': 'btn quiet', 'data-undo': true, text: t('undo'), on: { click: function () { showTab(owner.tab, true); } } }); }
function savedText() { return t('saved'); }

function reading(one, unit) {
  if (one.value === null || one.quality === 'UNAVAILABLE') { return t('quality.UNAVAILABLE'); }
  return formatNumber(one.value, 2) + ' ' + unit + ' (' + t('quality.' + one.quality) + ')';
}
function clockText(time) { return time.unix === null ? t('time.unknown') : formatTime(time.unix) + (time.quality === 'estimated' ? ' (' + t('quality.ESTIMATED') + ')' : ''); }

function overviewCardStatus(state) {
  var support = state.device.capabilities && state.device.capabilities.card;
  var storage = state.status.storage.state;
  if (support === 'no') { return t('storage.unsupported'); }
  if (checkProblem) { return t('reason.unknown'); }
  if (support === 'unverified') {
    return t('storage.unverified') + (storage === 'none' ? '' : ' · ' + t('storage.' + storage));
  }
  return t('storage.' + storage);
}

function overviewPackages(state) {
  if (state.device.capabilities && state.device.capabilities.card === 'no') { return t('content.builtin'); }
  if (checkProblem) { return t('reason.unknown'); }
  var storage = state.status.storage.state;
  if (storage === 'none') { return t('content.unavailable'); }
  if (storage !== 'ok') { return t('reason.unknown'); }
  var packages = state.content.packages;
  if (!packages.length) { return t(state.content.unreadable ? 'reason.unknown' : 'content.empty'); }
  var published = packages.filter(function (one) { return one.state === 'public'; }).length;
  return formatNumber(published) + ' / ' + (state.content.unreadable ? t('reason.unknown') : formatNumber(packages.length));
}

/* Refresh only the two readings. A guest-mode confirmation may be open. */
function updateOverviewContent() {
  var card = byId('overview-card'), packages = byId('overview-packages');
  if (card) { card.textContent = overviewCardStatus(owner.state); }
  if (packages) { packages.textContent = overviewPackages(owner.state); }
}

/* Runs a request that has no form, and shows its result in place. */
function press(place, work, good) {
  say(place, t('working'), 'busy');
  return work.then(function (data) { if (good) { say(place, good, 'good'); } return data; }, function (problem) { say(place, explain(problem), 'bad'); throw problem; });
}
function quietly() { return; }

var PANELS = {
  overview: function () {
    var state = owner.state;
    var place = el('p', { 'class': 'message', hidden: true });
    var ask = el('div', {});
    function end(path, title, parts) { return function () { press(place, send('POST', path, undefined, 'accepted.json')).then(function (result) { goodbye(result, title, parts()); }, quietly); }; }
    var waiting = [state.board.waiting ? t2('messages.waiting', state.board.waiting) : null, state.board.reported ? t2('messages.reported', state.board.reported) : null].filter(Boolean);
    return [
      state.safety.help ? el('p', { 'class': 'callout warning' }, el('a', { href: '#messages', text: t2('safety.need_help', state.safety.help) })) : null,
      waiting.length ? el('p', { 'class': 'callout caution' }, el('a', { href: '#messages', text: waiting.join(' · ') })) : null,
      card(null, [facts([
        [t('fact.mini'), state.device.label], [t('fact.version'), state.device.firmware], [t('hotspot.name'), state.hotspot.ssid + ' (' + t('access.' + state.hotspot.access) + ')'],
        [t('power.mode'), t('mode.' + state.power.mode)], [t('fact.battery'), reading(state.status.power.battery_percent, '%')], [t('fact.card'), overviewCardStatus(state), 'overview-card'],
        [t('fact.time'), clockText(state.status.time)], [t('region.number'), state.region.emergency_number || t('region.unset')],
        [t('tab.notices'), formatNumber(state.announcements.length)], [t('fact.packages'), overviewPackages(state), 'overview-packages']
      ])]),
      card(t('guest_mode.title'), [
        el('p', { text: t('guest_mode.text', { time: formatMinutes(Math.max(1, Math.round(state.owner_network.closes_in_seconds / 60))) }) }),
        el('p', { 'class': 'row' }, [
          el('button', { type: 'button', 'class': 'btn', id: 'start-guests', text: t('guest_mode.start'), on: { click: function () { askFirst(ask, t('guest_mode.ask'), t('guest_mode.start'), end('guest-mode', t('guest_mode.title'), function () { return [el('p', { text: t('guest_mode.started') })]; })); } } }),
          el('button', { type: 'button', 'class': 'btn quiet', id: 'restart', text: t('restart'), on: { click: function () { askFirst(ask, t('restart.ask'), t('restart'), end('restart', t('restart'), function () { return []; })); } } }),
          el('a', { 'class': 'btn quiet', href: CONFIG.pages.guest, text: t('guest_page') })
        ]), ask, place
      ]),
      cardForGuests()
    ];
  },

  hotspot: function () {
    var state = owner.state;
    var password = field({ id: 'hotspot-password', name: 'password', label: t('hotspot.password.new'), hint: t('hotspot.password.keep'), attrs: { autocomplete: 'off', maxlength: '63' } });
    var access = choiceCards('access', t('hotspot.access'), [['password', t('access.password'), t('access.password.about')], ['open', t('access.open'), t('access.open.about')]], state.hotspot.access);
    function toggle() { password.hidden = chosen(access, 'access') === 'open'; }
    access.addEventListener('change', toggle);
    toggle();
    var power = state.power;
    return [
      card(t('hotspot.title'), [sendForm('hotspot-form', [
        field({ id: 'hotspot-ssid', name: 'ssid', label: t('hotspot.name'), value: state.hotspot.ssid, hint: t('hotspot.name.hint'), attrs: { autocomplete: 'off', maxlength: '32' } }), access, password,
        el('div', { 'class': 'fields' }, [
          field({ id: 'hotspot-session', name: 'session_minutes', label: t('hotspot.session'), value: state.hotspot.session_minutes, choices: sessionChoices(state.hotspot.session_minutes) }),
          field({ id: 'hotspot-guests', name: 'max_guests', label: t('hotspot.guests'), value: state.hotspot.max_guests, choices: guestChoices() }),
          field({ id: 'hotspot-channel', name: 'channel', label: t('hotspot.channel'), value: state.hotspot.channel, choices: [['1', '1'], ['6', '6'], ['11', '11']] })
        ])
      ], t('save'), function (form) {
        var wish = { ssid: byId('hotspot-ssid').value.trim(), access: chosen(form, 'access'), session_minutes: Number(byId('hotspot-session').value), max_guests: Number(byId('hotspot-guests').value), channel: Number(byId('hotspot-channel').value) };
        var problem = wifiNameProblem(wish.ssid);
        if (problem) { return fieldProblem(form, 'ssid', problem) || null; }
        var typed = byId('hotspot-password').value;
        if (wish.access === 'password' && typed) {
          problem = wifiPasswordProblem(typed);
          if (problem) { return fieldProblem(form, 'password', problem) || null; }
          wish.password = typed;
        }
        return send('PUT', 'hotspot', wish).then(function () { byId('hotspot-password').value = ''; return t('saved.hotspot'); });
      }, undo())]),
      card(t('region.title'), [el('p', { text: t('setup.place.text') }), sendForm('region-form', [regionFields(state.region, 'admin')], t('save'), function (form) {
        var region = readRegion(form, 'admin');
        return region ? send('PUT', 'region', region).then(savedText) : null;
      }, undo())]),
      card(t('power.title'), [sendForm('power-form', [
        choiceCards('power', t('power.mode'), ['EMERGENCY', 'BALANCED', 'CONSERVATION', 'SCHEDULED', 'TRAVEL', 'STANDBY', 'STORAGE', 'DOCKED', 'CRITICAL'].map(function (mode) { return [mode, t('mode.' + mode), t('mode.' + mode + '.about')]; }), power.mode),
        el('div', { 'class': 'fields' }, [
          field({ id: 'power-on', name: 'conservation_on_minutes', label: t('power.on'), type: 'number', value: power.conservation_on_minutes, attrs: { min: '5', max: '720', inputmode: 'numeric' } }),
          field({ id: 'power-period', name: 'conservation_period_minutes', label: t('power.period'), type: 'number', value: power.conservation_period_minutes, attrs: { min: '10', max: '1440', inputmode: 'numeric' } }),
          field({ id: 'power-from', name: 'schedule_start_minute', label: t('power.from'), type: 'time', value: clockOfMinute(power.schedule_start_minute) }),
          field({ id: 'power-to', name: 'schedule_minutes', label: t('power.to'), hint: t('power.to.hint'), type: 'time', value: clockOfMinute(power.schedule_start_minute + power.schedule_minutes) }),
          field({ id: 'power-maintenance', name: 'maintenance_start_minute', label: t('power.maintenance'), hint: t('power.maintenance.hint'), type: 'time', value: power.maintenance_start_minute === undefined ? '' : clockOfMinute(power.maintenance_start_minute) })
        ]),
        el('p', { 'class': 'hint', text: t('power.sleep') }), el('p', { 'class': 'hint', text: t('power.clock') })
      ], t('save'), function (form) {
        var on = Number(byId('power-on').value);
        var period = Number(byId('power-period').value);
        if (!(on >= 5 && on <= 720 && on % 1 === 0)) { return fieldProblem(form, 'conservation_on_minutes', t('check.power_on')) || null; }
        if (!(period > on && period >= 10 && period <= 1440 && period % 1 === 0)) { return fieldProblem(form, 'conservation_period_minutes', t('check.power_period')) || null; }
        var from = minuteOfClock(byId('power-from').value);
        var to = minuteOfClock(byId('power-to').value);
        var length = from === null || to === null ? null : (to - from + 1440) % 1440 || 1440;
        if (from === null) { return fieldProblem(form, 'schedule_start_minute', t('check.time')) || null; }
        if (length === null || length < 5) { return fieldProblem(form, 'schedule_minutes', t(length === null ? 'check.time' : 'check.schedule_length')) || null; }
        var wish = { mode: chosen(form, 'power'), conservation_on_minutes: on, conservation_period_minutes: period, standby_checkin_minutes: power.standby_checkin_minutes, storage_checkin_hours: power.storage_checkin_hours, schedule_start_minute: from, schedule_minutes: length };
        var open = byId('power-maintenance').value;
        if (open) { wish.maintenance_start_minute = minuteOfClock(open); if (wish.maintenance_start_minute === null) { return fieldProblem(form, 'maintenance_start_minute', t('check.time')) || null; } }
        return send('PUT', 'power', wish).then(savedText);
      }, undo())])
    ];
  },

  notices: function () { return [el('div', { id: 'notice-editor' }, noticeForm(null)), el('div', { id: 'notice-list' }, noticeList())]; },

  update: function () {
    var state = owner.state;
    var bar = el('progress', { max: '100', value: 0, hidden: true, 'aria-label': t('update.progress') });
    var reportedUpdate = { none: 'update.reported.none', receiving: 'update.reported.receiving', ready: 'update.reported.ready', trial: 'update.reported.trial' };
    var parts = [card(t('update.now'), [facts([[t('fact.version'), state.device.firmware], [t('fact.board'), state.device.board]]), el('p', { id: 'update-reported-state', role: 'status', text: t(reportedUpdate[state.update.state]) }), el('p', { text: t('update.text') })])];
    parts.push(card(t('update.file'), [sendForm('update-form', [
      el('div', { 'class': 'field' }, [el('label', { 'for': 'update-file', text: t('update.choose') }), el('input', { id: 'update-file', 'data-field': 'file', type: 'file', accept: '.bin' }), el('small', { 'class': 'problem', id: 'update-file-problem', hidden: true })]), bar
    ], t('update.send'), function (form) {
      var file = byId('update-file').files[0];
      if (!file) { return fieldProblem(form, 'file', t('check.file')) || null; }
      bar.hidden = false;
      return sendFirmware(file, function (percent) { bar.value = percent; }).then(function () { showTab('update', true); }, function (problem) { bar.hidden = true; throw problem; });
    })]));
    if (state.update.state === 'ready') {
      parts.push(card(state.update.version === null ? t('update.ready.unknown') : t('update.ready', { version: state.update.version }), [el('p', { text: t('update.ready.text') }), sendForm('activate-form', [passphraseField('activate-pass')], t('update.start'), function () {
        return send('POST', 'firmware/activate', { version: state.update.version, passphrase: byId('activate-pass').value }, 'accepted.json').then(function (result) { goodbye(result, t('update.start'), [el('p', { text: t('update.started') })]); });
      })], 'update-ready'));
    }
    return parts;
  },

  security: function () {
    var state = owner.state;
    var codePlace = el('div', { id: 'code-place' });
    var ask = el('div', {});
    return [
      card(t('passphrase.change'), [sendForm('passphrase-form', [
        passphraseField('old-pass'),
        field({ id: 'new-pass', name: 'new_passphrase', label: t('passphrase.new'), type: 'password', hint: t('passphrase.hint'), attrs: { autocomplete: 'new-password', maxlength: '128' } }),
        field({ id: 'new-pass2', label: t('passphrase.repeat'), type: 'password', attrs: { autocomplete: 'new-password', maxlength: '128' } })
      ], t('save'), function (form) {
        var wish = byId('new-pass').value;
        var problem = passphraseProblem(wish);
        if (problem) { return fieldProblem(form, 'new_passphrase', problem) || null; }
        if (wish !== byId('new-pass2').value) { return fieldProblem(form, 'new-pass2', t('check.repeat')) || null; }
        return send('PUT', 'passphrase', { passphrase: byId('old-pass').value, new_passphrase: wish }).then(function () { form.reset(); return t('passphrase.changed'); });
      })]),
      card(t('ownerwifi.new'), [el('p', { text: t('ownerwifi.new.text') }), sendForm('owner-wifi-form', [passphraseField('owner-wifi-pass')], t('ownerwifi.new'), function (form) {
        return send('POST', 'owner-wifi', { passphrase: byId('owner-wifi-pass').value }, 'accepted.json').then(function (result) {
          form.reset();
          goodbye(result, t('ownerwifi.done'), [el('p', { text: t('ownerwifi.next') }), facts([['Wi-Fi', result.next_owner_network.ssid]]), secretValue(result.next_owner_network.password, 'new-owner-key'), el('p', { 'class': 'hint', text: t('ownerwifi.lost') })]);
          return '';
        });
      })]),
      card(t('recovery.new'), [el('p', { text: t('recovery.new.text') }), sendForm('code-form', [passphraseField('code-pass')], t('recovery.new'), function (form) {
        return send('POST', 'recovery-code', { passphrase: byId('code-pass').value }, 'recovery-code.json').then(function (result) { form.reset(); add(clear(codePlace), [el('p', { text: t('recovery.text') }), secretValue(result.recovery_code, 'new-recovery-code')]); return t('recovery.old_ended'); });
      }), codePlace]),
      card(t('backup.title'), [el('p', { text: t('backup.text') }), sendForm('backup-form', [passphraseField('backup-pass')], t('backup.save'), function (form, place) {
        return send('POST', 'backup', { passphrase: byId('backup-pass').value }, 'settings-backup.json').then(function (backup) {
          form.reset();
          try { saveFile('life-raft-mini-settings.json', JSON.stringify(backup)); }
          catch (e) { if (form.isConnected) { say(place, t('backup.download_failed'), 'bad'); } return; }
          return t('backup.saved');
        });
      })]),
      card(t('restore.title'), [el('p', { text: t('restore.text') }), sendForm('restore-form', [
        el('div', { 'class': 'field' }, [el('label', { 'for': 'restore-file', text: t('restore.choose') }), el('input', { id: 'restore-file', 'data-field': 'backup', type: 'file', accept: '.json' }), el('small', { 'class': 'problem', id: 'restore-file-problem', hidden: true })]),
        field({ id: 'restore-pass', name: 'passphrase', label: t('restore.passphrase'), type: 'password', attrs: { autocomplete: 'off', maxlength: '128' } })
      ], t('restore.button'), function (form, place) {
        var file = byId('restore-file').files[0];
        if (!file || file.size > 65000) { return fieldProblem(form, 'backup', t('check.backup')) || null; }
        return file.text().then(function (text) {
          var backup = null;
          try { backup = JSON.parse(text); } catch (e) { backup = null; }
          if (!checker.isValid('settings-backup.json', backup)) { fieldProblem(form, 'backup', t('check.backup')); throw new Problem('refused', 400, { error: 'bad_value' }); }
          return send('POST', 'restore', { passphrase: byId('restore-pass').value, backup: backup }).then(function () {
            form.reset(); return t('restore.done');
          }, function (problem) {
            /* A restore may have written some settings before storage failed,
               or completed without a readable response. Do not imply rollback. */
            if (problem instanceof Problem && problem.kind === 'refused' && problem.code !== 'not_stored' && problem.code !== 'internal') { throw problem; }
            if (form.isConnected) { say(place, t('restore.unconfirmed'), 'bad'); }
          });
        });
      })]),
      card(t('setupfile.title'), [el('p', { text: t('setupfile.text') }), el('button', { type: 'button', 'class': 'btn quiet', id: 'save-setup-file', text: t('setupfile.save'), on: { click: function () {
        saveFile('liferaft-mini.yaml', LRSetupConfig.fromState(state), 'text/yaml');
      } } })]),
      el('section', { 'class': 'card danger-card' }, [el('h2', { text: t('reset.title') }), el('p', { text: t('reset.text') }), sendForm('reset-form', [
        field({ id: 'reset-word', name: 'confirm', label: t('reset.word'), attrs: { autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: '10' } }), passphraseField('reset-pass')
      ], t('reset.button'), function (form) {
        if (byId('reset-word').value !== 'ERASE') { return fieldProblem(form, 'confirm', t('check.erase')) || null; }
        var typed = byId('reset-pass').value;
        askFirst(ask, t('reset.ask'), t('reset.button'), function () {
          send('POST', 'reset', { confirm: 'ERASE', passphrase: typed }, 'accepted.json').then(function (result) {
            goodbye(result, t('reset.done'), [el('p', { text: t('reset.next') }), facts([['Wi-Fi', result.next_owner_network.ssid]]), secretValue(result.next_owner_network.password, 'next-owner-key')]);
          }, function (problem) { add(clear(ask), el('p', { 'class': 'message bad', role: 'alert', text: explain(problem) })); });
        });
        return null;
      }), ask])
    ];
  },

  diagnostics: function () {
    var state = owner.state;
    var status = state.status;
    var place = el('p', { 'class': 'message', hidden: true });
    var results = el('div', { id: 'selftest-results' });
    var log = el('div', { id: 'log' });
    function bytes(value) { return value === null ? t('quality.UNAVAILABLE') : formatBytes(value); }
    return [
      card(t('diag.state'), [facts([
        [t('diag.running'), formatMinutes(Math.max(1, Math.floor(status.uptime_seconds / 60)))], [t('diag.reason'), t('reason.' + status.start_reason)], [t('fact.time'), clockText(status.time)],
        [t('fact.battery'), reading(status.power.battery_percent, '%')], [t('diag.volts'), reading(status.power.battery_volts, 'V')], [t('diag.memory'), bytes(status.memory.free_bytes)], [t('diag.lowest'), bytes(status.memory.lowest_free_bytes)],
        [t('diag.card_free'), bytes(status.storage.free_bytes)], [t('fact.board'), state.device.board]
      ])]),
      card(t('diag.parts'), [facts(Object.keys(state.device.capabilities).map(function (name) { return [t('part.' + name), t('can.' + state.device.capabilities[name])]; }))]),
      card(t('diag.test'), [el('p', { text: t('diag.test.text') }), results, place, el('p', { 'class': 'row' }, [
        el('button', { type: 'button', 'class': 'btn', id: 'run-selftest', text: t('diag.run'), on: { click: function (event) {
          var run = event.currentTarget;
          if (run.disabled) { return; }
          run.disabled = true;
          clear(results);
          press(place, send('POST', 'selftest', undefined, 'selftest.json')).then(function (test) {
            say(place, t(test.passed ? 'diag.passed' : 'diag.failed'), test.passed ? 'good' : 'bad');
            add(clear(results), facts(test.checks.map(function (one) { return [t('check_name.' + one.id), t('result.' + one.result) + (one.detail ? ' (' + one.detail + ')' : '')]; })));
          }, function () { clear(results); }).finally(function () { run.disabled = false; });
        } } }),
        el('button', { type: 'button', 'class': 'btn quiet', id: 'save-report', text: t('diag.report'), on: { click: function () {
          press(place, send('GET', 'report', undefined, 'diagnostic-report.json').then(function (report) {
            saveFile('life-raft-mini-report.json', JSON.stringify(report, null, 2));
          }), t('diag.report.saved')).catch(quietly);
        } } }),
        el('button', { type: 'button', 'class': 'btn quiet', id: 'show-log', text: t('diag.log'), on: { click: function (event) {
          var button = event.currentTarget;
          if (button.disabled) { return; }
          button.disabled = true;
          clear(log);
          press(place, send('GET', 'log', undefined, 'event-log.json')).then(function (data) {
            say(place, data.entries.length ? '' : t('log.empty'));
            if (data.entries.length) { add(log, logTable(data.entries)); }
          }, quietly).finally(function () { button.disabled = false; });
        } } })
      ]), el('p', { 'class': 'hint', text: t('diag.report.text') }), log])
    ];
  }
};

function passphraseField(id) { return field({ id: id, name: 'passphrase', label: t('passphrase.current'), type: 'password', attrs: { autocomplete: 'current-password', maxlength: '128' } }); }

function logTable(entries) {
  return el('div', { 'class': 'table-box', tabindex: '0', role: 'region', 'aria-label': t('diag.log') }, el('table', {}, [
    el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: t('fact.time') }), el('th', { scope: 'col', text: t('log.event') })])),
    el('tbody', {}, entries.map(function (one) { return el('tr', {}, [el('td', { text: one.time === null ? t('time.unknown') : formatTime(one.time) }), el('td', { text: t('event.' + one.event) })]); }))
  ]));
}

/* The guest password is fetched only when somebody asks for the card. */
function cardForGuests() {
  var shown = el('div', { id: 'guest-card-place' });
  var place = el('p', { 'class': 'message', hidden: true });
  return card(t('card.title'), [el('p', { text: t('card.about') }), shown, place, el('button', { type: 'button', 'class': 'btn quiet', id: 'show-card', text: t('card.show'), on: { click: function () {
    press(place, send('GET', 'guest-access', undefined, 'guest-access.json')).then(function (access) {
      say(place, '');
      add(clear(shown), [guestCard(access), el('button', { type: 'button', 'class': 'btn', id: 'print-card', text: t('card.print'), on: { click: printGuestCard } })]);
    }, quietly);
  } } })]);
}

/* ---- Notices ---- */
var DURATIONS = [['0', 'notice.forever'], ['3600', null], ['21600', null], ['86400', null], ['259200', null], ['604800', null]];
var STARTS = [3600, 21600, 86400, 259200, 604800];
var NOTICE_CATEGORIES = ['general', 'information', 'supplies', 'looking_for', 'help', 'safety', 'community'];

/* A notice write can partially reach storage, even when it is not confirmed. */
function noticeFailure(problem, place) {
  if (problem instanceof Problem && problem.kind === 'refused' && problem.code !== 'not_stored' && problem.code !== 'internal') { return false; }
  if (place.isConnected) { say(place, t('notice.unconfirmed'), 'bad'); }
  return true;
}

function noticeForm(notice) {
  var expiry = DURATIONS.map(function (one) { return [one[0], one[1] ? t(one[1]) : formatMinutes(Number(one[0]) / 60)]; });
  if (notice && notice.expires) { expiry.unshift(['keep', t('notice.until', { time: formatTime(notice.expires) })]); }
  var later = Boolean(notice && notice.starts && notice.starts > (owner.state.status.time.unix || phoneTime()));
  var starts = [['0', t('notice.starts.now')]].concat(STARTS.map(function (seconds) { return [String(seconds), t('notice.starts.in', { time: formatMinutes(seconds / 60) })]; }));
  if (later) { starts.unshift(['keep', t('notice.starts.keep', { time: formatTime(notice.starts) })]); }
  var categories = [['', t('notice.category.none')]].concat(NOTICE_CATEGORIES.map(function (one) { return [one, t('board.category.' + one)]; }));
  var given = notice || { level: 'info', title: {}, message: {}, source: {} };
  var source = given.source || {};
  var preview = el('div', { id: 'notice-preview', hidden: true });
  function read(name) {
    var out = {};
    var en = byId('notice-' + name + '-en').value.trim();
    var es = byId('notice-' + name + '-es').value.trim();
    if (en) { out.en = en; }
    if (es) { out.es = es; }
    return out;
  }
  /* What would be sent, or null after marking the field that is missing. */
  function compose(form) {
    var body = { level: chosen(form, 'level'), title: read('title'), message: read('message') };
    if (!body.title.en) { return fieldProblem(form, 'title', t('check.empty')) || null; }
    if (!body.message.en) { return fieldProblem(form, 'message', t('check.empty')) || null; }
    var from = read('source');
    if (from.en) { body.source = from; } else if (from.es) { return fieldProblem(form, 'source', t('check.empty')) || null; }
    if (byId('notice-category').value) { body.category = byId('notice-category').value; }
    if (byId('notice-pinned').checked) { body.pinned = true; }
    var miniTime = owner.state.status.time.unix;
    var now = Math.max(miniTime || 0, phoneTime());
    var start = byId('notice-starts').value;
    var begins = start === 'keep' ? notice.starts : start === '0' ? null : now + Number(start);
    if (begins) { body.starts = begins; }
    var duration = byId('notice-expires').value;
    body.expires = duration === 'keep' ? notice.expires : duration === '0' ? null : (begins || now) + Number(duration);
    return body;
  }
  function showPreview(event) {
    var form = event.currentTarget.form;
    clearProblems(form);
    var body = compose(form);
    preview.hidden = !body;
    if (!body) { return; }
    var shown = { id: 'preview', level: body.level, title: body.title, message: body.message, source: body.source, category: body.category, posted: body.starts || Math.max(owner.state.status.time.unix || 0, phoneTime()), expires: body.expires };
    add(clear(preview), [el('h3', { text: t('notice.preview.title') }), noticeCard(shown, false)]);
  }
  return card(t(notice ? 'notice.edit' : 'notice.new'), [sendForm('notice-form', [
    choiceCards('level', t('notice.level'), [['info', t('level.info'), t('level.info.about')], ['important', t('level.important'), t('level.important.about')], ['urgent', t('level.urgent'), t('level.urgent.about')]], given.level),
    field({ id: 'notice-title-en', name: 'title', label: t('notice.title.en'), value: given.title.en, hint: t('notice.english'), attrs: { maxlength: '80' } }),
    field({ id: 'notice-title-es', label: t('notice.title.es'), value: given.title.es, attrs: { maxlength: '80', lang: 'es' } }),
    field({ id: 'notice-message-en', name: 'message', label: t('notice.message.en'), type: 'textarea', value: given.message.en, attrs: { maxlength: '500' } }),
    field({ id: 'notice-message-es', label: t('notice.message.es'), type: 'textarea', value: given.message.es, attrs: { maxlength: '500', lang: 'es' } }),
    el('div', { 'class': 'fields' }, [
      field({ id: 'notice-source-en', name: 'source', label: t('notice.source.en'), value: source.en, attrs: { maxlength: '80' } }), field({ id: 'notice-source-es', label: t('notice.source.es'), value: source.es, attrs: { maxlength: '80', lang: 'es' } }),
      field({ id: 'notice-category', name: 'category', label: t('notice.category'), value: given.category || '', choices: categories }),
      field({ id: 'notice-starts', name: 'starts', label: t('notice.starts'), value: later ? 'keep' : '0', choices: starts, hint: owner.state.status.time.quality === 'unknown' ? t('notice.unknown_time') : null }),
      field({ id: 'notice-expires', name: 'expires', label: t('notice.expires'), value: notice && notice.expires ? 'keep' : '0', choices: expiry })
    ]),
    el('label', { 'class': 'check' }, [el('input', { type: 'checkbox', id: 'notice-pinned', checked: given.pinned === true }), el('span', { text: t('notice.pinned') })]),
    preview
  ], t(notice ? 'save' : 'notice.publish'), function (form, place) {
    var body = compose(form);
    if (!body) { return null; }
    return send(notice ? 'PUT' : 'POST', 'announcements' + (notice ? '/' + notice.id : ''), body).then(function () { showTab('notices', true); say(byId('notice-message'), t(notice ? 'saved' : 'notice.published'), 'good'); }, function (problem) {
      if (!noticeFailure(problem, place)) { throw problem; }
    });
  }, [el('button', { type: 'button', 'class': 'btn quiet', id: 'notice-show-preview', text: t('notice.preview'), on: { click: showPreview } }),
    notice ? el('button', { type: 'button', 'class': 'btn quiet', text: t('cancel'), on: { click: function () { showTab('notices', true); } } }) : null])]);
}

function noticeList() {
  var place = el('p', { 'class': 'message', id: 'notice-message', hidden: true });
  var now = owner.state.status.time.unix || phoneTime();
  return [place].concat(owner.state.announcements.length ? orderNotices(owner.state.announcements).map(function (notice) {
    var ask = el('div', {});
    var over = notice.expires !== null && notice.expires <= now;
    var tags = [t('level.' + notice.level), notice.category ? t('board.category.' + notice.category) : null, notice.pinned ? t('notice.pinned') : null, over ? t('notice.over') : null];
    return el('article', { 'class': 'card', 'data-notice': notice.id }, [
      el('p', { 'class': 'tag' + (notice.level === 'urgent' ? ' urgent' : ''), text: tags.filter(Boolean).join(' · ') }), el('h2', { text: pick(notice.title) }), el('p', { 'class': 'notice-text', text: pick(notice.message) }),
      notice.starts && notice.starts > now ? el('p', { 'class': 'hint', text: t('notice.scheduled', { time: formatTime(notice.starts) }) }) : null,
      el('p', { 'class': 'hint', text: notice.expires ? t('notice.until', { time: formatTime(notice.expires) }) : t('notice.forever') }),
      el('p', { 'class': 'row' }, [
        el('button', { type: 'button', 'class': 'btn quiet', 'data-edit': notice.id, text: t('notice.edit'), on: { click: function () { add(clear(byId('notice-editor')), noticeForm(notice)); byId('notice-title-en').focus(); } } }),
        el('button', { type: 'button', 'class': 'btn quiet', 'data-remove': notice.id, text: t('notice.remove'), on: { click: function () { askFirst(ask, t('notice.remove.ask'), t('notice.remove'), function () {
          say(place, t('working'), 'busy');
          send('DELETE', 'announcements/' + notice.id).then(function () { showTab('notices', true); say(byId('notice-message'), t('notice.removed'), 'good'); }, function (problem) {
            if (!noticeFailure(problem, place) && place.isConnected) { say(place, explain(problem), 'bad'); }
          });
        }); } } })
      ]), ask
    ]);
  }) : [el('p', { 'class': 'card', text: t('notice.none') })]);
}

/* ---- Packages ---- */

/* A real progress bar needs the older request object: it reports what was really sent. */
function sendFirmware(file, progress) {
  return new Promise(function (resolve, reject) {
    var request = new XMLHttpRequest();
    request.open('POST', '/api/v1/admin/firmware');
    request.setRequestHeader('Content-Type', 'application/octet-stream');
    request.setRequestHeader('X-Life-Raft', '1');
    request.setRequestHeader('X-Life-Raft-Token', owner.token);
    request.timeout = 300000;
    request.upload.onprogress = function (event) { if (event.lengthComputable) { progress(Math.round(event.loaded * 100 / event.total)); } };
    request.onerror = function () { reject(new Problem('offline')); };
    request.ontimeout = function () { reject(new Problem('timeout')); };
    request.onload = function () {
      try { owner.state = readAnswer(request.status, request.responseText, 'admin-state.json'); resolve(); } catch (problem) { if (problem.code === 'not_signed_in') { signedOut(t('session.ended')); } reject(problem); }
    };
    request.send(file);
  });
}
