/* The pages behind the home page. Each one returns a title and its parts. */

var TOPICS = [
  { id: 'first_aid', icon: 'medical' }, { id: 'checklists', icon: 'checklist' }, { id: 'water', icon: 'water' }, { id: 'food', icon: 'food' }, { id: 'power', icon: 'power' },
  { id: 'shelter', icon: 'shelter' }, { id: 'comms', icon: 'radio' }, { id: 'meet', icon: 'meet' }, { id: 'maps', icon: 'map' }, { id: 'guides', icon: 'guide' },
  { id: 'calculators', icon: 'calc' }, { id: 'reference', icon: 'book' }, { id: 'downloads', icon: 'download' }, { id: 'games', icon: 'game' }
];
var GUIDE_SECTIONS = ['first_aid', 'checklists', 'water', 'food', 'power', 'shelter', 'comms', 'guides', 'reference'];
var SHORTCUT_ICONS = { 'cpr-adult': 'heart', choking: 'medical', bleeding: 'drop', burns: 'flame', 'water-safe': 'water', 'power-outage': 'power' };

function linkCard(href, title, about, iconName, extra, langs) {
  return el('a', { 'class': 'link-card', href: href }, [
    iconName ? el('span', { 'class': 'tile-icon' }, icon(iconName)) : null,
    el('span', { 'class': 'link-copy' }, [el('strong', { text: title, lang: langs && langs.title }), about ? el('span', langs ? { text: about, lang: langs.summary } : guideTemplateAttrs(about)) : null, extra ? el('small', { text: extra }) : null])
  ]);
}

/* ---- Guides ---- */
/* A checklist's marks remain on this browser when local storage can save them. */
var ticked = null, tickSnapshot = null, tickProblem = '', tickSaved = false;
function inspectedTicks() {
  var read = keep.inspect('ticks');
  if (!read.ok) { return null; }
  var saved = read.present ? read.value : {};
  if (!saved || typeof saved !== 'object' || Array.isArray(saved) || !Object.keys(saved).every(function (key) {
    return key.indexOf('/') > 0 && saved[key] === 1;
  })) { return null; }
  return saved;
}
function tickSignature(marks) { return JSON.stringify(Object.keys(marks).sort()); }
function ticks() {
  if (ticked === null) {
    var saved = inspectedTicks();
    ticked = saved || {};
    if (saved === null) { tickProblem = 'read'; }
    else { tickSnapshot = tickSignature(saved); }
  }
  return ticked;
}

// A second page can change local storage while this page retains its own
// marks. Keep the displayed choices but do not describe them as saved.
function recheckTicks() {
  if (ticked === null || tickProblem === 'read') { return; }
  var saved = inspectedTicks();
  if (saved === null || tickSignature(saved) !== tickSnapshot) { tickProblem = 'read'; }
}
function refreshTickStatus() {
  recheckTicks();
  if (ticked !== null) { updateTickStatus(); }
}
// Reminder: view entry still rechecks storage on browsers without these events.
if (typeof window.addEventListener === 'function') {
  window.addEventListener('storage', function (event) {
    if (event.key === 'lrm_ticks' || event.key === null) { refreshTickStatus(); }
  });
  window.addEventListener('focus', refreshTickStatus);
}
if (typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) { refreshTickStatus(); }
  });
}

function tickStatusText() {
  if (tickProblem === 'read') { return t('checks.read'); }
  if (tickProblem === 'write') { return t('checks.write'); }
  return tickSaved ? t('checks.saved') : t('checks.note');
}
function updateTickStatus(focus) {
  Array.prototype.forEach.call(document.querySelectorAll('[data-testid="tick-persistence"]'), function (panel) {
    var status = panel.querySelector('[role="status"]');
    var retry = panel.querySelector('button');
    var message = tickStatusText();
    if (status.textContent !== message) { status.textContent = message; }
    retry.hidden = tickProblem !== 'write';
    if (focus && retry.hidden) { status.focus(); }
  });
}
function saveTicks(focus) {
  var marks = ticks();
  if (tickProblem !== 'read') {
    var saved = inspectedTicks();
    // Do not replace a previous record that could not be read, or was
    // changed by another page after this checklist was opened. A temporary
    // storage failure can be retried while the known prior record is intact.
    if (saved === null) { tickProblem = 'write'; }
    else if (tickSignature(saved) !== tickSnapshot) { tickProblem = 'read'; }
    else if (keep.set('ticks', marks)) {
      tickSnapshot = tickSignature(marks); tickProblem = ''; tickSaved = true;
    } else { tickProblem = 'write'; }
  }
  updateTickStatus(focus);
}
function tickStatus() {
  ticks();
  recheckTicks();
  return el('div', { 'class': 'no-print', lang: document.documentElement.lang, 'data-testid': 'tick-persistence' }, [
    el('p', { 'class': 'hint', role: 'status', tabindex: '-1', text: tickStatusText() }),
    el('button', { type: 'button', 'class': 'btn quiet', hidden: tickProblem !== 'write', 'data-testid': 'tick-retry', text: t('checks.retry'), on: { click: function () { saveTicks(true); } } })
  ]);
}

/* The first child holds the words. A drawing may follow them. */
function guideTemplateAttrs(text, style) {
  var attrs = { text: withNumber(text), 'class': style };
  if (text.indexOf('{emergency}') !== -1) { attrs['data-emergency-template'] = text; }
  return attrs;
}

