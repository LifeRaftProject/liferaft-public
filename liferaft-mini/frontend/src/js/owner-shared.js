/* Parts that the setup page and the administration page share. */

/* One labeled field. name is the name the Mini uses when it refuses a value.
   options: id, name, label, type, value, hint, choices, checked, and plain attributes in attrs */
function field(options) {
  var attrs = { id: options.id, 'data-field': options.name || options.id, 'aria-describedby': (options.hint ? options.id + '-hint ' : '') + options.id + '-problem' };
  Object.keys(options.attrs || {}).forEach(function (key) { attrs[key] = options.attrs[key]; });
  var input;
  if (options.choices) {
    input = el('select', attrs, options.choices.map(function (choice) { return el('option', { value: choice[0], text: choice[1] }); }));
    input.value = String(options.value);
  } else {
    attrs.type = options.type || 'text';
    if (options.type === 'textarea') { delete attrs.type; }
    attrs.value = options.value === undefined || options.value === null ? '' : options.value;
    input = el(options.type === 'textarea' ? 'textarea' : 'input', attrs);
  }
  var secret = options.type === 'password';
  return el('div', { 'class': 'field' }, [
    el('label', { 'for': options.id, text: options.label }),
    secret ? el('div', { 'class': 'secret-box' }, [input, showButton(input)]) : input,
    options.hint ? el('small', { 'class': 'hint', id: options.id + '-hint', text: options.hint }) : null,
    el('small', { 'class': 'problem', id: options.id + '-problem', hidden: true })
  ]);
}

function showButton(input) {
  return el('button', {
    type: 'button', 'class': 'btn quiet', 'aria-pressed': 'false', text: t('secret.show'), on: {
      click: function (event) {
        var show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        event.currentTarget.textContent = t(show ? 'secret.hide' : 'secret.show');
        event.currentTarget.setAttribute('aria-pressed', show ? 'true' : 'false');
      }
    }
  });
}

/* Two or more choices with an explanation each. */
function choiceCards(name, legend, choices, value) {
  return el('fieldset', { 'class': 'choices', 'data-field': name }, [el('legend', { text: legend })].concat(choices.map(function (choice) {
    return el('label', { 'class': 'choice' }, [
      el('input', { type: 'radio', name: name, value: choice[0], checked: choice[0] === value }),
      el('span', {}, [el('strong', { text: choice[1] }), choice[2] ? el('span', { 'class': 'hint', text: choice[2] }) : null])
    ]);
  })));
}
function chosen(root, name) { var input = root.querySelector('input[name="' + name + '"]:checked'); return input ? input.value : null; }

function clearProblems(root) {
  Array.prototype.forEach.call(root.querySelectorAll('.problem'), function (one) { one.hidden = true; one.textContent = ''; });
  Array.prototype.forEach.call(root.querySelectorAll('[aria-invalid]'), function (one) { one.removeAttribute('aria-invalid'); });
}

/* Marks one field and says why. Returns false so that a check can end with it. */
function fieldProblem(root, name, text) {
  var input = root.querySelector('[data-field="' + name + '"]');
  if (!input) { return false; }
  input.setAttribute('aria-invalid', 'true');
  var note = byId(input.id + '-problem');
  if (note) { note.textContent = text; note.hidden = false; }
  if (input.focus) { input.focus(); }
  return false;
}

/* What the Mini refused, next to the field if it named one. */
function showProblem(root, problem, place) {
  var text = explain(problem);
  if (problem instanceof Problem && problem.field && root.querySelector('[data-field="' + problem.field + '"]')) { fieldProblem(root, problem.field, t('error.bad_value')); }
  say(place, text, 'bad');
}

/* The line under a form: kind is good, bad or busy. */
function say(place, text, kind) {
  if (!place) { return; }
  clear(place);
  place.className = 'message ' + (kind || '');
  place.setAttribute('role', kind === 'bad' ? 'alert' : 'status');
  place.textContent = text || '';
  place.hidden = !text;
}

