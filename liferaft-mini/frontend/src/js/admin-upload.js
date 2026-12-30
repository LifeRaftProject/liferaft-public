/* Sends a package file (.lrpack) from this phone to the card, in pieces. The Mini keeps what has arrived, so a lost
   connection or a pause goes on where it stopped, also after a restart. */

var PIECE = 524288;             /* small enough that others don't wait long for their turn */
var toSend = null;              /* the file picked, and what its manifest says */
var sending = null;             /* the upload in progress */
var arriving = null;            /* sent completely, and being checked on the Mini */
var reconcileUpload = false;    /* the picked file needs an explicit check, not another automatic send */
var cardScan = null;            /* one scan across both content controls */
var cardScanNotice = null;      /* retain the current scan status across a panel redraw */

function looksLikeManifest(one) {
  return Boolean(one && one.schema === 'liferaft.content-manifest/1' && typeof one.id === 'string' && typeof one.version === 'string' && one.title && typeof one.title.en === 'string' &&
    one.compatibility && Array.isArray(one.compatibility.products) && typeof one.index === 'string' && one.index &&
    Array.isArray(one.files) && one.files.length <= 256 && one.files.every(function (file) {
      return file && typeof file.path === 'string' && file.path && Number.isInteger(file.size) && file.size >= 1 && file.size <= 2147483647 &&
        typeof file.sha256 === 'string' && /^[0-9a-f]{64}$/.test(file.sha256);
    }) && one.files.some(function (file) { return file.path === one.index; }));
}
/* Match the Mini's package ID and card filename rules. Compare folded names
   only for collisions. The index and payload paths retain their original case. */
function miniPackNamesFit(manifest) {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(manifest.id)) { return false; }
  var names = ['manifest.json', 'manifest.sig'];
  return manifest.files.every(function (file) {
    if (file.path.length > 96 || !file.path.split('/').every(function (part) {
      return /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(part) && part.slice(-1) !== '.';
    })) { return false; }
    var name = file.path.toLowerCase();
    if (names.indexOf(name) !== -1) { return false; }
    names.push(name);
    return true;
  });
}

/* Read with FileReader, which older phones have. */
function bytesOf(blob) {
  return new Promise(function (resolve, reject) {
    var reader = new FileReader();
    reader.onload = function () { resolve(reader.result); };
    reader.onerror = function () { reject(t('upload.not_pack')); };
    reader.readAsArrayBuffer(blob);
  });
}
/* Optional early error detection. Local HTTP may lack Web Crypto. The Mini
   still checks every staged file before activation, including resumed uploads. */
function checkSmallPack(file, offset, manifest, current, selection) {
  if (file.size > 2 * 1024 * 1024 || typeof crypto === 'undefined' || !crypto.subtle || !crypto.subtle.digest) { return manifest; }
  function next(i) {
    if (current && !current()) { return null; }
    if (i === manifest.files.length) {
      if (selection) { selection.checkedOnPhone = true; }
      return manifest;
    }
    var entry = manifest.files[i], start = offset;
    offset += entry.size;
    return bytesOf(file.slice(start, offset)).then(function (bytes) {
      if (bytes.byteLength !== entry.size) { throw t('upload.incomplete'); }
      return crypto.subtle.digest('SHA-256', bytes);
    }).then(function (digest) {
      var bytes = new Uint8Array(digest), hex = '';
      for (var j = 0; j < bytes.length; j++) { hex += ('0' + bytes[j].toString(16)).slice(-2); }
      if (hex !== entry.sha256) { throw t('upload.not_pack'); }
      return next(i + 1);
    });
  }
  return next(0);
}