function checkList(items, list) {
  return el('ul', { 'class': 'checklist' }, items.map(function (item) {
    var key = list + '/' + item.id;
    var box = el('input', { type: 'checkbox', checked: ticks()[key] === 1, on: { change: function () {
      if (box.checked) { ticks()[key] = 1; } else { delete ticks()[key]; }
      saveTicks();
    } } });
    return el('li', {}, el('label', {}, [box, el('span', guideTemplateAttrs(item.text))]));
  }));
}

function clearTicks(list, place) {
  Object.keys(ticks()).forEach(function (key) { if (key.indexOf(list + '/') === 0) { delete ticks()[key]; } });
  saveTicks();
  Array.prototype.forEach.call(place.querySelectorAll('.checklist input'), function (box) { box.checked = false; });
}

/* An open guide must also respect a change to the phone's motion preference.
   Only stop drawings when reduced motion is enabled; never resume them without a guest's choice. */
var pictureMotion = media('(prefers-reduced-motion: reduce)');
function stopPicture(svg) {
  svg.pauseAnimations();
  svg.setCurrentTime(0);
}
function reducePictures(event) {
  if (!event.matches) { return; }
  Array.prototype.forEach.call(document.querySelectorAll('.step-picture button'), function (button) {
    var svg = button.parentNode.querySelector('svg');
    if (svg) {
      stopPicture(svg);
      button.textContent = t('guide.picture.play');
    }
  });
}
if (pictureMotion.addEventListener) { pictureMotion.addEventListener('change', reducePictures); }
else if (pictureMotion.addListener) { pictureMotion.addListener(reducePictures); }

/* The drawing for a step. It's part of this page, so it's there without the Mini. A moving one can be
   paused. On a phone that asks for less movement it starts stopped, and plays only when asked. */
function stepPicture(picture) {
  var body = CONFIG.pictures[picture.id];
  if (!body) { return null; }
  var parsed = new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" class="pic" role="img"><rect class="bg" width="320" height="200" rx="12"/>' + body + '</svg>', 'image/svg+xml');
  var svg = document.importNode(parsed.documentElement, true);
  svg.setAttribute('aria-label', picture.alt);
  var pause = null;
  if (svg.querySelector('animate, animateTransform')) {
    var still = pictureMotion.matches;
    if (still) {
      svg.pauseAnimations();
      // The SVG was imported off-document; some browsers initialize its clock on insertion.
      // Freeze the inserted drawing at its first frame before the page can paint.
      Promise.resolve().then(function () {
        if (document.documentElement.contains(svg)) {
          stopPicture(svg);
        }
      });
    }
    pause = el('button', { type: 'button', 'class': 'btn quiet no-print', text: t(still ? 'guide.picture.play' : 'guide.picture.pause'), on: { click: function () {
      var stopped = svg.animationsPaused();
      if (stopped) { svg.unpauseAnimations(); } else { svg.pauseAnimations(); }
      pause.textContent = t(stopped ? 'guide.picture.pause' : 'guide.picture.play');
    } } });
  }
  return el('figure', { 'class': 'step-picture' }, [svg, pause]);
}

function guideBlock(block, list) {
  if (block.type === 'checks') { return checkList(block.items, list); }
  if (block.type === 'heading') { return el('h2', guideTemplateAttrs(block.text)); }
  if (block.type === 'text') { return el('p', guideTemplateAttrs(block.text)); }
  if (block.type === 'warning' || block.type === 'note') {
    return el('div', { 'class': 'callout ' + block.type }, [el('strong', { text: t('guide.' + block.type) }), el('p', guideTemplateAttrs(block.text))]);
  }
  if (block.type === 'steps' || block.type === 'list') {
    return el(block.type === 'steps' ? 'ol' : 'ul', { 'class': block.type }, block.items.map(function (item, at) {
      var picture = block.pictures && block.pictures[at];
      return el('li', guideTemplateAttrs(item), picture ? stepPicture(picture) : null);
    }));
  }
  return el('div', { 'class': 'table-box', tabindex: '0', role: 'region', 'aria-label': t('guide.table') }, el('table', {}, [
    el('thead', {}, el('tr', {}, block.columns.map(function (name) { return el('th', { scope: 'col', text: name }); }))),
    el('tbody', {}, block.rows.map(function (row) { return el('tr', {}, row.map(function (cell) { return el('td', guideTemplateAttrs(cell)); })); }))
  ]));
}

function sourceList(sources, verified) {
  return el('section', { 'class': 'sources' }, [
    el('h2', { text: t('guide.sources') }),
    el('ul', { 'class': 'list' }, sources.map(function (source) {
      return el('li', {}, [
        source.url ? el('a', { href: source.url, rel: 'noopener noreferrer', target: '_blank', text: source.name }) : source.name,
        source.date ? ' (' + t('guide.read', { day: formatDay(source.date) }) + ')' : null
      ]);
    })),
    el('p', { 'class': 'hint', text: t('guide.checked', { day: formatDay(verified) }) + (sources.some(function (source) { return source.url; }) ? ' ' + t('guide.links') : '') })
  ]);
}

function guideBody(guide, language) {
  var blocks = guide.blocks.map(function (block) { return guideBlock(block, guide.id); });
  if (isChecklist(guide)) { blocks.unshift(tickStatus()); }
  return el('div', { 'class': 'guide', lang: language }, blocks);
}

function isChecklist(guide) { return guide.blocks.some(function (block) { return block.type === 'checks'; }); }

