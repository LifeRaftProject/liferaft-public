/* Home page and the way between pages. The address after # names the page,
   so the phone's own back button works. */

function readRoute() {
  var hash = location.hash.replace(/^#/, '');
  try { hash = decodeURIComponent(hash); } catch (e) { return { name: 'home', value: '' }; }
  var at = hash.indexOf('=');
  var name = at === -1 ? hash : hash.slice(0, at);
  var value = at === -1 ? '' : hash.slice(at + 1, at + 161);
  return ['view', 'guide', 'item', 'search'].indexOf(name) !== -1 && value ? { name: name, value: value } : { name: 'home', value: '' };
}

var shown = '';
var stepsInside = 0;

function render(moved) {
  var route = readRoute();
  var home = route.name === 'home';
  byId('home').hidden = !home;
  byId('page').hidden = home;
  byId('search-box').hidden = !(home || route.name === 'search');
  renderUrgent();
  if (route.name === 'search' && (!shown || moved)) { byId('search-input').value = route.value; }
  if (home && moved) { byId('search-input').value = ''; }
  if (home) { renderHome(); } else { renderPage(route); }
  if (moved) {
    window.scrollTo(0, 0);
    if (!home) { byId('page-title').focus({ preventScroll: true }); } else if (shown) { byId('main').focus({ preventScroll: true }); }
  }
  shown = home ? 'home' : 'page';
}

function pageName() { var home = homeSettings(); return home && home.name ? home.name + ' · Life Raft Mini' : 'Life Raft Mini'; }

function renderPage(route) {
  var view = route.name === 'view' ? topicView(route.value) : route.name === 'guide' ? guideView(route.value) : route.name === 'item' ? itemView(route.value) : searchView(route.value);
  var after = null;
  var parts = view.parts.filter(function (part) { if (typeof part === 'function') { after = part; return false; } return Boolean(part); });
  var back = view.topic ? { href: '#view=' + view.topic, text: t('topic.' + view.topic) } : { href: '#', text: t('home') };
  var place = byId('page');
  place.setAttribute('data-item-state', view.itemState || '');
  place.setAttribute('data-item-expiry', view.itemExpiry || '');
  add(clear(place), [
    el('nav', { 'class': 'back no-print', 'aria-label': t('back') }, [
      el('a', { 'class': 'btn quiet', href: back.href, 'data-testid': 'back-btn', on: { click: goBack } }, [icon('back'), back.text]),
      view.topic ? el('a', { 'class': 'btn quiet', href: '#', text: t('home') }) : null
    ]),
    el('h1', { id: 'page-title', tabindex: '-1', text: view.title })
  ].concat(parts));
  document.title = view.title + ' · Life Raft Mini';
  if (after) { after(); }
}

/* The back link goes to the page before, if that is what it names. */
function goBack(event) {
  var target = event.currentTarget.getAttribute('href');
  if (stepsInside > 0 && previous === (target === '#' ? '' : target)) { event.preventDefault(); history.back(); }
}
var previous = null;
var here = location.hash;

function homeSettings() { return (known.catalog && known.catalog.home) || null; }

/* Urgent notices stand above every page, except the page that lists them all. */
function renderUrgent() {
  var route = readRoute();
  var urgent = route.name === 'view' && route.value === 'notices' ? [] : orderNotices(currentNotices('urgent'));
  var place = clear(byId('urgent'));
  urgent.slice(0, 1).forEach(function (notice) { place.appendChild(noticeCard(notice, true)); });
  if (urgent.length > 1) { place.appendChild(el('a', { 'class': 'more-urgent', href: '#view=notices', text: t2('notice.more', urgent.length - 1) })); }
}

/* The owner's choice of colors. A guest's high contrast stays above it. */
var PALETTES = { harbor: '#083F42', forest: '#1D4A2A', indigo: '#22386B' };
function applyPalette() {
  var home = homeSettings();
  var palette = home && PALETTES[home.theme] ? home.theme : 'harbor';
  document.documentElement.setAttribute('data-palette', palette);
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) { meta.setAttribute('content', PALETTES[palette]); }
}

/* The name and welcome that the owner wrote, as plain text. */
function renderWelcome() {
  var home = homeSettings();
  var name = home && home.name;
  var title = byId('home-title');
  title.textContent = name || t('home.title');
  title.className = name ? 'hub-name' : 'visually-hidden';
  document.title = pageName();
  var welcome = byId('welcome-text');
  var words = home && home.welcome ? home.welcome : null;
  welcome.textContent = words ? pick(words) : '';
  welcome.hidden = !words;
  if (words) { welcome.setAttribute('lang', pickLanguage(words)); }
}

