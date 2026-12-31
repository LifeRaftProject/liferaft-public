/* What the guest page knows: the Mini's catalog, the built-in guides and the
   published packages. Three honest states, and no invented data in any of them:
     live   the Mini answered with a valid catalog
     saved  it doesn't answer now, the last valid catalog of this phone is shown with its age
     none   nothing valid is known, only the guides that came with the page   */

var CATALOG = '/api/v1/public/bootstrap';
var KEEP_CATALOG_MS = 24 * 3600 * 1000;
var REFRESH_MS = 60000;

var known = { state: 'loading', problem: null, catalog: null, receivedAt: 0, guides: {}, guidesProblem: null, packages: {}, catalogLoading: false, packageLoading: {} };
var changeListeners = [];
var generation = 0;
var running = null;
var failures = 0;
var timer = null;

function changed(what) { changeListeners.forEach(function (listener) { listener(what); }); }

/* Every request gets a number. An answer with an old number is ignored. */
function refresh() {
  generation += 1;
  var mine = generation;
  known.catalogLoading = true;
  known.packageLoading = {};
  changed('package-loading');
  clearTimeout(timer);
  if (running) { running.abort(); }
  running = window.AbortController ? new AbortController() : null;
  return call('GET', CATALOG, { answer: 'public-catalog.json', timeout: 8000, signal: running ? running.signal : null }).then(function (catalog) {
    if (mine !== generation) { return; }
    failures = 0;
    known.catalogLoading = false;
    known.state = 'live';
    known.problem = null;
    invalidRegion = false;
    reconcilePackageIndexes(known.catalog, catalog);
    known.catalog = catalog;
    known.receivedAt = Date.now();
    keep.set('catalog', { at: known.receivedAt, catalog: catalog });
    /* Mark every unresolved index before announcing the new catalog. */
    catalog.packages.forEach(function (entry) {
      var key = packageKey(entry);
      if (!known.packages[key] || known.packages[key].problem) { known.packageLoading[key] = true; }
    });
    changed('catalog');
    /* A successful visible reconnect can recover a guide fetch that failed
       during joining. Do not restart a live request or re-fetch a loaded guide. */
    if (!document.hidden && !known.guides[language] && guideRequests[language] === null) { loadGuides(language); }
    loadPackages(mine);
  }, function (problem) {
    if (mine !== generation) { return; }
    failures += 1;
    known.catalogLoading = false;
    known.problem = problem;
    /* A later timeout must not revive a number after an invalid catalog. */
    if (problem.kind === 'invalid') { invalidRegion = true; }
    if (!known.catalog) { useSavedCatalog(); } else { known.state = 'saved'; }
    if (known.catalog && Date.now() - known.receivedAt > KEEP_CATALOG_MS) { known.catalog = null; }
    if (!known.catalog) { known.state = 'none'; }
    changed('catalog');
  }).then(function () { if (mine === generation) { planRefresh(); } });
}

function useSavedCatalog() {
  var saved = keep.get('catalog');
  if (!saved || typeof saved.at !== 'number' || !checker.isValid('public-catalog.json', saved.catalog)) { return; }
  var age = Date.now() - saved.at;
  if (age < 0 || age > KEEP_CATALOG_MS) { keep.remove('catalog'); return; }
  known.catalog = saved.catalog;
  known.receivedAt = saved.at;
  known.state = 'saved';
}

/* Asks again after a minute, sooner after a failure, and never while the page is hidden. */
function planRefresh() {
  clearTimeout(timer);
  if (document.hidden) { return; }
  var wait = failures ? Math.min(REFRESH_MS, failures <= 3 ? failures * 2000 : 10000 * Math.pow(2, failures - 4)) : REFRESH_MS;
  timer = setTimeout(refresh, wait);
}

