/* The setup profile of a Life Raft Mini: a small, strict kind of YAML that an owner
   can write, keep and use again on another Mini.

   Allowed: groups with two spaces per level, "quoted" text, plain words, whole
   numbers, true, false, null, comments, and !secret name. No lists, anchors,
   aliases, dates or code. Nothing here touches the network or a file.

   A profile never holds a password. A password is made on the Mini, or the
   profile names it (!secret name) and the owner gives it separately.

   Version 2 is written. Version 1 is still read. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LRSetupConfig = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var VERSION = 2;
  /* What differs between the boards. A test keeps this equal to liferaft-mini/profiles/boards. */
  var BOARDS = {
    'xiao-esp32s3-sense': { name: 'Seeed Studio XIAO ESP32S3 Sense', card: true, button: true },
    'esp32-classic-4mb': { name: 'Classic ESP32, 4 MB (experimental)', card: false, button: false }
  };
  var POWER = ['EMERGENCY', 'CONSERVATION', 'TRAVEL'];
  var NAME = /^[a-z][a-z0-9_]{0,39}$/;
  var FIELDS = {
    1: { '': ['schema_version', 'owner', 'guest', 'region', 'power_mode'], owner: ['password_mode', 'secret_ref'], guest: ['ssid', 'access', 'password_mode', 'secret_ref', 'session_minutes', 'max_guests'], region: ['country', 'emergency_number'] },
    2: { '': ['schema_version', 'device', 'owner', 'guest', 'region', 'power_mode'], device: ['hardware'], owner: ['password_mode', 'password'], guest: ['ssid', 'access', 'password_mode', 'password', 'session_minutes', 'max_guests'], region: ['country', 'emergency_number'] }
  };
  /* Names that people are likely to try, and what to write instead. */
  var INSTEAD = { wifi: 'guest', location: 'region', security: 'owner', power: 'power_mode', 'device.name': 'guest.ssid', 'device.type': 'device.hardware', 'owner.secret_ref': 'owner.password', 'guest.secret_ref': 'guest.password' };
  var SAY = {
    too_large: 'The profile is too large. It can have 8192 characters.',
    syntax: 'This is not "name: value". Use two spaces for each level, and quotes around text with special characters.',
    duplicate: '{path} appears twice.',
    version: 'schema_version must be 1 or 2.',
    section: '{path} is a group of settings. Put its settings on the lines below it.',
    unknown: '{path} is not a setting of the first setup.',
    instead: '{path} is not a setting of the first setup. Use {hint} instead.',
    choice: '{path} must be one of: {choices}.',
    range: '{path} must be a whole number from {min} to {max}.',
    ssid: 'guest.ssid must be a name of 1 to 32 bytes.',
    country: 'region.country must be a two-letter country code in capitals, or null.',
    number: 'region.emergency_number must be 2 to 6 digits, or null.',
    plain_password: '{path} has a password written into it. A profile never does. Write !secret and a name, and give the password separately.',
    secret_name: '{path} must name a secret: small letters, digits and _.',
    mode: '{path}: password_mode does not agree with the password setting next to it.',
    open_password: 'An open guest network has no password. Remove the guest password settings.',
    hardware: 'device.hardware must be auto, xiao-esp32s3-sense or esp32-classic-4mb.',
    wrong_board: 'This profile is for {value}. This Mini is {board}.',
    secrets_syntax: 'In the secrets, this is not name: "value".',
    secret_missing: 'The secret "{name}" was not given.',
    secret_owner: 'The secret "{name}" must be 12 to 128 characters.',
    secret_guest: 'The secret "{name}" must be 8 to 63 plain keyboard characters.',
    same_password: 'The guest Wi-Fi password must differ from the owner passphrase.'
  };
  function Secret(name) { this.name = name; }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function isGroup(v) { return !!v && typeof v === 'object' && !(v instanceof Secret) && !Array.isArray(v); }
  function issue(code, more) { var p = { code: code }; for (var k in more) if (more[k] !== undefined) p[k] = more[k]; return p; }
  function explain(problem) {
    var text = (SAY[problem.code] || problem.code).replace(/\{([a-z]+)\}/g, function (all, k) { return problem[k] === undefined ? all : String(problem[k]); });
    return problem.line ? 'Line ' + problem.line + ': ' + text : text;
  }
  function refuse(problems) {
    var error = Error('Invalid or unsupported setup profile. ' + problems.map(explain).join(' '));
    error.problems = problems;
    throw error;
  }

  function value(raw, secrets) {
    var m;
    if ((m = /^"((?:[^"\\]|\\.)*)"(?:\s+#.*)?$/.exec(raw))) { try { return { v: JSON.parse('"' + m[1] + '"') }; } catch (_) { return null; } }
    if ((m = /^!secret +([a-z][a-z0-9_]{0,39})(?:\s+#.*)?$/.exec(raw))) return secrets ? { v: new Secret(m[1]) } : null;
    raw = raw.replace(/\s+#.*$/, '');
    if (raw === 'true' || raw === 'false' || raw === 'null') return { v: JSON.parse(raw) };
    if (/^(0|[1-9][0-9]{0,8})$/.test(raw)) return { v: Number(raw) };
    if (/^0[0-9]{1,8}$/.test(raw)) return { v: raw };   /* "000" and "0800" keep their zeros */
    if (/^[A-Za-z][A-Za-z0-9 _.-]{0,79}$/.test(raw)) return { v: raw };
    return null;
  }
  function read(text, secrets) {
    var data = Object.create(null), lines = Object.create(null), problems = [], stack = [{ at: data, path: '' }];
    if (typeof text !== 'string') return { data: data, lines: lines, problems: [issue('syntax', { line: 1 })] };
    if (text.length > 8192) return { data: data, lines: lines, problems: [issue('too_large')] };
    (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split(/\r?\n/).forEach(function (line, index) {
      var n = index + 1;
      if (/^\s*(?:#.*)?$/.test(line)) return;
      var m = !/[\r\t\0]/.test(line) && /^( *)([a-z][a-z0-9_]{0,39}):(?: *(.*))?$/.exec(line);
      var level = m ? m[1].length / 2 : 0;
      if (!m || m[1].length % 2 || level >= stack.length || level > 3 || ['constructor', 'prototype', '__proto__'].indexOf(m[2]) >= 0) { problems.push(issue('syntax', { line: n })); return; }
      stack.length = level + 1;
      var at = stack[level].at, path = stack[level].path + m[2], raw = (m[3] || '').trim().replace(/^#.*$/, '');
      if (has(at, m[2])) { problems.push(issue('duplicate', { line: n, path: path })); return; }
      lines[path] = n;
      if (!raw) { var next = Object.create(null); at[m[2]] = next; stack.push({ at: next, path: path + '.' }); return; }
      var found = value(raw, secrets);
      if (!found) { problems.push(issue('syntax', { line: n })); return; }
      at[m[2]] = found.v;
    });
    return { data: data, lines: lines, problems: problems };
  }
  function parse(text) {
    var r = read(text, true);
    if (r.problems.length) refuse(r.problems);
    return r.data;
  }

  /* Reads a profile and says everything that is wrong with it.
     options.board: the board it is meant for. options.without_secrets: only the profile is looked at.
     Returns { ok, version, problems, settings, needs: [secret names], values: { name: password } }. */
  function check(text, secretsText, options) {
    options = options || {};
    var main = read(text, true), problems = main.problems, p = main.data, settings = {}, needs = [], values = Object.create(null);
    var done = function (version) { problems.sort(function (a, b) { return (a.line || 0) - (b.line || 0); }); return { ok: !problems.length, version: version, problems: problems, settings: settings, needs: needs, values: values }; };
    if (problems.length) return done(null);
    var version = p.schema_version;
    if (version !== 1 && version !== 2) { problems.push(issue('version', { path: 'schema_version', line: main.lines.schema_version })); return done(null); }
    var bad = function (code, path, more) { var o = more || {}; o.path = path; o.line = main.lines[path]; problems.push(issue(code, o)); };
    var fields = FIELDS[version], sections = {};
    var unknown = function (path) { var hint = INSTEAD[path]; bad(hint && version === 2 ? 'instead' : 'unknown', path, { hint: version === 2 ? hint : undefined }); };
    Object.keys(p).forEach(function (key) { if (fields[''].indexOf(key) < 0) unknown(key); });
    Object.keys(fields).forEach(function (name) {
      if (!name) return;
      var section = p[name] === undefined ? Object.create(null) : p[name];
      if (!isGroup(section)) { bad('section', name); section = Object.create(null); }
      Object.keys(section).forEach(function (key) { if (fields[name].indexOf(key) < 0) unknown(name + '.' + key); });
      sections[name] = section;
    });
    var owner = sections.owner || {}, guest = sections.guest || {}, region = sections.region || {}, device = sections.device || {};
    var choice = function (v, list, path) { if (v !== undefined && list.indexOf(v) < 0) bad('choice', path, { choices: list.join(', ') }); };
    var whole = function (v, min, max, path) { if (v !== undefined && !(Number.isInteger(v) && v >= min && v <= max)) bad('range', path, { min: min, max: max }); };
    var secretOf = function (section, name) {
      var mode = section.password_mode, key = version === 1 ? 'secret_ref' : 'password', given = section[key], path = name + '.' + key;
      choice(mode, ['generate', 'custom'], name + '.password_mode');
      if (given === undefined) { if (mode === 'custom') bad('mode', name + '.password_mode'); return null; }
      /* Version 2 writes !secret name. Version 1 wrote the name alone, and only with password_mode: custom. */
      if (version === 1) {
        if (typeof given !== 'string' || !NAME.test(given)) { bad('secret_name', path); return null; }
        if (mode !== 'custom') bad('mode', path);
        return given;
      }
      if (!(given instanceof Secret)) { bad('plain_password', path); return null; }
      if (mode === 'generate') bad('mode', path);
      return given.name;
    };
    settings.hardware = device.hardware === undefined ? 'auto' : device.hardware;
    if (settings.hardware !== 'auto' && !has(BOARDS, settings.hardware)) bad('hardware', 'device.hardware');
    else if (settings.hardware !== 'auto' && options.board && options.board !== settings.hardware) bad('wrong_board', 'device.hardware', { value: settings.hardware, board: options.board });
    settings.owner_secret = secretOf(owner, 'owner');
    settings.access = guest.access === undefined ? 'password' : guest.access;
    choice(guest.access, ['password', 'open'], 'guest.access');
    if (settings.access === 'open' && (guest.password_mode !== undefined || guest.password !== undefined || guest.secret_ref !== undefined)) { bad('open_password', 'guest.access'); settings.guest_secret = null; }
    else settings.guest_secret = secretOf(guest, 'guest');
    if (guest.ssid !== undefined) {
      if (typeof guest.ssid !== 'string' || !guest.ssid.trim() || new TextEncoder().encode(guest.ssid).length > 32 || /[\x00-\x1f\x7f]/.test(guest.ssid)) bad('ssid', 'guest.ssid');
      else settings.ssid = guest.ssid;
    }
    whole(guest.session_minutes, 0, 1440, 'guest.session_minutes');
    whole(guest.max_guests, 1, 10, 'guest.max_guests');
    if (guest.session_minutes !== undefined) settings.session_minutes = guest.session_minutes;
    if (guest.max_guests !== undefined) settings.max_guests = guest.max_guests;
    if (region.country !== undefined) {
      if (region.country !== null && !(typeof region.country === 'string' && /^[A-Z]{2}$/.test(region.country))) bad('country', 'region.country');
      else settings.country = region.country;
    }
    if (region.emergency_number !== undefined) {
      var number = typeof region.emergency_number === 'number' ? String(region.emergency_number) : region.emergency_number;
      if (number !== null && !(typeof number === 'string' && /^[0-9]{2,6}$/.test(number))) bad('number', 'region.emergency_number');
      else settings.emergency_number = number;
    }
    choice(p.power_mode, POWER, 'power_mode');
    if (p.power_mode !== undefined) settings.power_mode = p.power_mode;

    [settings.owner_secret, settings.guest_secret].forEach(function (name) { if (name) needs.push(name); });
    if (needs.length && !options.without_secrets) {
      var secrets = read(secretsText || '', false);
      secrets.problems.forEach(function (one) { problems.push(issue('secrets_syntax', { line: one.line })); });
      if (!secrets.problems.length) {
        [['owner', settings.owner_secret, /^[^\x00-\x1f\x7f]{12,128}$/], ['guest', settings.guest_secret, /^[ -~]{8,63}$/]].forEach(function (one) {
          var name = one[1];
          if (!name) return;
          if (!has(secrets.data, name)) { problems.push(issue('secret_missing', { name: name })); return; }
          var found = secrets.data[name];
          if (typeof found === 'number') found = String(found);
          if (typeof found !== 'string' || !one[2].test(found)) { problems.push(issue('secret_' + one[0], { name: name })); return; }
          values[name] = found;
        });
        if (settings.owner_secret && settings.guest_secret && values[settings.owner_secret] !== undefined && values[settings.owner_secret] === values[settings.guest_secret]) problems.push(issue('same_password'));
      }
    }
    return done(version);
  }

  function generate(random) {
    var bytes = new Uint8Array(16);
    random(bytes);
    return Array.from(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('').match(/.{1,8}/g).join('-');
  }
  /* The first setup page's choices, with the profile's settings put in. */
  function resolveProfile(text, secretsText, current, random, options) {
    var c = check(text, secretsText, options);
    if (!c.ok) refuse(c.problems);
    var s = c.settings, result = Object.assign({}, current);
    result.passphrase = s.owner_secret ? c.values[s.owner_secret] : generate(random);
    result.repeat = result.passphrase;
    result.access = s.access;
    result.password = s.access === 'open' ? '' : s.guest_secret ? c.values[s.guest_secret] : generate(random);
    ['ssid', 'session_minutes', 'max_guests', 'power_mode'].forEach(function (key) { if (s[key] !== undefined) result[key] = s[key]; });
    result.region = Object.assign({}, current.region);
    ['country', 'emergency_number'].forEach(function (key) { if (s[key] !== undefined) result.region[key] = s[key]; });
    return result;
  }

  /* Writes a version 2 profile. It takes names of secrets, never passwords.
     custom_owner and custom_guest use the usual names. */
  function createProfile(options) {
    var allowed = ['hardware', 'ssid', 'access', 'session_minutes', 'max_guests', 'country', 'emergency_number', 'power_mode', 'custom_owner', 'custom_guest', 'owner_secret', 'guest_secret'];
    if (!isGroup(options)) refuse([issue('syntax')]);
    Object.keys(options).forEach(function (k) { if (allowed.indexOf(k) < 0) refuse([issue('unknown', { path: k })]); });
    ['custom_owner', 'custom_guest'].forEach(function (k) { if (options[k] !== undefined && typeof options[k] !== 'boolean') refuse([issue('choice', { path: k, choices: 'true, false' })]); });
    var access = options.access === undefined ? 'password' : options.access;
    var ownerSecret = options.owner_secret || (options.custom_owner ? 'owner_passphrase' : null);
    var guestSecret = access === 'open' ? null : options.guest_secret || (options.custom_guest ? 'guest_password' : null);
    var text = function (v) { return v === undefined || v === null ? 'null' : JSON.stringify(v); };
    var lines = ['# Life Raft Mini setup profile. No password belongs in this file.', 'schema_version: ' + VERSION,
      'device:', '  hardware: ' + (options.hardware === undefined ? 'auto' : options.hardware),
      'owner:', ownerSecret ? '  password: !secret ' + ownerSecret : '  password_mode: generate',
      'guest:', '  access: ' + text(access)];
    if (access !== 'open') lines.push(guestSecret ? '  password: !secret ' + guestSecret : '  password_mode: generate');
    ['ssid', 'session_minutes', 'max_guests'].forEach(function (key) { if (options[key] !== undefined) lines.push('  ' + key + ': ' + text(options[key])); });
    lines.push('region:', '  country: ' + text(options.country), '  emergency_number: ' + text(options.emergency_number));
    lines.push('power_mode: ' + text(options.power_mode === undefined ? 'EMERGENCY' : options.power_mode));
    var out = lines.join('\n') + '\n';
    var c = check(out, '', { without_secrets: true });
    if (!c.ok) refuse(c.problems);
    return out;
  }
  /* The settings of a set-up Mini as a profile for another one. No password of this Mini is in it. */
  function fromState(state) {
    return createProfile({
      ssid: state.hotspot.ssid, access: state.hotspot.access, session_minutes: state.hotspot.session_minutes, max_guests: state.hotspot.max_guests,
      country: state.region.country, emergency_number: state.region.emergency_number, power_mode: state.power.mode
    });
  }
  /* A file for the passwords, to fill in. An empty value is refused until the owner writes one. */
  function secretsTemplate(names) {
    return ['# Private. Passwords for a Life Raft Mini profile. Never share this file.',
      '# Owner passphrase: at least 12 characters. Guest Wi-Fi password: 8 to 63.']
      .concat(names.map(function (name) { if (!NAME.test(name)) refuse([issue('secret_name', { path: 'secrets' })]); return name + ': ""'; })).join('\n') + '\n';
  }
  return { VERSION: VERSION, BOARDS: BOARDS, parse: parse, check: check, explain: explain, generate: generate, resolveProfile: resolveProfile, createProfile: createProfile, fromState: fromState, secretsTemplate: secretsTemplate };
});
