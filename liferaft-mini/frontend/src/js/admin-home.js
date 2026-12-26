/* The guest home page: its name and welcome, its colors, which topics show and what comes first. */

var HOME_TOPICS = ['first_aid', 'checklists', 'water', 'food', 'power', 'shelter', 'comms', 'meet', 'maps', 'guides', 'calculators', 'reference', 'downloads', 'games'];
var HOME_THEMES = ['harbor', 'forest', 'indigo'];
var HOME_FEATURED = 4;
var guideTitles = {};

/* The built-in guides, so that the owner can pick one by its title. */
function loadGuideTitles() {
  var id = CONFIG.guides[language] ? language : 'en';
  if (guideTitles[id]) { return Promise.resolve(guideTitles[id]); }
  return call('GET', CONFIG.guides[id], { answer: 'guide-document.json', timeout: 30000, cache: 'default' }).then(function (document) {
    guideTitles[id] = document.guides.map(function (guide) { return ['guide:' + guide.id, t('home.featured.guide', { title: guide.title })]; });
    return guideTitles[id];
  });
}

/* Everything that can come first. A stored entry that is no longer there stays listed, so that saving doesn't drop it unseen. */
function featuredChoices(guides, chosenNow) {
  var packages = owner.state.content.packages.map(function (one) { return ['package:' + one.id, t('home.featured.package', { title: pick(one.title) })]; });
  var all = [['', t('home.featured.none')]].concat(guides || [], packages);
  chosenNow.forEach(function (ref) { if (!all.some(function (one) { return one[0] === ref; })) { all.push([ref, ref.slice(ref.indexOf(':') + 1)]); } });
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
  if (selects.length) { picked = Array.prototype.map.call(selects, function (one) { return one.value; }); }
  add(clear(place), featuredSelects(guides, picked));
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
  loadGuideTitles().then(function (guides) { fillFeatured(featured, guides, home.featured); }, function () { return; });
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
    el('fieldset', { 'class': 'choices' }, [el('legend', { text: t('home.featured') }), el('p', { 'class': 'hint', text: t('home.featured.hint') }), featured])
  ], t('save'), function (form) {
    var body = homeBody(form);
    if (!body) { return null; }
    return send('PUT', 'home', body).then(function () { showTab('home', true); say(byId('home-message'), t('home.saved'), 'good'); });
  }, el('a', { 'class': 'btn quiet', href: CONFIG.pages.guest, target: '_blank', rel: 'noopener', id: 'home-see', text: t('home.see') }))])];
};