/* The Mini's time if it knows it, otherwise this phone's. */
function currentTime() {
  var catalog = known.catalog;
  if (catalog && catalog.time.unix !== null) { return catalog.time.unix + Math.max(0, Math.floor((Date.now() - known.receivedAt) / 1000)); }
  return Math.floor(Date.now() / 1000);
}

function currentNotices(level) {
  if (!known.catalog) { return []; }
  var now = currentTime();
  return known.catalog.announcements.filter(function (notice) {
    return (notice.expires === null || notice.expires > now) && (!level || notice.level === level);
  });
}

var invalidRegion = false;
function emergencyNumber() { return !invalidRegion && known.catalog ? known.catalog.region.emergency_number : null; }

/* Guides never name a number directly. The owner's region decides. */
function withNumber(text) { return text.replace(/\{emergency\}/g, emergencyNumber() || t('emergency.unknown')); }

/* ---- Guides ---- */
var guideRequests = {};
var reloadGuides = {};
function loadGuides(id) {
  if (known.guides[id]) { return Promise.resolve(known.guides[id]); }
  if (!guideRequests[id]) {
    var request = call('GET', CONFIG.guides[id], { answer: 'guide-document.json', timeout: 30000, cache: reloadGuides[id] ? 'reload' : 'default' }).then(function (document) {
      /* An explicit retry may have replaced this request in the meantime. */
      if (guideRequests[id] !== request) { return null; }
      var previous = currentGuides();
      delete reloadGuides[id];
      known.guides[id] = document;
      if (id === language) { known.guidesProblem = null; }
      /* A background preload must not close an open section. A newly usable fallback still redraws. */
      if (currentGuides() !== previous) { changed('guides'); }
      return document;
    }, function (problem) {
      if (guideRequests[id] !== request) { return null; }
      // Hashed guides are immutable. Refresh a bad cached response on the next retry.
      if (problem.kind === 'invalid' && problem.status >= 200 && problem.status < 300) { reloadGuides[id] = true; }
      guideRequests[id] = null;
      if (id === language) { known.guidesProblem = problem; changed('guides'); }
      return null;
    });
    guideRequests[id] = request;
  }
  return guideRequests[id];
}

/* Always a new request, even when an older one is still about to fail. */
function retryGuides() {
  guideRequests[language] = null;
  known.guidesProblem = null;
  changed('guides');
  loadGuides(language);
}

function currentGuides() { return known.guides[language] || known.guides.en || null; }
function findGuide(id) {
  var found = null;
  var document = currentGuides();
  if (document) { document.guides.forEach(function (guide) { if (guide.id === id) { found = guide; } }); }
  return found;
}

/* ---- Packages that the owner published from the memory card ---- */
function itemRouteParts(value) {
  var parts = value.split('/');
  return parts.length === 2 && parts[0] && parts[1] ? parts : null;
}

function packageKey(entry) { return entry.id + '@' + entry.version; }
function contentPath(id, file) { return 'content/' + id + '/' + file; }

/* Remember interrupted reads separately from completed indexes and failures. */
var pendingAttempts = {};

/* A live readable catalog can withdraw a package or identify a changed
   publication even when its version string is reused. A saved catalog or an
   unreadable card is not evidence of withdrawal; keep its cached entries until
   a readable catalog can establish what is current. */
function reconcilePackageIndexes(before, after) {
  if (after.content.storage !== 'ok') { pendingAttempts = {}; return; }
  var keepKeys = {};
  if (before && before.content.storage === 'ok' && before.boot === after.boot) {
    after.packages.forEach(function (entry) {
      var key = packageKey(entry);
      var prior = before.packages.filter(function (one) { return packageKey(one) === key; })[0];
      if (prior && prior.index === entry.index && prior.signed === entry.signed &&
          prior.manifest_sha256 === entry.manifest_sha256 &&
          JSON.stringify(prior.title) === JSON.stringify(entry.title)) { keepKeys[key] = true; }
    });
  }
  Object.keys(pendingAttempts).forEach(function (key) {
    if (!keepKeys[key]) { delete pendingAttempts[key]; }
  });
  Object.keys(known.packages).forEach(function (key) {
    if (!keepKeys[key]) { delete known.packages[key]; }
  });
}