/* The start of the file says what it holds, and how long it must be. A problem is named by its text. */
function readPack(file, current, selection) {
  function no(words) { throw words; }
  return bytesOf(file.slice(0, 16)).then(function (buffer) {
    var head = new DataView(buffer);
    if (buffer.byteLength < 16 || new TextDecoder().decode(new Uint8Array(buffer, 0, 8)) !== 'LRPACK01') { no(t('upload.not_pack')); }
    var manifestLength = head.getUint32(8, true);
    var signatureLength = head.getUint32(12, true);
    if (manifestLength > 98304 || signatureLength > 80) { no(t('upload.not_pack')); }
    return bytesOf(file.slice(16, 16 + manifestLength)).then(function (bytes) {
      var manifest = null;
      try { manifest = JSON.parse(new TextDecoder().decode(bytes)); } catch (e) { no(t('upload.not_pack')); }
      if (!looksLikeManifest(manifest)) { no(t('upload.not_pack')); }
      if (manifest.compatibility.products.indexOf('mini') === -1) { no(t('upload.other_product')); }
      if (16 + manifestLength + signatureLength + manifest.files.reduce(function (sum, one) { return sum + one.size; }, 0) !== file.size) { no(t('upload.incomplete')); }
      if (!miniPackNamesFit(manifest)) { no(t('upload.names')); }
      return checkSmallPack(file, 16 + manifestLength + signatureLength, manifest, current, selection);
    });
  });
}

/* A piece of a file, with what has left the phone so far. */
function sendPiece(offset, blob, progress) {
  var request = new XMLHttpRequest();
  var done = new Promise(function (resolve, reject) {
    request.open('POST', '/api/v1/admin/incoming/' + offset);
    request.setRequestHeader('Content-Type', 'application/octet-stream');
    request.setRequestHeader('X-Life-Raft', '1');
    request.setRequestHeader('X-Life-Raft-Token', owner.token);
    request.timeout = 120000;
    request.upload.onprogress = function (event) { if (event.lengthComputable) { progress(offset + event.loaded); } };
    request.onerror = function () { reject(new Problem('offline')); };
    request.ontimeout = function () { reject(new Problem('timeout')); };
    request.onabort = function () { reject(new Problem('stopped')); };
    request.onload = function () {
      try { owner.state = readAnswer(request.status, request.responseText, 'admin-state.json'); resolve(); } catch (problem) { if (problem.code === 'not_signed_in') { signedOut(t('session.ended')); } reject(problem); }
    };
    request.send(blob);
  });
  return { done: done, stop: function () { request.abort(); } };
}

function uploadProblem(problem) {
  var words = { full: t('upload.full'), conflict: t('upload.same'), damaged: t('upload.not_pack') };
  return problem.kind === 'refused' && words[problem.code] ? words[problem.code] : explain(problem);
}

/* What the Mini already has of the picked file */
function matchesIncoming(pack, now) {
  return now && now.id === pack.manifest.id && now.version === pack.manifest.version && now.total === pack.file.size;
}
function arrivedOf(pack) {
  var now = owner.state.content.incoming;
  return now && now.state === 'partial' && matchesIncoming(pack, now) ? now.received : 0;
}

/* Scan messages belong to the current panel, not a node that may have been
   replaced while the Mini was answering. Both card controls share one scan. */
function showCardScanNotice(place) {
  if (place && cardScanNotice && place.id === cardScanNotice.id) {
    say(place, cardScanNotice.problem ? explain(cardScanNotice.problem) : t(cardScanNotice.key), cardScanNotice.kind);
  }
}
function setCardScanNotice(id, key, kind, problem) {
  if (cardScanNotice && cardScanNotice.id !== id) { say(byId(cardScanNotice.id), ''); }
  cardScanNotice = key || problem ? { id: id, key: key, kind: kind, problem: problem } : null;
  if (cardScanNotice) { showCardScanNotice(byId(id)); } else { say(byId(id), ''); }
}
function forgetCardScanNotice(id) {
  if (!cardScan && cardScanNotice && cardScanNotice.id === id) { cardScanNotice = null; }
}
function scanCard(upload) {
  if (cardScan || sending) { return; }
  owner.pauseGeneration += 1;
  if (upload && owner.state.content.incoming && owner.state.content.incoming.state === 'checking') { reconcileIncoming(); return; }
  var scan = { id: upload ? 'upload-message' : 'content-message' };
  cardScan = scan;
  if (upload) { reconcileUpload = true; } else { packageLists = {}; }
  setCardScanNotice(scan.id, 'working', 'busy');
  // The card recheck sits outside the upload panel. Keep a keyboard user's
  // place while the button is disabled, unless they move on or the panel changes.
  var button = !upload && byId('scan');
  var notice = button && byId(scan.id);
  var doc = button && button.ownerDocument;
  var follow = doc && notice && doc.activeElement === button;
  if (follow) { notice.focus(); }
  function restoreScanFocus() {
    if (follow && doc.activeElement === notice && byId('scan') === button && !button.disabled) {
      button.focus();
    }
  }
  fillIncoming();
  send('POST', 'packages/scan').then(function () {
    if (cardScan !== scan) { return; }
    cardScan = null;
    fillPackages(); fillIncoming();
    // A successful scan is not a successful upload acknowledgement.
    setCardScanNotice(scan.id, upload ? '' : 'content.scanned', 'good');
    restoreScanFocus();
  }, function (problem) {
    if (cardScan !== scan) { return; }
    cardScan = null;
    fillIncoming();
    setCardScanNotice(scan.id, '', 'bad', problem);
    restoreScanFocus();
  });
}
function scanUploadState() { scanCard(true); }
function scanContentCard() { scanCard(false); }

