/* Shared by the guest, setup and administration pages.
   Builds elements from data. Nothing from the network ever becomes HTML. */

function el(tag, attrs, children) {
  var node = document.createElement(tag);
  var value = null;
  Object.keys(attrs || {}).forEach(function (name) {
    var given = attrs[name];
    if (given === null || given === undefined || given === false) { return; }
    if (name === 'text') { node.textContent = given; }
    else if (name === 'value') { value = given; }
    else if (name === 'on') { Object.keys(given).forEach(function (type) { node.addEventListener(type, given[type]); }); }
    else if (name === 'checked') { node.checked = true; }
    else { node.setAttribute(name, given === true ? '' : String(given)); }
  });
  add(node, children);
  if (value !== null) { node.value = value; }
  return node;
}

function add(node, children) {
  (Array.isArray(children) ? children : [children]).forEach(function (child) {
    if (child === null || child === undefined || child === false) { return; }
    node.appendChild(typeof child === 'object' ? child : document.createTextNode(String(child)));
  });
  return node;
}

function clear(node) {
  while (node.firstChild) { node.removeChild(node.firstChild); }
  return node;
}

function byId(id) { return document.getElementById(id); }

var ICONS = {
  medical: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6V3Z',
  water: 'M12 2.5C9 7.4 5.5 10.8 5.5 15a6.5 6.5 0 0 0 13 0c0-4.2-3.5-7.6-6.5-12.5Z',
  food: 'M4 11h16a7 7 0 0 1-14 0H4Zm2 8h12M9 4v3m3-3v3m3-3v3',
  shelter: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6h-5v6H4a1 1 0 0 1-1-1v-9.5Z',
  power: 'M13 2 4.5 13.5h6.3L9.5 22 19.5 10.5h-6.3L13 2Z',
  map: 'M3 6 9 3l6 3 6-3v15l-6 3-6-3-6 3V6ZM9 3v15M15 6v15',
  radio: 'M7 8h10a2 2 0 0 1 2 2v9.5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2ZM16.5 2v6M9 11h6v4H9zM8.5 18h2M13.5 18h2',
  guide: 'M14 2.5H6a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-11l-6-6ZM14 2.5v6h6M8 13h8M8 17h5.5',
  checklist: 'M9 4H5.5A1.5 1.5 0 0 0 4 5.5v15A1.5 1.5 0 0 0 5.5 22h13a1.5 1.5 0 0 0 1.5-1.5v-15A1.5 1.5 0 0 0 18.5 4H15M9 2.5h6v3.5H9zM8 13.5l2.5 2.5L16 10.5',
  calc: 'M6.5 2.5h11A2.5 2.5 0 0 1 20 5v14a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 19V5a2.5 2.5 0 0 1 2.5-2.5ZM8 6.5h8M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16.5h.01M12 16.5h.01M15.5 16.5h.01',
  book: 'M2 4.5A2.5 2.5 0 0 1 4.5 2H12v18H4.5A2.5 2.5 0 0 0 2 20.5v-16ZM22 4.5A2.5 2.5 0 0 0 19.5 2H12v18h7.5a2.5 2.5 0 0 1 2.5.5v-16Z',
  download: 'M12 3v11M7.5 9.5 12 14l4.5-4.5M4 17.5V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1.5',
  game: 'M6.5 6.5h11a4 4 0 0 1 4 4v3a4 4 0 0 1-4 4h-11a4 4 0 0 1-4-4v-3a4 4 0 0 1 4-4ZM7.5 10v4M5.5 12h4M15 11h.01M17.5 13h.01',
  bookmark: 'M6 3.5h12A1.5 1.5 0 0 1 19.5 5v16L12 16.5 4.5 21V5A1.5 1.5 0 0 1 6 3.5Z',
  notice: 'M4 9.5v5h3l7 4.5V5L7 9.5H4ZM17.5 9a4 4 0 0 1 0 6',
  phone: 'M6.5 3h3l1.5 5-2 1.5a12 12 0 0 0 5.5 5.5l1.5-2 5 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.5 5.2A2 2 0 0 1 6.5 3Z',
  back: 'M14.5 5 7.5 12l7 7',
  heart: 'M12 20.5 4.2 12.7a4.8 4.8 0 0 1 6.8-6.8l1 1 1-1a4.8 4.8 0 0 1 6.8 6.8L12 20.5Z',
  flame: 'M12 2.5c1 4 5.5 5.8 5.5 11a5.5 5.5 0 0 1-11 0c0-2.2 1-3.7 2.2-5 .3 1.7 1 2.5 1.8 3 .2-3.5-.5-6 1.5-9Z',
  drop: 'M12 3.5C9.5 7.5 7 10.5 7 14a5 5 0 0 0 10 0c0-3.5-2.5-6.5-5-10.5ZM3 21h18',
  meet: 'M9 4.5a3 3 0 1 0 0 6a3 3 0 1 0 0-6ZM16.5 6a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5ZM3 19.5v-1.8A4.7 4.7 0 0 1 7.7 13h2.6a4.7 4.7 0 0 1 4.7 4.7v1.8M15.5 13.3a4.2 4.2 0 0 1 5.5 4v2.2',
  chat: 'M4 4.5h16a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 4v-4H4A1.5 1.5 0 0 1 2.5 15V6A1.5 1.5 0 0 1 4 4.5ZM7 9h10M7 12.5h6'
};