/* One after the other, so that a small device isn't flooded. */
function loadPackages(mine) {
  var waiting = known.catalog.packages.filter(function (entry) { return !known.packages[packageKey(entry)] || known.packages[packageKey(entry)].problem; });
  /* A refresh can interrupt the queue after several timeouts. Try unread
     indexes first, then the oldest attempts, without changing display order. */
  var route = typeof readRoute === 'function' && readRoute();
  var target = route && route.name === 'item' && itemRouteParts(route.value);
  function lastAttempt(entry) {
    var key = packageKey(entry);
    if (pendingAttempts[key]) { return pendingAttempts[key]; }
    var loaded = known.packages[key];
    /* Open a bookmarked item first once. Failed reads return to the usual queue. */
    if (!loaded && target && entry.id === target[0]) { return -1; }
    return loaded && loaded.failedGeneration || 0;
  }
  waiting.sort(function (a, b) { return lastAttempt(a) - lastAttempt(b); });
  return waiting.reduce(function (before, entry) {
    return before.then(function () {
      if (mine !== generation) { return null; }
      var key = packageKey(entry);
      pendingAttempts[key] = mine;
      return call('GET', contentPath(entry.id, entry.index), { answer: 'content-index.json', timeout: 20000, signal: running ? running.signal : null }).then(function (index) {
        if (mine !== generation) { return; }
        if (index.package !== entry.id || index.version !== entry.version) { throw new Problem('invalid', 200); }
        known.packages[key] = { items: index.items, problem: null };
      }).then(null, function (problem) {
        if (mine !== generation) { return; }
        known.packages[key] = { items: [], problem: problem, failedGeneration: mine };
      }).then(function () {
        if (mine !== generation) { return; }
        delete pendingAttempts[key];
        delete known.packageLoading[key];
        changed('packages');
      });
    });
  }, Promise.resolve());
}

/* Everything published and not out of date. filter: function (item) */
function packageItems(filter) {
  var out = [];
  if (!known.catalog) { return out; }
  var today = new Date(currentTime() * 1000).toISOString().slice(0, 10);
  known.catalog.packages.forEach(function (entry) {
    var loaded = known.packages[packageKey(entry)];
    ((loaded && loaded.items) || []).forEach(function (item) {
      if ((!item.expires || item.expires >= today) && (!filter || filter(item))) { out.push({ entry: entry, item: item }); }
    });
  });
  return out;
}

function findItem(packageId, itemId) {
  return packageItems(function (item) { return item.id === itemId; }).filter(function (found) { return found.entry.id === packageId; })[0] || null;
}

/* The file for this language, or English, or the one that fits every language. */
function itemFile(item) {
  var file = item.files[language] || item.files.any || item.files.en || item.files[Object.keys(item.files)[0]];
  return file || null;
}

/* ---- Search in everything this page can open ---- */
function plain(text) {
  var lower = String(text).toLowerCase();
  return lower.normalize ? lower.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : lower;
}

function guideText(guide) {
  return guide.blocks.map(function (block) {
    if (block.text) { return block.text; }
    if (block.items) { return block.items.map(function (item) { return item.text || item; }).join(' '); }
    return block.columns.join(' ') + ' ' + block.rows.map(function (row) { return row.join(' '); }).join(' ');
  }).join(' ');
}

/* Map coverage comes from the published index, independent of guest location. */
function packageListingLabel(found) {
  var item = found.item, title = pick(found.entry.title);
  var area = item.kind === 'map' && item.map && pick(item.map.area);
  if (!area || area === title || area === pick(item.title) || area === pick(item.summary)) { return title; }
  return area + ' · ' + title;
}