/* Retain the picked file. A later inspection or explicit owner choice decides. */
function reconcileIncoming() {
  sending = null;
  arriving = null;
  reconcileUpload = true;
  fillPackages(); fillIncoming();
}

/* A missing stage on an unreadable card is not a restart offset. */
function stopForUnavailableCard() {
  var storage = owner.state.status && owner.state.status.storage;
  if (!storage || storage.state === 'ok') { return false; }
  reconcileIncoming();
  say(byId('upload-message'), t('storage.' + storage.state), 'bad');
  return true;
}

function startUpload() {
  if (cardScan || sending || !toSend) { return; }
  owner.pauseGeneration += 1;
  if (owner.state.content.incoming && owner.state.content.incoming.state === 'checking') { reconcileIncoming(); return; }
  forgetCardScanNotice('upload-message');
  say(byId('upload-message'), '');
  arriving = null;
  reconcileUpload = false;
  var offset = arrivedOf(toSend);
  if (offset >= toSend.file.size) {          /* everything is there already: the Mini checks it again */
    scanUploadState();
    return;
  }
  sending = { pack: toSend, offset: offset, moved: 0, since: Date.now(), tries: 0, stop: null };
  fillIncoming();
  sendNext();
}
function sendNext() {
  var one = sending;
  var from = one.offset;
  if (from >= one.pack.file.size) {
    // A refreshed partial can include the final piece whose reply was lost.
    sending = null;
    scanUploadState();
    return;
  }
  var to = Math.min(one.pack.file.size, from + PIECE);
  var piece = sendPiece(from, one.pack.file.slice(from, to), function (at) { showProgress(at, one.moved + at - from); });
  one.stop = piece.stop;
  piece.done.then(function () {
    if (sending !== one) { return; }
    var now = owner.state.content.incoming;
    one.moved += to - from;
    one.tries = 0;
    if (now && now.state === 'partial') {
      if (!matchesIncoming(one.pack, now)) { reconcileIncoming(); return; }
      one.offset = now.received; sendNext(); return;
    }
    if (now && (now.state !== 'checking' || !matchesIncoming(one.pack, now))) { reconcileIncoming(); return; }
    sending = null;
    toSend = null;
    arriving = { id: one.pack.manifest.id, version: one.pack.manifest.version };
    fillPackages();
    fillIncoming();
    watchChecks();
  }, function (problem) {
    if (sending !== one) { return; }
    if (problem.kind === 'offline' || problem.kind === 'timeout' || problem.code === 'changed' || problem.code === 'busy') {
      one.tries += 1;
      if (one.tries <= 3) {
        showUploadRecheck(one, true);
        setTimeout(function () {
          if (sending !== one) { return; }
          send('GET', 'state').then(function () {
            if (sending !== one || stopForUnavailableCard()) { return; }
            var now = owner.state.content.incoming;
            // An inspection, another unfinished file, or no record after a
            // final piece is not proof that this file should be sent again.
            if (now ? now.state !== 'partial' || !matchesIncoming(one.pack, now) : to === one.pack.file.size) {
              reconcileIncoming(); return;
            }
            one.offset = arrivedOf(one.pack);
            showProgress(one.offset, 0);
            showUploadRecheck(one, false);
            sendNext();
          }, function (later) { if (sending === one) { stopUpload(uploadProblem(later)); } });
        }, 2000 * one.tries);
        return;
      }
    }
    stopUpload(uploadProblem(problem));
    if (problem.kind === 'refused' && problem.code !== 'not_signed_in') { send('GET', 'state').then(fillIncoming, quietly); }
  });
}
function stopUpload(words) {
  sending = null;
  if (!byId('incoming')) { return; }
  fillIncoming();
  say(byId('upload-message'), words, 'bad');
}
/* At sign-out: nothing goes on, and nothing stays picked. */
function stopSending() {
  owner.pauseGeneration += 1;
  var one = sending;
  sending = null;
  toSend = null;
  arriving = null;
  reconcileUpload = false;
  cardScan = null;
  cardScanNotice = null;
  if (one && one.stop) { one.stop(); }
}

