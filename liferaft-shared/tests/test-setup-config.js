'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomFillSync } = require('node:crypto');
const { parse, generate, resolveProfile, createProfile } = require('../js/setup-config');
const initial = {ssid:'Example',region:{country:null,emergency_number:null},session_minutes:60,max_guests:4,power_mode:'EMERGENCY'};
test('restricted YAML handles comments, nested mappings and explicit scalars',()=>{
  const p=parse('# Example\nschema_version: 1\nowner:\n  password_mode: generate\nguest:\n  ssid: "A: B"\n  max_guests: 4');
  assert.equal(p.owner.password_mode,'generate');assert.equal(p.guest.ssid,'A: B');assert.equal(p.guest.max_guests,4);
});
test('automatically generated values are independent and complete',()=>{
  const a=resolveProfile('schema_version: 1','',initial,randomFillSync);
  const b=resolveProfile('schema_version: 1','',initial,randomFillSync);
  assert.match(a.passphrase,/^[0-9a-f-]{35}$/);
  assert.notEqual(a.passphrase,a.password);assert.notEqual(a.passphrase,b.passphrase);
  assert.equal(a.repeat,a.passphrase);assert.equal(initial.passphrase,undefined);
  assert.throws(()=>generate(()=>{throw Error('no entropy')}));
});
test('resolves explicit named secrets only and rejects missing secrets',()=>{
  const p='schema_version: 1\nowner:\n  password_mode: custom\n  secret_ref: example_owner\nguest:\n  access: open';
  assert.throws(()=>resolveProfile(p,'',initial,randomFillSync));
  const a=resolveProfile(p,'example_owner: "fictional passphrase 42"',initial,randomFillSync);
  assert.equal(a.passphrase,'fictional passphrase 42');assert.equal(a.password,'');
});
test('rejects duplicate, malformed, unsafe, unsupported and excessive profiles',()=>{
  for(const x of ['schema_version: 1\nschema_version: 1','schema_version: !!js/function x','schema_version: &a 1','schema_version: *a','schema_version: 1\nconstructor: yes','schema_version: 1\nowner:\n    secret_ref: invalid','schema_version: 1\nunknown: true','schema_version: 1\nguest:\n  max_guests: 11','schema_version: 1\nguest:\n  access: open\n  secret_ref: example','schema_version: 1\nregion:\n  country: USA','x'.repeat(8193)])
    assert.throws(()=>resolveProfile(x,'',initial,randomFillSync));
});
test('profile builder round-trips reusable settings and never accepts credentials',()=>{
  const text=createProfile({ssid:'Example: "Town"',access:'password',custom_owner:true,max_guests:3,session_minutes:60,country:'JP',emergency_number:'119',power_mode:'TRAVEL'});
  assert.match(text,/password: !secret owner_passphrase/);assert.match(text,/^schema_version: 2$/m);assert.ok(!text.includes('synthetic validation value'));
  const result=resolveProfile(text,'owner_passphrase: "synthetic custom choice"',initial,randomFillSync);
  assert.equal(result.ssid,'Example: "Town"');assert.deepEqual(result.region,{country:'JP',emergency_number:'119'});assert.equal(result.max_guests,3);assert.equal(result.power_mode,'TRAVEL');
  assert.throws(()=>createProfile({password:'synthetic no'}));assert.throws(()=>createProfile({custom_owner:'true'}));assert.throws(()=>createProfile({ssid:'x\nnew key'}));assert.throws(()=>createProfile({max_guests:99}));
  assert.equal(resolveProfile(createProfile({access:'open'}),'',initial,randomFillSync).password,'');
});
test('country profiles stay explicit and unsupported password mode is rejected',()=>{
  for(const country of ['JP','BR','KE','FR',null]){
    const p=resolveProfile(createProfile({country,emergency_number:null}),'',initial,randomFillSync);
    assert.deepEqual(p.region,{country,emergency_number:null});
  }
  assert.throws(()=>resolveProfile('schema_version: 1\nowner:\n  password_mode: false','',initial,randomFillSync));
});

