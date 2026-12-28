/* Demonstration and tests only: a pretend Life Raft Mini in plain JavaScript.
   It follows the same rules as the firmware (liferaft-docs/DEVICE_PROTOCOL.md) and
   the same contract tests run against both, but it isn't secure and isn't a device:
   it keeps the passphrase as plain text and "encrypts" backups only by name.
   The production build never contains this file. */
(function (root, factory) {
  'use strict';
  var made = factory();
  if (typeof module === 'object' && module.exports) { module.exports = made; } else { root.LRDemoBackend = made; }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var HOSTS = ['liferaft', 'liferaft.local'];
  var CODE_LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  var KEY_LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
  var IDLE_SECONDS = 900;
  var LONGEST_SECONDS = 4 * 3600;
  /* The message board has the firmware's limits. */
  var BOARD = { places: 48, page: 10, waiting: 16, textBytes: 800, nameBytes: 72, lines: 12 };

  function hasOwn(object, key) { return Object.prototype.hasOwnProperty.call(object, key); }

  /* SHA-256, so that the pretend Mini checks what arrives from a phone the way the firmware does. */
  var SHA_K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  function turn(v, n) { return (v >>> n) | (v << (32 - n)); }
  function sha256(bytes) {
    var total = (((bytes.length + 8) >> 6) + 1) * 64;
    var all = new Uint8Array(total);
    all.set(bytes);
    all[bytes.length] = 0x80;
    var view = new DataView(all.buffer);
    view.setUint32(total - 8, Math.floor(bytes.length / 536870912));
    view.setUint32(total - 4, (bytes.length * 8) >>> 0);
    var h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var w = [];
    for (var at = 0; at < total; at += 64) {
      var v = h.slice();
      for (var i = 0; i < 64; i++) {
        if (i < 16) { w[i] = view.getUint32(at + 4 * i); }
        else { w[i] = (w[i - 16] + (turn(w[i - 15], 7) ^ turn(w[i - 15], 18) ^ (w[i - 15] >>> 3)) + w[i - 7] + (turn(w[i - 2], 17) ^ turn(w[i - 2], 19) ^ (w[i - 2] >>> 10))) >>> 0; }
        var one = (v[7] + (turn(v[4], 6) ^ turn(v[4], 11) ^ turn(v[4], 25)) + ((v[4] & v[5]) ^ (~v[4] & v[6])) + SHA_K[i] + w[i]) >>> 0;
        var two = ((turn(v[0], 2) ^ turn(v[0], 13) ^ turn(v[0], 22)) + ((v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]))) >>> 0;
        v = [(one + two) >>> 0, v[0], v[1], v[2], (v[3] + one) >>> 0, v[4], v[5], v[6]];
      }
      for (var k = 0; k < 8; k++) { h[k] = (h[k] + v[k]) >>> 0; }
    }
    return h.map(function (n) { return ('0000000' + n.toString(16)).slice(-8); }).join('');
  }
  var TYPES = { json: 'application/json', txt: 'text/plain; charset=utf-8', html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf', mp3: 'audio/mpeg', mp4: 'video/mp4', csv: 'text/csv; charset=utf-8', gpx: 'application/gpx+xml', epub: 'application/epub+zip' };
  function typeOfName(path) { var end = path.slice(path.lastIndexOf('.') + 1); return hasOwn(TYPES, end) ? TYPES[end] : 'application/octet-stream'; }
  function joined(parts) {
    var all = new Uint8Array(parts.reduce(function (sum, one) { return sum + one.length; }, 0));
    parts.reduce(function (at, one) { all.set(one, at); return at + one.length; }, 0);
    return all;
  }
  function copy(value) { return JSON.parse(JSON.stringify(value)); }

  /* options: schemas (LRSchema checker), random () -> 0..1, now () -> phone or computer time in seconds,
     verify (manifest, signature) -> true for a publisher's signature, packages, version, address (the Mini's own, as four numbers), state (saved earlier), save (state), hosts (extra allowed host names) */
  function create(options) {
    var check = options.schemas;
    var random = options.random || Math.random;
    var wallClock = options.now || function () { return Math.floor(Date.now() / 1000); };
    var hosts = HOSTS.concat(options.address, options.hosts || []);
    var packages = options.packages || [];
    var state = options.state || fresh();
    var sessions = [];
    var started = wallClock();
    var boot = letters('0123456789abcdef', 8);
    var clockOffset = null;
    var tries = { wrong: 0, until: 0 };
    var ownerNetworkOpen = true;
    var checking = {};
    var senders = {};
    var stopped = [];
    var buckets = {};
    var reported = {};
    if (!state.board) { state.board = { mode: 'off', approve: false, hours: 48, letters: 280 }; state.messages = []; state.messageSeq = 1; }
    if (!state.home) { state.home = { theme: 'harbor', hidden: [], featured: [] }; }
    if (!state.deleted) { state.deleted = {}; }
    if (!state.safety) { state.safety = { on: true, answers: [], seq: 1 }; }
    if (!state.plan) { state.plan = { supplies: [], notes: [], seq: 1 }; }
    /* From the owner's phone. The pretend card keeps what arrived while this runs, also over a restart. */
    var incoming = null;
    var arrived = {};
    var CARD_FREE = 31000000000;
    var PACKAGE_CSP = "sandbox; default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; media-src 'self'";

    function letters(from, count) { var out = ''; for (var i = 0; i < count; i++) { out += from[Math.floor(random() * from.length)]; } return out; }
    function code() { var parts = []; for (var i = 0; i < 6; i++) { parts.push(letters(CODE_LETTERS, 4)); } return parts.join('-'); }
    function uuid() { return letters('0123456789abcdef', 8) + '-' + letters('0123456789abcdef', 4) + '-4' + letters('0123456789abcdef', 3) + '-a' + letters('0123456789abcdef', 3) + '-' + letters('0123456789abcdef', 12); }
    function fresh() {
      var label = letters('0123456789ABCDEF', 4);
      return {
        provisioned: false, label: label, device_id: uuid(), passphrase: null, recovery: null,
        owner_network: { ssid: 'Life Raft Owner ' + label, password: letters(KEY_LETTERS, 16) },
        hotspot: { ssid: 'Life Raft Guest', access: 'password', session_minutes: 120, max_guests: 8, channel: 6 }, password: letters(KEY_LETTERS, 10),
        region: { country: null, emergency_number: null },
        power: { mode: 'EMERGENCY', conservation_on_minutes: 15, conservation_period_minutes: 60, standby_checkin_minutes: 30, storage_checkin_hours: 24, schedule_start_minute: 0, schedule_minutes: 720 },
        notices: [], approved: {}, log: [], seq: 0, selftest: null, update: { state: 'none', version: null }, version: options.version, storage: 'ok',
        board: { mode: 'off', approve: false, hours: 48, letters: 280 }, messages: [], messageSeq: 1 + Math.floor(random() * 100000),
        home: { theme: 'harbor', hidden: [], featured: [] }, deleted: {}, safety: { on: true, answers: [], seq: 1 + Math.floor(random() * 100000) },
        plan: { supplies: [], notes: [], seq: 1 + Math.floor(random() * 100000) }
      };
    }

    function now() { return clockOffset === null ? null : wallClock() + clockOffset; }
    function setClock(time) { if (time !== null) { clockOffset = time - wallClock(); } }
    function save() { if (options.save) { options.save(copy(state)); } }
    function note(event) { state.seq += 1; state.log.push({ seq: state.seq, time: now(), event: event }); if (state.log.length > 64) { state.log.shift(); } }

    function answer(status, body, headers) {
      var all = { 'content-type': 'application/json', 'cache-control': 'no-store' };
      Object.keys(headers || {}).forEach(function (name) { all[name] = headers[name]; });
      return { status: status, headers: all, body: JSON.stringify(body) };
    }
    function refuse(status, error, field, retry) { return { refusal: answer(status, { schema: 'liferaft.error/1', error: error, field: field || null, retry_after: retry || null }) }; }

    /* ---- Checks that every request goes through, in the firmware's order ---- */
    function hostAllowed(request) {
      var host = String(request.headers.host || '').split(':')[0].toLowerCase();
      return hosts.indexOf(host) !== -1;
    }
    function originAllowed(request) {
      var origin = request.headers.origin;
      return origin === undefined || origin === 'http://' + request.headers.host;
    }
    function session(request) {
      var match = /(?:^|;\s*)lr_owner=([0-9a-f]{64})(?:;|$)/.exec(request.headers.cookie || '');
      var time = wallClock();
      sessions = sessions.filter(function (one) { return time - one.used <= IDLE_SECONDS && time - one.made <= LONGEST_SECONDS; });
      var found = match && sessions.filter(function (one) { return one.id === match[1]; })[0];
      if (found) { found.used = time; }
      return found || null;
    }
    function openSession() {
      var one = { id: letters('0123456789abcdef', 64), token: letters('0123456789abcdef', 64), made: wallClock(), used: wallClock() };
      sessions.push(one);
      if (sessions.length > 3) { sessions.shift(); }
      return one;
    }
    function cookie(one) { return { 'set-cookie': 'lr_owner=' + (one ? one.id : '') + '; Path=/api/v1/admin; HttpOnly; SameSite=Strict' + (one ? '' : '; Max-Age=0') }; }
    function sessionAnswer(one, extra) {
      var body = { schema: 'liferaft.session/1', signed_in: Boolean(one), token: one ? one.token : null, idle_seconds: one ? IDLE_SECONDS : 0 };
      Object.keys(extra || {}).forEach(function (key) { body[key] = extra[key]; });
      return body;
    }

    function readBody(request, schema) {
      if (!/^application\/json\b/.test(request.headers['content-type'] || '')) { return refuse(415, 'wrong_type'); }
      if (request.body.length > 65536) { return refuse(413, 'too_large'); }
      var value;
      try { value = JSON.parse(typeof request.body === 'string' ? request.body : String.fromCharCode.apply(null, request.body)); } catch (e) { return refuse(400, 'bad_request'); }
      if (typeof value !== 'object' || value === null || Array.isArray(value)) { return refuse(400, 'bad_request'); }
      var problems = check.validate(schema, value);
      if (problems.length) { return refuse(400, 'bad_value', problems[0].path.replace(/^\//, '').slice(0, 40) || null); }
      return { value: value };
    }

    /* Slows down guessing: after three wrong tries 5 seconds, then double each time, up to 5 minutes. */
    function guarded(right, wrongCode) {
      var time = wallClock();
      if (time < tries.until) { return refuse(429, 'too_many_tries', null, tries.until - time); }
      if (right) { tries = { wrong: 0, until: 0 }; return null; }
      tries.wrong += 1;
      var wait = tries.wrong < 3 ? 0 : Math.min(300, 5 * Math.pow(2, tries.wrong - 3));
      tries.until = time + wait;
      return refuse(401, wrongCode, null, wait || null);
    }
    function passphraseCheck(typed) { return guarded(typed === state.passphrase, 'wrong_passphrase'); }
    function weak(passphrase) { var seen = {}; passphrase.split('').forEach(function (letter) { seen[letter] = 1; }); return Object.keys(seen).length < 5; }
    function utf8Length(text) { return unescape(encodeURIComponent(text)).length; }
    function hotspotProblem(hotspot, stored, prefix) {
      if (utf8Length(hotspot.ssid) > 32 || /[\u0000-\u001f\u007f]/.test(hotspot.ssid)) { return refuse(400, 'bad_value', prefix + 'ssid'); }
      if (hotspot.access === 'password' && !hotspot.password && !stored) { return refuse(400, 'bad_value', prefix + 'password'); }
      return null;
    }

    /* ---- Answers ---- */
    function capabilities() { return { card: 'yes', battery_reading: 'no', display: 'no', status_light: 'no', radio: 'no', enrollment: 'no', synchronization: 'no', guest_isolation: 'unverified' }; }
    function time() { return { unix: now(), quality: clockOffset === null ? 'unknown' : 'set' }; }
    function status() {
      var unknown = { quality: 'UNAVAILABLE', value: null };
      return {
        uptime_seconds: Math.max(0, wallClock() - started), start_reason: 'power', time: time(), power: { battery_percent: unknown, battery_volts: unknown, external: 'unknown' },
        storage: { state: state.storage, total_bytes: state.storage === 'ok' ? 31914983424 : null, free_bytes: state.storage === 'ok' ? CARD_FREE : null },
        memory: { free_bytes: 182000, lowest_free_bytes: 141000, psram_free_bytes: 7900000 }
      };
    }
    /* What another package needs: present and new enough, and a package made for this device. */
    function unfit(one) {
      var fits = one.manifest.compatibility;
      if (fits.products.indexOf('mini') === -1 || (fits.min_mini && compareVersions(state.version.split('-')[0], fits.min_mini) < 0)) { return true; }
      return (one.manifest.dependencies || []).some(function (need) { var other = cardPackage(need.id); return !other || other.damaged || Boolean(need.min_version && compareVersions(other.manifest.version, need.min_version) < 0); });
    }
    function packageState(one) {
      if (one.damaged) { return 'damaged'; }
      if (one.manifest.visibility === 'private') { return 'private_only'; }
      if (unfit(one)) { return 'incompatible'; }
      var approved = state.approved[one.manifest.id];
      if (!approved) { return 'private'; }
      if (approved !== one.sha256) { return 'changed'; }
      return checking[one.manifest.id] ? 'checking' : 'public';
    }
    /* What the owner removed from the card is gone, also after a factory reset. */
    function cardPackages() {
      var all = packages.filter(function (one) { return !arrived[one.manifest.id]; }).concat(Object.keys(arrived).map(function (id) { return arrived[id]; }));
      return all.filter(function (one) { return !state.deleted[one.manifest.id]; });
    }
    function cardPackage(id) { return cardPackages().filter(function (one) { return one.manifest.id === id; })[0]; }
    function visiblePackages() { return state.storage === 'ok' ? cardPackages().filter(function (one) { return packageState(one) === 'public'; }) : []; }
    /* A scheduled notice is hidden until the time is known and reached. */
    function liveNotices() {
      var at = now();
      return state.notices.filter(function (one) { return (one.expires === null || at === null || one.expires > at) && (!one.starts || (at !== null && one.starts <= at)); });
    }
    var TOPICS = ['first_aid', 'water', 'food', 'power', 'shelter', 'comms', 'maps', 'guides', 'calculators', 'reference', 'downloads', 'games'];
    /* Guests learn only of packages that they can open anyway. */
    function guestHome() {
      var home = copy(state.home);
      home.featured = home.featured.filter(function (ref) {
        return ref.indexOf('package:') !== 0 || (state.power.mode !== 'CRITICAL' && visiblePackages().some(function (one) { return 'package:' + one.manifest.id === ref; }));
      });
      return home;
    }
    /* As the firmware stores it: only what was sent, topics in their own order. */
    function homeFrom(wish) {
      var home = { theme: wish.theme };
      if (wish.name !== undefined) { home.name = wish.name; }
      if (wish.welcome !== undefined) { home.welcome = wish.welcome; }
      home.hidden = TOPICS.filter(function (topic) { return wish.hidden.indexOf(topic) !== -1; });
      home.featured = wish.featured.slice();
      return home;
    }

    function catalog() {
      var hotspot = state.hotspot;
      var power = state.power;
      return {
        schema: 'liferaft.public-catalog/1', product: 'Life Raft Mini', firmware: state.version, boot: boot, time: time(), region: state.region,
        hotspot: { password_required: hotspot.access === 'password', session_minutes: hotspot.session_minutes, schedule: power.mode === 'CONSERVATION' ? { on_minutes: power.conservation_on_minutes, period_minutes: power.conservation_period_minutes } : null, hours: power.mode === 'SCHEDULED' && time().unix !== null ? { start_minute: power.schedule_start_minute, minutes: power.schedule_minutes } : undefined },
        content: { core_version: options.content.version, core_verified: options.content.verified, storage: state.storage },
        announcements: liveNotices(),
        board: { mode: state.board.mode },
        safety: { on: state.safety.on },
        home: guestHome(),
        packages: visiblePackages().map(function (one) { return { id: one.manifest.id, version: one.manifest.version, title: one.manifest.title, index: one.manifest.index, signed: one.signature === 'valid', manifest_sha256: one.sha256 }; })
      };
    }
    /* ---- A package sent from the owner's phone, as one .lrpack file ---- */
    function fitsOnCard(need) { return CARD_FREE - 16 * 1024 * 1024 >= need; }
    /* Names that a FAT card would mix up, or that the folder keeps for itself */
    function mixed(manifest) {
      var names = manifest.files.map(function (one) { return one.path.toLowerCase(); });
      return names.some(function (name, at) { return name === 'manifest.json' || name === 'manifest.sig' || names.indexOf(name) !== at || names.some(function (other) { return other.indexOf(name + '/') === 0; }); }) ||
        !manifest.files.some(function (one) { return one.path === manifest.index; });
    }
    /* The start of the file: is it a package the card can take? Only then does it replace an earlier unfinished one. */
    function stage(data, length) {
      var view = data.length < 16 ? null : new DataView(data.buffer, data.byteOffset, data.byteLength);
      if (!view || new TextDecoder().decode(data.subarray(0, 8)) !== 'LRPACK01') { return refuse(400, 'damaged'); }
      var manifestLength = view.getUint32(8, true), signatureLength = view.getUint32(12, true), head = 16 + manifestLength + signatureLength;
      if (manifestLength < 2 || manifestLength > 98304 || signatureLength > 80 || data.length < head) { return refuse(400, 'damaged'); }
      var text = data.slice(16, 16 + manifestLength);
      var manifest;
      try { manifest = JSON.parse(new TextDecoder().decode(text)); } catch (e) { return refuse(400, 'damaged'); }
      if (!check.isValid('content-manifest.json', manifest) || mixed(manifest)) { return refuse(400, 'damaged'); }
      var signed = !signatureLength || !options.verify ? 'none' : options.verify(text, data.slice(16 + manifestLength, head)) ? 'valid' : 'invalid';
      var sha = sha256(text);
      var old = cardPackage(manifest.id);
      var total = head + manifest.files.reduce(function (sum, one) { return sum + one.size; }, 0);
      var earlier = incoming && incoming.state === 'partial' ? incoming.received - incoming.head : 0;
      if (signed === 'invalid') { return refuse(400, 'bad_signature'); }
      if (old && !old.damaged && old.sha256 === sha) { return refuse(409, 'conflict'); }
      if (!old && cardPackages().length >= 32) { return refuse(409, 'full'); }
      if (length > total) { return refuse(400, 'damaged'); }
      if (!fitsOnCard(Math.max(0, total - head - earlier))) { return refuse(409, 'full'); }
      incoming = { state: 'partial', manifest: manifest, sha256: sha, signature: signed, head: head, total: total, received: head, parts: [], checked: 0, checks: 0 };
      return { head: head };
    }
    /* request.declared: the announced length of a request that was cut off. */
    function receive(offset, request) {
      var data = new Uint8Array(request.body || []);
      var length = request.declared === undefined ? data.length : request.declared;
      if (state.storage !== 'ok') { return refuse(503, 'storage'); }
      if (incoming && incoming.state === 'checking') { return refuse(409, 'busy'); }
      if (length < 1 || length > 2 * 1024 * 1024) { return refuse(413, 'too_large'); }
      if (offset) {
        if (!incoming || incoming.state !== 'partial' || offset !== incoming.received) { return refuse(409, 'changed'); }
        if (offset + length > incoming.total) { return refuse(400, 'damaged'); }
        if (!fitsOnCard(incoming.total - incoming.received)) { return refuse(409, 'full'); }
      } else {
        var started = stage(data, length);
        if (started.refusal) { return started; }
        data = data.subarray(started.head);
      }
      incoming.parts.push(data.slice());
      incoming.received += data.length;
      if (incoming.received === incoming.total) { incoming.state = 'checking'; incoming.checks = 2; }
      return stored();
    }
    /* After a moment, as on the device: every file is compared, and only then does it replace an older version. */
    function checkArrived() {
      if (!incoming || incoming.state !== 'checking') { return; }
      incoming.checks -= 1;
      if (incoming.checks > 0) { incoming.checked = Math.floor(incoming.manifest.files.length / 2); return; }
      var body = joined(incoming.parts), at = 0, files = {};
      var good = incoming.manifest.files.every(function (one) {
        var bytes = body.subarray(at, at + one.size);
        at += one.size;
        files[one.path] = { type: typeOfName(one.path), body: bytes };
        return sha256(bytes) === one.sha256;
      });
      var id = incoming.manifest.id;
      if (good) {
        arrived[id] = { manifest: incoming.manifest, sha256: incoming.sha256, files: files, signature: incoming.signature, damaged: false };
        delete state.deleted[id];
        delete checking[id];
        incoming = null;
        note('package_received');
      } else {
        incoming.state = 'damaged';
        incoming.parts = [];
        incoming.checked = 0;
        note('package_damaged');
      }
      save();
    }
    function incomingAnswer() {
      if (!incoming || state.storage !== 'ok') { return null; }
      return { state: incoming.state, id: incoming.manifest.id, version: incoming.manifest.version, title: incoming.manifest.title, received: incoming.received, total: incoming.total, files: incoming.manifest.files.length, checked_files: incoming.checked };
    }
    function adminState() {
      Object.keys(checking).forEach(function (id) { checking[id] -= 1; if (checking[id] <= 0) { delete checking[id]; note('package_published'); save(); } });
      checkArrived();
      return {
        schema: 'liferaft.admin-state/1',
        device: { device_id: state.device_id, product: 'Life Raft Mini', label: state.label, board: 'pretend-mini', firmware: state.version, capabilities: capabilities() },
        status: status(), owner_network: { ssid: state.owner_network.ssid, closes_in_seconds: 900 }, hotspot: state.hotspot, region: state.region, power: state.power,
        content: {
          core_version: options.content.version, core_verified: options.content.verified,
          unreadable: 0,
          incoming: incomingAnswer(),
          packages: state.storage !== 'ok' ? [] : cardPackages().map(function (one) {
            var condition = packageState(one);
            var files = one.manifest.files.length;
            return {
              id: one.manifest.id, version: one.manifest.version, title: one.manifest.title, publisher: one.manifest.publisher, created: one.manifest.created, state: condition, signature: one.signature, manifest_sha256: one.sha256, files: files,
              size_bytes: one.manifest.files.reduce(function (sum, file) { return sum + file.size; }, 0), checked_files: condition === 'public' ? files : condition === 'checking' ? Math.floor(files / 2) : 0
            };
          })
        },
        announcements: state.notices,
        home: state.home,
        board: {
          mode: state.board.mode, approve: state.board.approve, hours: state.board.hours, letters: state.board.letters, waiting: waitingCount(),
          reported: state.messages.filter(function (one) { return one.reports > 0; }).length
        },
        safety: { on: state.safety.on, ok: safetyAnswers().filter(function (one) { return one.status === 'ok'; }).length, help: safetyAnswers().filter(function (one) { return one.status === 'help'; }).length },
        update: state.update, selftest: state.selftest ? { passed: state.selftest.passed, at: state.selftest.at } : null
      };
    }
    function stored() { save(); return answer(200, adminState()); }

    /* ---- The message board ---- */
    function expired(one) { var at = now(); return at !== null && one.posted !== null && at - one.posted >= state.board.hours * 3600; }
    function tidy() {
      var at = now();
      state.messages = state.messages.filter(function (one) { return !expired(one); });
      if (at !== null) { state.messages.forEach(function (one) { if (one.posted === null) { one.posted = at; } }); }
    }
    function number(one) { return 'm-' + one.seq; }
    function found(id) { return state.messages.filter(function (one) { return number(one) === id; })[0] || null; }
    function shown(one, owner) {
      if (expired(one)) { return false; }
      if (owner) { return true; }
      if (one.state !== 'visible') { return false; }
      var parent = one.parent && found('m-' + one.parent);
      return !parent || parent.state === 'visible';
    }
    function waitingCount() { return state.messages.filter(function (one) { return one.state === 'waiting'; }).length; }
    function messageView(one, owner) {
      var view = { id: number(one), posted: one.posted, name: one.name, text: one.text, category: one.category, reply_to: one.parent ? 'm-' + one.parent : null };
      if (owner) { view.state = one.state; view.reports = one.reports; view.sender = !senders[one.seq] ? 'unknown' : stopped.indexOf(senders[one.seq]) !== -1 ? 'stopped' : 'known'; }
      return view;
    }
    function messagePage(owner, before) {
      var list = state.messages.filter(function (one) { return one.seq < before && shown(one, owner); }).sort(function (a, b) { return b.seq - a.seq; });
      var page = list.slice(0, BOARD.page);
      return answer(200, {
        schema: owner ? 'liferaft.admin-messages/1' : 'liferaft.messages/1', mode: state.board.mode, approve: state.board.approve, letters: state.board.letters,
        messages: page.map(function (one) { return messageView(one, owner); }), older: list.length > BOARD.page ? page[page.length - 1].seq : null
      });
    }
    function listRoute(owner, id) {
      tidy();
      if (!owner && state.board.mode === 'off') { return refuse(409, 'not_available'); }
      if (id && !/^[1-9][0-9]{0,8}$/.test(id)) { return refuse(404, 'not_found'); }
      return messagePage(owner, id ? Number(id) : Infinity);
    }
    /* Typed by a guest: no control characters (new lines only in the text), not only spaces, not too many lines. */
    function guestWords(value, lines) {
      var controls = lines ? /[\u0000-\u0009\u000b-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/;
      return !controls.test(value) && (value.split('\n').length - 1) <= BOARD.lines && /[^ \n]/.test(value);
    }
    /* ---- "Are you OK?": only the owner sees what guests answered. ---- */
    function safetyOld(one) { var at = now(); return at !== null && one.time !== null && at - one.time >= 7 * 86400; }
    function safetyAnswers() {
      var at = now();
      state.safety.answers = state.safety.answers.filter(function (one) { return !safetyOld(one); });
      if (at !== null) { state.safety.answers.forEach(function (one) { if (one.time === null) { one.time = at; } }); }
      return state.safety.answers.slice().sort(function (a, b) { return b.seq - a.seq; });
    }
    function safetyList() {
      return answer(200, { schema: 'liferaft.admin-safety/1', on: state.safety.on, answers: safetyAnswers().map(function (one) { return { id: 's-' + one.seq, time: one.time, status: one.status, name: one.name, note: one.note }; }) });
    }
    function safetyPost(request) {
      if (!state.safety.on) { return refuse(409, 'not_available'); }
      var body = readBody(request, 'safety-post.json');
      if (body.refusal) { return body; }
      var wish = body.value;
      if (utf8Length(wish.name) > 72 || !guestWords(wish.name, false)) { return refuse(400, 'bad_value', 'name'); }
      if (utf8Length(wish.note) > 360 || (wish.note && !guestWords(wish.note, false))) { return refuse(400, 'bad_value', 'note'); }
      var from = request.from || 'unknown';
      var mine = take('safety ' + from, 4, 30);
      var all = take('safety all', 20, 15);
      if (!mine.one.tokens) { return refuse(429, 'busy', null, mine.wait); }
      if (!all.one.tokens) { return refuse(429, 'busy', null, all.wait); }
      mine.one.tokens -= 1; all.one.tokens -= 1;
      safetyAnswers();
      var answers = state.safety.answers;
      var at = answers.map(function (one) { return one.token; }).indexOf(wish.token);
      if (at === -1 && answers.length >= 32) {
        var rank = function (one) { return one.status === 'ok' ? 1 : 2; };
        var gone = answers.slice().sort(function (a, b) { return rank(a) - rank(b) || a.seq - b.seq; })[0];
        at = answers.indexOf(gone);
      }
      var made = { seq: state.safety.seq, time: now(), token: wish.token, status: wish.status, name: wish.name, note: wish.note };
      state.safety.seq += 1;
      if (at === -1) { answers.push(made); } else { answers[at] = made; }
      save();
      return answer(200, { schema: 'liferaft.safety-posted/1', status: made.status, time: made.time });
    }
    /* ---- The owner's supplies and notes. ---- */
    function supplyList() { return answer(200, { schema: 'liferaft.admin-supplies/1', supplies: state.plan.supplies.map(function (one) { return { id: 'u-' + one.seq, name: one.name, unit: one.unit, have: one.have, use: one.use, counted: one.counted }; }) }); }
    function keepSupply(request, at) {
      var body = readBody(request, 'admin-requests.json#/$defs/supply');
      if (body.refusal) { return body; }
      var wish = body.value;
      if (utf8Length(wish.name) > 120 || !guestWords(wish.name, false)) { return refuse(400, 'bad_value', 'name'); }
      if (utf8Length(wish.unit) > 36 || (wish.unit && !guestWords(wish.unit, false))) { return refuse(400, 'bad_value', 'unit'); }
      var made = { seq: at === -1 ? state.plan.seq : state.plan.supplies[at].seq, name: wish.name, unit: wish.unit, have: wish.have, use: wish.use, counted: now() };
      if (at === -1) { state.plan.seq += 1; state.plan.supplies.push(made); } else { state.plan.supplies[at] = made; }
      save();
      return supplyList();
    }
    function supplyAt(id) { return state.plan.supplies.map(function (one) { return 'u-' + one.seq; }).indexOf(id); }
    function noteList(before) {
      var all = state.plan.notes.slice().sort(function (a, b) { return b.seq - a.seq; }).filter(function (one) { return !before || one.seq < before; });
      var page = all.slice(0, 10);
      return answer(200, { schema: 'liferaft.admin-notes/1', notes: page.map(function (one) { return { id: 'n-' + one.seq, time: one.time, text: one.text }; }), older: all.length > 10 ? page[9].seq : null });
    }
    function addNote(request) {
      var body = readBody(request, 'admin-requests.json#/$defs/note');
      if (body.refusal) { return body; }
      if (utf8Length(body.value.text) > 480 || !guestWords(body.value.text, true)) { return refuse(400, 'bad_value', 'text'); }
      if (state.plan.notes.length >= 24) { state.plan.notes.sort(function (a, b) { return a.seq - b.seq; }); state.plan.notes.shift(); }
      state.plan.notes.push({ seq: state.plan.seq, time: now(), text: body.value.text });
      state.plan.seq += 1;
      save();
      return noteList(0);
    }
    /* so many in a row, then one every so many seconds */
    function take(key, most, every) {
      var at = wallClock();
      var one = buckets[key] || (buckets[key] = { tokens: most, stamp: at });
      var gained = Math.floor((at - one.stamp) / every);
      if (gained) { one.tokens = Math.min(most, one.tokens + gained); one.stamp += gained * every; }
      if (one.tokens >= most) { one.stamp = at; }
      return { one: one, wait: every - (at - one.stamp) % every };
    }
    function room() {
      var rank = function (one) { return expired(one) ? 0 : one.state === 'hidden' ? 1 : one.state === 'visible' ? 2 : 3; };
      return state.messages.slice().sort(function (a, b) { return rank(a) - rank(b) || a.seq - b.seq; })[0];
    }
    function post(request) {
      tidy();
      if (state.board.mode !== 'on') { return refuse(409, 'not_available'); }
      var body = readBody(request, 'message-post.json');
      if (body.refusal) { return body; }
      var wish = body.value;
      if (utf8Length(wish.name) > BOARD.nameBytes || !guestWords(wish.name, false)) { return refuse(400, 'bad_value', 'name'); }
      if (utf8Length(wish.text) > BOARD.textBytes || Array.from(wish.text).length > state.board.letters || !guestWords(wish.text, true)) { return refuse(400, 'bad_value', 'text'); }
      var from = request.from || 'unknown';
      if (stopped.indexOf(from) !== -1) { return refuse(403, 'forbidden'); }
      var parent = null;
      if (wish.reply_to !== null) {
        var target = found(wish.reply_to);
        if (!target || !shown(target, false)) { return refuse(404, 'not_found'); }
        parent = target.parent && found('m-' + target.parent) ? target.parent : target.seq;
      }
      if (state.board.approve && waitingCount() >= BOARD.waiting) { return refuse(409, 'full'); }
      var mine = take('post ' + from, 4, 30);
      var all = take('all', 20, 15);
      if (!mine.one.tokens) { return refuse(429, 'busy', null, mine.wait); }
      if (!all.one.tokens) { return refuse(429, 'busy', null, all.wait); }
      mine.one.tokens -= 1; all.one.tokens -= 1;
      if (state.messages.length >= BOARD.places) { var gone = room(); state.messages = state.messages.filter(function (one) { return one !== gone; }); delete senders[gone.seq]; }
      var made = { seq: state.messageSeq, posted: now(), name: wish.name, text: wish.text, category: wish.category, parent: parent, state: state.board.approve ? 'waiting' : 'visible', reports: 0 };
      state.messageSeq += 1;
      state.messages.push(made);
      senders[made.seq] = from;
      save();
      return answer(200, { schema: 'liferaft.message-posted/1', id: number(made), state: made.state });
    }
    function report(request, id) {
      tidy();
      if (state.board.mode === 'off') { return refuse(409, 'not_available'); }
      var one = found(id);
      if (!one || !shown(one, false)) { return refuse(404, 'not_found'); }
      var from = request.from || 'unknown';
      if (!reported[from + ' ' + id]) {
        var mine = take('report ' + from, 5, 30);
        if (!mine.one.tokens) { return refuse(429, 'busy', null, mine.wait); }
        mine.one.tokens -= 1;
        reported[from + ' ' + id] = true;
        one.reports = Math.min(255, one.reports + 1);
        save();
      }
      return answer(200, { schema: 'liferaft.message-reported/1', id: id });
    }

    function firmwareFacts(bytes) {
      if (bytes.length < 288 || bytes[0] !== 0xE9 || bytes[32] !== 0x32 || bytes[33] !== 0x54 || bytes[34] !== 0xCD || bytes[35] !== 0xAB) { return null; }
      function text(at) { var out = ''; for (var i = at; i < at + 32 && bytes[i]; i++) { out += String.fromCharCode(bytes[i]); } return out; }
      return { version: text(48), project: text(80) };
    }
    function compareVersions(a, b) {
      var parse = function (v) { var m = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(v); return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] || null] : null; };
      var x = parse(a);
      var y = parse(b);
      if (!x || !y) { return null; }
      for (var i = 0; i < 3; i++) { if (x[i] !== y[i]) { return x[i] < y[i] ? -1 : 1; } }
      if (x[3] === y[3]) { return 0; }
      if (!x[3]) { return 1; }
      if (!y[3]) { return -1; }
      var p = x[3].split('.');
      var q = y[3].split('.');
      for (var j = 0; j < Math.max(p.length, q.length); j++) {
        if (p[j] === undefined) { return -1; }
        if (q[j] === undefined) { return 1; }
        var numbers = /^\d+$/.test(p[j]) && /^\d+$/.test(q[j]);
        if (p[j] !== q[j]) { return numbers ? (Number(p[j]) < Number(q[j]) ? -1 : 1) : (/^\d+$/.test(p[j]) ? -1 : /^\d+$/.test(q[j]) ? 1 : p[j] < q[j] ? -1 : 1); }
      }
      return 0;
    }

    var restarting = null; /* One restart at a time, as on a board: a restart that comes earlier replaces the one that waits. */
    function restartNow() { if (incoming && incoming.state === 'damaged') { incoming = null; } else if (incoming && incoming.state === 'checking') { incoming.checks = 2; } clearTimeout(restarting); restarting = null; boot = letters('0123456789abcdef', 8); started = wallClock(); sessions = []; clockOffset = null; checking = {}; senders = {}; stopped = []; buckets = {}; reported = {}; }
    function accepted(action, next) { return answer(200, { schema: 'liferaft.accepted/1', action: action, in_seconds: 2, next_owner_network: next || null }); }

    /* ---- The routes. surface: guest, setup, admin. open: no session needed. ---- */
    var routes = [
      ['guest', 'GET', '/api/v1/public/bootstrap', function () { return answer(200, catalog()); }],
      ['guest', 'GET', '/api/v1/public/messages', function () { return listRoute(false, ''); }],
      ['guest', 'GET', '/api/v1/public/messages-before/{id}', function (request, one, id) { return listRoute(false, id); }],
      ['guest', 'POST', '/api/v1/public/messages', function (request) { return post(request); }],
      ['guest', 'POST', '/api/v1/public/reports/{id}', function (request, one, id) { return report(request, id); }],
      ['guest', 'POST', '/api/v1/public/safety', function (request) { return safetyPost(request); }],
      ['setup', 'GET', '/api/v1/setup/status', function () {
        return answer(200, {
          schema: 'liferaft.setup-status/1', provisioned: false, device: { label: state.label, firmware: state.version, board: 'pretend-mini' }, deployment: 'STANDALONE',
          suggested: { ssid: state.hotspot.ssid, password: state.password, access: state.hotspot.access, session_minutes: state.hotspot.session_minutes, max_guests: state.hotspot.max_guests, power_mode: state.power.mode }, storage: state.storage
        });
      }],
      ['setup', 'POST', '/api/v1/setup/commit', function (request) {
        var body = readBody(request, 'setup-request.json');
        if (body.refusal) { return body; }
        var wish = body.value;
        if (weak(wish.passphrase) || wish.passphrase === wish.hotspot.password) { return refuse(400, 'bad_value', 'passphrase'); }
        var problem = hotspotProblem(wish.hotspot, null, 'hotspot/');
        if (problem) { return problem; }
        setClock(wish.client_time);
        state.passphrase = wish.passphrase;
        state.recovery = code();
        state.hotspot = { ssid: wish.hotspot.ssid, access: wish.hotspot.access, session_minutes: wish.hotspot.session_minutes, max_guests: wish.hotspot.max_guests, channel: state.hotspot.channel };
        state.password = wish.hotspot.password || state.password;
        state.region = wish.region;
        state.power.mode = wish.power_mode;
        state.owner_network.password = letters(KEY_LETTERS, 16);
        state.provisioned = true;
        note('setup_done');
        save();
        var one = openSession();
        return answer(200, {
          schema: 'liferaft.setup-result/1', provisioned: true, recovery_code: state.recovery, owner_network: state.owner_network,
          guest_network: { ssid: state.hotspot.ssid, access: state.hotspot.access, password: state.hotspot.access === 'password' ? state.password : null }, token: one.token
        }, cookie(one));
      }],
      ['admin', 'GET', '/api/v1/admin/session', function (request) { return answer(200, sessionAnswer(session(request))); }, true],
      ['admin', 'POST', '/api/v1/admin/session', function (request) {
        var body = readBody(request, 'admin-requests.json#/$defs/sign_in');
        if (body.refusal) { return body; }
        var wrong = passphraseCheck(body.value.passphrase);
        if (wrong) { note('sign_in_failed'); save(); return wrong; }
        setClock(body.value.client_time);
        note('signed_in');
        save();
        var one = openSession();
        return answer(200, sessionAnswer(one), cookie(one));
      }, true],
      ['admin', 'POST', '/api/v1/admin/recover', function (request) {
        var body = readBody(request, 'admin-requests.json#/$defs/recover');
        if (body.refusal) { return body; }
        if (weak(body.value.passphrase)) { return refuse(400, 'bad_value', 'passphrase'); }
        var typed = body.value.recovery_code.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
        var wrong = guarded(typed === state.recovery.replace(/-/g, ''), 'wrong_code');
        if (wrong) { note('recovery_failed'); save(); return wrong; }
        setClock(body.value.client_time);
        state.passphrase = body.value.passphrase;
        state.recovery = code();
        sessions = [];
        note('recovered');
        save();
        var one = openSession();
        return answer(200, sessionAnswer(one, { recovery_code: state.recovery }), cookie(one));
      }, true],
      ['admin', 'DELETE', '/api/v1/admin/session', function (request, one) { sessions = sessions.filter(function (other) { return other !== one; }); note('signed_out'); save(); return answer(200, sessionAnswer(null), cookie(null)); }],
      ['admin', 'GET', '/api/v1/admin/state', function () { return answer(200, adminState()); }],
      ['admin', 'GET', '/api/v1/admin/guest-access', function () {
        return answer(200, { schema: 'liferaft.guest-access/1', ssid: state.hotspot.ssid, access: state.hotspot.access, password: state.hotspot.access === 'password' ? state.password : null, name_url: 'http://liferaft/', number_url: 'http://' + options.address + '/' });
      }],
      ['admin', 'PUT', '/api/v1/admin/hotspot', function (request) {
        var body = readBody(request, 'hotspot-settings.json');
        if (body.refusal) { return body; }
        var problem = hotspotProblem(body.value, state.password, '');
        if (problem) { return problem; }
        if (body.value.password) { state.password = body.value.password; }
        state.hotspot = { ssid: body.value.ssid, access: body.value.access, session_minutes: body.value.session_minutes, max_guests: body.value.max_guests, channel: body.value.channel };
        note('hotspot_changed');
        return stored();
      }],
      ['admin', 'PUT', '/api/v1/admin/region', function (request) {
        var body = readBody(request, 'admin-requests.json#/$defs/region');
        if (body.refusal) { return body; }
        state.region = body.value;
        note('hotspot_changed');
        return stored();
      }],
      ['admin', 'PUT', '/api/v1/admin/power', function (request) {
        var body = readBody(request, 'power-profile.json');
        if (body.refusal) { return body; }
        if (body.value.conservation_on_minutes >= body.value.conservation_period_minutes) { return refuse(400, 'bad_value', 'conservation_on_minutes'); }
        if (body.value.mode === 'SCHEDULED') { var missing = ['schedule_start_minute', 'schedule_minutes'].filter(function (name) { return body.value[name] === undefined; })[0]; if (missing) { return refuse(400, 'bad_value', missing); } }
        ['schedule_start_minute', 'schedule_minutes'].forEach(function (name) { if (body.value[name] === undefined) { body.value[name] = state.power[name]; } });
        state.power = body.value;
        note('power_changed');
        return stored();
      }],
      ['admin', 'GET', '/api/v1/admin/safety', function () { return safetyList(); }],
      ['admin', 'GET', '/api/v1/admin/supplies', function () { return supplyList(); }],
      ['admin', 'POST', '/api/v1/admin/supplies', function (request) { return state.plan.supplies.length >= 16 ? refuse(409, 'full') : keepSupply(request, -1); }],
      ['admin', 'PUT', '/api/v1/admin/supplies/{id}', function (request, session, id) { var at = supplyAt(id); return at === -1 ? refuse(404, 'not_found') : keepSupply(request, at); }],
      ['admin', 'DELETE', '/api/v1/admin/supplies/{id}', function (request, session, id) {
        var at = supplyAt(id);
        if (at === -1) { return refuse(404, 'not_found'); }
        state.plan.supplies.splice(at, 1);
        save();
        return supplyList();
      }],
      ['admin', 'GET', '/api/v1/admin/notes', function () { return noteList(0); }],
      ['admin', 'GET', '/api/v1/admin/notes-before/{id}', function (request, session, id) { return /^[1-9][0-9]{0,8}$/.test(id) ? noteList(Number(id)) : refuse(404, 'not_found'); }],
      ['admin', 'POST', '/api/v1/admin/notes', function (request) { return addNote(request); }],
      ['admin', 'DELETE', '/api/v1/admin/notes/{id}', function (request, session, id) {
        var before = state.plan.notes.length;
        state.plan.notes = state.plan.notes.filter(function (one) { return 'n-' + one.seq !== id; });
        if (state.plan.notes.length === before) { return refuse(404, 'not_found'); }
        save();
        return noteList(0);
      }],
      ['admin', 'DELETE', '/api/v1/admin/notes', function () { state.plan.notes = []; save(); return noteList(0); }],
      ['admin', 'PUT', '/api/v1/admin/safety', function (request) {
        var body = readBody(request, 'admin-requests.json#/$defs/safety');
        if (body.refusal) { return body; }
        state.safety.on = body.value.on;
        note('safety_changed');
        return stored();
      }],
      ['admin', 'DELETE', '/api/v1/admin/safety/{id}', function (request, session, id) {
        var before = state.safety.answers.length;
        state.safety.answers = state.safety.answers.filter(function (one) { return 's-' + one.seq !== id; });
        if (state.safety.answers.length === before) { return refuse(404, 'not_found'); }
        save();
        return safetyList();
      }],
      ['admin', 'DELETE', '/api/v1/admin/safety', function () { state.safety.answers = []; note('safety_cleared'); save(); return safetyList(); }],
      ['admin', 'GET', '/api/v1/admin/messages', function () { return listRoute(true, ''); }],
      ['admin', 'GET', '/api/v1/admin/messages-before/{id}', function (request, one, id) { return listRoute(true, id); }],
      ['admin', 'PUT', '/api/v1/admin/messages/{id}', function (request, session, id) {
        var body = readBody(request, 'admin-requests.json#/$defs/message_state');
        if (body.refusal) { return body; }
        tidy();
        var one = found(id);
        if (!one) { return refuse(404, 'not_found'); }
        one.state = body.value.state;
        if (one.state === 'visible') { one.reports = 0; }
        save();
        return messagePage(true, Infinity);
      }],
      ['admin', 'DELETE', '/api/v1/admin/messages/{id}', function (request, session, id) {
        tidy();
        var one = found(id);
        if (!one) { return refuse(404, 'not_found'); }
        state.messages = state.messages.filter(function (other) { return other !== one && other.parent !== one.seq; });
        save();
        return messagePage(true, Infinity);
      }],
      ['admin', 'DELETE', '/api/v1/admin/messages', function () { state.messages = []; reported = {}; note('board_cleared'); save(); return messagePage(true, Infinity); }],
      ['admin', 'POST', '/api/v1/admin/stop-sender/{id}', function (request, session, id) {
        var one = found(id);
        if (!one) { return refuse(404, 'not_found'); }
        if (!senders[one.seq]) { return refuse(409, 'not_available'); }
        if (stopped.indexOf(senders[one.seq]) === -1) { stopped.push(senders[one.seq]); if (stopped.length > 8) { stopped.shift(); } }
        return messagePage(true, Infinity);
      }],
      ['admin', 'PUT', '/api/v1/admin/home', function (request) {
        var body = readBody(request, 'admin-requests.json#/$defs/home');
        if (body.refusal) { return body; }
        if (body.value.name !== undefined && !guestWords(body.value.name, false)) { return refuse(400, 'bad_value', 'name'); }
        state.home = homeFrom(body.value);
        note('home_changed');
        return stored();
      }],
      ['admin', 'PUT', '/api/v1/admin/board', function (request) {
        var body = readBody(request, 'admin-requests.json#/$defs/board');
        if (body.refusal) { return body; }
        state.board = body.value;
        note('board_changed');
        return stored();
      }],
      ['admin', 'POST', '/api/v1/admin/announcements', function (request) {
        var body = noticeBody(request);
        if (body.refusal) { return body; }
        if (state.notices.length >= 8) { return refuse(409, 'full'); }
        state.notices.push(notice('n-' + letters('0123456789abcdef', 8), body.value));
        note('notice_added');
        return stored();
      }],
      ['admin', 'PUT', '/api/v1/admin/announcements/{id}', function (request, one, id) {
        var body = noticeBody(request);
        if (body.refusal) { return body; }
        var at = state.notices.map(function (other) { return other.id; }).indexOf(id);
        if (at === -1) { return refuse(404, 'not_found'); }
        state.notices[at] = notice(id, body.value);
        note('notice_changed');
        return stored();
      }],
      ['admin', 'DELETE', '/api/v1/admin/announcements/{id}', function (request, one, id) {
        var left = state.notices.filter(function (other) { return other.id !== id; });
        if (left.length === state.notices.length) { return refuse(404, 'not_found'); }
        state.notices = left;
        note('notice_removed');
        return stored();
      }],
      ['admin', 'POST', '/api/v1/admin/packages/scan', function () { if (incoming && incoming.state === 'damaged') { incoming = null; } return stored(); }],
      ['admin', 'POST', '/api/v1/admin/incoming/{id}', function (request, one, id) {
        if (!/^application\/octet-stream\b/.test(request.headers['content-type'] || '')) { return refuse(415, 'wrong_type'); }
        if (!/^[0-9]+$/.test(id)) { return refuse(404, 'not_found'); }
        return receive(Number(id), request);
      }],
      ['admin', 'DELETE', '/api/v1/admin/incoming', function () { incoming = null; return stored(); }],
      ['admin', 'PUT', '/api/v1/admin/packages/{id}', function (request, one, id) {
        var body = readBody(request, 'admin-requests.json#/$defs/package');
        if (body.refusal) { return body; }
        if (state.storage !== 'ok') { return refuse(503, 'storage'); }
        var found = cardPackage(id);
        if (!found) { return refuse(404, 'not_found'); }
        if (body.value.visibility === 'private') { delete state.approved[id]; delete checking[id]; note('package_withdrawn'); return stored(); }
        if (found.sha256 !== body.value.manifest_sha256) { return refuse(409, 'changed'); }
        if (found.manifest.visibility === 'private') { return refuse(409, 'private_package'); }
        if (found.signature === 'invalid') { return refuse(409, 'bad_signature'); }
        if (found.damaged) { return refuse(409, 'damaged'); }
        state.approved[id] = found.sha256;
        checking[id] = 2;
        return stored();
      }],
      ['admin', 'DELETE', '/api/v1/admin/packages/{id}', function (request, one, id) {
        var body = readBody(request, 'admin-requests.json#/$defs/package_delete');
        if (body.refusal) { return body; }
        if (state.storage !== 'ok') { return refuse(503, 'storage'); }
        var found = cardPackage(id);
        if (!found) { return refuse(404, 'not_found'); }
        if (found.sha256 !== body.value.manifest_sha256) { return refuse(409, 'changed'); }
        state.deleted[id] = true;
        delete arrived[id];
        delete state.approved[id];
        delete checking[id];
        note('package_deleted');
        return stored();
      }],
      ['admin', 'GET', '/api/v1/admin/package-index/{id}', function (request, one, id) {
        if (state.storage !== 'ok') { return refuse(503, 'storage'); }
        var found = cardPackage(id);
        if (!found) { return refuse(404, 'not_found'); }
        if (found.damaged) { return refuse(409, 'damaged'); }
        var file = found.files[found.manifest.index];
        if (!file) { return refuse(404, 'not_found'); }
        if (file.body.length > 262144) { return refuse(413, 'too_large'); }
        return { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'content-security-policy': PACKAGE_CSP }, body: file.body };
      }],
      ['admin', 'POST', '/api/v1/admin/firmware', function (request) {
        if (!/^application\/octet-stream\b/.test(request.headers['content-type'] || '')) { return refuse(415, 'wrong_type'); }
        if (request.body.length > 3145728) { return refuse(413, 'too_large'); }
        var facts = firmwareFacts(request.body);
        if (!facts) { note('update_refused'); save(); return refuse(400, 'damaged'); }
        if (facts.project !== 'liferaft-mini') { note('update_refused'); save(); return refuse(400, 'wrong_board'); }
        if (!(compareVersions(facts.version, state.version) > 0)) { note('update_refused'); save(); return refuse(409, 'old_version'); }
        state.update = { state: 'ready', version: facts.version };
        note('update_stored');
        return stored();
      }],
      ['admin', 'POST', '/api/v1/admin/firmware/activate', function (request) {
        var body = readBody(request, 'admin-requests.json#/$defs/activate');
        if (body.refusal) { return body; }
        if (state.update.state !== 'ready' || state.update.version !== body.value.version) { return refuse(409, 'conflict'); }
        var wrong = passphraseCheck(body.value.passphrase);
        if (wrong) { return wrong; }
        state.version = state.update.version;
        state.update = { state: 'none', version: null };
        note('update_started');
        save();
        after = restartNow;
        return accepted('activate_update');
      }],
      ['admin', 'POST', '/api/v1/admin/selftest', function () {
        state.selftest = {
          schema: 'liferaft.selftest/1', at: now(), passed: true, checks: [
            { id: 'builtin_files', result: 'pass' }, { id: 'settings', result: 'pass' }, { id: 'memory', result: 'pass' }, { id: 'random', result: 'pass' }, { id: 'time', result: now() === null ? 'warn' : 'pass' },
            { id: 'hotspot', result: 'pass' }, { id: 'name_service', result: 'pass' }, { id: 'card', result: state.storage === 'ok' ? 'pass' : state.storage === 'none' ? 'none' : 'fail' },
            { id: 'packages', result: cardPackages().some(function (one) { return one.damaged; }) ? 'warn' : 'pass' }, { id: 'update_slot', result: 'pass' }, { id: 'battery', result: 'none' }
          ]
        };
        state.selftest.passed = state.selftest.checks.every(function (one) { return one.result !== 'fail'; });
        save();
        return answer(200, state.selftest);
      }],
      ['admin', 'GET', '/api/v1/admin/report', function () {
        var states = cardPackages().map(packageState);
        return answer(200, {
          schema: 'liferaft.diagnostic-report/1', product: 'Life Raft Mini', firmware: state.version, board: 'pretend-mini', capabilities: capabilities(), status: status(), power_mode: state.power.mode,
          counts: { announcements: state.notices.length, packages: cardPackages().length, packages_public: states.filter(function (s) { return s === 'public'; }).length, packages_damaged: states.filter(function (s) { return s === 'damaged'; }).length },
          selftest: state.selftest || { schema: 'liferaft.selftest/1', at: null, passed: true, checks: [{ id: 'memory', result: 'pass' }] }
        });
      }],
      ['admin', 'GET', '/api/v1/admin/log', function () { return answer(200, { schema: 'liferaft.event-log/1', entries: state.log.slice().reverse() }); }],
      ['admin', 'PUT', '/api/v1/admin/passphrase', function (request, one) {
        var body = readBody(request, 'admin-requests.json#/$defs/change_passphrase');
        if (body.refusal) { return body; }
        if (weak(body.value.new_passphrase)) { return refuse(400, 'bad_value', 'new_passphrase'); }
        var wrong = passphraseCheck(body.value.passphrase);
        if (wrong) { return wrong; }
        state.passphrase = body.value.new_passphrase;
        sessions = [one];
        note('passphrase_changed');
        return stored();
      }],
      ['admin', 'POST', '/api/v1/admin/recovery-code', function (request) {
        var body = readBody(request, 'admin-requests.json#/$defs/confirm');
        if (body.refusal) { return body; }
        var wrong = passphraseCheck(body.value.passphrase);
        if (wrong) { return wrong; }
        state.recovery = code();
        note('recovery_code_changed');
        save();
        return answer(200, { schema: 'liferaft.recovery-code/1', recovery_code: state.recovery });
      }],
      ['admin', 'POST', '/api/v1/admin/owner-wifi', function (request) {
        var body = readBody(request, 'admin-requests.json#/$defs/confirm');
        if (body.refusal) { return body; }
        var wrong = passphraseCheck(body.value.passphrase);
        if (wrong) { return wrong; }
        note('owner_wifi_changed');
        save();
        restarting = setTimeout(restartNow, 200);
        return accepted('owner_wifi', { ssid: 'Life Raft Owner ' + state.label, password: letters('abcdefghjkmnpqrstuvwxyz23456789', 16) });
      }],
      ['admin', 'POST', '/api/v1/admin/backup', function (request) {
        var body = readBody(request, 'admin-requests.json#/$defs/confirm');
        if (body.refusal) { return body; }
        var wrong = passphraseCheck(body.value.passphrase);
        if (wrong) { return wrong; }
        note('backup_made');
        save();
        var text = unescape(encodeURIComponent(JSON.stringify({ key: state.passphrase, hotspot: state.hotspot, password: state.password, region: state.region, power: state.power, board: state.board, home: state.home, safety: { on: state.safety.on }, notices: state.notices })));
        var data = '';
        for (var i = 0; i < text.length; i++) { data += ('0' + text.charCodeAt(i).toString(16)).slice(-2); }
        return answer(200, { schema: 'liferaft.settings-backup/1', firmware: state.version, created: now(), kdf: 'pbkdf2-sha256', rounds: 60000, salt: letters('0123456789abcdef', 32), nonce: letters('0123456789abcdef', 24), data: data });
      }],
      ['admin', 'POST', '/api/v1/admin/restore', function (request) {
        var body = readBody(request, 'admin-requests.json#/$defs/restore');
        if (body.refusal) { return body; }
        var saved = null;
        try { saved = JSON.parse(decodeURIComponent(escape(body.value.backup.data.replace(/../g, function (pair) { return String.fromCharCode(parseInt(pair, 16)); })))); } catch (e) { return refuse(401, 'wrong_passphrase'); }
        var wrong = guarded(saved.key === body.value.passphrase, 'wrong_passphrase');
        if (wrong) { return wrong; }
        state.hotspot = saved.hotspot; state.password = saved.password; state.region = saved.region; state.power = saved.power; state.notices = saved.notices;
        if (saved.board) { state.board = saved.board; }
        if (saved.home) { state.home = saved.home; }
        if (saved.safety) { state.safety.on = saved.safety.on; }
        note('backup_restored');
        return stored();
      }],
      ['admin', 'POST', '/api/v1/admin/guest-mode', function () { after = function () { ownerNetworkOpen = false; sessions = []; }; return accepted('guest_mode'); }],
      ['admin', 'POST', '/api/v1/admin/restart', function () { after = restartNow; return accepted('restart'); }],
      ['admin', 'POST', '/api/v1/admin/reset', function (request) {
        var body = readBody(request, 'admin-requests.json#/$defs/reset');
        if (body.refusal) { return body; }
        var wrong = passphraseCheck(body.value.passphrase);
        if (wrong) { return wrong; }
        var version = state.version;
        var storage = state.storage;
        var next = fresh();
        next.version = version;
        next.storage = storage;
        next.deleted = state.deleted;
        after = function () { state = next; restartNow(); save(); };
        return accepted('reset', next.owner_network);
      }]
    ];
    var after = null;

    function noticeBody(request) {
      var body = readBody(request, 'announcement-request.json');
      if (!body.refusal && body.value.expires !== null && ((now() !== null && body.value.expires <= now()) || (body.value.starts && body.value.expires <= body.value.starts))) { return refuse(400, 'bad_value', 'expires'); }
      return body;
    }
    function notice(id, wish) {
      var one = { id: id, level: wish.level, title: wish.title, message: wish.message };
      if (wish.source) { one.source = wish.source; }
      one.posted = now();
      if (wish.starts) { one.starts = wish.starts; }
      one.expires = wish.expires;
      if (wish.pinned) { one.pinned = true; }
      if (wish.category) { one.category = wish.category; }
      return one;
    }

    function matches(pattern, path) {
      if (pattern.indexOf('{id}') === -1) { return pattern === path ? '' : null; }
      var start = pattern.replace('{id}', '');
      var id = path.slice(start.length);
      return path.indexOf(start) === 0 && /^[A-Za-z0-9-]{1,40}$/.test(id) ? id : null;
    }

    function content(request) {
      if (request.method !== 'GET' && request.method !== 'HEAD') { return refuse(405, 'method').refusal; }
      var match = /^\/content\/([a-z0-9][a-z0-9-]{0,39})\/(.{1,96})$/.exec(request.path);
      var one = match && visiblePackages().filter(function (other) { return other.manifest.id === match[1]; })[0];
      var file = one && hasOwn(one.files, match[2]) ? one.files[match[2]] : null;
      if (!file) { return refuse(404, 'not_found').refusal; }
      return { status: 200, headers: { 'content-type': file.type, 'cache-control': 'no-cache', 'content-security-policy': PACKAGE_CSP }, body: file.body };
    }

    /* request: { network: 'guest' or 'owner', method, path, headers (small letters), body } */
    function handle(request) {
      var owner = request.network === 'owner';
      if (/^\/content\//.test(request.path)) { return content(request); }
      var surfaces = ['guest'].concat(owner ? [state.provisioned ? 'admin' : 'setup'] : []);
      if (/^\/api\/v1\/public\/.+/.test(request.path) && request.method === 'POST' && String(request.body || '').length > 4096) { return refuse(413, 'too_large').refusal; }
      var known = false;
      for (var i = 0; i < routes.length; i++) {
        var route = routes[i];
        var id = surfaces.indexOf(route[0]) === -1 ? null : matches(route[2], request.path);
        if (id === null) { continue; }
        if (route[1] !== request.method && !(route[1] === 'GET' && request.method === 'HEAD')) { known = true; continue; }
        var result = run(route, request, id);
        return result.refusal || result;
      }
      return refuse(known ? 405 : 404, known ? 'method' : 'not_found').refusal;
    }

    function run(route, request, id) {
      var writes = route[1] !== 'GET';
      if ((route[0] !== 'guest' || writes) && (!hostAllowed(request) || !originAllowed(request))) { return refuse(403, 'forbidden'); }
      if (writes && request.headers['x-life-raft'] !== '1') { return refuse(403, 'forbidden'); }
      var one = null;
      if (route[0] === 'admin' && !route[4]) {
        one = session(request);
        if (!one) { return refuse(401, 'not_signed_in'); }
        if (writes && request.headers['x-life-raft-token'] !== one.token) { return refuse(403, 'forbidden'); }
      }
      return route[3](request, one, id);
    }

    return {
      handle: handle,
      /* What the device does after it has sent an answer such as "restarting". */
      settle: function () { var action = after; after = null; if (action) { action(); } return Boolean(action); },
      restart: restartNow,
      surface: function (network) { return network === 'guest' ? 'guest' : state.provisioned ? 'admin' : 'setup'; },
      ownerNetworkOpen: function () { return ownerNetworkOpen; },
      openOwnerNetwork: function () { ownerNetworkOpen = true; },
      setStorage: function (value) { state.storage = value; save(); },
      setVersion: function (value) { state.version = value; },
      forgetWrongTries: function () { tries = { wrong: 0, until: 0 }; },
      setClock: setClock,
      state: function () { return copy(state); }
    };
  }

  return { create: create };
});