function icon(name) {
  var space = 'http://www.w3.org/2000/svg';
  var svg = document.createElementNS(space, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  var path = document.createElementNS(space, 'path');
  path.setAttribute('d', ICONS[name] || ICONS.guide);
  svg.appendChild(path);
  return svg;
}

/* Small settings that stay on this phone. They never leave it. */
var keep = {
  /* For callers whose saved data must not be mistaken for an empty value. */
  inspect: function (key) {
    try {
      var text = localStorage.getItem('lrm_' + key);
      return { ok: true, present: text !== null, value: text === null ? null : JSON.parse(text) };
    } catch (e) { return { ok: false, present: false, value: null }; }
  },
  get: function (key) {
    try { var text = localStorage.getItem('lrm_' + key); return text === null ? null : JSON.parse(text); } catch (e) { return null; }
  },
  set: function (key, value) {
    try { localStorage.setItem('lrm_' + key, JSON.stringify(value)); return true; } catch (e) { return false; }
  },
  remove: function (key) { try { localStorage.removeItem('lrm_' + key); } catch (e) { return; } }
};

/* ---- Languages. A new one needs a line here and its files in locales/. ---- */
var LANGUAGES = [{ id: 'en', name: 'English' }, { id: 'es', name: 'Español' }];
var language = 'en';
var languageListeners = [];

function hasLanguage(id) { return LANGUAGES.some(function (one) { return one.id === id; }); }

function t(key, values) {
  var text = (TEXT[language] || {})[key];
  if (text === undefined) { text = TEXT.en[key]; }
  if (text === undefined) { return key; }
  return text.replace(/\{([a-z_]+)\}/g, function (all, name) { return values && values[name] !== undefined ? values[name] : all; });
}

/* One, several: t2('hours', 3) reads hours.one or hours.many. */
function t2(key, count) { return t(key + (count === 1 ? '.one' : '.many'), { n: formatNumber(count) }); }

/* Text that comes in several languages, such as a notice. English is always there. */
function pick(text) { return text ? (text[language] || text.en || '') : ''; }
function pickLanguage(text) { return text && text[language] ? language : 'en'; }

function translatePage(root) {
  document.documentElement.lang = language;
  var scope = root || document;
  Array.prototype.forEach.call(scope.querySelectorAll('[data-i18n]'), function (node) { node.textContent = t(node.getAttribute('data-i18n')); });
  Array.prototype.forEach.call(scope.querySelectorAll('[data-i18n-label]'), function (node) { node.setAttribute('aria-label', t(node.getAttribute('data-i18n-label'))); });
  Array.prototype.forEach.call(scope.querySelectorAll('[data-i18n-placeholder]'), function (node) { node.setAttribute('placeholder', t(node.getAttribute('data-i18n-placeholder'))); });
  var title = document.documentElement.getAttribute('data-title');
  if (title) { document.title = t(title) + ' · Life Raft Mini'; }
}

function setLanguage(id) {
  if (!hasLanguage(id)) { return; }
  language = id;
  savePreference('lang', id);
  translatePage();
  languageListeners.forEach(function (listener) { listener(id); });
}

function nextLanguage() {
  var at = LANGUAGES.map(function (one) { return one.id; }).indexOf(language);
  return LANGUAGES[(at + 1) % LANGUAGES.length];
}

/* ---- Display settings ---- */
var preferences = { theme: 'auto', text: 'normal', contrast: 'auto', lang: null };

function media(query) {
  return window.matchMedia ? window.matchMedia(query) : { matches: false };
}
var darkQuery = media('(prefers-color-scheme: dark)');
var contrastQuery = media('(prefers-contrast: more)');

function applyPreferences() {
  var root = document.documentElement;
  var dark = preferences.theme === 'dark' || (preferences.theme === 'auto' && darkQuery.matches);
  var high = preferences.contrast === 'high' || (preferences.contrast === 'auto' && contrastQuery.matches);
  root.setAttribute('data-scheme', dark ? 'dark' : 'light');
  root.setAttribute('data-contrast', high ? 'high' : 'normal');
  root.setAttribute('data-text', preferences.text === 'large' ? 'large' : 'normal');
}

function savePreference(name, value) {
  preferences[name] = value;
  keep.set('prefs', preferences);
  applyPreferences();
}

function loadPreferences() {
  var saved = keep.get('prefs') || {};
  if (['auto', 'light', 'dark'].indexOf(saved.theme) !== -1) { preferences.theme = saved.theme; }
  if (['normal', 'large'].indexOf(saved.text) !== -1) { preferences.text = saved.text; }
  if (['auto', 'normal', 'high'].indexOf(saved.contrast) !== -1) { preferences.contrast = saved.contrast; }
  var wanted = hasLanguage(saved.lang) ? saved.lang : null;
  if (!wanted) {
    (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'en']).some(function (one) {
      var short = String(one).split(/[-_]/)[0].toLowerCase();
      if (hasLanguage(short)) { wanted = short; }
      return Boolean(wanted);
    });
  }
  preferences.lang = wanted;
  language = wanted || 'en';
  applyPreferences();
  [darkQuery, contrastQuery].forEach(function (query) {
    if (query.addEventListener) { query.addEventListener('change', applyPreferences); } else if (query.addListener) { query.addListener(applyPreferences); }
  });
}

