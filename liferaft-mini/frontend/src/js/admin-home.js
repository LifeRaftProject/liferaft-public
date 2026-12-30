/* The guest home page: its name and welcome, its colors, which topics show and what comes first. */

var HOME_TOPICS = ['first_aid', 'checklists', 'water', 'food', 'power', 'shelter', 'comms', 'meet', 'maps', 'guides', 'calculators', 'reference', 'downloads', 'games'];
var HOME_THEMES = ['harbor', 'forest', 'indigo'];
var HOME_FEATURED = 4;
var guideTitles = {};
var guideTitleRounds = {};

/* The built-in guides, so that the owner can pick one by its title. */
function loadGuideTitles() {
  var id = CONFIG.guides[language] ? language : 'en';
  if (guideTitles[id]) { return Promise.resolve(guideTitles[id]); }
  var round = guideTitleRounds[id] = (guideTitleRounds[id] || 0) + 1;
  return call('GET', CONFIG.guides[id], { answer: 'guide-document.json', timeout: 30000, cache: 'default' }).then(function (document) {
    var titles = document.guides.map(function (guide) { return ['guide:' + guide.id, guide.title]; });
    if (round === guideTitleRounds[id]) { guideTitles[id] = titles; }
    return titles;
  });
}

/* Everything that can come first. A stored entry that is no longer there stays listed, so that saving doesn't drop it unseen. */
function featuredChoices(guides, chosenNow) {
  var packages = owner.state.content.packages.map(function (one) {
    var name = pick(one.title) + (one.version ? ' ' + one.version : '') + ' [' + one.id + ']';
    return ['package:' + one.id, t('home.featured.package', { title: name + ' (' + t('state.' + one.state) + ')' })];
  });
  var named = (guides || []).map(function (one) { return [one[0], t('home.featured.guide', { title: one[1] })]; });
  var all = [['', t('home.featured.none')]].concat(named, packages);
  chosenNow.forEach(function (ref) {
    if (all.some(function (one) { return one[0] === ref; })) { return; }
    var key = ref.indexOf('package:') === 0 ? 'home.featured.package' : 'home.featured.guide';
    all.push([ref, t(key, { title: ref.slice(ref.indexOf(':') + 1) })]);
  });
  return all;
}

function featuredSelects(guides, chosenNow) {
  var choices = featuredChoices(guides, chosenNow);
  var slots = [];
  for (var i = 0; i < HOME_FEATURED; i++) {
    slots.push(field({ id: 'home-featured-' + i, name: i ? 'featured-' + i : 'featured', label: t('home.featured.slot', { n: i + 1 }), value: chosenNow[i] || '', choices: choices }));
  }
  return slots;
}

/* Guides arrive a moment later. Whatever the owner picked meanwhile stays picked. */
function fillFeatured(place, guides, stored) {
  if (!place.isConnected) { return; }
  var picked = stored.slice();
  var selects = place.querySelectorAll('select');
  var focused = Array.prototype.indexOf.call(selects, document.activeElement);
  if (selects.length) { picked = Array.prototype.map.call(selects, function (one) { return one.value; }); }
  add(clear(place), featuredSelects(guides, picked));
  if (focused !== -1) { place.querySelectorAll('select')[focused].focus(); }
}

function homeBody(form) {
  var body = { theme: chosen(form, 'theme') || 'harbor' };
  var name = byId('home-name').value.trim();
  if (name) { body.name = name; }
  var en = byId('home-welcome-en').value.trim();
  var es = byId('home-welcome-es').value.trim();
  if (es && !en) { return fieldProblem(form, 'welcome', t('check.empty')) || null; }
  if (en) { body.welcome = es ? { en: en, es: es } : { en: en }; }
  body.hidden = HOME_TOPICS.filter(function (topic) { return !form.querySelector('input[name="topic"][value="' + topic + '"]').checked; });
  body.featured = [];
  for (var i = 0; i < HOME_FEATURED; i++) {
    var ref = byId('home-featured-' + i).value;
    if (ref && body.featured.indexOf(ref) === -1) { body.featured.push(ref); }
  }
  return body;
}

PANELS.home = function () {
  var home = owner.state.home;
  var welcome = home.welcome || {};
  var featured = el('div', { 'class': 'fields', id: 'home-featured' }, featuredSelects(null, home.featured));
  var status = el('p', { 'class': 'message', id: 'home-featured-status', role: 'status', text: t('loading') });
  var waiting = false;
  var retry = el('button', { type: 'button', 'class': 'btn quiet', id: 'home-featured-retry', text: t('again'), hidden: true, on: { click: function () {
    if (featured.isConnected && !waiting && !retry.hidden) { readFeatured(); }
  } } });
  function readFeatured() {
    waiting = true;
    var retryFocused = document.activeElement === retry;
    retry.disabled = true;
    say(status, t('loading'), 'busy');
    loadGuideTitles().then(function (guides) {
      waiting = false;
      if (!featured.isConnected) { return; }
      fillFeatured(featured, guides, home.featured);
      if (document.activeElement === retry || (retryFocused && (!document.activeElement || document.activeElement === document.body))) { featured.querySelector('select').focus(); }
      retry.hidden = true;
      retry.disabled = false;
      say(status, '');
    }, function () {
      waiting = false;
      if (!featured.isConnected) { return; }
      say(status, t('home.featured.load_failed'), 'bad');
      retry.disabled = false;
      retry.hidden = false;
      if (retryFocused && (!document.activeElement || document.activeElement === document.body)) { retry.focus(); }
    });
  }
  readFeatured();
  return [el('p', { 'class': 'message', id: 'home-message', role: 'status', hidden: true }), card(t('home.title.admin'), [sendForm('home-form', [
    field({ id: 'home-name', name: 'name', label: t('home.name'), value: home.name || '', hint: t('home.name.hint'), attrs: { maxlength: '40' } }),
    field({ id: 'home-welcome-en', name: 'welcome', label: t('home.welcome.en'), type: 'textarea', value: welcome.en, hint: t('home.welcome.hint'), attrs: { maxlength: '280' } }),
    field({ id: 'home-welcome-es', label: t('home.welcome.es'), type: 'textarea', value: welcome.es, attrs: { maxlength: '280', lang: 'es' } }),
    choiceCards('theme', t('home.theme'), HOME_THEMES.map(function (theme) { return [theme, t('home.theme.' + theme)]; }), home.theme),
    el('fieldset', { 'class': 'choices', 'data-field': 'hidden' }, [
      el('legend', { text: t('home.topics') }), el('p', { 'class': 'hint', text: t('home.topics.hint') }),
      el('div', { 'class': 'checks' }, HOME_TOPICS.map(function (topic) {
        return el('label', { 'class': 'check' }, [el('input', { type: 'checkbox', name: 'topic', value: topic, checked: home.hidden.indexOf(topic) === -1 }), el('span', { text: t('topic.' + topic) })]);
      }))
    ]),
    el('fieldset', { 'class': 'choices', 'aria-describedby': 'home-featured-hint' }, [
      el('legend', { text: t('home.featured') }),
      el('p', { 'class': 'hint', id: 'home-featured-hint', text: t('home.featured.hint') }),
      status, el('p', { 'class': 'row' }, retry), featured
    ])
  ], t('save'), function (form) {
    var body = homeBody(form);
    if (!body) { return null; }
    return send('PUT', 'home', body).then(function () { showTab('home', true); say(byId('home-message'), t('home.saved'), 'good'); });
  }, el('a', { 'class': 'btn quiet', href: CONFIG.pages.guest, target: '_blank', rel: 'noopener', id: 'home-see', text: t('home.see') }))])];
};
