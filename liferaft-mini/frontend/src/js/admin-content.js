/* The content tab: the built-in guides, the space on the card and the packages on it. */

var packageLists = {};   /* what each package holds, by the sha-256 of its manifest */
var listsBusy = false;
var queuedLists = null;

function languageName(code) {
  try { return new Intl.DisplayNames([language], { type: 'language' }).of(code); } catch (e) { return code; }
}
function unique(list) { return list.filter(function (one, at) { return list.indexOf(one) === at; }); }
function everything(lists) { return lists.reduce(function (all, list) { return all.concat(list); }, []); }
function languagesOf(items) { return unique(everything(items.map(function (item) { return item.languages; }))).map(languageName); }
function mapsOf(items) { return items.filter(function (item) { return item.kind === 'map'; }).map(function (item) { return pick(item.title); }); }

/* Lists are read one after another: the Mini reads them from the card. */
function readLists() {
  if (!owner.state || owner.tab !== 'content' || contentCardCapability() === 'no') { return; }
  if (cardScan && cardScan.id === 'content-message') { return; }
  if (listsBusy) { queuedLists = packageLists; return; }
  var cache = packageLists;
  queuedLists = null;
  var next = owner.state.content.packages.filter(function (one) { return one.state !== 'damaged' && !packageLists[one.manifest_sha256]; })[0];
  if (!next) { return; }
  listsBusy = true;
  send('GET', 'package-index/' + next.id, undefined, 'content-index.json').then(function (index) {
    if (index.package !== next.id || index.version !== next.version) { throw new Problem('invalid', 200); }
    return { items: index.items };
  }).then(null, function () { return { problem: true }; }).then(function (known) {
    listsBusy = false;
    // A manual scan replaces the cache. Only resume if the new list requested a read.
    if (cache !== packageLists) {
      if (queuedLists === packageLists) { readLists(); }
      return;
    }
    cache[next.manifest_sha256] = known;
    showList(next);
    readLists();
  });
}

/* Fills in one package's details and the card's summary, without drawing the whole list again. */
function showList(one) {
  var list = byId('package-list');
  if (!list || !owner.state) { return; }
  var place = list.querySelector('[data-details="' + one.manifest_sha256 + '"]');
  if (place) { add(clear(place), packageDetails(one)); }
  add(clear(byId('storage-summary')), storageSummary());
}

function storageSummary() {
  var storage = owner.state.status.storage;
  var content = owner.state.content;
  var capability = contentCardCapability();
  if (capability === 'no') { return [el('p', { text: t('storage.unsupported') })]; }
  var parts = [];
  if (capability === 'unverified') {
    parts.push(el('p', { text: t('storage.unverified') }));
    if (storage.state === 'none') { return parts; }
  }
  parts.push(el('p', { text: t('storage.' + storage.state) }));
  if (storage.state !== 'ok') { return parts; }
  /* The card scan and the free-space measurement can succeed independently. */
  var measured = Number.isFinite(storage.total_bytes) && Number.isFinite(storage.free_bytes);
  var known = content.packages.filter(function (one) { return one.state !== 'damaged'; }).map(function (one) { return packageLists[one.manifest_sha256]; }).filter(function (list) { return list && !list.problem; });
  var items = everything(known.map(function (list) { return list.items; }));
  var languages = languagesOf(items);
  var maps = mapsOf(items);
  if (measured) {
    parts.push(el('progress', { max: String(storage.total_bytes), value: String(storage.total_bytes - storage.free_bytes), 'aria-label': t('content.bar') }));
  }
  parts.push(facts([
    [t('content.free'), measured ? t('content.space', { free: formatBytes(storage.free_bytes), total: formatBytes(storage.total_bytes) }) : t('reason.unknown')],
    [t('content.used'), content.unreadable ? t('reason.unknown') : formatBytes(content.packages.reduce(function (sum, one) { return sum + one.size_bytes; }, 0))],
    languages.length ? [t('content.all_languages'), languages.join(', ')] : null,
    maps.length ? [t('content.all_maps'), maps.join(', ')] : null
  ]));
  if (content.unreadable) { parts.push(el('p', { 'class': 'callout caution', text: t2('content.unreadable', content.unreadable) })); }
  return parts;
}