function byteLength(text) { return unescape(encodeURIComponent(text)).length; }

/* The same rules as the Mini's. The Mini decides, this only answers sooner. */
function passphraseProblem(text) {
  if (text.length < 12) { return t('check.passphrase.short'); }
  if (text.length > 128) { return t('check.passphrase.long'); }
  var letters = {};
  text.split('').forEach(function (letter) { letters[letter] = 1; });
  return Object.keys(letters).length < 5 ? t('check.passphrase.simple') : null;
}
function wifiNameProblem(text) { return !text ? t('check.name.empty') : byteLength(text) > 32 ? t('check.name.long') : null; }
function wifiPasswordProblem(text) { return /^[ -~]{8,63}$/.test(text) ? null : t('check.wifi_password'); }

/* A value to write down. */
function secretValue(text, id) { return el('code', { 'class': 'secret', id: id, tabindex: '0', text: text }); }

/* Every country can be chosen. A number is suggested only where one number reaches the police, an ambulance and the firefighters:
   112 in the European Union (European Commission) and in India (Ministry of Home Affairs). Everywhere else the owner writes it.
   The owner checks the number before saving in any case. */
var ONE_NUMBER = { 911: 'US CA MX PH', 112: 'AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IN IT LT LU LV MT NL PL PT RO SE SI SK', 999: 'GB', '000': 'AU', 111: 'NZ' };
var COUNTRY_CODES = ('AD AE AF AG AI AL AM AO AR AS AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CU CV CW CY CZ ' +
  'DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP ' +
  'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NU NZ ' +
  'OM PA PE PF PG PH PK PL PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ ' +
  'UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW').split(' ');
var COUNTRIES = COUNTRY_CODES.map(function (code) {
  return [code, Object.keys(ONE_NUMBER).filter(function (number) { return ONE_NUMBER[number].split(' ').indexOf(code) !== -1; })[0] || ''];
});

function countryName(code) {
  try { return new Intl.DisplayNames([language], { type: 'region' }).of(code); } catch (e) { return code; }
}
function byCountryName(a, b) { return a[1].localeCompare(b[1], language); }

function regionFields(region, prefix) {
  var listed = COUNTRIES.map(function (one) { return one[0]; });
  var value = region.country && listed.indexOf(region.country) !== -1 ? region.country : region.emergency_number ? 'other' : 'none';
  var fields = el('div', { 'class': 'fields' }, [
    field({ id: prefix + '-country', name: 'country', label: t('region.country'), value: value, choices: [['none', t('region.none')]].concat(COUNTRIES.map(function (one) { return [one[0], countryName(one[0])]; }).sort(byCountryName), [['other', t('region.other')]]) }),
    field({ id: prefix + '-number', name: 'emergency_number', label: t('region.number'), value: region.emergency_number, hint: t('region.number.hint'), attrs: { inputmode: 'numeric', maxlength: '6', autocomplete: 'off' } })
  ]);
  fields.querySelector('select').addEventListener('change', function (event) {
    var found = COUNTRIES.filter(function (one) { return one[0] === event.target.value; })[0];
    fields.querySelector('input').value = found ? found[1] : '';
  });
  return fields;
}

function readRegion(root, prefix) {
  var country = byId(prefix + '-country').value;
  var number = byId(prefix + '-number').value.trim();
  if (country === 'none' && !number) { return { country: null, emergency_number: null }; }
  if (!/^[0-9]{2,6}$/.test(number)) { fieldProblem(root, 'emergency_number', t('check.number')); return null; }
  return { country: /^[A-Z]{2}$/.test(country) ? country : null, emergency_number: number };
}