function searchEntries(collections) {
  var out = [];
  var document = currentGuides();
  if (document) {
    document.guides.forEach(function (guide) {
      out.push({ href: '#guide=' + guide.id, title: guide.title, summary: guide.summary, words: (guide.keywords || []).join(' '), text: guideText(guide), kind: t('topic.' + guide.section) });
    });
  }
  packageItems().forEach(function (found) {
    var words = (found.item.keywords || []).concat(found.item.tags || []);
    var label = packageListingLabel(found), format = null;
    // Index only the format of the file this guest would open, never the path or contents.
    if (found.item.kind === 'document' || found.item.kind === 'download') {
      var file = found.item.files && itemFile(found.item);
      format = file && /\.(epub|pdf|txt)$/i.exec(file.path);
      if (format) {
        label = format[1].toUpperCase() + ' · ' + label;
        words.push(label);
        if (collections && (!collections.length || collections[collections.length - 1].id !== found.entry.id)) {
          collections.push({ id: found.entry.id, title: pick(found.entry.title) });
        }
      }
    }
    var map = found.item.kind === 'map' && found.item.map;
    if (map) {
      words.push(pick(map.area));
      (map.places || []).forEach(function (place) { words.push(pick(place.name)); });
    }
    out.push({
      href: '#item=' + found.entry.id + '/' + found.item.id, title: pick(found.item.title), summary: pick(found.item.summary),
      words: words.join(' '), text: '', kind: label, format: format && format[1].toLowerCase(), collection: found.entry.id
    });
  });
  currentNotices().forEach(function (notice) {
    out.push({ href: '#view=notices', title: pick(notice.title), summary: pick(notice.message), words: '', text: '', kind: t('topic.notices') });
  });
  var views = ['meet', 'calculators', 'maps', 'games', 'downloads', 'bookmark'];
  if (known.catalog && known.catalog.safety && known.catalog.safety.on) { views.unshift('safety'); }
  if (known.catalog && known.catalog.board && known.catalog.board.mode !== 'off') { views.push('messages'); }
  views.forEach(function (view) {
    out.push({ href: '#view=' + view, title: t('topic.' + view), summary: t('topic.' + view + '.about'), words: t('topic.' + view + '.words'), text: '', kind: t('search.tool') });
  });
  return out;
}

function search(query, filter, collections, count) {
  var words = plain(query).split(/[^a-z0-9]+/).filter(Boolean);
  /* A single letter says nothing next to a real word. */
  var longer = words.filter(function (word) { return word.length > 1 || /[0-9]/.test(word); });
  words = (longer.length ? longer : words).slice(0, 8);
  if (!words.length) { return []; }
  function points(entry, word) {
    var title = ' ' + plain(entry.title);
    var score = 0;
    if (title.indexOf(' ' + word) !== -1) { score += 12; } else if (title.indexOf(word) !== -1) { score += 6; }
    if ((' ' + plain(entry.words)).indexOf(' ' + word) !== -1) { score += 7; }
    if ((' ' + plain(entry.summary)).indexOf(' ' + word) !== -1) { score += 4; }
    if ((' ' + plain(entry.text)).indexOf(' ' + word) !== -1) { score += 1; }
    return score;
  }
  var filtered = filter && (filter.format || filter.collection);
  var entries = searchEntries(collections);
  if (filtered) {
    entries = entries.filter(function (entry) {
      return entry.format && (!filter.format || entry.format === filter.format) &&
        (!filter.collection || entry.collection === filter.collection);
    });
  }
  var scored = entries.map(function (entry) {
    var each = words.map(function (word) { return points(entry, word); });
    return { entry: entry, all: each.every(Boolean), total: each.reduce(function (a, b) { return a + b; }, 0) };
  }).filter(function (one) { return one.total > 0; });
  var complete = scored.filter(function (one) { return one.all; });
  var matches = filtered || complete.length ? complete : scored;
  if (count) { count.total = matches.length; }
  return matches.sort(function (a, b) { return b.total - a.total; }).slice(0, 30).map(function (one) { return one.entry; });
}
