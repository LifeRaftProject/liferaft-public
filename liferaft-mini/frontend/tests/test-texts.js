#!/usr/bin/env node
/* Every visible word comes from locales/, exists in every language, and is used. */
'use strict';
const fs = require('fs');
const path = require('path');
const { SURFACES, NAMES, LANGUAGES, FRONTEND } = require('../tools/build.js');
let passed = 0; const failures = [];
const check = (name, bad) => { if (bad.length) failures.push(`${name}: ${bad.slice(0, 12).join(', ')}`); else passed += 1; };
const src = (...p) => fs.readFileSync(path.join(FRONTEND, 'src', ...p), 'utf8');
const load = (name, language) => JSON.parse(src('locales', `${name}.${language}.json`));
/* Keys put together at run time. Each entry lists what can follow the prefix. */
const enumOf = (file, ...steps) => { let n = JSON.parse(fs.readFileSync(path.join(FRONTEND, '..', '..', 'liferaft-shared', 'schemas', file), 'utf8')); for (const s of steps) n = n[s]; return n.enum; };
const props = (file, ...s) => { let n = JSON.parse(fs.readFileSync(path.join(FRONTEND, '..', '..', 'liferaft-shared', 'schemas', file), 'utf8')); for (const x of s) n = n[x]; return n; };
const pkg = props('admin-state.json', 'properties', 'content', 'properties', 'packages', 'items', 'properties');
const testItem = props('selftest.json', 'properties', 'checks', 'items', 'properties');
const kinds = props('content-index.json', 'properties', 'items', 'items', 'properties');
const sections = enumOf('common.json', '$defs', 'section');
const homeTopics = enumOf('common.json', '$defs', 'topic');
const levels = enumOf('announcement.json', 'properties', 'level');
const RUNTIME = {
  guest: { 'state.': ['loading', 'live', 'saved', 'none'], 'notice.': levels, 'topic.': sections, 'item.': kinds.kind.enum, 'map.north.': kinds.map.properties.north.enum, 'guide.': ['warning', 'note'], 'game.picture.': ['medical', 'water', 'food', 'shelter', 'radio', 'heart'], 'meet.': ['name', 'where', 'second', 'times', 'outside', 'radio', 'no_reply'], 'bookmark.step': ['1', '2', '3', '4'], 'bookmark.problem': ['1', '2', '3', '4'], 'board.category.': props('messages.json', 'properties', 'messages', 'items', 'properties').category.enum, 'board.problem.': ['not_available', 'forbidden', 'busy', 'full', 'not_found', 'not_stored', 'bad_value'] },
  setup: { 'setup.profile.e.': ['too_large', 'syntax', 'duplicate', 'version', 'section', 'unknown', 'instead', 'choice', 'range', 'ssid', 'country', 'number', 'plain_password', 'secret_name', 'mode', 'open_password', 'hardware', 'wrong_board', 'secrets_syntax', 'secret_missing', 'secret_owner', 'secret_guest', 'same_password'], 'setup.': ['welcome', 'passphrase', 'hotspot', 'place', 'review'].flatMap((s) => [`${s}.short`, `${s}.title`]), 'access.': ['password', 'open'], 'mode.': ['EMERGENCY', 'CONSERVATION', 'TRAVEL'].flatMap((m) => [m, `${m}.about`]) },
  admin: { 'safety.status.': ['ok', 'help'], 'notice.': levels, 'topic.': homeTopics, 'home.theme.': props('common.json', '$defs', 'homeSettings', 'properties', 'theme').enum, 'board.category.': props('messages.json', 'properties', 'messages', 'items', 'properties').category.enum, 'messages.state.': ['visible', 'waiting', 'hidden'], 'messages.': ['off', 'read_only', 'on'].flatMap((m) => [m, `${m}.about`]), 'tab.': ['overview', 'hotspot', 'notices', 'home', 'messages', 'plan', 'content', 'update', 'security', 'diagnostics'], 'access.': ['password', 'open'], 'mode.': enumOf('common.json', '$defs', 'powerMode').flatMap((m) => [m, `${m}.about`]), 'state.': pkg.state.enum, 'signature.': pkg.signature.enum, 'storage.': ['ok', 'none', 'error'], 'quality.': props('common.json', '$defs', 'reading', 'properties').quality.enum, 'reason.': enumOf('device-status.json', 'properties', 'start_reason'), 'part.': Object.values(props('device.json', 'properties', 'capabilities', 'required')), 'can.': ['yes', 'no', 'unverified'], 'result.': testItem.result.enum, 'kind.': kinds.kind.enum.flatMap((k) => [`${k}.one`, `${k}.many`]), 'check_name.': testItem.id.enum, 'event.': props('event-log.json', 'properties', 'entries', 'items', 'properties').event.enum, 'level.': levels, 'error.': enumOf('error.json', 'properties', 'error').filter((c) => !['method', 'internal', 'not_signed_in'].includes(c)) }
};
const unusedAnywhere = {};
for (const surface of NAMES) {
  const s = SURFACES[surface];
  const code = s.js.map((f) => src('js', f)).join('\n') + src('pages', s.page);
  const all = {}; for (const l of LANGUAGES) { all[l] = {}; for (const f of s.texts) Object.assign(all[l], load(f, l)); }
  const used = new Set();
  for (const m of code.matchAll(/data-i18n(?:-label|-placeholder)?="([^"]+)"|data-title="([^"]+)"/g)) used.add(m[1] || m[2]);
  for (const m of code.matchAll(/'([a-z_A-Z0-9]+(?:\.[a-z_A-Z0-9]+)*)'/g)) if (all.en[m[1]] !== undefined) used.add(m[1]);
  const direct = [...code.matchAll(/\bt\('([^']+)'(\s*\+)?/g)].filter((m) => !m[2]).map((m) => m[1]);
  check(`${surface}: every text named in the code exists`, direct.filter((k) => all.en[k] === undefined));
  for (const m of code.matchAll(/\bt2\('([^']+)'/g)) for (const n of ['one', 'many']) used.add(`${m[1]}.${n}`);
  const made = Object.entries(RUNTIME[surface]).flatMap(([p, ends]) => ends.map((e) => p + e));
  for (const p of ['offline', 'timeout', 'invalid']) made.push(`problem.${p}`);
  if (surface === 'guest') { for (const m of ['first_aid', 'checklists', 'water', 'food', 'power', 'shelter', 'comms', 'maps', 'guides', 'calculators', 'reference', 'downloads', 'games', 'bookmark', 'messages', 'safety', 'meet']) made.push(`topic.${m}.about`); for (const m of ['calculators', 'maps', 'games', 'downloads', 'bookmark', 'messages', 'safety', 'meet']) made.push(`topic.${m}`, `topic.${m}.words`); }
  made.forEach((k) => used.add(k));
  Object.keys(all.en).filter((k) => k.startsWith('error.')).forEach((k) => used.add(k));
  check(`${surface}: every text put together at run time exists`, made.filter((k) => all.en[k] === undefined));
  check(`${surface}: every counted text has both forms`, [...used].filter((k) => /\.(one|many)$/.test(k) && all.en[k] === undefined));
  for (const f of s.texts) for (const k of Object.keys(load(f, 'en'))) { (unusedAnywhere[`${f}:${k}`] ||= []).push(used.has(k)); }
  const page = src('pages', s.page).replace(/<(script|style|noscript|title)[\s\S]*?<\/\1>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const bare = [...page.matchAll(/<([a-z0-9]+)([^>]*)>([^<]*[A-Za-z][^<]*)</g)].filter((m) => !/data-i18n=|id="(lang-toggle|sos-title)"/.test(m[2]) && !/^(Created by Robel|Life Raft Mini \{\{version\}\} ·|\{\{project_name\}\}|http:\/\/(liferaft|\{\{address\}\})\/|Life in danger\? Call your local emergency number\.)$/.test(m[3].trim())).map((m) => m[3].trim());
  check(`${surface}: the page has no untranslated words`, bare);
  const words = [...code.matchAll(/(?:text|label|alt|title|placeholder): '([^']*[a-z]{2}[^']*)'/g)].map((m) => m[1]).filter((w) => !/^(http|Life Raft Mini$|Wi-Fi$|Created by Robel$|normal$)/.test(w) && all.en[w] === undefined);
  check(`${surface}: the code has no untranslated words`, words);
}
check('every text is used somewhere', Object.entries(unusedAnywhere).filter(([, u]) => !u.some(Boolean)).map(([k]) => k));
for (const name of ['common', 'guest', 'owner', 'setup', 'admin']) {
  const [en, ...others] = LANGUAGES.map((l) => load(name, l));
  others.forEach((o, i) => {
    const l = LANGUAGES[i + 1];
    check(`${name}.${l}: same keys as English`, [...Object.keys(en).filter((k) => !o[k]), ...Object.keys(o).filter((k) => !en[k])]);
    const holes = (t) => (t.match(/\{[a-z_]+\}/g) || []).sort().join();
    check(`${name}.${l}: same placeholders`, Object.keys(en).filter((k) => o[k] && holes(en[k]) !== holes(o[k])));
    const numbers = (t) => (t.replace(/\{[a-z_]+\}/g, '').match(/\d+(\.\d+)*/g) || []).sort().join();
    check(`${name}.${l}: same numbers`, Object.keys(en).filter((k) => o[k] && !/\.words$/.test(k) && numbers(en[k]) !== numbers(o[k])));
    const same = new Set(['setup.hotspot.short', 'calc.unit.wh', 'game.picture.radio', 'can.no', 'check_name.hotspot', 'board.category.general']);
    check(`${name}.${l}: is really translated`, Object.keys(en).filter((k) => o[k] === en[k] && !same.has(k)));
  });
}
/* The page of changes starts with this version, and says every change in both languages. */
const { changes } = require('../../content/changes.js');
const version = fs.readFileSync(path.join(FRONTEND, '..', 'VERSION'), 'utf8').trim();
check('the changes start with this version', changes[0].version === version ? [] : [`${changes[0].version}, VERSION is ${version}`]);
const figures = (text) => (text.match(/\d+(\.\d+)*/g) || []).sort().join();
check('every change is in both languages, with the same numbers', changes.flatMap((one) => one.items.filter((item) => item.length !== LANGUAGES.length || item.some((text) => !text.trim()) || figures(item[0]) !== figures(item[1])).map(() => one.version)));
/* The two dark blocks in base.css must stay the same. */
const css = src('css', 'base.css').replace(/\r/g, '');
const block = (start) => { const at = css.indexOf(start) + start.length; return (css.slice(at, css.indexOf('}', at)).match(/[\w-]+: [^;]+;/g) || []); };
const first = block(':root:not([data-scheme]) {'); const second = block(':root[data-scheme="dark"] {');
check('dark colors: both blocks are the same', first.length > 15 && first.join() === second.join() ? [] : ['they differ']);
console.log(`Texts: ${passed} passed, ${failures.length} failed`); failures.forEach((f) => console.log(`  - ${f}`)); process.exit(failures.length ? 1 : 0);