function uploadAmounts(at, size) {
  var done = formatBytes(at), total = formatBytes(size);
  if (at < size && done === total) {
    done = formatNumber(at) + ' B';
    total = formatNumber(size) + ' B';
  }
  return { done: done, total: total };
}
function uploadProgressText(at, size, speed) {
  var amounts = uploadAmounts(at, size);
  amounts.speed = formatBytes(speed);
  return t('upload.progress', amounts);
}

function showProgress(at, moved) {
  var bar = byId('upload-bar');
  if (!bar || !sending) { return; }
  var speed = moved / Math.max(1, (Date.now() - sending.since) / 1000);
  var left = speed > 0 ? (sending.pack.file.size - at) / speed : 0;
  bar.value = at;
  byId('upload-progress').textContent = uploadProgressText(at, sending.pack.file.size, Math.round(speed)) +
    (left ? ' ' + t('upload.left', { time: left < 60 ? t2('seconds', Math.max(1, Math.round(left))) : t2('minutes', Math.ceil(left / 60)) }) : '');
}

/* A lost reply leaves the last speed and estimate out of date. Keep Pause
   available while the existing retry waits for the Mini's reported offset. */
function showUploadRecheck(one, waiting) {
  one.rechecking = waiting;
  var hint = byId('upload-hint');
  if (!hint) { return; }
  byId('upload-bar').hidden = waiting;
  byId('upload-progress').hidden = waiting;
  hint.textContent = t(waiting ? 'upload.pausing' : 'upload.keep_open');
}

function pauseUpload() {
  if (!sending) { return; }
  var one = sending, token = owner.token, mine = ++owner.pauseGeneration;
  sending = null;
  if (one.stop) { one.stop(); }
  // The last speed and ETA no longer apply. Keep focus on Pause while the
  // state read is pending, and announce only this transition, not every byte.
  var hint = byId('upload-hint');
  if (hint) {
    byId('upload-bar').hidden = true;
    byId('upload-progress').hidden = true;
    byId('upload-pause').setAttribute('aria-disabled', 'true');
    hint.textContent = t('upload.pausing');
  }
  function current() {
    return mine === owner.pauseGeneration && token && owner.token === token && owner.state && toSend === one.pack && !sending;
  }
  setTimeout(function () {
    if (!current()) { return; }
    var before = owner.state;
    // send() installs state immediately. A superseded pause must have no effect.
    call('GET', '/api/v1/admin/state', { answer: 'admin-state.json', timeout: 30000, headers: { 'X-Life-Raft-Token': token } }).then(function (data) {
      if (!current()) { return; }
      if (owner.state !== before) { fillIncoming(); return; }
      owner.state = data;
      watchChecks();
      if (stopForUnavailableCard()) { return; }
      var received = arrivedOf(one.pack);
      if (!received) { reconcileIncoming(); return; }
      fillIncoming();
      say(byId('upload-message'), t('upload.paused', { bytes: formatNumber(received) }), 'good');
    }, function (problem) {
      if (!current()) { return; }
      if (owner.state !== before) { fillIncoming(); return; }
      if (problem.code === 'not_signed_in') { signedOut(t('session.ended')); return; }
      fillIncoming();
      say(byId('upload-message'), explain(problem), 'bad');
    });
  }, 500);
}
function discardIncoming() {
  if (cardScan) { return; }
  owner.pauseGeneration += 1;
  press(byId('upload-message'), send('DELETE', 'incoming'), '').then(function () { arriving = null; reconcileUpload = false; forgetCardScanNotice('upload-message'); fillIncoming(); say(byId('upload-message'), ''); }, quietly);
}