/* Review the reading formats declared by the local index. No file reads. */
function readingReview(one, items) {
  function readable() {
    var state = owner.state;
    return state && state.status && state.status.storage && state.status.storage.state === 'ok' &&
      contentCardCapability() !== 'no' && state.content.packages.some(function (entry) {
        return entry.id === one.id && entry.manifest_sha256 === one.manifest_sha256 && entry.state !== 'damaged';
      });
  }
  if (!readable()) { return null; }
  var formats = [], titles = [];
  items.forEach(function (item) {
    if (item.kind !== 'document' && item.kind !== 'download') { return; }
    var files = [];
    Object.keys(item.files || {}).forEach(function (code) {
      var file = item.files[code], match = /\.(epub|pdf|txt)$/i.exec(file.path);
      if (!match) { return; }
      var format = match[1].toUpperCase();
      if (formats.indexOf(format) < 0) { formats.push(format); }
      files.push({ code: code, format: format, size: file.size });
    });
    if (files.length) { titles.push({ item: item, files: files }); }
  });
  if (!titles.length) { return null; }
  var summary = pick(one.title) + ' [' + one.id + '] · ' + formats.join(', ') + ' · ' + formatBytes(one.size_bytes);
  var filled = false;
  var details = el('details', { 'data-review': one.id + ':' + one.manifest_sha256, on: { toggle: function () {
    if (!details.open || filled || details.isConnected === false || !readable() ||
        !packageLists[one.manifest_sha256] || packageLists[one.manifest_sha256].items !== items) { return; }
    filled = true;
    var current = owner.state && owner.state.status && owner.state.status.storage;
    if (current && current.state === 'ok' && Number.isFinite(current.free_bytes) && Number.isFinite(current.total_bytes)) {
      add(details, el('p', { text: t('content.free') + ' · ' + t('content.space', {
        free: formatBytes(current.free_bytes), total: formatBytes(current.total_bytes)
      }) }));
    }
    add(details, el('ul', { 'class': 'list' }, titles.map(function (title) {
      return el('li', {}, [
        el('strong', { text: pick(title.item.title), lang: pickLanguage(title.item.title) }),
        el('div', { text: title.files.map(function (file) {
          return [file.code === 'any' ? null : languageName(file.code), file.format, formatBytes(file.size)].filter(Boolean).join(' · ');
        }).join(' · ') }),
        el('div', { 'class': 'hint', text: t('content.licences', { list: title.item.license }) })
      ]);
    })));
  } } }, el('summary', { text: summary }));
  return details;
}

function packageDetails(one) {
  var parts = [el('p', { 'class': 'hint', text: t('content.publisher', { publisher: one.publisher, date: formatDay(one.created) }) })];
  var known = packageLists[one.manifest_sha256];
  if (one.state === 'damaged' || !known) { return parts; }
  if (known.problem) { return parts.concat(el('p', { 'class': 'hint', text: t('content.no_list') })); }
  var review = readingReview(one, known.items);
  if (review) { parts.push(review); }
  var languages = languagesOf(known.items);
  var maps = mapsOf(known.items);
  var kinds = ['guide', 'article', 'map', 'document', 'download'].map(function (kind) {
    var count = known.items.filter(function (item) { return item.kind === kind; }).length;
    return count ? t('kind.' + kind + (count === 1 ? '.one' : '.many'), { n: formatNumber(count) }) : null;
  }).filter(Boolean);
  var licences = unique(known.items.map(function (item) { return item.license; }));
  parts.push(el('p', { 'class': 'hint', text: t('content.languages', { list: languages.join(', ') }) }));
  if (maps.length) { parts.push(el('p', { 'class': 'hint', text: t('content.maps', { list: maps.join(', ') }) })); }
  if (kinds.length) { parts.push(el('p', { 'class': 'hint', text: t('content.kinds', { list: kinds.join(', ') }) })); }
  parts.push(el('p', { 'class': 'hint', text: t('content.licences', { list: licences.join(', ') }) }));
  return parts;
}