/* What the owner put first: a built-in guide, or what a published package holds. */
function featuredCards() {
  var home = homeSettings();
  var cards = [];
  ((home && home.featured) || []).forEach(function (ref) {
    var at = ref.indexOf(':'), id = ref.slice(at + 1);
    if (ref.slice(0, at) === 'guide') {
      var guide = findGuide(id);
      if (guide) { cards.push(guideCard(guide)); }
    } else {
      packageItems().filter(function (found) { return found.entry.id === id; }).slice(0, 4).forEach(function (found) { cards.push(itemCard(found)); });
    }
  });
  return cards;
}

function renderHome(change) {
  var home = homeSettings();
  var hidden = (home && home.hidden) || [];
  renderWelcome();

  /* Catalog polling and package reads must not replace focused first-help controls. */
  if (change !== 'catalog' && change !== 'packages') { add(clear(byId('shortcuts')), shortcuts()); }
  var pinned = orderNotices(currentNotices()).filter(function (notice) { return notice.level !== 'urgent' && (notice.level === 'important' || notice.pinned); });
  add(clear(byId('pinned')), pinned.map(function (notice) { return noticeCard(notice, true); }));
  var featured = featuredCards(), list = byId('featured-list');
  var current = document.activeElement;
  var bookmark = current && current.parentNode === list && current.getAttribute('href');
  byId('featured').hidden = !featured.length;
  add(clear(list), featured);
  if (bookmark) {
    var match = featured.filter(function (link) { return link.getAttribute('href') === bookmark; })[0];
    (match || byId('main')).focus({ preventScroll: true });
  }
  var topics = TOPICS.filter(function (topic) { return hidden.indexOf(topic.id) === -1; });
  byId('topics-title').hidden = !topics.length;
  var grid = byId('topics');
  var active = document.activeElement;
  var focused = active && active.parentNode === grid && active.getAttribute('data-topic');
  add(clear(grid), topics.map(function (topic) {
    return el('a', { 'class': 'tile', href: '#view=' + topic.id, 'data-topic': topic.id }, [
      el('span', { 'class': 'tile-icon' }, icon(topic.icon)), el('strong', { text: t('topic.' + topic.id) }), el('span', { text: t('topic.' + topic.id + '.about') })
    ]);
  }));
  if (focused) {
    Array.prototype.forEach.call(grid.children, function (tile) {
      if (tile.getAttribute('data-topic') === focused) { tile.focus({ preventScroll: true }); }
    });
  }

  byId('safety-line').hidden = safetyOn() !== true;
  if (safetyOn() === true) { add(clear(byId('safety-line')), [icon('meet'), el('span', { text: t('safety.home') })]); }

  var messages = boardMode();
  byId('board-line').hidden = !messages || messages === 'off';
  if (messages && messages !== 'off') { add(clear(byId('board-line')), [icon('chat'), el('span', { text: t(messages === 'read_only' ? 'board.home.readonly' : 'board.home') })]); }

  var info = orderNotices(currentNotices('info').filter(function (notice) { return !notice.pinned; }));
  byId('info-line').hidden = !info.length;
  if (info.length) { add(clear(byId('info-line')), [icon('notice'), el('span', { text: t2('notice.count', info.length) + ': ' + pick(info[0].title) })]); }
  renderHotspot();
}

function shortcuts() {
  var document = currentGuides();
  if (!document) { return [guidesMissing()]; }
  return document.guides.filter(function (guide) { return guide.shortcut; }).map(function (guide) {
    return el('a', { 'class': 'shortcut', href: '#guide=' + guide.id, 'data-shortcut': guide.id }, [icon(SHORTCUT_ICONS[guide.id] || 'medical'), el('span', { text: guide.shortcut })]);
  });
}

function renderHotspot() {
  var catalog = known.catalog;
  var lines = [];
  if (catalog) {
    var hotspot = catalog.hotspot;
    if (hotspot.session_minutes) { lines.push(t('hotspot.session', { time: formatMinutes(hotspot.session_minutes) })); }
    if (hotspot.schedule) { lines.push(t('hotspot.schedule', { on: formatMinutes(hotspot.schedule.on_minutes), period: formatMinutes(hotspot.schedule.period_minutes) })); }
    if (hotspot.hours && hotspot.hours.minutes < 1440) { lines.push(t('hotspot.hours', { from: clockOfMinute(hotspot.hours.start_minute), to: clockOfMinute(hotspot.hours.start_minute + hotspot.hours.minutes) })); }
    if (!hotspot.password_required) { lines.push(t('hotspot.open')); }
    if (catalog.content.storage === 'error') { lines.push(t('hotspot.card')); }
  }
  add(clear(byId('hotspot-lines')), lines.map(function (line) { return el('p', { text: line }); }));
}