function guideParts(guide, verified) {
  var related = (guide.related || []).map(findGuide).filter(Boolean);
  var body = guideBody(guide);
  var checklist = isChecklist(guide);
  return [
    el('p', guideTemplateAttrs(guide.summary, 'lead')),
    body,
    checklist ? el('p', {}, el('button', { type: 'button', 'class': 'btn quiet no-print', 'data-testid': 'clear-ticks', text: t('checks.clear'), on: { click: function () { clearTicks(guide.id, body); } } })) : null,
    related.length ? el('section', {}, [el('h2', { text: t('guide.related') }), el('div', { 'class': 'link-list' }, related.map(guideCard))]) : null,
    sourceList(guide.sources, guide.verified || verified),
    el('button', { type: 'button', 'class': 'btn quiet no-print', text: t('guide.print'), on: { click: function () { window.print(); } } })
  ];
}

function guideCard(guide) {
  var card = linkCard('#guide=' + guide.id, guide.title, guide.summary);
  var source = currentGuides();
  if (source && source.language) { card.lang = source.language; }
  return card;
}

function guidesMissing() {
  if (!known.guidesProblem) { return el('p', { 'class': 'card', role: 'status', text: t('loading') }); }
  return el('div', { 'class': 'card', role: 'alert' }, [
    el('p', { text: t('guide.missing') }),
    el('p', { 'class': 'row' }, [
      el('button', { type: 'button', 'class': 'btn', 'data-testid': 'guide-retry', text: t('again'), on: { click: retryGuides } }),
      el('a', { 'class': 'btn quiet', href: 'offline.html', text: t('offline.open') })
    ])
  ]);
}

function guideView(id) {
  var document = currentGuides();
  if (!document) { return { title: t('topic.guides'), parts: [guidesMissing()] }; }
  var guide = findGuide(id);
  if (!guide) { return missingView(); }
  return { title: guide.title, topic: guide.section, parts: guideParts(guide, document.verified) };
}

function missingView() { return { title: t('missing.title'), parts: [el('p', { 'class': 'card', text: t('missing.text') })] }; }

/* ---- Published items ---- */
function itemCard(found) { return packageItemCard(found, false); }

function packageDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) { return ''; }
  var date = new Date(day + 'T00:00:00Z');
  if (isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) { return ''; }
  return formatDay(day);
}

function mapDrawingLabel(map) {
  var day = packageDay(map && map.drawn);
  return day ? t('map.drawn', { day: day }) : '';
}

function packageItemCard(found, showPackage) {
  var item = found.item;
  var file = itemFile(item);
  var reading = item.kind === 'document' || item.kind === 'download';
  var format = reading && file && /\.(epub|pdf|txt)$/i.exec(file.path);
  var about = [t('item.' + item.kind), format && format[1].toUpperCase(),
    file && item.kind !== 'guide' ? formatBytes(file.size) : null].filter(Boolean).join(' · ');
  if (reading && pick(found.entry.title)) {
    about += ' · ' + t('reading.collection') + ': ' + pick(found.entry.title);
  } else if (showPackage) { about += ' · ' + packageListingLabel(found); }
  if (showPackage && item.kind === 'map') {
    var drawn = mapDrawingLabel(item.map);
    if (drawn) { about += ' · ' + drawn; }
    if (typeof item.license === 'string' && item.license) { about += ' · ' + t('item.license') + ' ' + item.license; }
  }
  return linkCard('#item=' + found.entry.id + '/' + item.id, pick(item.title), pick(item.summary), { map: 'map', download: 'download', document: 'guide' }[item.kind] || 'book', about, {
    title: pickLanguage(item.title), summary: pickLanguage(item.summary)
  });
}

function itemFacts(found) {
  var item = found.item;
  var source = item.source;
  var expiry = packageDay(item.expires);
  return el('section', { 'class': 'sources' }, [
    el('h2', { text: t('item.facts') }),
    el('dl', { 'class': 'facts' }, [
      el('dt', { text: t('item.source') }), el('dd', {}, source.url ? el('a', { href: source.url, rel: 'noopener noreferrer', target: '_blank', text: source.name }) : source.name),
      source.date ? el('dt', { text: t('item.dated') }) : null, source.date ? el('dd', { text: formatDay(source.date) }) : null,
      el('dt', { text: t('item.verified') }), el('dd', { text: formatDay(item.verified) }),
      expiry ? el('dt', { text: t('item.expires') }) : null, expiry ? el('dd', { text: expiry }) : null,
      el('dt', { text: t('item.license') }), el('dd', { text: item.license }),
      el('dt', { text: t('item.package') }), el('dd', { text: pick(found.entry.title) + ' ' + found.entry.version }),
      el('dt', { text: t('item.signature') }), el('dd', { text: found.entry.signed ? t('item.signed') : t('item.unsigned') })
    ])
  ]);
}

/* Only a current, readable catalog and index can establish absence. A
   remembered catalog or a missing card cannot tell us an item was removed. */
function discoveryCatalogState() {
  var catalog = known.catalog, state = known.state;
  if (state === 'loading' || (known.catalogLoading && (state !== 'live' || !catalog || catalog.content.storage !== 'ok'))) { return 'loading'; }
  return state === 'live' && catalog && catalog.content.storage === 'ok' ? 'ready' : 'unavailable';
}

function discoveryIndexState(entry) {
  var key = packageKey(entry), loaded = known.packages[key];
  if (!loaded || known.packageLoading[key] || (known.catalogLoading && loaded.problem)) { return 'loading'; }
  return loaded.problem ? 'unavailable' : 'ready';
}