/* The buttons for language and display that every page has. */
function setUpDisplayControls() {
  var toggle = byId('display-toggle');
  var panel = byId('display-panel');
  var languageButton = byId('lang-toggle');
  function show() {
    var next = nextLanguage();
    languageButton.textContent = next.name;
    languageButton.lang = next.id;
    Array.prototype.forEach.call(panel.querySelectorAll('[data-pref]'), function (button) {
      var parts = button.getAttribute('data-pref').split('=');
      var high = document.documentElement.getAttribute('data-contrast') === 'high';
      var on = parts[0] === 'contrast' ? high : parts[0] === 'text' ? preferences.text === 'large' : preferences[parts[0]] === parts[1];
      button.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function syncContrastButton() {
    var high = preferences.contrast === 'high' || (preferences.contrast === 'auto' && contrastQuery.matches);
    var button = panel.querySelector('[data-pref^="contrast="]');
    if (button) { button.setAttribute('aria-pressed', high ? 'true' : 'false'); }
  }
  if (contrastQuery.addEventListener) { contrastQuery.addEventListener('change', syncContrastButton); } else if (contrastQuery.addListener) { contrastQuery.addListener(syncContrastButton); }
  toggle.addEventListener('click', function () {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', panel.hidden ? 'false' : 'true');
  });
  panel.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') { panel.hidden = true; toggle.setAttribute('aria-expanded', 'false'); toggle.focus(); }
  });
  panel.addEventListener('click', function (event) {
    var button = event.target.closest('[data-pref]');
    if (!button) { return; }
    var parts = button.getAttribute('data-pref').split('=');
    var on = button.getAttribute('aria-pressed') === 'true';
    if (parts[0] === 'contrast') { savePreference('contrast', on ? 'normal' : 'high'); }
    else if (parts[0] === 'text') { savePreference('text', on ? 'normal' : 'large'); }
    else { savePreference(parts[0], parts[1]); }
    show();
  });
  languageButton.addEventListener('click', function () { setLanguage(nextLanguage().id); show(); });
  show();
}

/* ---- Numbers, times and sizes in the reader's language ---- */
function formatNumber(value, digits) {
  var places = digits === undefined ? 0 : digits;
  try { return Number(value).toLocaleString(language, { maximumFractionDigits: places }); } catch (e) { return String(Math.round(value * 10) / 10); }
}

function formatTime(unix) {
  try { return new Date(unix * 1000).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }); } catch (e) { return new Date(unix * 1000).toString().slice(0, 21); }
}

/* A day such as 2026-12-24, without moving it into another time zone. */
function formatDay(day) {
  var parts = day.split('-').map(Number);
  try { return new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString(language, { dateStyle: 'medium' }); } catch (e) { return day; }
}

function formatBytes(bytes) {
  if (bytes < 1000) { return formatNumber(bytes) + ' B'; }
  if (bytes < 1000000) { return formatNumber(bytes / 1000) + ' KB'; }
  if (bytes < 1000000000) { return formatNumber(bytes / 1000000, 1) + ' MB'; }
  return formatNumber(bytes / 1000000000, 1) + ' GB';
}

function formatMinutes(minutes) {
  if (minutes >= 60 && minutes % 60 === 0) { return t2('hours', minutes / 60); }
  if (minutes > 60) { return t2('hours', Math.floor(minutes / 60)) + ' ' + t2('minutes', minutes % 60); }
  return t2('minutes', minutes);
}

/* The Mini counts minutes after midnight UTC. People read the time of their own phone. */
function twoDigits(n) { return (n < 10 ? '0' : '') + n; }
function clockOfMinute(minute) { var m = (minute - new Date().getTimezoneOffset() + 2880) % 1440; return twoDigits(Math.floor(m / 60)) + ':' + twoDigits(m % 60); }
function minuteOfClock(text) { var parts = /^([0-9]{1,2}):([0-9]{2})/.exec(text); if (!parts || Number(parts[1]) > 23 || Number(parts[2]) > 59) { return null; } return (Number(parts[1]) * 60 + Number(parts[2]) + new Date().getTimezoneOffset() + 2880) % 1440; }

/* Gives a text file to the person. Works without a server. */
function saveFile(name, text, type) {
  var address = URL.createObjectURL(new Blob([text], { type: type || 'application/json' }));
  var link;
  try {
    link = el('a', { href: address, download: name, hidden: true });
    document.body.appendChild(link);
    link.click();
  } finally {
    setTimeout(function () { URL.revokeObjectURL(address); if (link) { link.remove(); } }, 2000);
  }
}