/* The strip on top: whom to call. Without a known region there is no button. */
function renderEmergency() {
  var number = emergencyNumber();
  var leaves = byId('page').querySelectorAll('[data-emergency-template]');
  for (var i = 0; i < leaves.length; i += 1) {
    var text = withNumber(leaves[i].getAttribute('data-emergency-template'));
    // Update only the words so a following drawing and its controls stay in place.
    var words = leaves[i].firstChild || leaves[i];
    if (words.textContent !== text) { words.textContent = text; }
  }
  var button = byId('sos-call');
  byId('sos-title').textContent = number ? t('sos.title', { number: number }) : t('sos.title.unknown');
  byId('sos-note').textContent = t('sos.note');
  button.hidden = !number;
  if (number) { button.href = 'tel:' + number; clear(button); add(button, [icon('phone'), t('sos.call', { number: number })]); } else { button.removeAttribute('href'); }
}

/* Says plainly when something shown is old or missing. */
function renderState() {
  var banner = byId('state');
  var status = byId('hotspot-status');
  var invalid = known.state === 'none' && known.problem && known.problem.kind === 'invalid';
  status.textContent = invalid ? t('problem.invalid') : t('state.' + known.state);
  byId('hotspot-led').setAttribute('data-state', known.state);
  var text = null;
  var action = null;
  if (known.state === 'saved') { text = t('state.saved.text', { time: formatTime(Math.floor(known.receivedAt / 1000)) }); }
  if (known.state === 'none') { text = t(invalid ? 'state.invalid.text' : 'state.none.text'); }
  if (known.state === 'live' && known.catalog.firmware !== CONFIG.version) {
    text = t('state.newer.text');
    action = el('button', { type: 'button', 'class': 'btn', text: t('reload'), on: { click: function () { location.reload(); } } });
  }
  var next = text || '';
  if (banner.getAttribute('data-text') !== next) {
    banner.setAttribute('data-text', next);
    var previous = banner.lastElementChild;
    if (text && !action && previous && previous.id === 'state-retry') {
      // Keep keyboard focus while the live region announces the changed warning.
      banner.firstElementChild.textContent = text;
      if (previous.textContent !== t('again')) { previous.textContent = t('again'); }
    } else {
      if (text && !action) { action = el('button', { type: 'button', 'class': 'btn', id: 'state-retry', text: t('again'), on: { click: refresh } }); }
      clear(banner);
      if (text) { add(banner, [el('p', { text: text }), action]); }
    }
  }
  banner.hidden = !text;
  banner.setAttribute('data-state', known.state);
}

/* New data must not take the page away from somebody who is typing, playing or reading. */
function onChange(what) {
  if (what === 'package-loading') {
    var current = readRoute();
    if (current.name === 'view' && current.value === 'maps') { updateMaps(); }
    if (current.name === 'view' && current.value === 'downloads') { updateTopicPackages(current.value); }
    if (current.name === 'item') { updateItem(current.value); }
    if (current.name === 'search') { updateSearch(current.value); }
    return;
  }
  renderEmergency();
  renderState();
  applyPalette();
  if (what === 'catalog') { renderUrgent(); }
  var route = readRoute();
  if (route.name === 'home') { renderHome(what); return; }
  if (route.name === 'view' && route.value === 'messages') { if (what === 'catalog') { boardChanged(); } return; }
  /* What a person typed stays on the page. */
  if (route.name === 'view' && route.value === 'meet') { return; }
  if (route.name === 'view' && route.value === 'safety') {
    var shownState = byId('page').querySelector('[data-safety]');
    if (shownState && shownState.getAttribute('data-safety') !== safetyState()) { render(false); }
    return;
  }
  if (route.name === 'view' && route.value === 'maps') {
    if (what === 'catalog' || what === 'packages') { updateMaps(); }
    return;
  }
  if (route.name === 'item') {
    if (what === 'catalog' || what === 'packages') { updateItem(route.value); }
    return;
  }
  if (route.name === 'search') {
    if (what === 'catalog' || what === 'packages' || what === 'guides') { updateSearch(route.value); }
    return;
  }
  var needsGuides = route.name === 'guide' || (route.name === 'view' && GUIDE_SECTIONS.indexOf(route.value) !== -1);
  if (what === 'guides' && needsGuides) {
    var reader = byId('page');
    var focus = route.name === 'guide' && document.activeElement && discoveryFocus(reader);
    render(false);
    if (focus) { restoreDiscoveryFocus(reader, focus); }
    return;
  }
  if (route.name === 'view' && (needsGuides || route.value === 'downloads') &&
      (what === 'catalog' || what === 'packages')) { updateTopicPackages(route.value); return; }
  if (what === 'catalog' && route.value === 'notices') { render(false); }
}
function updateItem(value) {
  var place = byId('page'), shownState = place.getAttribute('data-item-state');
  var availability = itemAvailability(value), next = availability.state;
  // A withdrawn item and an expired one are both missing, with different explanations.
  if (shownState === next && place.getAttribute('data-item-expiry') === (availability.expired || '')) { return; }
  /* Keep an open reader through uncertainty. A file link still needs the
     card, so show the retry view when its listing cannot be confirmed. */
  if (shownState === 'ready' && next !== 'missing' && !place.querySelector('[data-package-file]')) { return; }
  var previous = discoveryFocus(place);
  render(false);
  restoreDiscoveryFocus(place, previous);
}