function itemAvailability(value) {
  var parts = itemRouteParts(value);
  if (!parts) { return { state: 'missing', invalid: true }; }
  var found = findItem(parts[0], parts[1]);
  if (found) { return { state: 'ready', found: found }; }
  var state = discoveryCatalogState();
  if (state !== 'ready') { return { state: state }; }
  var entry = known.catalog.packages.filter(function (one) { return one.id === parts[0]; })[0];
  if (!entry) { return { state: 'missing' }; }
  state = discoveryIndexState(entry);
  if (state !== 'ready') { return { state: state }; }
  // findItem already excluded expired entries. Only explain a matching published record.
  var items = known.packages[packageKey(entry)].items || [];
  var expired = items.filter(function (item) { return item.id === parts[1] && item.expires; })[0];
  return { state: 'missing', expired: expired && packageDay(expired.expires) };
}

function itemView(value) {
  var availability = itemAvailability(value);
  var found = availability.found;
  if (!found) {
    if (availability.state === 'missing') {
      if (availability.expired) {
        return { title: t('item.expired'), itemState: 'missing', itemExpiry: availability.expired, parts: [
          el('p', { 'class': 'card', text: t('item.expired.text', { day: availability.expired }) })
        ] };
      }
      var missing = missingView(); missing.itemState = 'missing';
      if (!availability.invalid) { missing.parts = [el('p', { 'class': 'card', text: t('item.absent.text') })]; }
      return missing;
    }
    var loading = availability.state === 'loading';
    return {
      title: t(loading ? 'item.checking.title' : 'item.unavailable.title'), itemState: availability.state,
      parts: [el('div', { 'class': 'card', 'data-testid': 'item-availability' }, [
        el('p', { role: loading ? 'status' : 'alert', text: t(loading ? 'item.checking.text' : 'item.unavailable.text') }),
        loading ? null : el('button', { type: 'button', 'class': 'btn', 'data-testid': 'item-retry', text: t('item.retry'), on: { click: refresh } })
      ])]
    };
  }
  var item = found.item;
  var file = itemFile(item);
  var address = contentPath(found.entry.id, file.path);
  var body = null;
  if (item.kind === 'map') { body = mapViewer(item, address); }
  else if (item.kind === 'guide') { body = remoteGuide(address, value, item); }
  else {
    var download = item.kind === 'download';
    body = el('div', { 'class': 'card' }, [
      item.section === 'shelter' || item.expires ? el('p', { 'class': 'hint', text: t('item.offline_reference') }) : null,
      el('a', { 'class': 'btn', href: address, 'data-package-file': true, download: download ? file.path.split('/').pop() : null, text: (download ? t('item.save') : t('item.read')) + ' (' + formatBytes(file.size) + ')' }),
      item.kind === 'article' ? el('p', { 'class': 'hint', text: t('item.leaves') }) : null
    ]);
  }
  return { title: pick(item.title), topic: item.section, itemState: 'ready', parts: [item.summary ? el('p', { 'class': 'lead', text: pick(item.summary) }) : null, body, itemFacts(found)] };
}

/* A guide document from a package. Retry the file itself, not its catalog or
   the whole reader, so a transient read failure does not lose the route. */
function remoteGuide(address, value, item) {
  var place = el('div', {});
  var retry = null;
  function load() {
    var move = retry && document.activeElement === retry;
    if (retry) {
      if (!document.documentElement.contains(retry)) { return; }
      // A reconnect may have replaced the index while this reader stayed open.
      var current = itemAvailability(value).found;
      if (!current || current.item !== item) {
        render(false);
        if (move) { byId('page-title').focus({ preventScroll: true }); }
        return;
      }
    }
    var waiting = el('p', { 'class': 'card', role: 'status', tabindex: '-1', text: t('loading') });
    add(clear(place), waiting);
    if (move) { waiting.focus({ preventScroll: true }); }
    call('GET', address, { answer: 'guide-document.json', timeout: 30000 }).then(function (document) {
      if (!window.document.documentElement.contains(place)) { return; }
      var focused = window.document.activeElement === waiting;
      clear(place);
      document.guides.forEach(function (guide) {
        if (document.guides.length > 1) { place.appendChild(el('h2', { text: guide.title })); }
        add(place, [el('p', guideTemplateAttrs(guide.summary, 'lead')), guideBody(guide, document.language), sourceList(guide.sources, guide.verified || document.verified)]);
      });
      if (focused) { byId('page-title').focus({ preventScroll: true }); }
    }, function (problem) {
      if (!document.documentElement.contains(place)) { return; }
      var focused = document.activeElement === waiting;
      retry = el('button', { type: 'button', 'class': 'btn', 'data-testid': 'guide-file-retry', text: t('guide.file.retry'), on: { click: load } });
      add(clear(place), el('div', { 'class': 'card' }, [el('p', { role: 'alert', text: explain(problem) }), retry]));
      if (focused) { retry.focus({ preventScroll: true }); }
    });
  }
  load();
  return place;
}

/* A map is a picture. Zoom changes its size, and the frame scrolls.
   A file retry replaces only the image, keeping the frame, zoom and places. */
