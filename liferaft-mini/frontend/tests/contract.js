/* The rules of liferaft-docs/DEVICE_PROTOCOL.md as tests over real HTTP.
   The same list runs against the pretend Mini in JavaScript and, later, against the firmware's own code.
   device: { guest, owner (addresses), control: { restart(), setStorage(state), openOwnerNetwork() },
   sign(text) -> a publisher's signature that the device accepts, where the test can make one } */
'use strict';
const http = require('http');
const { checker } = require('../../../liferaft-shared/js/load-schemas.js');
const lrpack = require('../../../liferaft-shared/tools/make-lrpack.js');
const schemas = checker();

function request(base, method, at, { headers = {}, body } = {}) {
  const url = new URL(at, base);
  const data = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = http.request({ agent: false, hostname: url.hostname, port: url.port, path: at, method, headers: { Host: url.host, ...(data ? { 'Content-Length': data.length } : {}), ...headers } }, (res) => {
      const parts = []; res.on('data', (p) => parts.push(p)); res.on('end', () => { const text = Buffer.concat(parts).toString('utf8'); let json = null; try { json = JSON.parse(text); } catch { json = null; } resolve({ status: res.statusCode, headers: res.headers, text, json }); });
    });
    req.on('error', reject); req.setTimeout(15000, () => req.destroy(new Error('no answer in 15 s'))); if (data) req.write(data); req.end();
  });
}

const PASS = 'synthetic canary passphrase 7Q';
const NEXT = 'another synthetic phrase 8R';
const GUEST_PASS = 'CANARY-guest-9';
const setupBody = (time) => ({ schema: 'liferaft.setup-request/1', passphrase: PASS, hotspot: { ssid: 'Example Raft', access: 'password', password: GUEST_PASS, session_minutes: 120, max_guests: 6 }, region: { country: 'US', emergency_number: '911' }, power_mode: 'EMERGENCY', client_time: time });
const firmware = (version, project = 'liferaft-mini', board = 'pretend-mini') => { const b = Buffer.alloc(4096); b[0] = 0xE9; b.writeUInt32LE(0xABCD5432, 32); b.write(version, 48); b.write(project, 80); b.write('LRB1', 288); b.write(board, 292); return b; };