/* The in-page guide index needs a loaded document. The standalone file stays linked. */
function updateGuideLink() {
  var guides = currentGuides();
  byId('foot-guides').hidden = !guides || !guides.guides.length;
}

/* Returning from Wi-Fi settings may not produce an online event. Only
   refresh the public listing. Never repeat a post or a check-in. */
function watchGuestConnection() {
  var pending = null;
  var lastResume = null;
  function cancel() {
    clearTimeout(pending);
    pending = null;
  }
  function resume() {
    cancel();
    if (!document.hidden && !known.catalogLoading) { lastResume = Date.now(); return refresh(); }
  }
  function soon() {
    if (document.hidden || known.catalogLoading || pending !== null) { return; }
    var elapsed = Date.now() - lastResume;
    if (lastResume !== null && elapsed >= 0 && elapsed < 4000) { return; }
    pending = setTimeout(resume, 300);
  }
  function onFocus() {
    if (known.state !== 'live' || Date.now() - known.receivedAt > 5000) { soon(); }
  }
  document.addEventListener('visibilitychange', function () {
    cancel();
    if (document.hidden) { clearTimeout(timer); } else { return refresh(); }
  });
  window.addEventListener('online', refresh);
  window.addEventListener('focus', onFocus);
  window.addEventListener('pageshow', function (event) { if (event.persisted) { return resume(); } });
  var connection = window.navigator && window.navigator.connection;
  if (connection && connection.addEventListener) {
    // Signal estimates can change after each successful request.
    connection.addEventListener('change', onFocus);
  }
}

function start() {
  loadPreferences();
  translatePage();
  setUpDisplayControls();
  languageListeners.push(function (id) {
    renderEmergency();
    byId('state').removeAttribute('data-text');
    renderState();
    render(false);
    loadGuides(id);
  });
  languageListeners.push(updateGuideLink);
  changeListeners.push(function (what) { if (what === 'guides') { updateGuideLink(); } });
  changeListeners.push(onChange);
  byId('search-form').addEventListener('submit', function (event) {
    event.preventDefault();
    var query = byId('search-input').value.trim();
    if (query) { location.hash = '#search=' + encodeURIComponent(query); } else { byId('search-input').focus(); }
  });
  byId('skip').addEventListener('click', function (event) { event.preventDefault(); byId('main').focus(); });
  // Keep one return trip in memory. A new query still starts unfiltered.
  var readingReturn = null;
  window.addEventListener('hashchange', function () {
    var back = readingReturn && previous === location.hash ? readingReturn : null;
    var controls = byId('reading-controls');
    readingReturn = controls && readRoute().name === 'item' ? {
      format: byId('reading-format').value, collection: byId('reading-collection').value, open: controls.open
    } : null;
    previous = here;
    here = location.hash;
    stepsInside += 1;
    render(true);
    if (!back || readRoute().name !== 'search') { return; }
    byId('reading-controls').open = back.open;
    byId('reading-format').value = back.format;
    var collection = byId('reading-collection');
    collection.value = back.collection;
    // A native select rejects a value if its collection has since disappeared.
    if (back.collection && !collection.value) {
      add(collection, el('option', { value: back.collection, text: t('reading.unavailable') }));
      collection.value = back.collection;
    }
    updateSearch(readRoute().value);
    Array.prototype.some.call(byId('search-matches').querySelectorAll('a[href]'), function (link) {
      if (link.getAttribute('href') !== previous) { return false; }
      link.focus();
      return true;
    });
  });
  watchGuestConnection();
  renderEmergency();
  renderState();
  render(false);
  refresh();
  loadGuides(language).then(function () { LANGUAGES.forEach(function (one) { loadGuides(one.id); }); });
}

if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', start); } else { start(); }
