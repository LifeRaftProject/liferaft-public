#!/usr/bin/env node
/* Makes your own keys for development builds of the Mini, in the folder the build tools look in.
     node make-development-keys.js [--out FOLDER]     usually LR_DEV_KEYS or .liferaft-build/keys-development in your user folder
   A key that is already there is kept, never replaced. These keys are for trying things out, not for a release. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');

function keys(folder) {
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const at = (name) => path.join(folder, name), made = [];
  const create = (name, text) => { fs.writeFileSync(at(name), text, { flag: 'wx', mode: 0o600 }); made.push(name); };
  // The firmware update: RSA 3072, the form that Espressif's secure boot version 2 signs with.
  if (!fs.existsSync(at('update-signing.pem'))) create('update-signing.pem', crypto.generateKeyPairSync('rsa', { modulusLength: 3072 }).privateKey.export({ type: 'pkcs1', format: 'pem' }));
  // Content packages: ECDSA on P-256. The firmware holds the public point, 65 bytes, written in hex.
  if (!fs.existsSync(at('packages-private.pem'))) {
    if (fs.existsSync(at('packages-public.hex'))) throw new Error('There is a public key for packages without its private half. Move it away first: ' + at('packages-public.hex'));
    create('packages-private.pem', crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }));
  }
  const jwk = crypto.createPublicKey(crypto.createPrivateKey(fs.readFileSync(at('packages-private.pem')))).export({ format: 'jwk' });
  if (jwk.crv !== 'P-256') throw new Error('packages-private.pem is not a P-256 key.');
  const hex = '04' + Buffer.concat([Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('hex');
  if (!fs.existsSync(at('packages-public.hex'))) create('packages-public.hex', hex + '\n');
  else if (fs.readFileSync(at('packages-public.hex'), 'utf8').trim() !== hex) throw new Error('packages-public.hex does not belong to packages-private.pem.');
  return made;
}

module.exports = { keys };

if (require.main === module) {
  const out = process.argv[2] === '--out' && process.argv[3] ? process.argv[3] : process.env.LR_DEV_KEYS || path.join(os.homedir(), '.liferaft-build', 'keys-development');
  try {
    const made = keys(out);
    console.log(made.length ? `Made in ${out}: ${made.join(', ')}. Keep them to yourself.` : `The development keys in ${out} are complete. Nothing was changed.`);
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