const sha = (data) => require('crypto').createHash('sha256').update(data).digest('hex');
/* An invented package to send from the owner's phone. */
function phonePackage(version, extra = {}) {
  const area = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><!-- ${version} --><path d="M0 0h10v10H0z"/></svg>`;
  const index = JSON.stringify({ schema: 'liferaft.content-index/1', package: 'phone-trail', version, items: [{ id: 'area', version, section: 'maps', kind: 'map', title: { en: 'Trail map', es: 'Mapa del sendero' }, languages: ['en'], source: { name: 'Invented for tests', date: '2026-12-24' }, license: 'CC0-1.0', verified: '2026-12-24', map: { area: { en: 'Trail' }, north: 'up', drawn: '2026-12-24' }, files: { any: { path: 'maps/area.svg', size: Buffer.byteLength(area), sha256: sha(area) } } }] });
  const files = { 'index.json': index, 'maps/area.svg': area, 'notes.txt': Buffer.alloc(150000, version.charCodeAt(2)), ...extra };
  const manifest = JSON.stringify({ schema: 'liferaft.content-manifest/1', id: 'phone-trail', version, title: { en: 'Phone trail', es: 'Sendero del teléfono' }, publisher: 'Made-up press', created: '2026-12-24', visibility: 'public', compatibility: { products: ['mini'], min_mini: '0.1.0' }, dependencies: [], index: 'index.json', files: Object.entries(files).map(([path, body]) => ({ path, size: Buffer.byteLength(body), sha256: sha(body) })) });
  return { manifest, files, data: lrpack.pack(manifest, files) };
}

async function run(device, { skipFirmware = false } = {}) {
  const results = [];
  const check = (name, ok, detail = '') => results.push({ name, ok: Boolean(ok), detail });
  const is = (r, status, error) => r.status === status && (error === undefined || (r.json && r.json.error === error && schemas.isValid('error.json', r.json)));
  const show = (r) => `${r.status} ${r.text.slice(0, 140)}`;
  const G = (m, p, o) => request(device.guest, m, p, o); const W = (m, p, o) => request(device.owner, m, p, o);
  const write = { 'Content-Type': 'application/json', 'X-Life-Raft': '1' };
  const now = Math.floor(Date.now() / 1000);
  const API = '/api/v1/admin/';

  /* ---- Before there is an owner ---- */
  let r = await G('GET', '/api/v1/public/bootstrap'); check('guest: catalog fits its schema', r.status === 200 && schemas.isValid('public-catalog.json', r.json), show(r));
  check('guest: catalog is not cached', r.headers['cache-control'] === 'no-store');
  check('guest: the time is unknown until a phone gives it', r.json && r.json.time.unix === null && r.json.time.quality === 'unknown');
  for (const p of ['/setup', '/admin', '/api/v1/setup/status', '/api/v1/admin/session', '/api/v1/admin/state', '/api/v1/admin/log', '/api/v1/admin/guest-access']) { r = await G('GET', p); check(`guest network: ${p} doesn't exist`, is(r, 404, 'not_found'), show(r)); }
  r = await G('POST', '/api/v1/setup/commit', { headers: write, body: setupBody(now) }); check('guest network: nobody can take ownership', is(r, 404, 'not_found'), show(r));
  r = await W('GET', API + 'session'); check('owner network without an owner: no administration', is(r, 404, 'not_found'), show(r));
  r = await W('GET', '/api/v1/setup/status'); check('setup status fits its schema', r.status === 200 && schemas.isValid('setup-status.json', r.json), show(r));
  r = await W('GET', '/api/v1/setup/status', { headers: { Host: 'evil.example' } }); check('setup: a foreign host name is refused', is(r, 403, 'forbidden'), show(r));
  r = await W('POST', '/api/v1/setup/commit', { headers: { 'Content-Type': 'application/json' }, body: setupBody(now) }); check('setup: without the own header it is refused', is(r, 403, 'forbidden'), show(r));
  r = await W('POST', '/api/v1/setup/commit', { headers: { ...write, Origin: 'http://evil.example' }, body: setupBody(now) }); check('setup: a foreign origin is refused', is(r, 403, 'forbidden'), show(r));
  r = await W('POST', '/api/v1/setup/commit', { headers: { ...write, 'Content-Type': 'text/plain' }, body: setupBody(now) }); check('setup: a wrong content type is refused', is(r, 415, 'wrong_type'), show(r));
  r = await W('POST', '/api/v1/setup/commit', { headers: write, body: '{"schema":' }); check('setup: broken JSON is refused', is(r, 400, 'bad_request'), show(r));
  const bad = async (name, change, field) => { const b = setupBody(now); change(b); r = await W('POST', '/api/v1/setup/commit', { headers: write, body: b }); check(`setup: ${name}`, is(r, 400, 'bad_value') && (!field || r.json.field === field), show(r)); };
  await bad('a short passphrase is refused', (b) => { b.passphrase = 'short'; }, 'passphrase');
  await bad('a simple passphrase is refused', (b) => { b.passphrase = 'aaaaaaaaaaaaaa'; }, 'passphrase');
  await bad('a passphrase equal to the guest password is refused', (b) => { b.hotspot.password = PASS; }, 'passphrase');
  await bad('a name over 32 bytes is refused', (b) => { b.hotspot.ssid = 'ñ'.repeat(17); }, 'hotspot/ssid');
  await bad('a short guest password is refused', (b) => { b.hotspot.password = '1234567'; }, 'hotspot/password');
  await bad('a password hotspot without a password is refused', (b) => { delete b.hotspot.password; }, 'hotspot/password');
  await bad('an unknown field is refused', (b) => { b.admin = true; });
  await bad('eleven guests are refused', (b) => { b.hotspot.max_guests = 11; }, 'hotspot/max_guests');
  await bad('letters as an emergency number are refused', (b) => { b.region.emergency_number = 'abc'; }, 'region/emergency_number');
  r = await W('GET', '/api/v1/setup/status'); check('after all refusals the Mini still has no owner', r.status === 200);
  r = await W('PUT', '/api/v1/setup/commit', { headers: write, body: setupBody(now) }); check('setup: a wrong method is refused', is(r, 405, 'method'), show(r));

  /* ---- Setup ---- */
  r = await W('POST', '/api/v1/setup/commit', { headers: write, body: setupBody(now) });
  check('setup: works and fits its schema', r.status === 200 && schemas.isValid('setup-result.json', r.json), show(r));
  let code = r.json && r.json.recovery_code;
  const cookieOf = (x) => String((x.headers['set-cookie'] || [''])[0]);
  check('the session cookie can\'t be read by scripts and stays on this site', /^lr_owner=[0-9a-f]{64};/.test(cookieOf(r)) && /HttpOnly/.test(cookieOf(r)) && /SameSite=Strict/.test(cookieOf(r)) && /Path=\/api\/v1\/admin/.test(cookieOf(r)), cookieOf(r));
  let session = { Cookie: cookieOf(r).split(';')[0], 'X-Life-Raft-Token': r.json && r.json.token };
  const S = (m, p, body, extra = {}) => W(m, API + p, { headers: { ...session, ...(m === 'GET' ? {} : write), ...extra }, body });
  r = await W('POST', '/api/v1/setup/commit', { headers: write, body: setupBody(now) }); check('setup closes for good', is(r, 404, 'not_found'), show(r));
  r = await W('GET', '/api/v1/setup/status'); check('setup status is gone', is(r, 404, 'not_found'), show(r));

  /* ---- Who may do what ---- */
  r = await S('GET', 'state'); check('state fits its schema', r.status === 200 && schemas.isValid('admin-state.json', r.json), show(r));
  check('state holds no password, passphrase or code', ![PASS, GUEST_PASS, code].some((secret) => r.text.includes(secret)));
  check('what was sent is what is stored', r.json && r.json.hotspot.ssid === 'Example Raft' && r.json.hotspot.max_guests === 6 && r.json.region.emergency_number === '911');
  const PROTECTED = [['GET', 'state'], ['GET', 'guest-access'], ['PUT', 'hotspot'], ['PUT', 'region'], ['PUT', 'power'], ['GET', 'messages'], ['PUT', 'messages/m-1'], ['DELETE', 'messages/m-1'], ['DELETE', 'messages'], ['PUT', 'board'], ['PUT', 'home'], ['GET', 'safety'], ['PUT', 'safety'], ['DELETE', 'safety/s-1'], ['DELETE', 'safety'], ['GET', 'supplies'], ['POST', 'supplies'], ['PUT', 'supplies/u-1'], ['DELETE', 'supplies/u-1'], ['GET', 'notes'], ['GET', 'notes-before/1'], ['POST', 'notes'], ['DELETE', 'notes/n-1'], ['DELETE', 'notes'], ['POST', 'stop-sender/m-1'], ['POST', 'announcements'], ['PUT', 'announcements/n-00000000'], ['DELETE', 'announcements/n-00000000'], ['POST', 'packages/scan'], ['PUT', 'packages/example-town'], ['DELETE', 'packages/example-town'], ['GET', 'package-index/example-town'], ['POST', 'incoming/0'], ['DELETE', 'incoming'], ['POST', 'firmware'], ['POST', 'firmware/activate'], ['POST', 'selftest'], ['GET', 'report'], ['GET', 'log'], ['PUT', 'passphrase'], ['POST', 'owner-wifi'], ['POST', 'recovery-code'], ['POST', 'backup'], ['POST', 'restore'], ['POST', 'guest-mode'], ['POST', 'restart'], ['POST', 'reset'], ['DELETE', 'session']];
  for (const [m, p] of PROTECTED) {
    r = await W(m, API + p, { headers: m === 'GET' ? {} : write, body: m === 'GET' ? undefined : {} }); check(`without signing in: ${m} ${p} is refused`, is(r, 401, 'not_signed_in'), show(r));
    r = await G(m, API + p, { headers: { ...session, ...(m === 'GET' ? {} : write) }, body: m === 'GET' ? undefined : {} }); check(`guest network, even with the owner's session: ${m} ${p} doesn't exist`, is(r, 404, 'not_found'), show(r));
    if (m !== 'GET') { r = await W(m, API + p, { headers: { ...write, Cookie: session.Cookie }, body: {} }); check(`without the token: ${m} ${p} is refused`, is(r, 403, 'forbidden'), show(r)); }
  }
  r = await S('PUT', 'region', { country: 'US', emergency_number: '911' }, { Host: 'evil.example' }); check('signed in, foreign host name: refused', is(r, 403, 'forbidden'), show(r));
  r = await S('PUT', 'region', { country: 'US', emergency_number: '911' }, { Origin: 'http://evil.example' }); check('signed in, foreign origin: refused', is(r, 403, 'forbidden'), show(r));
  r = await W('GET', API + 'state', { headers: { Cookie: 'lr_owner=' + '0'.repeat(64) } }); check('an invented session is refused', is(r, 401, 'not_signed_in'), show(r));

  /* ---- Settings ---- */
  const hotspot = { ssid: 'Example Two', access: 'password', session_minutes: 60, max_guests: 4, channel: 11 };
  r = await S('PUT', 'hotspot', hotspot); check('hotspot: stored without touching the password', r.status === 200 && r.json.hotspot.channel === 11, show(r));
  r = await S('GET', 'guest-access'); check('guest access: fits, and keeps the old password', schemas.isValid('guest-access.json', r.json) && r.json.password === GUEST_PASS && r.json.ssid === 'Example Two', show(r));
  r = await S('PUT', 'hotspot', { ...hotspot, access: 'open' }); r = await S('GET', 'guest-access'); check('open hotspot: no password is given out', r.json.access === 'open' && r.json.password === null, show(r));
  r = await S('PUT', 'hotspot', { ...hotspot, channel: 3 }); check('hotspot: channel 3 is refused', is(r, 400, 'bad_value') && r.json.field === 'channel', show(r));
  await S('PUT', 'hotspot', hotspot);
  const power = { mode: 'CONSERVATION', conservation_on_minutes: 15, conservation_period_minutes: 60, standby_checkin_minutes: 30, storage_checkin_hours: 24 };
  r = await S('PUT', 'power', { ...power, conservation_on_minutes: 60 }); check('power: on-time as long as the period is refused', is(r, 400, 'bad_value') && r.json.field === 'conservation_on_minutes', show(r));
  r = await S('PUT', 'power', power); r = await G('GET', '/api/v1/public/bootstrap'); check('power: guests see the schedule', r.json.hotspot.schedule && r.json.hotspot.schedule.on_minutes === 15, show(r));
  r = await S('PUT', 'power', { ...power, mode: 'SCHEDULED' }); check('power: daily hours need hours', is(r, 400, 'bad_value') && r.json.field === 'schedule_start_minute', show(r));
  r = await S('PUT', 'power', { ...power, mode: 'SCHEDULED', schedule_start_minute: 780, schedule_minutes: 600, maintenance_start_minute: 1440 }); check('power: a time after midnight is refused', is(r, 400, 'bad_value') && r.json.field === 'maintenance_start_minute', show(r));
  const nowMinute = Math.floor(Date.now() / 60000) % 1440;
  r = await S('PUT', 'power', { ...power, mode: 'SCHEDULED', schedule_start_minute: (nowMinute + 1380) % 1440, schedule_minutes: 600, maintenance_start_minute: (nowMinute + 720) % 1440 }); check('power: daily hours are stored', r.status === 200 && r.json.power.mode === 'SCHEDULED' && r.json.power.schedule_minutes === 600 && r.json.power.maintenance_start_minute === (nowMinute + 720) % 1440, show(r));
  r = await G('GET', '/api/v1/public/bootstrap'); check('power: guests see the daily hours, not the owner\'s time', r.json.hotspot.hours && r.json.hotspot.hours.minutes === 600 && !JSON.stringify(r.json).includes('maintenance') && schemas.isValid('public-catalog.json', r.json), show(r));
  r = await S('PUT', 'power', { ...power, mode: 'BALANCED' }); check('power: balanced, and no owner\'s time any more', r.status === 200 && r.json.power.mode === 'BALANCED' && r.json.power.maintenance_start_minute === undefined, show(r));
  r = await S('PUT', 'power', { ...power, mode: 'EMERGENCY' }); check('power: back to always on', r.status === 200 && r.json.power.mode === 'EMERGENCY');
  r = await S('PUT', 'region', { country: null, emergency_number: null }); check('region: can be empty', r.status === 200 && r.json.region.emergency_number === null, show(r));
  await S('PUT', 'region', { country: 'US', emergency_number: '911' });

  /* ---- Notices ---- */
  const notice = { level: 'info', title: { en: 'Example', es: 'Ejemplo' }, message: { en: '<img src=x onerror=alert(1)>', es: 'ñ' }, expires: null };
  r = await S('POST', 'announcements', notice); const id = r.json && r.json.announcements && r.json.announcements[0] && r.json.announcements[0].id; check('notice: added with an ID from the Mini', r.status === 200 && /^n-[0-9a-f]{8}$/.test(id), show(r));
  r = await G('GET', '/api/v1/public/bootstrap'); check('notice: guests get it unchanged', r.json.announcements.length === 1 && r.json.announcements[0].message.en === notice.message.en);
  r = await S('PUT', 'announcements/' + id, { ...notice, level: 'urgent' }); check('notice: changed', r.status === 200 && r.json.announcements[0].level === 'urgent', show(r));
  r = await S('POST', 'announcements', { ...notice, id: 'n-ffffffff' }); check('notice: an own ID is refused', is(r, 400, 'bad_value'), show(r));
  r = await S('POST', 'announcements', { ...notice, expires: now - 60 }); check('notice: an expiry in the past is refused', is(r, 400, 'bad_value') && r.json.field === 'expires', show(r));
  r = await S('POST', 'announcements', { ...notice, title: { en: 'x'.repeat(81) } }); check('notice: a long title is refused', is(r, 400, 'bad_value'), show(r));
  for (let i = 0; i < 7; i += 1) r = await S('POST', 'announcements', notice);
  check('notice: eight fit', r.status === 200 && r.json.announcements.length === 8, show(r));
  r = await S('POST', 'announcements', notice); check('notice: the ninth is refused', is(r, 409, 'full'), show(r));
  for (const one of (await S('GET', 'state')).json.announcements.slice(1)) await S('DELETE', 'announcements/' + one.id);
  r = await S('DELETE', 'announcements/n-12345678'); check('notice: an unknown one can\'t be removed', is(r, 404, 'not_found'), show(r));
  r = await S('POST', 'announcements', { ...notice, level: 'important', pinned: true, category: 'safety', starts: now + 3600 });
  const later = (r.json && r.json.announcements && r.json.announcements.find((n) => n.starts)) || {};
  check('notice: important, pinned, with a topic and a later start', r.status === 200 && later.level === 'important' && later.pinned === true && later.category === 'safety' && schemas.isValid('admin-state.json', r.json), show(r));
  r = await G('GET', '/api/v1/public/bootstrap'); check('notice: guests don\'t see it before it starts', r.json.announcements.length === 1 && !r.text.includes(later.id), show(r));
  r = await S('PUT', 'announcements/' + later.id, { ...notice, starts: now + 3600, expires: now + 1800 }); check('notice: it can\'t end before it starts', is(r, 400, 'bad_value') && r.json.field === 'expires', show(r));
  r = await S('PUT', 'announcements/' + later.id, { ...notice, category: 'gossip' }); check('notice: an unknown topic is refused', is(r, 400, 'bad_value'), show(r));
  r = await S('PUT', 'announcements/' + later.id, { ...notice, title: { es: 'Solo' } }); check('notice: English is needed', is(r, 400, 'bad_value'), show(r));
  r = await S('PUT', 'announcements/' + later.id, { ...notice, starts: now - 60, expires: now + 600 }); r = await G('GET', '/api/v1/public/bootstrap'); check('notice: once started, guests see it', r.json.announcements.some((n) => n.id === later.id && n.expires === now + 600), show(r));
  await S('DELETE', 'announcements/' + later.id);
  r = await S('POST', 'announcements', 'x'.repeat(70000)); check('a request over 64 KB is refused', is(r, 413, 'too_large'), show(r));

  /* ---- Packages ---- */
  const list = async () => Object.fromEntries((await S('GET', 'state')).json.content.packages.map((p) => [p.id, p]));
  let packages = await list();
  check('packages: everything is private at first', packages['example-town'].state === 'private' && packages['example-notes'].state === 'private');
  r = await G('GET', '/content/example-town/index.json'); check('packages: guests can\'t open a private one', is(r, 404, 'not_found'), show(r));
  const approve = (p, sha) => S('PUT', 'packages/' + p, { visibility: 'public', manifest_sha256: sha || (packages[p] || {}).manifest_sha256 });
  r = await approve('example-town', '0'.repeat(64)); check('packages: approval of another version is refused', is(r, 409, 'changed'), show(r));
  r = await approve('example-private'); check('packages: one marked private can\'t be published', is(r, 409, 'private_package'), show(r));
  r = await approve('example-damaged'); check('packages: a damaged one can\'t be published', is(r, 409, 'damaged') || packages['example-damaged'].state !== 'public', show(r));
  r = await S('PUT', 'packages/nothing-here', { visibility: 'public', manifest_sha256: '0'.repeat(64) }); check('packages: an unknown one is refused', is(r, 404, 'not_found'), show(r));
  r = await approve('example-town'); check('packages: approval starts the check', r.status === 200, show(r));
  for (let i = 0; i < 40 && (packages = await list())['example-town'].state === 'checking'; i += 1) await new Promise((ok) => setTimeout(ok, 50));
  check('packages: published after every file was checked', packages['example-town'].state === 'public' && packages['example-town'].checked_files === packages['example-town'].files, JSON.stringify(packages['example-town']));
  r = await G('GET', '/api/v1/public/bootstrap'); check('packages: guests see only the published one', r.json.packages.map((p) => p.id).join() === 'example-town', show(r));
  r = await G('GET', '/content/example-town/index.json'); check('packages: guests can open it', r.status === 200 && schemas.isValid('content-index.json', r.json), show(r));
  check('packages: files run no scripts', /sandbox/.test(r.headers['content-security-policy'] || '') && /default-src 'none'/.test(r.headers['content-security-policy'] || ''));
  for (const p of ['/content/example-town/../example-private/own.txt', '/content/example-private/own.txt', '/content/example-town/%2e%2e/example-private/own.txt', '/content/example-town/manifest.json.', '/content/example-town/', '/content/../api/v1/admin/state']) { r = await G('GET', p); check(`packages: ${p} is refused`, r.status === 404 && !r.text.includes('CANARY'), show(r)); }
  r = await S('PUT', 'packages/example-town', { visibility: 'private', manifest_sha256: packages['example-town'].manifest_sha256 }); r = await G('GET', '/content/example-town/index.json'); check('packages: taken back at once', is(r, 404, 'not_found'), show(r));
  await device.control.setStorage('none'); r = await S('GET', 'state'); check('without a card: the rest still works', r.status === 200 && r.json.status.storage.state === 'none' && r.json.content.packages.length === 0, show(r)); await device.control.setStorage('ok');

  /* ---- The home page ---- */
  const chosenHome = { theme: 'forest', name: 'Example Hall', welcome: { en: '<b>Welcome</b>', es: 'Bienvenidos' }, hidden: ['games', 'downloads'], featured: ['guide:water-safe', 'package:example-town'] };
  const putHome = (more) => S('PUT', 'home', { ...chosenHome, ...more });
  r = await G('GET', '/api/v1/public/bootstrap'); check('home: at first nothing is chosen', r.json.home && r.json.home.theme === 'harbor' && r.json.home.name === undefined && r.json.home.hidden.length === 0 && r.json.home.featured.length === 0, show(r));
  r = await putHome({}); check('home: stored, and it fits', r.status === 200 && r.json.home.name === 'Example Hall' && schemas.isValid('admin-state.json', r.json), show(r));
  r = await G('GET', '/api/v1/public/bootstrap'); check('home: guests get it as written, topics in order', schemas.isValid('public-catalog.json', r.json) && r.json.home.theme === 'forest' && r.json.home.welcome.en === '<b>Welcome</b>' && r.json.home.hidden.join() === 'downloads,games', show(r));
  check('home: a private package stays out of sight', r.json.home.featured.join() === 'guide:water-safe' && !r.text.includes('example-town'), show(r));
  r = await S('GET', 'state'); check('home: the owner keeps both', r.json.home.featured.length === 2, show(r));
  packages = await list(); await approve('example-town');
  for (let i = 0; i < 40 && (packages = await list())['example-town'].state === 'checking'; i += 1) await new Promise((ok) => setTimeout(ok, 50));
  r = await G('GET', '/api/v1/public/bootstrap'); check('home: once published, guests see it too', r.json.home.featured.join() === 'guide:water-safe,package:example-town', show(r));
  await S('PUT', 'packages/example-town', { visibility: 'private', manifest_sha256: packages['example-town'].manifest_sha256 });
  for (const [what, more] of [['an unknown color', { theme: 'pink' }], ['an unknown topic', { hidden: ['notices'] }], ['a topic twice', { hidden: ['games', 'games'] }], ['five featured things', { featured: ['guide:a', 'guide:b', 'guide:c', 'guide:d', 'guide:e'] }],
    ['a long name', { name: 'x'.repeat(41) }], ['a new line in the name', { name: 'a\nb' }], ['a welcome without English', { welcome: { es: 'Hola' } }], ['a link as featured', { featured: ['http://evil.example/'] }], ['a script field', { script: 'alert(1)' }]]) {
    r = await putHome(more); check(`home: ${what} is refused`, is(r, 400, 'bad_value'), show(r));
  }
  r = await S('GET', 'state'); check('home: refusals change nothing', r.json.home.name === 'Example Hall' && r.json.home.theme === 'forest', show(r));

  /* ---- Managing what is on the card ---- */
  packages = await list();
  r = await S('GET', 'state'); check('content: the owner sees who made each package and when', r.json.content.unreadable === 0 && r.json.content.packages.every((p) => p.publisher && /^\d{4}-\d\d-\d\d$/.test(p.created)), show(r));
  r = await S('GET', 'package-index/example-town'); check('content: the owner can look inside before publishing', r.status === 200 && schemas.isValid('content-index.json', r.json) && r.json.package === 'example-town' && r.json.items.some((i) => i.kind === 'map'), show(r));
  check('content: what is inside runs no scripts', /sandbox/.test(r.headers['content-security-policy'] || '') && /default-src 'none'/.test(r.headers['content-security-policy'] || ''));
  r = await G('GET', '/content/example-town/index.json'); check('content: looking inside publishes nothing', is(r, 404, 'not_found'), show(r));
  r = await S('GET', 'package-index/nothing-here'); check('content: nothing to show for an unknown package', is(r, 404, 'not_found'), show(r));
  r = await S('GET', 'package-index/example-damaged'); check('content: a damaged package shows nothing', packages['example-damaged'].state === 'damaged' && is(r, 409, 'damaged'), packages['example-damaged'].state + ' ' + show(r));
  const remove = (p, sha) => S('DELETE', 'packages/' + p, { manifest_sha256: sha });
  r = await remove('example-notes', '0'.repeat(64)); check('content: removal of another version is refused', is(r, 409, 'changed'), show(r));
  r = await S('DELETE', 'packages/example-notes', {}); check('content: removal names the version', is(r, 400, 'bad_value'), show(r));
  r = await remove('nothing-here', '0'.repeat(64)); check('content: removing what isn\'t there', is(r, 404, 'not_found'), show(r));
  r = await remove('example-notes', packages['example-notes'].manifest_sha256); check('content: removed from the card', r.status === 200 && schemas.isValid('admin-state.json', r.json) && !r.json.content.packages.some((p) => p.id === 'example-notes'), show(r));
  r = await S('POST', 'packages/scan'); check('content: and it stays removed', r.status === 200 && !r.json.content.packages.some((p) => p.id === 'example-notes') && r.json.content.packages.some((p) => p.id === 'example-town'), show(r));
  await approve('example-town');
  for (let i = 0; i < 40 && (packages = await list())['example-town'].state === 'checking'; i += 1) await new Promise((ok) => setTimeout(ok, 50));
  r = await remove('example-town', packages['example-town'].manifest_sha256); check('content: a published one goes too', r.status === 200 && !r.json.content.packages.some((p) => p.id === 'example-town'), show(r));
  r = await G('GET', '/content/example-town/index.json'); check('content: guests lose it at once', is(r, 404, 'not_found'), show(r));
  r = await G('GET', '/api/v1/public/bootstrap'); check('content: and it leaves the home page', r.json.home.featured.join() === 'guide:water-safe' && r.json.packages.length === 0, show(r));
  r = await S('GET', 'log'); check('content: removals are in the log', r.json.entries.filter((e) => e.event === 'package_deleted').length === 2, show(r));

  /* ---- A package sent from the owner's phone ---- */
  const trail = phonePackage;
  const part = (at, data, type = 'application/octet-stream') => W('POST', API + 'incoming/' + at, { headers: { ...session, ...write, 'Content-Type': type }, body: data });
  const arriving = async () => (await S('GET', 'state')).json.content.incoming;
  const settled = async () => { let now; for (let i = 0; i < 100; i += 1) { now = await arriving(); if (!now || now.state === 'damaged') break; await new Promise((ok) => setTimeout(ok, 50)); } return now; };
  const sendAll = async (data, size = 65536) => { const now = await arriving(); let answer = null; for (let at = now && now.state === 'partial' ? now.received : 0; at < data.length; at += size) { answer = await part(at, data.subarray(at, at + size)); if (answer.status !== 200) return answer; } return answer; };
  /* A request that breaks off after some of its bytes */
  const cutOff = (at, data, sent) => new Promise((done) => { const url = new URL(device.owner); const req = http.request({ agent: false, hostname: url.hostname, port: url.port, path: API + 'incoming/' + at, method: 'POST', headers: { Host: url.host, ...session, ...write, 'Content-Type': 'application/octet-stream', 'Content-Length': data.length } }); req.on('error', () => {}); req.write(data.subarray(0, sent), () => setTimeout(() => { req.destroy(); setTimeout(done, 1000); }, 300)); });
  const trails = async () => (await list())['phone-trail'];
  const v1 = trail('1.0.0');
  r = await part(0, v1.data.subarray(0, 4096));
  check('phone: the start arrives, and nothing is listed yet', r.status === 200 && schemas.isValid('admin-state.json', r.json) && r.json.content.incoming.state === 'partial' && r.json.content.incoming.id === 'phone-trail' && r.json.content.incoming.received === 4096 && r.json.content.incoming.total === v1.data.length && !r.json.content.packages.some((p) => p.id === 'phone-trail'), show(r));
  r = await part(10, v1.data.subarray(10, 20)); check('phone: another place in the file is refused', is(r, 409, 'changed'), show(r));
  r = await part(4096, v1.data.subarray(4096, 5000), 'application/json'); check('phone: only bytes', is(r, 415, 'wrong_type'), show(r));
  r = await part('next', v1.data.subarray(4096, 5000)); check('phone: the place in the file is a number', is(r, 404, 'not_found'), show(r));
  await cutOff(4096, v1.data.subarray(4096, 100000), 30000);
  /* A slow Mini may still be writing what came when the connection is already gone, and a restart then drops that whole request. A
     second upload request waits until the first one is over, so its answer shows that what came is stored. */
  for (let i = 0; i < 150 && is(await part(10, v1.data.subarray(10, 20)), 409, 'busy'); i++) await new Promise((ok) => setTimeout(ok, 200));
  let now2 = await arriving(); check('phone: a cut-off request keeps what came', now2 && now2.state === 'partial' && now2.received > 4096 && now2.received <= 34096, JSON.stringify(now2));
  const had = now2 ? now2.received : 0;
  await device.control.restart(); r = await W('POST', API + 'session', { headers: write, body: { passphrase: PASS, client_time: now } }); session = { Cookie: cookieOf(r).split(';')[0], 'X-Life-Raft-Token': r.json.token };
  now2 = await arriving(); check('phone: after a restart it goes on where it stopped', now2 && now2.state === 'partial' && now2.received === had, JSON.stringify(now2));
  await device.control.setStorage('none'); now2 = await arriving(); r = await part(had, v1.data.subarray(had, had + 100)); check('phone: without a card nothing arrives', now2 === null && is(r, 503, 'storage'), show(r));
  await device.control.setStorage('ok'); now2 = await arriving(); check('phone: with the card back it is still there', now2 && now2.received === had, JSON.stringify(now2));
  r = await sendAll(v1.data); check('phone: the rest arrives', r && r.status === 200, r && show(r));
  now2 = await settled(); packages = await list();
  check('phone: checked, then listed, private until published', !now2 && packages['phone-trail'] && packages['phone-trail'].state === 'private' && packages['phone-trail'].version === '1.0.0' && packages['phone-trail'].signature === 'none' && packages['phone-trail'].files === 3, JSON.stringify(now2) + JSON.stringify(packages['phone-trail']));
  r = await S('GET', 'log'); check('phone: it is in the log', r.json.entries.some((e) => e.event === 'package_received'), show(r));
  await approve('phone-trail'); for (let i = 0; i < 40 && ((await trails()) || {}).state === 'checking'; i += 1) await new Promise((ok) => setTimeout(ok, 50));
  r = await G('GET', '/content/phone-trail/maps/area.svg'); check('phone: published, guests get the files', r.status === 200 && r.text === v1.files['maps/area.svg'] && /sandbox/.test(r.headers['content-security-policy'] || ''), show(r));
  r = await part(0, v1.data.subarray(0, 4096)); check('phone: the same package again is refused', is(r, 409, 'conflict'), show(r));
  const v2 = trail('1.1.0'); const flipped = Buffer.from(v2.data); flipped[flipped.length - 5] ^= 1;
  await sendAll(flipped); now2 = await settled(); packages = await list();
  r = await G('GET', '/content/phone-trail/maps/area.svg'); check('phone: a damaged upload leaves the card as it was', now2 && now2.state === 'damaged' && packages['phone-trail'] && packages['phone-trail'].version === '1.0.0' && packages['phone-trail'].state === 'public' && r.status === 200, JSON.stringify(now2) + ' ' + show(r));
  r = await S('GET', 'log'); check('phone: the damage is in the log', r.json.entries.some((e) => e.event === 'package_damaged'), show(r));
  r = await S('POST', 'packages/scan'); check('phone: looking at the card clears the report', r.status === 200 && r.json.content.incoming === null, show(r));
  await sendAll(v2.data); now2 = await settled(); packages = await list();
  check('phone: a newer version replaces the old one', !now2 && packages['phone-trail'] && packages['phone-trail'].version === '1.1.0' && packages['phone-trail'].state === 'changed', JSON.stringify(packages['phone-trail']));
  r = await G('GET', '/content/phone-trail/maps/area.svg'); check('phone: and waits to be published again', is(r, 404, 'not_found'), show(r));
  if (device.sign) {
    const v3 = trail('1.2.0'); await sendAll(lrpack.pack(v3.manifest, v3.files, device.sign(v3.manifest))); now2 = await settled(); packages = await list();
    check('phone: a publisher\'s signature is checked and kept', !now2 && packages['phone-trail'] && packages['phone-trail'].version === '1.2.0' && packages['phone-trail'].signature === 'valid', JSON.stringify(packages['phone-trail']));
  }
  const v4 = trail('1.3.0');
  r = await part(0, lrpack.pack(v4.manifest, v4.files, Buffer.alloc(70, 1)).subarray(0, 4096)); check('phone: a wrong signature is refused', is(r, 400, 'bad_signature'), show(r));
  r = await part(0, Buffer.from('this is not a package, only some text')); check('phone: something else is refused', is(r, 400, 'damaged'), show(r));
  r = await part(0, trail('1.3.0', { 'Index.JSON': 'x' }).data.subarray(0, 4096)); check('phone: names that a card would mix up are refused', is(r, 400, 'damaged'), show(r));
  r = await part(0, Buffer.alloc(2 * 1024 * 1024 + 1)); check('phone: a request that is too long', is(r, 413, 'too_large'), show(r));
  const big = JSON.stringify({ ...JSON.parse(v4.manifest), files: [{ path: 'index.json', size: 2, sha256: sha('{}') }, ...Array.from({ length: 16 }, (_, i) => ({ path: `big/${i}.bin`, size: 2147483647, sha256: '0'.repeat(64) }))] });
  r = await part(0, lrpack.pack(big, Object.fromEntries(JSON.parse(big).files.map((f) => [f.path, ''])))); check('phone: a package that doesn\'t fit on the card is refused', is(r, 409, 'full'), show(r));
  r = await part(0, v4.data.subarray(0, 4096)); r = await S('DELETE', 'incoming'); check('phone: the owner discards an upload', r.status === 200 && r.json.content.incoming === null && r.json.content.packages.some((p) => p.id === 'phone-trail'), show(r));
  r = await S('DELETE', 'packages/phone-trail', { manifest_sha256: ((await trails()) || {}).manifest_sha256 }); check('phone: what arrived is removed like the rest', r.status === 200, show(r));

  /* ---- Updates ---- */
  if (!skipFirmware) {
    const send = (body, type = 'application/octet-stream') => S('POST', 'firmware', body, { 'Content-Type': type });
    r = await send(Buffer.from('not firmware')); check('update: something else is refused', is(r, 400, 'damaged'), show(r));
    r = await send(firmware('9.9.9', 'esphome')); check('update: another project is refused', is(r, 400, 'wrong_board'), show(r));
    r = await send(firmware('0.0.1')); check('update: an older version is refused', is(r, 409, 'old_version'), show(r));
    r = await S('POST', 'firmware/activate', { version: '9.9.9', passphrase: PASS }); check('update: nothing to start yet', is(r, 409, 'conflict'), show(r));
    r = await send(firmware('0.2.0')); check('update: a newer version is stored, not started', r.status === 200 && r.json.update.state === 'ready' && r.json.update.version === '0.2.0' && r.json.device.firmware !== '0.2.0', show(r));
    r = await S('POST', 'firmware/activate', { version: '0.2.0', passphrase: 'wrong' }); check('update: starting needs the passphrase', is(r, 401, 'wrong_passphrase'), show(r));
  }

  /* ---- Checks and reports ---- */
  r = await S('POST', 'selftest'); check('self-test fits its schema', r.status === 200 && schemas.isValid('selftest.json', r.json), show(r));
  r = await S('GET', 'report'); check('report fits its schema', schemas.isValid('diagnostic-report.json', r.json), show(r));
  const identity = (await S('GET', 'state')).json.device;
  check('report holds nothing private', ![PASS, GUEST_PASS, code, 'Example Two', 'Example Raft', identity.device_id, 'Ejemplo'].some((secret) => r.text.includes(secret)), show(r));
  r = await S('GET', 'log'); check('log fits its schema and holds no contents', schemas.isValid('event-log.json', r.json) && !r.text.includes('Example') && !r.text.includes(PASS), show(r));

  /* ---- The message board ---- */
  const post = (text, extra = {}) => ({ schema: 'liferaft.message-post/1', name: 'Amber Otter', text, category: 'supplies', reply_to: null, ...extra });
  const say = (body, headers = write) => G('POST', '/api/v1/public/messages', { headers, body });
  const settings = (more) => S('PUT', 'board', { mode: 'on', approve: false, hours: 48, letters: 280, ...more });
  r = await G('GET', '/api/v1/public/messages'); check('board: closed at first', is(r, 409, 'not_available'), show(r));
  r = await say(post('Fictional: too early')); check('board: nobody can post to a closed one', is(r, 409, 'not_available'), show(r));
  r = await G('GET', '/api/v1/public/bootstrap'); check('board: guests hear that it is closed', r.json.board.mode === 'off', show(r));
  r = await settings({}); check('board: the owner opens it', r.status === 200 && r.json.board.mode === 'on' && schemas.isValid('admin-state.json', r.json), show(r));
  r = await settings({ letters: 401 }); check('board: longer than 400 letters is refused', is(r, 400, 'bad_value'), show(r));
  r = await say(post('Fictional: no own header'), { 'Content-Type': 'application/json' }); check('board: a post without the own header is refused', is(r, 403, 'forbidden'), show(r));
  r = await say(post('Fictional: from elsewhere'), { ...write, Origin: 'http://evil.example' }); check('board: another site can\'t post', is(r, 403, 'forbidden'), show(r));
  r = await say(post('<b>Fictional</b> water at the gym')); const firstId = r.json && r.json.id;
  check('board: a guest posts', r.status === 200 && r.json.state === 'visible' && schemas.isValid('message-posted.json', r.json), show(r));
  r = await say(post('Fictional: thank you', { name: 'Blue Heron', category: 'general', reply_to: firstId })); const replyId = r.json && r.json.id;
  check('board: a reply', r.status === 200, show(r));
  r = await G('GET', '/api/v1/public/messages');
  check('board: the list fits its schema, newest first, and holds the text unchanged', r.status === 200 && schemas.isValid('messages.json', r.json) && r.json.messages.map((m) => m.id).join() === replyId + ',' + firstId && r.json.messages[0].reply_to === firstId && r.json.messages[1].text === '<b>Fictional</b> water at the gym', show(r));
  check('board: guests don\'t learn about phones or reports', !/"(sender|reports|state)"/.test(r.text), show(r));
  for (const [what, body, field] of [['a new line in the name', post('x', { name: 'a\nb' }), 'name'], ['only spaces', post('   '), 'text'], ['more than the owner allows', post('x'.repeat(281)), 'text'], ['an own field', post('x', { state: 'visible' })], ['an unknown category', post('x', { category: 'official' }), 'category']]) {
    r = await say(body); check(`board: ${what} is refused`, is(r, 400, 'bad_value') && (!field || r.json.field === field), show(r));
  }
  r = await say(post('x', { reply_to: 'm-999999999' })); check('board: a reply to a missing message is refused', is(r, 404, 'not_found'), show(r));
  r = await G('POST', '/api/v1/public/reports/' + firstId, { headers: write }); check('board: a report', r.status === 200 && schemas.isValid('message-reported.json', r.json), show(r));
  r = await G('POST', '/api/v1/public/reports/' + firstId, { headers: write }); check('board: the same phone counts once', r.status === 200, show(r));
  r = await S('GET', 'messages'); const mine = r.json && r.json.messages.find((m) => m.id === firstId);
  check('board: the owner sees the report, not the phone', r.status === 200 && schemas.isValid('admin-messages.json', r.json) && mine.reports === 1 && mine.sender === 'known', show(r));
  r = await settings({ approve: true }); r = await say(post('Fictional: please check me')); const waitingId = r.json && r.json.id;
  check('board: with the owner\'s yes first, it waits', r.status === 200 && r.json.state === 'waiting', show(r));
  r = await G('GET', '/api/v1/public/messages'); check('board: guests don\'t see a waiting one', !r.text.includes('please check me'), show(r));
  r = await S('GET', 'state'); check('board: the owner is told that one waits', r.json.board.waiting === 1 && r.json.board.reported === 1, show(r));
  r = await S('PUT', 'messages/' + waitingId, { state: 'visible' }); check('board: allowed', r.status === 200, show(r));
  r = await G('GET', '/api/v1/public/messages'); check('board: then guests see it', r.text.includes('please check me'), show(r));
  r = await S('PUT', 'messages/' + firstId, { state: 'hidden' }); r = await G('GET', '/api/v1/public/messages');
  check('board: hiding takes the replies along', !r.text.includes('water at the gym') && !r.text.includes('thank you'), show(r));
  r = await settings({}); let slow = 0; for (let i = 0; i < 6 && !slow; i += 1) { r = await say(post('Fictional: again ' + i)); if (r.status === 429) slow = r.json.retry_after; }
  check('board: a phone that posts too fast has to wait', slow > 0 && is(r, 429, 'busy'), show(r));
  r = await S('POST', 'stop-sender/' + waitingId); check('board: the owner stops that phone', r.status === 200 && r.json.messages.some((m) => m.sender === 'stopped'), show(r));
  r = await say(post('Fictional: me again')); check('board: a stopped phone can\'t post', is(r, 403, 'forbidden'), show(r));
  r = await S('DELETE', 'messages/' + firstId); check('board: removed with its replies', r.status === 200 && !r.json.messages.some((m) => m.id === firstId || m.id === replyId), show(r));
  r = await S('DELETE', 'messages/m-999999999'); check('board: an unknown one can\'t be removed', is(r, 404, 'not_found'), show(r));
  r = await S('DELETE', 'messages'); check('board: emptied', r.status === 200 && r.json.messages.length === 0, show(r));
  r = await settings({ mode: 'read_only' }); r = await say(post('x')); check('board: read only takes no posts', is(r, 409, 'not_available'), show(r));
  r = await G('GET', '/api/v1/public/messages'); check('board: read only can be read', r.status === 200 && r.json.mode === 'read_only', show(r));
  r = await S('GET', 'log'); check('home: the log says it changed, without the words', r.json.entries.some((e) => e.event === 'home_changed') && !r.text.includes('Welcome'), show(r));
  r = await S('GET', 'log'); check('board: the log says what changed, never what was written', r.json.entries.some((e) => e.event === 'board_changed') && r.json.entries.some((e) => e.event === 'board_cleared') && !r.text.includes('Fictional'), show(r));

  /* ---- "Are you OK?" ---- */
  const TOKEN = 'ab'.repeat(16), OTHER = 'cd'.repeat(16);
  const okay = (more = {}, headers = write) => G('POST', '/api/v1/public/safety', { headers, body: { schema: 'liferaft.safety-post/1', token: TOKEN, name: 'Amber Otter', status: 'ok', note: '', ...more } });
  r = await G('GET', '/api/v1/public/bootstrap'); check('safety: on from the start, and guests are told', r.json.safety.on === true && schemas.isValid('public-catalog.json', r.json), show(r));
  r = await okay(); check('safety: a guest says they are OK', r.status === 200 && r.json.status === 'ok' && schemas.isValid('safety-posted.json', r.json), show(r));
  r = await okay({ status: 'help', note: 'Fictional: at the back door' }); check('safety: the same phone changes its answer', r.status === 200 && r.json.status === 'help', show(r));
  r = await okay({ token: OTHER, name: 'Blue Heron' }); check('safety: another phone answers', r.status === 200, show(r));
  r = await S('GET', 'safety'); const answers = (r.json && r.json.answers) || [];
  check('safety: the owner sees each phone once, newest first, without tokens', r.status === 200 && schemas.isValid('admin-safety.json', r.json) && answers.length === 2 && answers[0].name === 'Blue Heron' && answers[1].status === 'help' && !r.text.includes(TOKEN), show(r));
  r = await S('GET', 'state'); check('safety: the owner is told who needs help', r.json.safety.on === true && r.json.safety.help === 1 && r.json.safety.ok === 1, show(r));
  r = await G('GET', '/api/v1/public/safety'); check('safety: guests can\'t read answers', r.status === 404 || r.status === 405, show(r));
  r = await G('GET', '/api/v1/admin/safety'); check('safety: the guest network has no owner list', is(r, 404, 'not_found'), show(r));
  r = await okay({}, { 'Content-Type': 'application/json' }); check('safety: a post without the own header is refused', is(r, 403, 'forbidden'), show(r));
  for (const [what, more, field] of [['a short token', { token: 'ab' }, 'token'], ['a token that isn\'t hex', { token: 'z'.repeat(32) }, 'token'], ['no name', { name: '' }, 'name'], ['an unknown status', { status: 'fine' }, 'status'], ['a long note', { note: 'x'.repeat(121) }, 'note'], ['a line break', { note: 'a\nb' }, 'note'], ['an extra field', { extra: 1 }]]) {
    r = await okay(more); check(`safety: ${what} is refused`, is(r, 400, 'bad_value') && (!field || r.json.field === field), show(r));
  }
  let tooFast = 0; for (let i = 0; i < 6 && !tooFast; i += 1) { r = await okay({ note: 'Fictional: again ' + i }); if (r.status === 429) tooFast = r.json.retry_after; }
  check('safety: a phone that answers too fast has to wait', tooFast > 0 && is(r, 429, 'busy'), show(r));
  /* A phone that answers again gets a new number, so the list is read once more before removing. */
  r = await S('GET', 'safety'); const mineNow = r.json.answers.find((a) => a.name === 'Amber Otter');
  r = await S('DELETE', 'safety/' + mineNow.id); check('safety: the owner removes one', r.status === 200 && schemas.isValid('admin-safety.json', r.json) && r.json.answers.length === 1 && !r.json.answers.some((a) => a.id === mineNow.id), show(r));
  r = await S('DELETE', 'safety/s-999999999'); check('safety: an unknown one can\'t be removed', is(r, 404, 'not_found'), show(r));
  r = await S('DELETE', 'safety'); check('safety: emptied', r.status === 200 && r.json.answers.length === 0, show(r));
  r = await S('PUT', 'safety', { on: false }); check('safety: the owner turns it off', r.status === 200 && r.json.safety.on === false && schemas.isValid('admin-state.json', r.json), show(r));
  r = await okay({ token: OTHER }); check('safety: off takes no answers', is(r, 409, 'not_available'), show(r));
  r = await G('GET', '/api/v1/public/bootstrap'); check('safety: guests hear that it is off', r.json.safety.on === false, show(r));
  r = await S('GET', 'log'); check('safety: the log says what changed, never who answered', r.json.entries.some((e) => e.event === 'safety_changed') && r.json.entries.some((e) => e.event === 'safety_cleared') && !r.text.includes('Fictional') && !r.text.includes('Heron'), show(r));

  /* ---- Supplies and notes: the owner's alone ---- */
  r = await S('GET', 'supplies'); check('supplies: none at first', r.status === 200 && r.json.supplies.length === 0 && schemas.isValid('admin-supplies.json', r.json), show(r));
  const water = { name: 'Fictional water', unit: 'gallons', have: 125, use: 30 };
  r = await S('POST', 'supplies', water); const added = (r.json && r.json.supplies && r.json.supplies[0]) || {};
  check('supplies: one is added, counted now', r.status === 200 && schemas.isValid('admin-supplies.json', r.json) && added.name === water.name && added.have === 125 && added.counted > 1700000000, show(r));
  r = await S('PUT', 'supplies/' + added.id, { ...water, have: 115 }); check('supplies: changed, and it keeps its number', r.status === 200 && r.json.supplies.length === 1 && r.json.supplies[0].id === added.id && r.json.supplies[0].have === 115, show(r));
  for (const [what, more, field] of [['no name', { name: '' }, 'name'], ['a name with a line break', { name: 'a\nb' }, 'name'], ['a part of a tenth', { have: 1.5 }, 'have'], ['a negative use', { use: -1 }, 'use']]) {
    r = await S('POST', 'supplies', { ...water, ...more }); check(`supplies: ${what} is refused`, is(r, 400, 'bad_value') && r.json.field === field, show(r));
  }
  r = await S('PUT', 'supplies/u-999999999', water); check('supplies: an unknown one can\'t be changed', is(r, 404, 'not_found'), show(r));
  for (let i = 1; i < 16; i += 1) await S('POST', 'supplies', { name: 'Item ' + i, unit: '', have: i * 10, use: 0 });
  r = await S('POST', 'supplies', water); check('supplies: at most sixteen', is(r, 409, 'full'), show(r));
  r = await S('DELETE', 'supplies/' + added.id); check('supplies: removed', r.status === 200 && r.json.supplies.length === 15 && !r.json.supplies.some((s) => s.id === added.id), show(r));
  r = await G('GET', '/api/v1/admin/supplies'); check('supplies: not on the guest network', is(r, 404, 'not_found'), show(r));

  r = await S('GET', 'notes'); check('notes: none at first', r.status === 200 && r.json.notes.length === 0 && r.json.older === null && schemas.isValid('admin-notes.json', r.json), show(r));
  r = await S('POST', 'notes', { text: 'Fictional: the power went out' }); check('notes: one is added', r.status === 200 && r.json.notes.length === 1 && r.json.notes[0].time > 1700000000 && schemas.isValid('admin-notes.json', r.json), show(r));
  r = await S('POST', 'notes', { text: '   ' }); check('notes: only spaces is refused', is(r, 400, 'bad_value'), show(r));
  r = await S('POST', 'notes', { text: 'x'.repeat(161) }); check('notes: too long is refused', is(r, 400, 'bad_value'), show(r));
  for (let i = 2; i <= 26; i += 1) await S('POST', 'notes', { text: 'Fictional note ' + i });
  r = await S('GET', 'notes'); let all = (r.json && r.json.notes) || []; let older = r.json && r.json.older;
  check('notes: newest first, ten in an answer', all.length === 10 && all[0].text === 'Fictional note 26' && older > 0 && schemas.isValid('admin-notes.json', r.json), show(r));
  for (let i = 0; i < 5 && older; i += 1) { r = await S('GET', 'notes-before/' + older); all = all.concat(r.json.notes); older = r.json.older; }
  check('notes: twenty-four are kept, the oldest go first', all.length === 24 && all[23].text === 'Fictional note 3', all.length + ' ' + (all[all.length - 1] || {}).text);
  r = await S('GET', 'report'); check('notes: the report names no supply and no note', r.status === 200 && !r.text.includes('Fictional'), show(r));
  r = await S('DELETE', 'notes/' + all[0].id); check('notes: one is removed', r.status === 200 && r.json.notes[0].text === 'Fictional note 25', show(r));
  r = await S('DELETE', 'notes/n-999999999'); check('notes: an unknown one can\'t be removed', is(r, 404, 'not_found'), show(r));
  r = await S('DELETE', 'notes'); check('notes: emptied', r.status === 200 && r.json.notes.length === 0, show(r));

  /* ---- Passphrase, recovery, backup ---- */
  r = await S('PUT', 'board', { mode: 'on', approve: true, hours: 24, letters: 200 });
  r = await S('POST', 'backup', { passphrase: PASS }); const backup = r.json; check('backup fits its schema', schemas.isValid('settings-backup.json', backup), show(r));
  r = await putHome({ theme: 'indigo', name: 'Changed later', featured: [] });
  r = await S('PUT', 'hotspot', { ...hotspot, ssid: 'Changed later' });
  r = await S('PUT', 'board', { mode: 'off', approve: false, hours: 1, letters: 80 });
  r = await S('PUT', 'safety', { on: true });
  r = await S('POST', 'restore', { passphrase: 'not the right one', backup }); check('restore: a wrong passphrase is refused', is(r, 401, 'wrong_passphrase'), show(r));
  r = await S('POST', 'restore', { passphrase: PASS, backup }); check('restore: brings the settings back', r.status === 200 && r.json.hotspot.ssid === 'Example Two' && r.json.board.mode === 'on' && r.json.board.approve === true && r.json.board.hours === 24 && r.json.board.letters === 200, show(r));
  check('restore: brings "Are you OK?" back as it was', r.json.safety.on === false, show(r));
  check('restore: brings the home page back', r.json.home.name === 'Example Hall' && r.json.home.theme === 'forest' && r.json.home.featured.length === 2, show(r));

  r = await S('PUT', 'passphrase', { passphrase: PASS, new_passphrase: 'short' }); check('passphrase: a short new one is refused', is(r, 400, 'bad_value'), show(r));
  r = await S('PUT', 'passphrase', { passphrase: PASS, new_passphrase: NEXT }); check('passphrase: changed', r.status === 200, show(r));
  const signIn = (passphrase) => W('POST', API + 'session', { headers: write, body: { passphrase, client_time: now } });
  r = await signIn(PASS); check('the old passphrase no longer works', is(r, 401, 'wrong_passphrase'), show(r));
  r = await signIn(NEXT); check('the new one does', r.status === 200 && r.json.signed_in, show(r));
  session = { Cookie: cookieOf(r).split(';')[0], 'X-Life-Raft-Token': r.json.token };
  r = await S('POST', 'recovery-code', { passphrase: NEXT }); const old = code; code = r.json && r.json.recovery_code; check('new recovery code differs', schemas.isValid('recovery-code.json', r.json) && code !== old, show(r));
  const recover = (recovery_code, passphrase) => W('POST', API + 'recover', { headers: write, body: { recovery_code, passphrase, client_time: now } });
  r = await recover(old, PASS); check('the old recovery code no longer works', is(r, 401, 'wrong_code'), show(r));
  r = await recover(code.toLowerCase().replace(/-/g, ' '), PASS); check('recovery works, also in small letters with spaces', r.status === 200 && r.json.signed_in && r.json.recovery_code && r.json.recovery_code !== code, show(r));
  r = await S('GET', 'state'); check('recovery ends the earlier sessions', is(r, 401, 'not_signed_in'), show(r));
  r = await recover(code, NEXT); check('a used recovery code is worthless', is(r, 401, 'wrong_code'), show(r));

  /* ---- Survives a restart ---- */
  r = await signIn(PASS); session = { Cookie: cookieOf(r).split(';')[0], 'X-Life-Raft-Token': r.json.token };
  const before = (await G('GET', '/api/v1/public/bootstrap')).json.boot;
  await device.control.restart();
  r = await S('GET', 'state'); check('a restart ends the session', is(r, 401, 'not_signed_in'), show(r));
  r = await G('GET', '/api/v1/public/bootstrap'); check('a restart gives a new start number', r.json.boot !== before);
  check('notices survive a restart', r.json.announcements.length === 1);
  check('the home page survives a restart', r.json.home.name === 'Example Hall' && r.json.home.theme === 'forest');
  r = await signIn(PASS); session = { Cookie: cookieOf(r).split(';')[0], 'X-Life-Raft-Token': r.json.token };
  r = await signIn(PASS); session = { Cookie: cookieOf(r).split(';')[0], 'X-Life-Raft-Token': r.json.token }; r = await S('PUT', 'board', { mode: 'on', approve: false, hours: 48, letters: 280 }); r = await G('POST', '/api/v1/public/messages', { headers: write, body: post('Fictional: kept over a restart') }); check('board: after a restart a stopped phone may post again', r.status === 200, show(r));
  r = await S('GET', 'state'); check('settings survive a restart', r.status === 200 && r.json.hotspot.ssid === 'Example Two' && r.json.region.emergency_number === '911', show(r));

  /* ---- A new password for the owner's own Wi-Fi ---- */
  r = await S('POST', 'owner-wifi', { passphrase: 'wrong guess' }); check('owner Wi-Fi: needs the right passphrase', is(r, 401, 'wrong_passphrase') && !r.text.includes('password'), show(r));
  r = await S('POST', 'owner-wifi', {}); check('owner Wi-Fi: needs a passphrase', is(r, 400, 'bad_value'), show(r));
  r = await S('POST', 'owner-wifi', { passphrase: PASS }); const firstKey = r.json && r.json.next_owner_network && r.json.next_owner_network.password;
  check('owner Wi-Fi: a new password, said once', r.status === 200 && schemas.isValid('accepted.json', r.json) && r.json.action === 'owner_wifi' && firstKey.length === 16, show(r));
  await device.control.restart();
  r = await S('GET', 'state'); check('owner Wi-Fi: the change ends the session', is(r, 401, 'not_signed_in'), show(r));
  r = await signIn(PASS); session = { Cookie: cookieOf(r).split(';')[0], 'X-Life-Raft-Token': r.json.token };
  r = await S('GET', 'state'); check('owner Wi-Fi: the settings and the guest Wi-Fi stay, and nothing repeats the password', r.status === 200 && r.json.hotspot.ssid === 'Example Two' && !r.text.includes(firstKey), show(r));
  r = await G('GET', '/api/v1/public/messages'); check('board: messages survive a restart', r.status === 200 && r.text.includes('kept over a restart'), show(r));
  r = await S('GET', 'log'); check('owner Wi-Fi: the log says it happened, without the password', r.json.entries.some((e) => e.event === 'owner_wifi_changed') && !r.text.includes(firstKey), show(r));
  r = await S('POST', 'owner-wifi', { passphrase: PASS }); check('owner Wi-Fi: another one each time', r.status === 200 && r.json.next_owner_network.password !== firstKey, show(r));
  await device.control.restart();
  r = await signIn(PASS); session = { Cookie: cookieOf(r).split(';')[0], 'X-Life-Raft-Token': r.json.token };

  /* ---- Guessing gets slow ---- */
  const seen = []; for (let i = 0; i < 5; i += 1) { r = await signIn('wrong guess ' + i); seen.push(r.status); }
  check('guessing: three tries, then a wait', seen.slice(0, 3).every((s) => s === 401) && seen.slice(3).every((s) => s === 429), seen.join());
  check('guessing: says how long', is(r, 429, 'too_many_tries') && r.json.retry_after > 0, show(r));
  r = await signIn(PASS); check('guessing: during the wait even the right one is refused', is(r, 429, 'too_many_tries'), show(r));
  await new Promise((ok) => setTimeout(ok, 5500));
  r = await S('POST', 'reset', { confirm: 'erase', passphrase: PASS }); check('reset: needs the exact word', is(r, 400, 'bad_value'), show(r));
  r = await S('POST', 'reset', { confirm: 'ERASE', passphrase: PASS }); check('reset: accepted, with the next network', r.status === 200 && schemas.isValid('accepted.json', r.json) && r.json.next_owner_network, show(r));
  await new Promise((ok) => setTimeout(ok, 300));
  r = await W('GET', '/api/v1/setup/status'); check('reset: setup is open again', r.status === 200, show(r));
  r = await G('GET', '/api/v1/public/messages'); check('reset: the board is closed and empty again', is(r, 409, 'not_available'), show(r));
  r = await G('GET', '/api/v1/public/bootstrap'); check('reset: nothing of the old owner is left', !r.text.includes('Example') && r.json.safety.on === true && r.json.region.emergency_number === null && r.json.home.theme === 'harbor' && r.json.home.hidden.length === 0, show(r));
  return results;
}
module.exports = { run, request, firmware, phonePackage, PASS };