/* ---- The card for guests: Wi-Fi code, page code, name, password. Made from what the Mini stored. ---- */
function codePicture(text, label) {
  var code = LRQr.encode(text, { level: 'M' });
  var side = code.size + 8;
  var space = 'http://www.w3.org/2000/svg';
  var svg = document.createElementNS(space, 'svg');
  svg.setAttribute('viewBox', '0 0 ' + side + ' ' + side);
  svg.setAttribute('class', 'code');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label);
  svg.setAttribute('shape-rendering', 'crispEdges');
  [['#FFFFFF', 'M0 0h' + side + 'v' + side + 'H0z'], ['#000000', LRQr.path(code, 4)]].forEach(function (part) {
    var path = document.createElementNS(space, 'path');
    path.setAttribute('fill', part[0]);
    path.setAttribute('d', part[1]);
    svg.appendChild(path);
  });
  return svg;
}

function guestCard(access) {
  var open = access.access === 'open';
  return el('div', { 'class': 'guest-card', 'data-testid': 'guest-card' }, [
    el('img', { src: 'assets/mini-print.svg', alt: 'Life Raft Mini', width: '218', height: '44' }),
    el('h3', { text: t('card.heading') }),
    el('div', { 'class': 'codes' }, [
      el('figure', {}, [codePicture(LRQr.wifi({ access: access.access, ssid: access.ssid, password: access.password }), t('card.join')), el('figcaption', { text: '1. ' + t('card.join') })]),
      el('figure', {}, [codePicture('http://{{address}}/', t('card.open')), el('figcaption', { text: '2. ' + t('card.open') })])
    ]),
    el('dl', { 'class': 'facts' }, [
      el('dt', { text: 'Wi-Fi' }), el('dd', { text: access.ssid }),
      el('dt', { text: t('card.password') }), el('dd', { text: open ? t('card.none') : access.password }),
      el('dt', { text: t('card.address') }), el('dd', { text: 'http://liferaft/  http://{{address}}/' })
    ]),
    el('div', { 'class': 'card-instructions' }, [
      el('p', { text: t('card.text') }),
      el('p', { text: t('card.ios') }),
      el('p', { text: t('card.manual') })
    ]),
    el('p', { 'class': 'hint', text: 'Created by Robel' })
  ]);
}

function printGuestCard() { document.body.classList.add('print-card'); window.print(); setTimeout(function () { document.body.classList.remove('print-card'); }, 500); }

/* Asks before something that can't be taken back. No browser window, because small Wi-Fi windows block those. */
function askFirst(place, text, yes, action, onCancel) {
  var launcher = document.activeElement;
  add(clear(place), el('div', { 'class': 'callout caution', role: 'alertdialog', 'aria-label': text }, [
    el('p', { text: text }),
    el('p', { 'class': 'row' }, [
      el('button', { type: 'button', 'class': 'btn danger', 'data-testid': 'confirm-yes', text: yes, on: { click: function () { clear(place); action(); } } }),
      el('button', { type: 'button', 'class': 'btn quiet', 'data-testid': 'confirm-no', text: t('cancel'), on: { click: function () {
        clear(place);
        if (onCancel) { onCancel(); }
        if (launcher && launcher.isConnected) { launcher.focus(); }
      } } })
    ])
  ]));
  place.querySelector('[data-testid="confirm-no"]').focus();
}

/* While the Mini restarts: asks again until it answers, then goes on. */
function waitForMini(seconds, answered, gaveUp) {
  var end = Date.now() + seconds * 1000;
  function ask() {
    call('GET', '/api/v1/public/bootstrap', { answer: 'public-catalog.json', timeout: 4000 }).then(answered, function () {
      if (Date.now() < end) { setTimeout(ask, 3000); } else { gaveUp(); }
    });
  }
  setTimeout(ask, 3000);
}

function sessionChoices(current) {
  var list = [30, 60, 120, 240, 480, 1440, 0];
  if (list.indexOf(current) === -1) { list.unshift(current); }
  return list.map(function (minutes) { return [String(minutes), sessionText(minutes)]; });
}
function sessionText(minutes) { return minutes ? formatMinutes(minutes) : t('hotspot.session.none'); }
function guestChoices() { return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(function (n) { return [String(n), String(n)]; }); }