function mapViewer(item, address) {
  var map = item.map || null;
  var sizes = [100, 150, 220, 320];
  var at = 0, ready = false, picture = null, placeButtons = [];
  var marker = el('span', { 'class': 'map-marker', hidden: true, 'aria-hidden': 'true' });
  var sheet = el('div', { 'class': 'map-sheet' }, marker);
  var frame = el('div', { 'class': 'map-frame', tabindex: '0', role: 'region', 'aria-label': pick(item.title), hidden: true }, sheet);
  var message = el('p', { role: 'status', tabindex: '-1', text: t('map.loading') });
  var retry = el('button', { type: 'button', 'class': 'btn', 'data-testid': 'map-file-retry', hidden: true, text: t('map.retry'), on: { click: load } });
  var status = el('div', { 'class': 'card', 'data-testid': 'map-file-status' }, [message, retry]);
  function controls() {
    out.disabled = !ready || at === 0;
    into.disabled = !ready || at === sizes.length - 1;
    whole.disabled = !ready;
    printMap.disabled = !ready;
    placeButtons.forEach(function (button) { button.disabled = !ready; });
  }
  function sizeSheet() {
    var width = sizes[at] + '%';
    if (ready && picture && picture.naturalWidth && picture.naturalHeight) {
      var style = getComputedStyle(frame);
      var height = parseFloat(style.maxHeight) - parseFloat(style.borderTopWidth) - parseFloat(style.borderBottomWidth);
      if (height > 0) {
        var available = frame.getBoundingClientRect().width - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
        var limit = height * picture.naturalWidth / picture.naturalHeight * sizes[at] / 100;
        if (limit >= 1 && limit < available * sizes[at] / 100) { width = 'min(' + width + ', ' + Math.floor(limit) + 'px)'; }
      }
    }
    sheet.style.width = width;
  }
  function zoom(step) {
    at = step === 0 ? 0 : Math.max(0, Math.min(sizes.length - 1, at + step));
    sizeSheet();
    if (at === 0) { frame.scrollLeft = 0; frame.scrollTop = 0; }
    controls();
  }
  function button(text, step) { return el('button', { type: 'button', 'class': 'btn quiet', text: text, on: { click: function () { zoom(step); } } }); }
  var out = button(t('map.out'), -1);
  var into = button(t('map.in'), 1);
  var whole = button(t('map.whole'), 0);
  var printMap = el('button', { type: 'button', 'class': 'btn quiet', text: t('guide.print'), on: { click: function () { window.print(); } } });
  var placeStatus = el('p', { role: 'status', 'aria-atomic': 'true' });
  var places = map && map.places && map.places.length ? el('section', {}, [el('h2', { text: t('map.places') }), el('ol', { 'class': 'places' }, map.places.map(function (place) {
    var control = el('button', {
      type: 'button', 'class': 'link-card', on: {
        click: function () {
          marker.hidden = false;
          placeStatus.textContent = t('map.places') + ': ' + pick(place.name);
          marker.style.left = place.x + '%';
          marker.style.top = place.y + '%';
          marker.scrollIntoView({ block: 'center', inline: 'center' });
        }
      }
    }, el('span', { 'class': 'link-copy' }, [el('strong', { text: pick(place.name) }), place.detail ? el('span', { text: pick(place.detail) }) : null]));
    placeButtons.push(control);
    return el('li', {}, control);
  }))]) : null;
  function load() {
    var move = document.activeElement === retry;
    ready = false;
    frame.hidden = true; status.hidden = false; retry.hidden = true;
    message.setAttribute('role', 'status'); message.textContent = t('map.loading');
    controls();
    if (move) { message.focus({ preventScroll: true }); }
    var next = el('img', { alt: t('map.alt', { title: pick(item.title) }), 'data-testid': 'map-picture' });
    var pending = true;
    var deadline = window.setTimeout(function () {
      fail();
      next.removeAttribute('src');
    }, 30000);
    function finish() {
      if (picture !== next || !pending) { return false; }
      pending = false;
      window.clearTimeout(deadline);
      return true;
    }
    next.addEventListener('load', function () {
      if (!finish()) { return; }
      var focused = document.activeElement === message;
      ready = true; frame.hidden = false; status.hidden = true; sizeSheet(); controls();
      if (focused) { frame.focus({ preventScroll: true }); }
    });
    function fail() {
      if (!finish()) { return; }
      var focused = document.activeElement === message;
      ready = false; frame.hidden = true; status.hidden = false; retry.hidden = false;
      message.setAttribute('role', 'alert'); message.textContent = t('map.failed');
      controls();
      if (focused) { retry.focus({ preventScroll: true }); }
    }
    next.addEventListener('error', fail);
    if (picture) { sheet.replaceChild(next, picture); } else { sheet.insertBefore(next, marker); }
    picture = next;
    picture.src = address;
  }
  zoom(0);
  load();
  return el('div', {}, [
    el('div', { 'class': 'row no-print' }, [into, out, whole, printMap]),
    status, frame, places ? placeStatus : null,
    map ? el('p', { 'class': 'hint', text: [pick(map.area), map.scale, t('map.north.' + map.north), mapDrawingLabel(map)].filter(Boolean).join(' · ') }) : null,
    places
  ]);
}

/* A missing index is not an empty list. The catalog says which indexes
   exist, but their contents are known only after each one was read. */
function mapsPresentation() {
  return publishedList(packageItems(function (item) { return item.kind === 'map' || item.section === 'maps'; }));
}

