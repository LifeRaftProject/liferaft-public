#!/usr/bin/env node
/* Checks a Mini setup profile without any device, and says what is wrong with it.

     node liferaft-shared/tools/check-profile.js liferaft-mini.yaml
       [--secrets liferaft-secrets.yaml]   also checks the passwords it names
       [--board xiao-esp32s3-sense]        checks it for that board
       [--upgrade new-file.yaml]           writes an older profile as the current version

   It never prints a password, and never writes over a file. */
'use strict';
const fs = require('node:fs');
const setup = require('../js/setup-config');

const USAGE = 'Usage: node check-profile.js PROFILE [--secrets FILE] [--board BOARD] [--upgrade NEW-FILE]';

function main(args, say) {
  const options = {}, files = [];
  for (let i = 0; i < args.length; i++) {
    const m = /^--(secrets|board|upgrade)$/.exec(args[i]);
    if (m && args[i + 1] !== undefined) options[m[1]] = args[++i];
    else if (args[i].startsWith('--')) { say(USAGE); return 2; }
    else files.push(args[i]);
  }
  if (files.length !== 1 || (options.board && !setup.BOARDS[options.board])) {
    say(USAGE); say('Boards: ' + Object.keys(setup.BOARDS).join(', ')); return 2;
  }
  let text, secrets;
  try { text = fs.readFileSync(files[0], 'utf8'); if (options.secrets) secrets = fs.readFileSync(options.secrets, 'utf8'); }
  catch (e) { say('Could not read ' + e.path + '.'); return 2; }
  const c = setup.check(text, secrets, { board: options.board, without_secrets: !options.secrets });
  if (!c.ok) { c.problems.forEach((p) => say(setup.explain(p))); return 1; }
  const s = c.settings, made = 'made on the Mini';
  say(`Good. Profile version ${c.version}.`);
  say(`  Board:            ${s.hardware === 'auto' ? 'any' : setup.BOARDS[s.hardware].name}`);
  say(`  Guest Wi-Fi:      ${s.ssid || '(suggested by the Mini)'}, ${s.access === 'open' ? 'open' : 'with a password'}`);
  say(`  Owner passphrase: ${s.owner_secret ? 'secret "' + s.owner_secret + '"' : made}`);
  if (s.access !== 'open') say(`  Guest password:   ${s.guest_secret ? 'secret "' + s.guest_secret + '"' : made}`);
  if (c.needs.length && !options.secrets) say(`  Not checked: the secrets it names (${c.needs.join(', ')}). Give them with --secrets.`);
  if (options.upgrade) {
    if (c.version === setup.VERSION) { say('It is the current version already.'); return 0; }
    const next = setup.createProfile({ hardware: s.hardware, ssid: s.ssid, access: s.access, session_minutes: s.session_minutes, max_guests: s.max_guests,
      country: s.country, emergency_number: s.emergency_number, power_mode: s.power_mode, owner_secret: s.owner_secret || undefined, guest_secret: s.guest_secret || undefined });
    try { fs.writeFileSync(options.upgrade, next, { flag: 'wx' }); }
    catch (e) { say(e.code === 'EEXIST' ? 'That file exists already. Nothing was written.' : 'Could not write the file.'); return 2; }
    say('Written as version ' + setup.VERSION + ': ' + options.upgrade);
  }
  return 0;
}
if (require.main === module) process.exitCode = main(process.argv.slice(2), (line) => console.log(line));
module.exports = { main };