const { check, explain, fromState, secretsTemplate, BOARDS } = require('../js/setup-config');
const codes = (r) => r.problems.map((x) => x.code);
test('version 2: a password is made on the device or named with !secret, never written', () => {
  const p = 'schema_version: 2\nowner:\n  password: !secret owner_words   # named\nguest:\n  password: !secret wifi_words';
  const a = resolveProfile(p, 'owner_words: "fictional owner words"\nwifi_words: "fictional guest 9"', initial, randomFillSync);
  assert.equal(a.passphrase, 'fictional owner words');
  assert.equal(a.password, 'fictional guest 9');
  assert.deepEqual(codes(check('schema_version: 2\nowner:\n  password: "written into the profile"', '')), ['plain_password']);
  assert.deepEqual(codes(check('schema_version: 2\nowner:\n  password_mode: generate\n  password: !secret a', 'a: "fictional owner words"')), ['mode']);
  assert.deepEqual(codes(check(p, 'owner_words: "short"')), ['secret_owner', 'secret_missing']);
  assert.deepEqual(codes(check(p, 'owner_words: "the same words 12"\nwifi_words: "the same words 12"')), ['same_password']);
  assert.deepEqual(codes(check(p, 'owner_words: !secret other')), ['secrets_syntax']);
  assert.deepEqual(check(p, '', { without_secrets: true }).needs, ['owner_words', 'wifi_words']);
});
test('every fault is named with its line, and no secret value appears in it', () => {
  const r = check('schema_version: 2\nwifi:\n  guest_ssid: "x"\nguest:\n  max_guests: 40\n  session_minutes: often\nregion:\n  country: usa\npower_mode: balanced', '');
  assert.deepEqual(r.problems.map((x) => [x.code, x.line, x.path]), [['instead', 2, 'wifi'], ['range', 5, 'guest.max_guests'], ['range', 6, 'guest.session_minutes'], ['country', 8, 'region.country'], ['choice', 9, 'power_mode']]);
  assert.equal(explain(r.problems[0]), 'Line 2: wifi is not a setting of the first setup. Use guest instead.');
  const s = check('schema_version: 2\nowner:\n  password: !secret a', 'a: "tiny words"');
  assert.ok(!JSON.stringify(s.problems).includes('tiny words') && !s.problems.map(explain).join().includes('tiny words'));
  assert.throws(() => resolveProfile('schema_version: 3', '', initial, randomFillSync), /schema_version/);
});
test('comments, leading zeros, a byte order mark and CRLF are read', () => {
  const r = check(String.fromCharCode(0xfeff) + 'schema_version: 2 # current\r\nregion:   # where it is\r\n  emergency_number: 000\r\nguest:\r\n  ssid: "A # B"  # name', '');
  assert.equal(r.ok, true);
  assert.equal(r.settings.emergency_number, '000');
  assert.equal(r.settings.ssid, 'A # B');
  assert.equal(check('schema_version: 2\nregion:\n  emergency_number: 112', '').settings.emergency_number, '112');
});
test('an explicit Classic profile matches Classic and rejects an S3 target', () => {
  const classic = 'schema_version: 2\ndevice:\n  hardware: esp32-classic-4mb';
  assert.equal(check(classic, '', { board: 'esp32-classic-4mb' }).ok, true);
  assert.deepEqual(codes(check(classic, '', { board: 'xiao-esp32s3-sense' })), ['wrong_board']);
});
test('the board is checked, and the capabilities match the board profiles', () => {
  const p = 'schema_version: 2\ndevice:\n  hardware: xiao-esp32s3-sense';
  assert.equal(check(p, '').ok, true);
  assert.equal(check(p, '', { board: 'xiao-esp32s3-sense' }).ok, true);
  assert.deepEqual(codes(check(p, '', { board: 'esp32-classic-4mb' })), ['wrong_board']);
  assert.equal(check('schema_version: 2', '', { board: 'esp32-classic-4mb' }).ok, true);
  assert.deepEqual(codes(check('schema_version: 2\ndevice:\n  hardware: esp8266', '')), ['hardware']);
  const fs = require('node:fs'), path = require('node:path'), folder = path.join(__dirname, '..', '..', 'liferaft-mini', 'profiles', 'boards');
  const real = Object.fromEntries(fs.readdirSync(folder).map((f) => JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8'))).map((b) => [b.id, { card: !!b.pins.card, button: b.pins.button !== null }]));
  assert.deepEqual(Object.fromEntries(Object.entries(BOARDS).map(([k, v]) => [k, { card: v.card, button: v.button }])), real);
});
test('a version 1 profile keeps its meaning when written again as version 2', () => {
  const old = 'schema_version: 1\nowner:\n  password_mode: custom\n  secret_ref: example_owner\nguest:\n  ssid: "Old Hub"\n  access: password\nregion:\n  country: BR\npower_mode: TRAVEL';
  const s = check(old, '', { without_secrets: true }).settings;
  const now = createProfile({ ssid: s.ssid, access: s.access, country: s.country, power_mode: s.power_mode, owner_secret: s.owner_secret });
  assert.match(now, /^schema_version: 2$/m);
  const t = check(now, '', { without_secrets: true });
  assert.deepEqual([t.ok, t.settings.ssid, t.settings.country, t.settings.power_mode, t.needs], [true, 'Old Hub', 'BR', 'TRAVEL', ['example_owner']]);
});
test('a Mini can be copied from its settings, without any password', () => {
  const text = fromState({ hotspot: { ssid: 'Example Station', access: 'password', session_minutes: 0, max_guests: 10, channel: 6 }, region: { country: 'ET', emergency_number: null }, power: { mode: 'CONSERVATION' } });
  assert.ok(!/ password: /.test(text));
  const a = resolveProfile(text, '', initial, randomFillSync);
  assert.deepEqual([a.ssid, a.session_minutes, a.max_guests, a.region.country, a.power_mode], ['Example Station', 0, 10, 'ET', 'CONSERVATION']);
});
test('the secrets file to fill in is refused until it is filled in', () => {
  const t = secretsTemplate(['owner_passphrase', 'guest_password']);
  const p = createProfile({ custom_owner: true, custom_guest: true });
  assert.deepEqual(codes(check(p, t)), ['secret_owner', 'secret_guest']);
  assert.equal(check(p, t.replace('owner_passphrase: ""', 'owner_passphrase: "fictional owner words"').replace('guest_password: ""', 'guest_password: "fictional 8"')).ok, true);
  assert.throws(() => secretsTemplate(['Bad Name']));
});

test('the command line checks a profile, upgrades it and never prints a password', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { main } = require('../tools/check-profile');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-check-')), at = (name) => path.join(dir, name);
  try {
    fs.writeFileSync(at('old.yaml'), 'schema_version: 1\nowner:\n  password_mode: custom\n  secret_ref: words\n');
    fs.writeFileSync(at('secrets.yaml'), 'words: "fictional private words"\n');
    const run = (...args) => { const lines = []; return { code: main(args, (l) => lines.push(l)), text: lines.join('\n') }; };
    const a = run(at('old.yaml'), '--secrets', at('secrets.yaml'), '--upgrade', at('new.yaml'));
    assert.equal(a.code, 0, a.text);
    assert.ok(!a.text.includes('fictional private words'));
    assert.match(fs.readFileSync(at('new.yaml'), 'utf8'), /password: !secret words/);
    assert.equal(run(at('old.yaml'), '--upgrade', at('new.yaml')).code, 2, 'never writes over a file');
    assert.equal(run(at('new.yaml'), '--board', 'esp32-classic-4mb').code, 0);
    fs.writeFileSync(at('bad.yaml'), 'schema_version: 2\nguest:\n  max_guests: 0\n');
    assert.deepEqual([run(at('bad.yaml')).code, run(at('bad.yaml')).text], [1, 'Line 3: guest.max_guests must be a whole number from 1 to 10.']);
    assert.equal(run().code, 2);
    assert.equal(run(at('missing.yaml')).code, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