function publishedList(items) {
  var catalog = known.catalog, state = known.state, status = null;
  var unresolved = catalog && (catalog.content.storage === 'error' || catalog.packages.some(function (entry) {
    var key = packageKey(entry);
    return !known.packages[key] || known.packages[key].problem || known.packageLoading[key];
  }));
  if (state === 'loading' || (known.catalogLoading && (state !== 'live' || unresolved))) { status = 'loading'; }
  else if (state === 'none' || !catalog) { status = 'unreachable'; }
  else if (state === 'saved') { status = 'saved'; }
  else if (catalog.content.storage === 'none') { status = 'nocard'; }
  else if (catalog.content.storage === 'error') { status = 'storage'; }
  else if (catalog.packages.some(function (entry) {
    var key = packageKey(entry);
    return !known.packages[key] || known.packageLoading[key];
  })) { status = 'loading'; }
  else if (catalog.packages.some(function (entry) { return known.packages[packageKey(entry)].problem; })) { status = 'incomplete'; }
  else if (!items.length) { status = 'none'; }
  var key = JSON.stringify([status, items.map(function (found) { return [packageKey(found.entry), found.item.id]; })]);
  return { items: items, status: status, key: key };
}

function mapsParts(view) {
  var parts = [];
  if (view.status) {
    var retry = ['unreachable', 'saved', 'storage', 'incomplete'].indexOf(view.status) !== -1;
    var showGuides = !view.items.length;
    var words = { loading: 'maps.loading', unreachable: 'maps.unreachable', saved: 'maps.saved', nocard: 'maps.nocard',
      storage: 'maps.storage', incomplete: 'maps.incomplete', none: 'maps.none' };
    parts.push(el('div', { 'class': 'card', 'data-testid': 'maps-status', 'data-state': view.status }, [
      el('p', { role: retry ? 'alert' : 'status', 'data-testid': view.items.length ? null : 'no-maps', text: t(words[view.status]) }),
      retry ? el('button', { type: 'button', 'class': 'btn', 'data-testid': 'maps-retry', text: t('maps.retry'), on: { click: refresh } }) : null,
      showGuides ? el('p', { 'class': 'row' }, el('a', { 'class': 'btn quiet', href: '#view=guides', text: t('guide.builtin') })) : null
    ]));
  }
  if (view.items.length) { parts.push(el('h2', { text: t('item.card') }), el('div', { 'class': 'link-list' }, view.items.map(function (found) { return packageItemCard(found, true); }))); }
  return parts;
}

function mapsView() {
  var view = mapsPresentation();
  return { title: t('topic.maps'), parts: [el('div', { id: 'maps-results', 'data-maps-key': view.key }, mapsParts(view))] };
}

/* Update only the results when they actually changed, and keep a keyboard
   user's place on an unchanged map or retry button. */
function updateMaps() {
  var place = byId('maps-results'), view = mapsPresentation();
  if (!place || place.getAttribute('data-maps-key') === view.key) { return; }
  var active = document.activeElement, inside = place.contains(active);
  var href = inside && active.getAttribute('href');
  var retry = inside && active.getAttribute('data-testid') === 'maps-retry';
  add(clear(place), mapsParts(view));
  place.setAttribute('data-maps-key', view.key);
  if (inside) {
    var next = retry ? place.querySelector('[data-testid="maps-retry"]') : null;
    if (href) { Array.prototype.forEach.call(place.querySelectorAll('a[href]'), function (link) { if (link.getAttribute('href') === href) { next = link; } }); }
    (next || byId('page-title')).focus({ preventScroll: true });
  }
}

/* ---- Topics ---- */
function topicView(id) {
  if (id === 'notices') { return noticesView(); }
  if (id === 'messages') { return boardView(); }
  if (id === 'safety') { return safetyView(); }
  if (id === 'meet') { return meetView(); }
  if (id === 'bookmark') { return bookmarkView(); }
  if (id === 'maps') { return mapsView(); }
  if (id === 'calculators') { return { title: t('topic.calculators'), parts: calculators() }; }
  if (id === 'games') { return { title: t('topic.games'), parts: games() }; }
  if (!TOPICS.some(function (topic) { return topic.id === id; })) { return missingView(); }

  var parts = [];
  if (GUIDE_SECTIONS.indexOf(id) !== -1) {
    var document = currentGuides();
    if (!document) { parts.push(guidesMissing()); } else {
      if (id === 'guides' && document.guides.length) { parts.push(el('h2', { text: t('guide.builtin') })); }
      parts.push(el('div', { 'class': 'link-list' }, document.guides.filter(function (guide) { return guide.section === id; }).map(guideCard)));
      if (id === 'guides') {
        GUIDE_SECTIONS.filter(function (section) { return section !== 'guides'; }).forEach(function (section) {
          var list = document.guides.filter(function (guide) { return guide.section === section; });
          if (list.length) { parts.push(el('details', { 'class': 'card' }, [el('summary', { text: t('topic.' + section) + ' (' + list.length + ')' }), el('div', { 'class': 'link-list' }, list.map(guideCard))])); }
        });
      }
    }
  }
  if (id === 'downloads') { parts.push(offlineCard()); }
  var view = topicPackages(id);
  parts.push(el('div', { id: 'topic-packages', 'data-list': view.key, hidden: !view.status && !view.items.length }, topicPackageParts(view)));
  return { title: t('topic.' + id), parts: parts };
}

function topicPackages(id) {
  var items = packageItems(function (item) { return item.section === id || (id === 'downloads' && item.kind === 'download'); });
  if (id === 'downloads') { return publishedList(items); }
  return { items: items, key: JSON.stringify(items.map(function (found) { return [packageKey(found.entry), found.item.id]; })) };
}

