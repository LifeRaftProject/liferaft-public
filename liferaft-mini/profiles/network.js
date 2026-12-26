/* Reads and checks the Mini's address. Used by the page builder and the installer. */
'use strict';
const fs = require('fs');
const path = require('path');
/* Third numbers that routers, phones and other Life Raft products use as delivered, for 192.168.x. */
const COMMON = [0, 1, 2, 4, 8, 10, 11, 20, 30, 31, 40, 42, 43, 49, 50, 51, 68, 86, 88, 100, 137, 178, 254];
function problem(profile) {
  if (!profile || profile.schema !== 'liferaft.network-profile/1') return 'Not a network profile';
  const text = String(profile.address);
  const part = text.split('.').map(Number);
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(text) || part.some((n) => n > 255) || part.join('.') !== text) return 'The address must be four numbers from 0 to 255';
  const [a, b, c, d] = part;
  if (!(a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168))) return 'The address must be a private one';
  if (profile.prefix !== 24) return 'The network must have 254 places (prefix 24)';
  if (d !== 1) return 'The address must end in 1';
  if (a === 192 && COMMON.includes(c)) return `192.168.${c}.x is common in home networks`;
  if (a === 10 && b === 0 && c <= 1) return `10.0.${c}.x is common in home networks`;
  return null;
}
function read(file = path.join(__dirname, 'network.json')) {
  const profile = JSON.parse(fs.readFileSync(file, 'utf8'));
  const wrong = problem(profile);
  if (wrong) throw new Error(`Network profile: ${wrong}`);
  return profile.address;
}
module.exports = { read, problem };
