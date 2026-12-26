#!/usr/bin/env node
/* node test-contract.js BUILD_FOLDER */
'use strict';
const path = require('path');
const { start } = require('../tools/test-device.js');
const { run } = require('./contract.js');
start(path.resolve(process.argv[2])).then(async (device) => {
  const results = await run({ guest: device.guest, owner: device.owner, control: device.backend, sign: device.sign });
  device.stop();
  const failed = results.filter((r) => !r.ok);
  console.log(`Contract, pretend Mini in JavaScript: ${results.length - failed.length} passed, ${failed.length} failed`);
  failed.forEach((f) => console.log(`  - ${f.name}: ${f.detail}`));
  process.exit(failed.length ? 1 : 0);
}).catch((error) => { console.error(error); process.exit(1); });