function fillPackages() {
  if (!byId('package-list')) { return; }
  var invitation = byId('upload-added');
  if (invitation && !canPublishArrival()) {
    arriving = null;
    invitation.remove();
  }
  /* Polls replace the rows. Keep only reviews of the very same manifest. */
  var list = byId('package-list'), opened = [], focused = null;
  var active = list.firstChild && document.activeElement;
  var actionKey = active && active.getAttribute && active.getAttribute('data-package-focus');
  function reviews(visit) {
    if (list.firstChild) { Array.prototype.forEach.call(list.querySelectorAll('[data-review]'), visit); }
  }
  reviews(function (detail) {
    var key = detail.getAttribute('data-review');
    if (detail.open) { opened.push(key); }
    if (detail.firstChild === document.activeElement) { focused = key; }
  });
  add(clear(list), packageRows());
  var target = null;
  reviews(function (detail) {
    var key = detail.getAttribute('data-review');
    if (opened.indexOf(key) !== -1) { detail.open = true; }
    if (key === focused) { target = detail.firstChild; }
  });
  if (actionKey) {
    Array.prototype.forEach.call(list.querySelectorAll('[data-package-focus]'), function (button) {
      if (button.getAttribute('data-package-focus') === actionKey) { target = button; }
    });
  }
  if (focused || actionKey) { (target || byId('tab-title')).focus(); }
  add(clear(byId('storage-summary')), storageSummary());
  readLists();
}

function packageRows() {
  var capability = contentCardCapability();
  if (capability === 'no') { return [el('p', { text: t('content.builtin') })]; }
  var list = owner.state.content.packages;
  if (!list.length) {
    var state = owner.state.status.storage.state;
    var message = 'content.unavailable';
    if (state === 'ok' && !owner.state.content.unreadable) { message = 'content.empty'; }
    if (state !== 'ok' && capability !== 'unverified') { message = 'storage.' + state; }
    return [el('p', { text: t(message) })];
  }
  return list.map(function (one) {
    var place = el('p', { 'class': 'message', hidden: true });
    var ask = el('div', {});
    function set(visibility) { press(place, send('PUT', 'packages/' + one.id, { visibility: visibility, manifest_sha256: one.manifest_sha256 })).then(fillPackages, quietly); }
    function remove() {
      press(place, send('DELETE', 'packages/' + one.id, { manifest_sha256: one.manifest_sha256 })).then(function () {
        fillPackages();
        forgetCardScanNotice('content-message');
        say(byId('content-message'), t('content.deleted'), 'good');
        byId('content-message').focus();
      }, quietly);
    }
    var focusKey = one.id + ':' + one.manifest_sha256;
    var packageName = pick(one.title) + ' ' + one.version + ' [' + one.id + ']';
    var action = one.state === 'public' || one.state === 'checking' ? el('button', { type: 'button', 'class': 'btn quiet', 'data-withdraw': one.id, 'data-package-focus': 'withdraw:' + focusKey, text: t('content.withdraw'), 'aria-label': t('content.withdraw') + ' ' + packageName, on: { click: function () { set('private'); } } })
      : canPublishPackage(one) ? el('button', { type: 'button', 'class': 'btn', 'data-publish': one.id, 'data-package-focus': 'publish:' + focusKey, text: t('content.publish'), 'aria-label': t('content.publish') + ' ' + packageName, on: { click: function () { set('public'); } } }) : null;
    var removal = el('button', { type: 'button', 'class': 'btn quiet', 'data-delete': one.id, 'data-package-focus': 'delete:' + focusKey, text: t('content.delete'), 'aria-label': t('content.delete') + ' ' + packageName, on: { click: function () {
      askFirst(ask, t('content.delete_ask', { title: packageName, size: formatBytes(one.size_bytes) }), t('content.delete_yes'), remove, function () {
        /* Verification may have finished while this prompt held back the list redraw. */
        if (!ask.isConnected || !owner.state || owner.state.content.packages === list) { return; }
        var rows = byId('package-list');
        if (!rows || rows.querySelector('[role="alertdialog"]')) { return; }
        fillPackages();
        var same = owner.state.content.packages.some(function (entry) {
          return entry.id === one.id && entry.manifest_sha256 === one.manifest_sha256;
        });
        var target = same && rows.querySelector('[data-delete="' + one.id + '"]');
        (target || byId('tab-title')).focus();
      });
    } } });
    return el('article', { 'class': 'package', 'data-package': one.id, 'data-state': one.state }, [
      el('h3', { text: packageName, lang: pickLanguage(one.title) }), el('p', {}, el('span', { 'class': 'tag state-' + one.state, text: t('state.' + one.state) + (one.state === 'checking' ? ' (' + one.checked_files + '/' + one.files + ')' : '') })),
      el('p', { 'class': 'hint', text: [t('content.files', { n: formatNumber(one.files) }), formatBytes(one.size_bytes), t('signature.' + one.signature)].join(' · ') }),
      el('div', { 'data-details': one.manifest_sha256 }, packageDetails(one)), place, el('p', { 'class': 'row' }, [action, removal]), ask
    ]);
  });
}