function topicPackageParts(view) {
  var parts = [];
  if (view.status) {
    var words = { loading: 'downloads.loading', unreachable: 'downloads.unreachable', saved: 'downloads.saved',
      nocard: 'downloads.nocard', storage: 'downloads.storage', incomplete: 'downloads.incomplete', none: 'downloads.none' };
    var retry = ['unreachable', 'saved', 'storage', 'incomplete'].indexOf(view.status) !== -1;
    parts.push(el('div', { 'class': 'card' }, [
      el('p', { role: 'status', text: t(words[view.status]) }),
      retry ? el('button', { type: 'button', 'class': 'btn', 'data-testid': 'downloads-retry', text: t('search.retry'), on: { click: refresh } }) : null
    ]));
  }
  if (view.items.length) { parts.push(el('h2', { text: t('item.card') }), el('div', { 'class': 'link-list' }, view.items.map(itemCard))); }
  return parts;
}

/* With no packages left, no index response follows the catalog. Keep built-in sections open. */
function updateTopicPackages(id) {
  var place = byId('topic-packages'), view = topicPackages(id);
  if (!place || place.getAttribute('data-list') === view.key) { return; }
  var previous = discoveryFocus(place);
  add(clear(place), topicPackageParts(view));
  place.hidden = !view.status && !view.items.length;
  place.setAttribute('data-list', view.key);
  restoreDiscoveryFocus(place, previous);
}

function noticesView() {
  var list = orderNotices(currentNotices());
  var empty = known.state === 'none' ? t('notice.unreachable') : t('notice.none');
  return { title: t('topic.notices'), parts: [known.state === 'loading' ? el('p', { 'class': 'card', text: t('loading') }) : list.length ? el('div', { 'class': 'notices' }, list.map(function (notice) { return noticeCard(notice, false); })) : el('p', { 'class': 'card', text: empty })] };
}

function offlineCard() {
  return el('section', { 'class': 'card' }, [
    el('h2', { text: t('offline.title') }),
    el('p', { text: t('offline.about') }),
    el('p', { 'class': 'row' }, [
      el('a', { 'class': 'btn', href: 'offline.html', download: 'life-raft-essentials.html', text: t('offline.save') }),
      el('a', { 'class': 'btn quiet', href: 'offline.html', text: t('offline.open') })
    ])
  ]);
}

function bookmarkView() {
  return {
    title: t('topic.bookmark'), parts: [
      el('section', { 'class': 'card' }, [
        el('ol', { 'class': 'steps' }, ['1', '2', '3', '4'].map(function (n) { return el('li', { text: t('bookmark.step' + n) }); })),
        el('p', { 'class': 'addresses' }, [el('strong', { text: 'http://liferaft/' }), el('strong', { text: 'http://{{address}}/' })])
      ]),
      offlineCard(),
      el('section', { 'class': 'card qr-card' }, [
        el('h2', { text: t('bookmark.other') }), el('p', { text: t('bookmark.other.text') }),
        el('img', { 'class': 'qr', src: CONFIG.portalCode, width: '200', height: '200', alt: t('bookmark.code') })
      ]),
      el('section', { 'class': 'card' }, [
        el('h2', { text: t('bookmark.problems') }),
        el('ul', { 'class': 'list' }, ['1', '2', '3', '4'].map(function (n) { return el('li', { text: t('bookmark.problem' + n) }); })),
        el('h2', { text: t('how.title') }),
        el('ul', { 'class': 'list', id: 'how' }, [t('how.what'), t('how.internet'), t('how.notices'), t('how.back'), t('how.leave')].map(function (words) { return el('li', { text: words }); })),
        el('h3', { text: t('how.guest') }),
        el('p', { text: t('how.files') }),
        el('p', { 'class': 'row' }, [
          el('a', { 'class': 'btn quiet', href: '#view=first_aid', text: t('topic.first_aid') }),
          el('a', { 'class': 'btn quiet', href: '#view=downloads', text: t('topic.downloads') })
        ]),
        el('details', {}, [
          el('summary', { text: t('how.owner') }),
          el('p', { text: t('how.packs') }),
          el('p', { text: t('how.larger') })
        ])
      ])
    ]
  };
}

function discoveryFocus(place) {
  var active = document.activeElement;
  if (!place.contains(active)) { return null; }
  return { href: active.getAttribute('href'), text: active.textContent, action: active.getAttribute('data-testid') };
}

function restoreDiscoveryFocus(place, previous) {
  if (!previous) { return; }
  var next = null, sameLink = null;
  Array.prototype.forEach.call(place.querySelectorAll('a[href], button[data-testid]'), function (element) {
    if (previous.action && element.getAttribute('data-testid') === previous.action) { next = element; }
    if (previous.href && element.getAttribute('href') === previous.href) {
      sameLink = element;
      if (element.textContent === previous.text) { next = element; }
    }
  });
  (next || sameLink || byId('page-title')).focus({ preventScroll: true });
}

function searchPresentation(query, filter) {
  var collections = [], count = { total: 0 };
  var hits = search(query, filter, collections, count), content = discoveryCatalogState();
  /* A live Mini without a card can still search everything it lists. */
  if (known.state === 'live' && known.catalog && known.catalog.content.storage === 'none' && !known.catalog.packages.length) { content = 'ready'; }
  if (content === 'ready') {
    if (known.catalog.packages.some(function (entry) { return discoveryIndexState(entry) === 'loading'; })) { content = 'loading'; }
    else if (known.catalog.packages.some(function (entry) { return discoveryIndexState(entry) === 'unavailable'; })) { content = 'unavailable'; }
  }
  var guides = currentGuides() ? 'ready' : known.guidesProblem ? 'unavailable' : 'loading';
  var status = content === 'loading' || guides === 'loading' ? 'loading' : content === 'unavailable' || guides === 'unavailable' ? 'incomplete' : null;
  var retry = content === 'unavailable';
  var key = JSON.stringify([status, retry, guides, filter, collections, count.total, hits.map(function (hit) { return [hit.href, hit.title, hit.summary, hit.kind]; })]);
  return { hits: hits, total: count.total, status: status, retry: retry, key: key, collections: collections, filter: filter };
}