function sendingParts() {
  var pack = sending.pack;
  return [
    el('p', {}, el('strong', { text: pick(pack.manifest.title) + ' ' + pack.manifest.version })),
    el('progress', { id: 'upload-bar', hidden: sending.rechecking, max: String(pack.file.size), value: String(sending.offset), 'aria-label': t('upload.bar'), 'aria-describedby': 'upload-progress' }),
    el('p', { id: 'upload-progress', hidden: sending.rechecking, 'class': 'hint', text: uploadProgressText(sending.offset, pack.file.size, 0) }),
    el('p', { 'class': 'hint', id: 'upload-hint', role: 'status', text: t(sending.rechecking ? 'upload.pausing' : 'upload.keep_open') }),
    el('p', { 'class': 'row' }, el('button', { type: 'button', 'class': 'btn quiet', id: 'upload-pause', text: t('upload.pause'), on: { click: pauseUpload } }))
  ];
}

/* Mirror lr_incoming.c room() for guidance only. A different partial
   upload can free space, but its header size isn't in the owner state. */
function uploadBudget(pack) {
  var storage = owner.state.status && owner.state.status.storage;
  if (!storage || storage.state !== 'ok' || !Number.isFinite(storage.total_bytes) || !Number.isFinite(storage.free_bytes)) { return null; }
  var spare = Math.min(Math.floor(storage.total_bytes / 16), 16 * 1024 * 1024);
  var left = storage.free_bytes - spare;
  var offset = arrivedOf(pack);
  if (offset >= pack.file.size) { return null; }  /* A recheck sends no more bytes. */
  var need = offset ? pack.file.size - offset : pack.manifest.files.reduce(function (sum, file) { return sum + file.size; }, 0);
  return need > left ? t('upload.short', { size: formatBytes(need - left) }) : t('upload.available', { size: formatBytes(left) });
}

function canPublishPackage(one) {
  return (one.state === 'private' || one.state === 'changed') && one.signature !== 'invalid';
}

function canPublishArrival() {
  return arriving && !owner.state.content.incoming && owner.state.content.packages.some(function (one) {
    return one.id === arriving.id && one.version === arriving.version && canPublishPackage(one);
  });
}