function showCheckProblem(message, retry) {
  if (!message || !retry) { return; }
  say(message, checkProblem ? explain(checkProblem) : '', 'bad');
  retry.hidden = !checkProblem;
  retry.disabled = checkBusy;
}

function contentCardCapability() {
  var device = owner.state.device;
  return device && device.capabilities && device.capabilities.card;
}

PANELS.content = function () {
  var state = owner.state;
  var details = [facts([[t('fact.version'), state.content.core_version], [t('content.checked'), formatDay(state.content.core_verified)]])];
  var capability = contentCardCapability();
  if (capability === 'no') {
    details.push(el('a', { 'class': 'btn quiet', href: CONFIG.pages.guest + '#view=guides', target: '_blank',
      rel: 'noopener noreferrer', text: t('guest_page') + ' · ' + t('content.core') }));
    return [card(t('content.core'), details), card(t('part.card'), storageSummary().concat(packageRows()))];
  }
  /* Retry failed lists once when the panel opens, never in the read loop. */
  Object.keys(packageLists).forEach(function (key) {
    if (packageLists[key].problem) { delete packageLists[key]; }
  });
  var place = el('p', { 'class': 'message', id: 'content-message', tabindex: '-1', hidden: true });
  var uploadPlace = el('p', { 'class': 'message', id: 'upload-message', hidden: true });
  var checkMessage = el('p', { 'class': 'message', id: 'check-message', hidden: true });
  var retry = el('button', { type: 'button', 'class': 'btn quiet', id: 'check-retry', text: t('again'), hidden: true, on: { click: function () { if (checkProblem) { readCheckState(); } } } });
  showCheckProblem(checkMessage, retry);
  showCardScanNotice(place);
  showCardScanNotice(uploadPlace);
  setTimeout(readLists, 0);   /* after the panel is on the page */
  return [
    card(t('content.core'), details),
    card(capability === 'unverified' ? t('part.card') : t('content.storage'), [el('div', { id: 'storage-summary' }, storageSummary())]),
    card(t('upload.title'), [
      el('details', {}, [
        el('summary', { text: t('upload.source') }),
        el('p', { text: t('upload.local') }),
        el('p', { text: t('upload.planning') })
      ]),
      el('div', { id: 'incoming' }, incomingParts()), uploadPlace
    ]),
    checkMessage, retry,
    card(t('content.card'), [
      el('p', { text: t('content.text') }), el('div', { id: 'package-list', 'class': 'rows' }, packageRows()), place,
      el('button', { type: 'button', 'class': 'btn quiet', id: 'scan', text: capability === 'unverified' ? t('again') : t('content.scan'), disabled: Boolean(cardScan || sending), on: { click: scanContentCard } })
    ])
  ];
};