function searchParts(query, view) {
  var hits = view.hits;
  var words = hits.length ? t2('search.found', hits.length) : t(view.status ? 'search.partial.zero' : 'search.nothing', { query: query });
  if (view.total > hits.length) {
    words = t('search.limited', { shown: formatNumber(hits.length), total: formatNumber(view.total) });
  }
  if (!hits.length && view.filter) {
    var selected = view.filter.collection;
    var missing = selected && !view.collections.some(function (one) { return one.id === selected; });
    words = missing ? t('reading.unavailable') + '. ' + t('reading.reset', {
      filters: t('reading.filters'), clear: t('reading.clear')
    }) : t('reading.none');
  }
  var parts = [el('p', { role: 'status', 'data-testid': 'search-count', text: words })];
  if (view.status) {
    parts.push(el('div', { 'class': 'card', 'data-testid': 'search-status', 'data-state': view.status }, [
      el('p', { role: view.status === 'loading' ? 'status' : 'alert', text: t(view.status === 'loading' ? 'search.checking' : 'search.incomplete') }),
      view.retry ? el('button', { type: 'button', 'class': 'btn', 'data-testid': 'search-retry', text: t('search.retry'), on: { click: refresh } }) : null
    ]));
  }
  if (hits.length) { parts.push(el('div', { 'class': 'link-list', 'data-testid': 'search-results-list' }, hits.map(function (hit) { return linkCard(hit.href, hit.title, hit.summary, null, hit.kind); }))); }
  if (!currentGuides()) { parts.push(guidesMissing()); }
  return parts;
}

/* Keep native controls outside the changing results. A new search starts unfiltered. */
function readingOptions(collections, selected) {
  var options = [el('option', { value: '', text: t('reading.any') })];
  collections.forEach(function (one) {
    options.push(el('option', { value: one.id, text: one.title + ' (' + one.id + ')' }));
  });
  if (selected && !collections.some(function (one) { return one.id === selected; })) {
    options.push(el('option', { value: selected, text: t('reading.unavailable') }));
  }
  return options;
}

function readingControls(query, collections) {
  function change() { updateSearch(query); }
  var format = el('select', { id: 'reading-format', value: '', on: { change: change } },
    [el('option', { value: '', text: t('reading.any') })].concat(['epub', 'pdf', 'txt'].map(function (ext) {
      return el('option', { value: ext, text: ext.toUpperCase() });
    })));
  var collection = el('select', { id: 'reading-collection', value: '', on: { change: change } }, readingOptions(collections));
  return el('details', { id: 'reading-controls', 'class': 'card', hidden: !collections.length, 'data-options': JSON.stringify([collections, '']) }, [
    el('summary', { id: 'reading-summary', text: t('reading.filters') }),
    el('div', { 'class': 'fields' }, [
      el('div', {}, [el('label', { 'for': format.id, text: t('reading.format') }), format]),
      el('div', {}, [el('label', { 'for': collection.id, text: t('reading.collection') }), collection])
    ]),
    el('button', { id: 'reading-clear', type: 'button', 'class': 'btn quiet', on: { click: function () {
      format.value = ''; collection.value = ''; change();
      if (!byId('reading-controls').hidden) { format.focus(); }
    } }, text: t('reading.clear') })
  ]);
}

function searchView(query) {
  var view = searchPresentation(query);
  return { title: t('search.title', { query: query }), parts: [
    el('div', { id: 'search-results', 'data-search-key': view.key }, [readingControls(query, view.collections),
      el('div', { id: 'search-matches' }, searchParts(query, view))])
  ], search: true };
}

function updateSearch(query) {
  var results = byId('search-results');
  if (!results) { return; }
  var format = byId('reading-format').value, select = byId('reading-collection');
  var selected = select.value;
  var filter = format || selected ? { format: format, collection: selected } : undefined;
  var view = searchPresentation(query, filter);
  if (results.getAttribute('data-search-key') === view.key) { return; }
  var place = byId('search-matches'), controls = byId('reading-controls');
  var hide = !filter && !view.collections.length;
  var focusTitle = hide && !controls.hidden && controls.contains(document.activeElement);
  var chosen = view.collections.filter(function (one) { return one.id === selected; })[0];
  var options = JSON.stringify([view.collections, chosen ? '' : selected]);
  if (controls.getAttribute('data-options') !== options) {
    add(clear(select), readingOptions(view.collections, selected));
    select.value = selected;
    controls.setAttribute('data-options', options);
  }
  controls.hidden = hide;
  if (focusTitle) { byId('page-title').focus({ preventScroll: true }); }
  var label = chosen ? chosen.title + ' (' + chosen.id + ')' : selected && t('reading.unavailable');
  byId('reading-summary').textContent = [t('reading.filters'), format.toUpperCase(), label].filter(Boolean).join(' · ');
  var previous = discoveryFocus(place);
  add(clear(place), searchParts(query, view));
  results.setAttribute('data-search-key', view.key);
  restoreDiscoveryFocus(place, previous);
}