/* The card for adding a package, in whatever state the upload is. */
function incomingParts() {
  if (sending) { return sendingParts(); }
  var now = owner.state.content.incoming;
  var parts = [el('p', { text: t('upload.text') })];
  if (canPublishArrival()) {
    parts.push(el('p', { 'class': 'message', role: 'status', id: 'upload-added', text: t('upload.added') }));
  }
  if (now && now.state === 'checking') {
    parts.push(el('p', { id: 'upload-checking', role: 'status', text: t('upload.checking', { title: pick(now.title), n: formatNumber(now.checked_files), total: formatNumber(now.files) }) }));
    return parts;
  }
  if (now) {
    var words;
    if (now.state === 'damaged') { words = t('upload.bad', { title: pick(now.title) }); }
    else {
      var amounts = uploadAmounts(now.received, now.total);
      amounts.title = pick(now.title) + ' ' + now.version;
      words = now.received === now.total ? t('upload.recheck', amounts) : t('upload.partial', amounts);
    }
    parts.push(el('p', { id: 'upload-unfinished', 'class': 'callout caution', text: words }));
    parts.push(el('p', { 'class': 'row' }, el('button', { type: 'button', 'class': 'btn quiet', id: 'upload-discard', text: t('upload.discard'), disabled: Boolean(cardScan), on: { click: discardIncoming } })));
  }
  if (reconcileUpload && toSend) {
    parts.push(el('p', { id: 'upload-reconcile', 'class': 'callout caution', role: 'status', text: t(cardScan ? 'working' : 'upload.reconcile') }));
    parts.push(el('p', { 'class': 'row' }, el('button', { type: 'button', 'class': 'btn quiet', id: 'upload-reconcile-scan', text: t('content.scan'), disabled: Boolean(cardScan), on: { click: scanUploadState } })));
  }
  var picked = el('p', { 'class': 'hint', id: 'upload-chosen', role: 'status' });
  var button = el('button', { type: 'button', 'class': 'btn', id: 'upload-send', 'aria-describedby': 'upload-chosen', text: t('upload.send'), disabled: true, on: { click: startUpload } });
  function offer(picked, button) {
    if (!toSend) { return; }
    var now = owner.state.content.incoming;
    var manifest = toSend.manifest;
    var other = now && now.state === 'partial' && (now.id !== manifest.id || now.version !== manifest.version || now.total !== toSend.file.size);
    var there = owner.state.content.packages.filter(function (one) { return one.id === manifest.id; })[0];
    var extensions = ['epub', 'pdf', 'txt'].filter(function (ext) {
      return Array.isArray(manifest.files) && manifest.files.some(function (file) {
        return file.path && file.path.toLowerCase().slice(-ext.length - 1) === '.' + ext;
      });
    });
    picked.textContent = [pick(manifest.title) + ' ' + manifest.version, formatBytes(toSend.file.size),
      toSend.checkedOnPhone ? null : t('upload.unchecked'),
      other ? null : uploadBudget(toSend),
      extensions.length ? t('upload.extensions', { list: extensions.join(', ').toUpperCase() }) : null,
      manifest.visibility === 'private' ? t('upload.private') : manifest.visibility === 'public' ? t('upload.review') : null,
      there ? t('upload.updates', { version: there.version }) : null, other ? t('upload.replaces', { title: pick(now.title) }) : null].filter(Boolean).join(' · ');
    var offset = arrivedOf(toSend);
    button.textContent = offset >= toSend.file.size ? t('content.scan') : offset ? t('upload.go_on') : t('upload.send');
    button.disabled = Boolean(cardScan);
  }
  var input = el('input', { id: 'upload-file', type: 'file', 'aria-describedby': 'upload-message', disabled: Boolean(cardScan), on: { change: function () {
    if (cardScan) { return; }
    owner.pauseGeneration += 1;
    var file = input.files[0];
    arriving = null;
    var invitation = byId('upload-added');
    if (invitation) { invitation.remove(); }
    toSend = null;
    reconcileUpload = false;
    forgetCardScanNotice('upload-message');
    button.disabled = true;
    button.textContent = t('upload.send');
    picked.textContent = '';
    say(byId('upload-message'), '');
    if (!file) { return; }
    var generation = owner.pauseGeneration || 0;
    function current() { return generation === (owner.pauseGeneration || 0) && input.files[0] === file; }
    var selection = { file: file, checkedOnPhone: false };
    readPack(file, current, selection).then(function (manifest) {
      if (manifest && current()) {
        selection.manifest = manifest;
        toSend = selection;
        /* Content may have reopened while this phone was checking the file. */
        offer(byId('upload-chosen') || picked, byId('upload-send') || button);
      }
    }, function (words) {
      if (current()) { say(byId('upload-message'), typeof words === 'string' ? words : t('upload.not_pack'), 'bad'); }
    });
  } } });
  offer(picked, button);                                       /* a file picked before a pause stays picked */
  parts.push(el('div', { 'class': 'field' }, [el('label', { 'for': 'upload-file', text: t('upload.choose') }), input]), picked, el('p', { 'class': 'row' }, button));
  return parts;
}
function fillIncoming() {
  var lower = byId('scan');
  if (lower) { lower.disabled = Boolean(cardScan || sending); }
  var panel = byId('incoming');
  if (!panel) { return; }
  var active = panel.ownerDocument && panel.ownerDocument.activeElement;
  var restore = active && panel.contains(active);
  add(clear(panel), incomingParts());
  // Only follow a control removed by this redraw. An owner may have moved on.
  if (!restore) { return; }
  var next = byId('upload-pause') || byId('upload-checking');
  if (!next && cardScan) { next = byId('upload-reconcile'); }
  if (!next && (active.id === 'upload-file' || active.id === 'upload-discard')) { next = byId('upload-file'); }
  if (!next) { next = byId('upload-added'); }
  if (!next) { next = byId('upload-reconcile-scan') || (toSend ? byId('upload-send') : byId('upload-file')); }
  if (next && !next.disabled) {
    if (next.getAttribute('role') === 'status') { next.setAttribute('tabindex', '-1'); }
    next.focus();
  }
}
