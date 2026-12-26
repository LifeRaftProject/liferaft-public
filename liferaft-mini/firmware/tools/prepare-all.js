#!/usr/bin/env node
/* Builds the web pages, checks them, and prepares the firmware sources for every board and for the tests on this computer.
     node prepare-all.js [--root FOLDER]   (default: .liferaft-build in the user's folder)
   Run it after every change of pages, guides, VERSION or profiles. Uses the development key for packs. */
'use strict';
const os = require('os'); const path = require('path'); const { spawnSync } = require('child_process');
const at = process.argv.indexOf('--root'); const root = at < 0 ? path.join(os.homedir(), '.liferaft-build') : path.resolve(process.argv[at + 1]);
const mini = path.resolve(__dirname, '..', '..'); const web = path.join(root, 'mini', 'frontend');
const run = (...args) => { const r = spawnSync(process.execPath, args, { cwd: mini, stdio: 'inherit', windowsHide: true }); if (r.status !== 0) { console.error(`${args[0]} failed`); process.exit(r.status || 1); } };
run('frontend/tools/build.js', '--out', path.join(web, 'production'));
run('frontend/tools/build.js', '--out', path.join(web, 'demo'), '--demo');
for (const board of ['xiao-esp32s3-sense', 'esp32-classic-4mb', 'pretend-mini']) run('firmware/tools/prepare.js', '--frontend', path.join(web, 'production'), '--out', path.join(root, 'mini', 'generated', board), '--board', board, '--publisher-key', path.join(root, 'keys-development', 'packages-public.hex'));
