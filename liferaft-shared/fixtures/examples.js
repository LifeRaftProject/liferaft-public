/* Life Raft: invented examples for every shared format.
   Nothing in here describes a real place, person, network or device.
   "broken" holds small changes that must be refused, with the rule that catches them. */
'use strict';

const T = 1798135200; // An invented moment on December 24, 2026
const SHA = 'a'.repeat(64);
const text = (en, es) => ({ en, es });

const announcement = {
  id: 'n-0a1b2c3d', level: 'urgent',
  title: text('Example: water point open', 'Ejemplo: punto de agua abierto'),
  message: text('Example text. Bring clean containers.', 'Texto de ejemplo. Traiga recipientes limpios.'),
  source: text('Example committee', 'Comité de ejemplo'),
  posted: T, expires: T + 86400
};
const homeSettings = {
  theme: 'forest', name: 'Example hall', welcome: text('Example welcome. Water is at the north door.', 'Bienvenida de ejemplo. El agua está en la puerta norte.'),
  hidden: ['games', 'calculators'], featured: ['guide:example-guide', 'package:example-area']
};

const publicCatalog = {
  schema: 'liferaft.public-catalog/1', product: 'Life Raft Mini', firmware: '0.1.0-alpha.1', boot: '0badcafe',
  time: { unix: T, quality: 'set' }, region: { country: 'US', emergency_number: '911' },
  hotspot: { password_required: true, session_minutes: 120, schedule: null },
  content: { core_version: '2026.12.24', core_verified: '2026-12-24', storage: 'ok' },
  announcements: [announcement], board: { mode: 'on' }, safety: { on: true }, home: homeSettings,
  packages: [{ id: 'example-area', version: '1.0.0', title: text('Example area', 'Zona de ejemplo'), index: 'index.json', signed: true }]
};

const manifest = {
  schema: 'liferaft.content-manifest/1', id: 'example-area', version: '1.0.0', title: text('Example area', 'Zona de ejemplo'),
  publisher: 'Example publisher', created: '2026-12-24', visibility: 'public',
  compatibility: { products: ['mini'], min_mini: '0.1.0' }, dependencies: [], index: 'index.json',
  files: [{ path: 'index.json', size: 100, sha256: SHA }, { path: 'maps/area.svg', size: 2000, sha256: SHA }]
};

const index = {
  schema: 'liferaft.content-index/1', package: 'example-area', version: '1.0.0',
  items: [{
    id: 'area-map', version: '1.0.0', section: 'maps', kind: 'map', title: text('Example map', 'Mapa de ejemplo'),
    summary: text('An invented area.', 'Una zona inventada.'), keywords: ['map', 'mapa'], tags: ['example'], languages: ['en', 'es'],
    source: { name: 'Example publisher', url: 'https://example.org/map', date: '2026-12-24' }, license: 'CC0-1.0', verified: '2026-12-24',
    map: { area: text('Example area', 'Zona de ejemplo'), north: 'up', scale: '1 : 10,000', drawn: '2026-12-24', places: [{ name: text('Example hall', 'Sala de ejemplo'), x: 50, y: 25.5 }] },
    files: { any: { path: 'maps/area.svg', size: 2000, sha256: SHA } }
  }]
};

const guides = {
  schema: 'liferaft.guide-document/1', language: 'en', version: '2026.12.24', verified: '2026-12-24',
  guides: [{
    id: 'example-guide', section: 'water', title: 'Example guide', summary: 'Shows every kind of block.', keywords: ['example'],
    blocks: [
      { type: 'warning', text: 'This is only an example.' }, { type: 'heading', text: 'First' }, { type: 'steps', items: ['One', 'Two'], pictures: { 1: { id: 'press', alt: 'Fictional drawing' } } },
      { type: 'table', columns: ['A', 'B'], rows: [['1', '2']] }
    ],
    sources: [{ name: 'Example source', url: 'https://example.org/', date: '2026-12-24' }]
  }]
};

const power = { mode: 'EMERGENCY', conservation_on_minutes: 15, conservation_period_minutes: 60, standby_checkin_minutes: 30, storage_checkin_hours: 24 };
const unknown = { quality: 'UNAVAILABLE', value: null };

const device = {
  device_id: '3f2b8c1e-5d4a-4e6f-9a7b-0c1d2e3f4a5b', product: 'Life Raft Mini', label: '4F2A', board: 'xiao-esp32s3-sense', firmware: '0.1.0-alpha.1',
  capabilities: { card: 'yes', battery_reading: 'no', display: 'no', status_light: 'no', radio: 'no', enrollment: 'no', synchronization: 'no', guest_isolation: 'unverified' }
};

const status = {
  uptime_seconds: 61, start_reason: 'power', time: { unix: null, quality: 'unknown' },
  power: { battery_percent: unknown, battery_volts: unknown, external: 'unknown' },
  storage: { state: 'none', total_bytes: null, free_bytes: null },
  memory: { free_bytes: 180000, lowest_free_bytes: 150000, psram_free_bytes: null }
};

const hotspot = { ssid: 'Life Raft Guest', access: 'password', session_minutes: 120, max_guests: 8, channel: 6 };

const adminState = {
  schema: 'liferaft.admin-state/1', device, status, owner_network: { ssid: 'Life Raft Owner 4F2A', closes_in_seconds: 900 },
  hotspot, region: { country: null, emergency_number: null }, power,
  content: {
    core_version: '2026.12.24', core_verified: '2026-12-24',
    packages: [{ id: 'example-area', version: '1.0.0', title: text('Example area', 'Zona de ejemplo'), state: 'private', signature: 'none', manifest_sha256: SHA, files: 2, size_bytes: 2100, checked_files: 0, publisher: 'Example publisher', created: '2026-12-24' }],
    unreadable: 0, incoming: null
  },
  announcements: [announcement], home: homeSettings, board: { mode: 'on', approve: false, hours: 48, letters: 280, waiting: 0, reported: 0 }, safety: { on: true, ok: 1, help: 0 }, update: { state: 'none', version: null }, selftest: null
};

/* An invented guest message. */
const message = { id: 'm-12', posted: T, name: 'Amber Otter', text: 'Fictional: water at the school gym until six.', category: 'supplies', reply_to: null };
const messagePost = { schema: 'liferaft.message-post/1', name: 'Amber Otter', text: 'Fictional: we have spare blankets.', category: 'supplies', reply_to: 'm-12' };

const CODE = 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01';
const TOKEN = 'ab'.repeat(32);

const setupRequest = {
  schema: 'liferaft.setup-request/1', passphrase: 'an example passphrase',
  hotspot: { ssid: 'Life Raft Guest', access: 'password', password: 'example-only-1', session_minutes: 120, max_guests: 8 },
  region: { country: 'US', emergency_number: '911' }, power_mode: 'EMERGENCY', client_time: T
};

const board = {
  schema: 'liferaft.board-profile/1', id: 'example-board', name: 'Example board', chip: 'esp32s3', flash_bytes: 8388608, psram_bytes: 8388608, psram_mode: 'octal',
  pins: { card: { bus: 'spi', cs: 1, sck: 2, miso: 3, mosi: 4 }, button: 0, status_light: null, battery_adc: null },
  status: 'planned', hardware_verified: null, sources: [{ name: 'Example data sheet', date: '2026-12-24' }], notes: ['An invented board.']
};

const release = {
  schema: 'liferaft.update-manifest/1', product: 'Life Raft Mini', version: '0.1.0-alpha.1', channel: 'development', source: 'b'.repeat(40), built: T,
  content_version: '2026.12.24', min_version: '0.1.0-alpha.1',
  boards: [{
    id: 'example-board', name: 'Example board', chip: 'esp32s3', flash_bytes: 8388608, hardware_verified: null, flash: { mode: 'dio', freq: '80m', size: '8MB' },
    install: [
      { role: 'bootloader', file: 'example-board/bootloader.bin', offset: 0, size: 20000, sha256: SHA },
      { role: 'partition-table', file: 'example-board/partition-table.bin', offset: 32768, size: 3072, sha256: SHA },
      { role: 'app', file: 'example-board/app.bin', offset: 131072, size: 1000000, sha256: SHA }
    ],
    regions: { settings: { offset: 6422528, size: 131072 } },
    update: { file: 'example-board/update.bin', size: 1000000, sha256: SHA }
  }],
  changes: ['Example change.'], tests: [{ name: 'Example suite', kind: 'Unit tests', passed: 3, failed: 0 }]
};

const backup = {
  schema: 'liferaft.settings-backup/1', firmware: '0.1.0-alpha.1', created: T, kdf: 'pbkdf2-sha256', rounds: 60000,
  salt: '0'.repeat(32), nonce: '1'.repeat(24), data: 'ab'.repeat(40)
};
const selftest = { schema: 'liferaft.selftest/1', at: null, passed: true, checks: [{ id: 'memory', result: 'pass' }] };

/* What a device says that can measure nothing */
const checkin = { firmware: '0.1.0-alpha.7', board: 'esp32-classic-4mb', content_version: null, supports: ['self_test'], languages: ['en', 'es'], battery: { percent: null, state: 'unknown' },
  undervoltage: null, storage: null, selftest: null, backup: null, restore_tested: null, radio: null, guest_wifi: null, returned_update: null };

module.exports = {
  'announcement.json': {
    good: [announcement, { ...announcement, posted: null, expires: null, source: undefined }, { ...announcement, level: 'important', starts: T + 3600, pinned: true, category: 'supplies' }],
    broken: [
      ['no English text', (d) => { delete d.title.en; }, 'required'],
      ['message too long', (d) => { d.message.en = 'x'.repeat(501); }, 'maxLength'],
      ['unknown level', (d) => { d.level = 'critical'; }, 'enum'],
      ['time as text', (d) => { d.expires = 'tomorrow'; }, 'type'],
      ['unknown category', (d) => { d.category = 'gossip'; }, 'enum']
    ]
  },
  'announcement-request.json': {
    good: [{ level: 'info', title: { en: 'Example' }, message: { en: 'Example text.' }, expires: null }, { level: 'important', title: { en: 'Example' }, message: { en: 'Example text.' }, starts: null, pinned: false, category: 'safety', expires: T }],
    broken: [
      ['carries its own ID', (d) => { d.id = 'n-00000000'; }, 'not allowed'],
      ['empty text', (d) => { d.message.en = ''; }, 'minLength'],
      ['bad language code', (d) => { d.title['<b>'] = 'x'; }, 'pattern']
    ]
  },
  'messages.json': {
    good: [
      { schema: 'liferaft.messages/1', mode: 'on', approve: false, letters: 280, messages: [message, { ...message, id: 'm-13', posted: null, reply_to: 'm-12' }], older: 12 },
      { schema: 'liferaft.messages/1', mode: 'read_only', approve: true, letters: 400, messages: [], older: null }
    ],
    broken: [['unknown category', (d) => { d.messages[0].category = 'official'; }, 'enum'], ['name too long', (d) => { d.messages[0].name = 'x'.repeat(25); }, 'maxLength'], ['more than ten', (d) => { d.messages = Array(11).fill(d.messages[0]); }, 'maxItems']]
  },
  'admin-messages.json': {
    good: [{ schema: 'liferaft.admin-messages/1', mode: 'on', approve: true, letters: 280, messages: [{ ...message, state: 'waiting', reports: 1, sender: 'known' }], older: null }],
    broken: [['no state', (d) => { delete d.messages[0].state; }, 'required'], ['says the phone', (d) => { d.messages[0].sender = '192.168.219.7'; }, 'enum']]
  },
  'message-post.json': {
    good: [messagePost, { ...messagePost, reply_to: null, category: 'help' }],
    broken: [['sets the state', (d) => { d.state = 'visible'; }, 'not allowed'], ['reply to something else', (d) => { d.reply_to = 'n-12'; }, 'pattern']]
  },
  'message-posted.json': { good: [{ schema: 'liferaft.message-posted/1', id: 'm-13', state: 'waiting' }], broken: [['hidden', (d) => { d.state = 'hidden'; }, 'enum']] },
  'message-reported.json': { good: [{ schema: 'liferaft.message-reported/1', id: 'm-13' }], broken: [['no number', (d) => { d.id = 'm-'; }, 'pattern']] },
  'admin-supplies.json': {
    good: [{ schema: 'liferaft.admin-supplies/1', supplies: [{ id: 'u-1', name: 'Water', unit: 'gallons', have: 125, use: 30, counted: T }, { id: 'u-2', name: 'Batteries', unit: '', have: 80, use: 0, counted: null }] }, { schema: 'liferaft.admin-supplies/1', supplies: [] }],
    broken: [['less than nothing', (d) => { d.supplies[0].have = -1; }, 'minimum'], ['a long name', (d) => { d.supplies[0].name = 'x'.repeat(41); }, 'maxLength']]
  },
  'admin-notes.json': {
    good: [{ schema: 'liferaft.admin-notes/1', notes: [{ id: 'n-4', time: T, text: 'Fictional: the street lights are out' }], older: 4 }, { schema: 'liferaft.admin-notes/1', notes: [], older: null }],
    broken: [['an empty note', (d) => { d.notes[0].text = ''; }, 'minLength'], ['more than ten', (d) => { d.notes = Array(11).fill(d.notes[0]); }, 'maxItems']]
  },
  'admin-safety.json': {
    good: [{ schema: 'liferaft.admin-safety/1', on: true, answers: [{ id: 's-3', time: T, status: 'help', name: 'Blue Heron', note: 'Fictional: at the back door' }] }, { schema: 'liferaft.admin-safety/1', on: false, answers: [] }],
    broken: [['a token in the list', (d) => { d.answers[0].token = 'ab'; }, 'not allowed'], ['an unknown status', (d) => { d.answers[0].status = 'fine'; }, 'enum']]
  },
  'safety-post.json': {
    good: [{ schema: 'liferaft.safety-post/1', token: 'ab'.repeat(16), name: 'Amber Otter', status: 'ok', note: '' }, { schema: 'liferaft.safety-post/1', token: '0'.repeat(32), name: 'Calm Fox', status: 'help', note: 'Fictional' }],
    broken: [['a short token', (d) => { d.token = 'ab'; }, 'pattern'], ['no name', (d) => { d.name = ''; }, 'minLength'], ['a long note', (d) => { d.note = 'x'.repeat(121); }, 'maxLength']]
  },
  'safety-posted.json': { good: [{ schema: 'liferaft.safety-posted/1', status: 'ok', time: T }, { schema: 'liferaft.safety-posted/1', status: 'help', time: null }], broken: [['an unknown status', (d) => { d.status = 'fine'; }, 'enum']] },
  'public-catalog.json': {
    good: [publicCatalog, { ...publicCatalog, future_field: { anything: true } }, { ...publicCatalog, announcements: [], packages: [], time: { unix: null, quality: 'unknown' } }],
    broken: [
      ['empty object', (d) => { Object.keys(d).forEach((k) => delete d[k]); }, 'required'],
      ['next main version', (d) => { d.schema = 'liferaft.public-catalog/2'; }, 'const'],
      ['announcements missing', (d) => { delete d.announcements; }, 'required'],
      ['nine announcements', (d) => { d.announcements = Array(9).fill(d.announcements[0]); }, 'maxItems'],
      ['package outside its folder', (d) => { d.packages[0].index = '../secret.json'; }, 'pattern'],
      ['schedule as text', (d) => { d.hotspot.schedule = 'always'; }, 'type']
    ]
  },
  'content-manifest.json': {
    good: [manifest],
    broken: [
      ['path climbs out', (d) => { d.files[1].path = 'maps/../../x'; }, 'pattern'],
      ['hidden file', (d) => { d.files[1].path = '.secret'; }, 'pattern'],
      ['backslash', (d) => { d.files[1].path = 'maps\\x'; }, 'pattern'],
      ['short digest', (d) => { d.files[0].sha256 = 'abc'; }, 'pattern'],
      ['no class', (d) => { delete d.visibility; }, 'required'],
      ['no files', (d) => { d.files = []; }, 'minItems'],
      ['capital letters in the ID', (d) => { d.id = 'Example'; }, 'pattern']
    ]
  },
  'content-index.json': {
    good: [index],
    broken: [
      ['no license', (d) => { delete d.items[0].license; }, 'required'],
      ['no source name', (d) => { delete d.items[0].source.name; }, 'required'],
      ['script link as source', (d) => { d.items[0].source.url = 'javascript:alert(1)'; }, 'pattern'],
      ['unknown kind', (d) => { d.items[0].kind = 'program'; }, 'enum'],
      ['place outside the map', (d) => { d.items[0].map.places[0].x = 101; }, 'maximum']
    ]
  },
  'guide-document.json': {
    good: [guides],
    broken: [
      ['guide without source', (d) => { d.guides[0].sources = []; }, 'minItems'],
      ['HTML block', (d) => { d.guides[0].blocks.push({ type: 'html', text: '<b>x</b>' }); }, 'anyOf'],
      ['steps without items', (d) => { d.guides[0].blocks[2] = { type: 'steps' }; }, 'anyOf'],
      ['a drawing with a path', (d) => { d.guides[0].blocks[2] = { type: 'steps', items: ['One'], pictures: { 0: { id: '../x', alt: 'x' } } }; }, 'anyOf']
    ]
  },
  'content-profile.json': {
    good: [{
      schema: 'liferaft.content-profile/1', id: 'example-profile', title: text('Example', 'Ejemplo'), summary: text('Example.', 'Ejemplo.'),
      products: ['mini'], packages: [{ id: 'example-area', required: false }], budget_bytes: 1000000, suggestions: { deployment: 'COMMUNITY', hotspot_access: 'open' }
    }],
    broken: [['suggests a password', (d) => { d.suggestions.password = 'x'; }, 'not allowed']]
  },
  'error.json': {
    good: [{ schema: 'liferaft.error/1', error: 'too_many_tries', field: null, retry_after: 5 }],
    broken: [['free text instead of a code', (d) => { d.error = 'Something went wrong'; }, 'enum']]
  },
  'power-profile.json': {
    good: [power, { ...power, mode: 'SCHEDULED', schedule_start_minute: 780, schedule_minutes: 600, maintenance_start_minute: 0 }],
    broken: [
      ['mode in small letters', (d) => { d.mode = 'emergency'; }, 'enum'],
      ['invented runtime', (d) => { d.runtime_hours = 11; }, 'not allowed'],
      ['a time after midnight', (d) => { d.schedule_start_minute = 1440; }, 'maximum'],
      ['no time on', (d) => { d.conservation_on_minutes = 0; }, 'minimum']
    ]
  },
  'hotspot-settings.json': {
    good: [hotspot, { ...hotspot, password: 'example-only-1' }],
    broken: [
      ['short password', (d) => { d.password = 'short'; }, 'pattern'],
      ['too many guests', (d) => { d.max_guests = 50; }, 'maximum'],
      ['channel 13', (d) => { d.channel = 13; }, 'enum']
    ]
  },
  'setup-status.json': {
    good: [{
      schema: 'liferaft.setup-status/1', provisioned: false, device: { label: '4F2A', firmware: '0.1.0-alpha.1', board: 'xiao-esp32s3-sense' }, deployment: 'STANDALONE',
      suggested: { ssid: 'Life Raft Guest', password: 'example-only-1', access: 'password', session_minutes: 120, max_guests: 8, power_mode: 'EMERGENCY' }, storage: 'none'
    }],
    broken: [['claims to be set up', (d) => { d.provisioned = true; }, 'const']]
  },
  'setup-request.json': {
    good: [setupRequest],
    broken: [
      ['short passphrase', (d) => { d.passphrase = 'short'; }, 'minLength'],
      ['unknown field', (d) => { d.admin = true; }, 'not allowed'],
      ['no hotspot', (d) => { delete d.hotspot; }, 'required']
    ]
  },
  'setup-result.json': {
    good: [{
      schema: 'liferaft.setup-result/1', provisioned: true, recovery_code: CODE, owner_network: { ssid: 'Life Raft Owner 4F2A', password: 'example-only-2' },
      guest_network: { ssid: 'Life Raft Guest', access: 'open', password: null }, token: TOKEN
    }],
    broken: [['no recovery code', (d) => { delete d.recovery_code; }, 'required'], ['success without the flag', (d) => { d.provisioned = false; }, 'const']]
  },
  'session.json': {
    good: [{ schema: 'liferaft.session/1', signed_in: true, token: TOKEN, idle_seconds: 900 }, { schema: 'liferaft.session/1', signed_in: false, token: null, idle_seconds: 900 }],
    broken: [['short token', (d) => { d.token = 'abc'; }, 'pattern']]
  },
  'guest-access.json': {
    good: [{ schema: 'liferaft.guest-access/1', ssid: 'Life Raft Guest', access: 'password', password: 'example-only-1', name_url: 'http://liferaft/', number_url: 'http://192.168.219.1/' }],
    broken: [['another address', (d) => { d.name_url = 'http://example.org/'; }, 'const']]
  },
  'device.json': {
    good: [device],
    broken: [
      ['radio address as identity', (d) => { d.device_id = '02:00:00:00:00:01'; }, 'pattern'],
      ['ability without an answer', (d) => { d.capabilities.display = 'maybe'; }, 'enum'],
      ['battery not mentioned', (d) => { delete d.capabilities.battery_reading; }, 'required']
    ]
  },
  'device-status.json': {
    good: [status, { ...status, power: { battery_percent: { quality: 'MEASURED', value: 81, at: T }, battery_volts: unknown, external: 'yes' } }],
    broken: [
      ['battery as a bare number', (d) => { d.power.battery_percent = 81; }, 'type'],
      ['value without quality', (d) => { d.power.battery_percent = { value: 81 }; }, 'required']
    ]
  },
  'selftest.json': {
    good: [{ schema: 'liferaft.selftest/1', at: null, passed: true, checks: [{ id: 'memory', result: 'pass' }, { id: 'battery', result: 'none' }] }],
    broken: [['no checks', (d) => { d.checks = []; }, 'minItems']]
  },
  'admin-state.json': {
    good: [adminState, { ...adminState, content: { ...adminState.content, incoming: { state: 'partial', id: 'example-area', version: '1.1.0', title: text('Example area', 'Zona de ejemplo'), received: 512000, total: 2100000, files: 2, checked_files: 0 } } }],
    broken: [
      ['empty object', (d) => { Object.keys(d).forEach((k) => delete d[k]); }, 'required'],
      ['unknown package state', (d) => { d.content.packages[0].state = 'fine'; }, 'enum'],
      ['an upload in no known state', (d) => { d.content.incoming = { state: 'waiting', id: 'x', version: '1.0.0', title: text('X', 'X'), received: 0, total: 16, files: 1, checked_files: 0 }; }, 'enum']
    ]
  },
  'event-log.json': {
    good: [{ schema: 'liferaft.event-log/1', entries: [{ seq: 1, time: null, event: 'started' }] }],
    broken: [['free text', (d) => { d.entries[0].event = 'Owner typed hunter2'; }, 'enum']]
  },
  'board-profile.json': {
    good: [board],
    broken: [
      ['no source', (d) => { d.sources = []; }, 'minItems'],
      ['pin that does not exist', (d) => { d.pins.card.cs = 99; }, 'maximum'],
      ['status invented', (d) => { d.status = 'works great'; }, 'enum']
    ]
  },
  'update-manifest.json': {
    good: [release],
    broken: [
      ['no test results', (d) => { d.tests = []; }, 'minItems'],
      ['installation without partition table', (d) => { d.boards[0].install.splice(1, 1); }, 'minItems'],
      ['no digest', (d) => { delete d.boards[0].update.sha256; }, 'required'],
      ['unknown source', (d) => { d.source = 'my laptop'; }, 'pattern']
    ]
  },
  'deployment.json': {
    good: [{ schema: 'liferaft.deployment/1', mode: 'GIFT', hotspot_access: 'password' }],
    broken: [['holds a password', (d) => { d.password = 'x'; }, 'not allowed'], ['unknown mode', (d) => { d.mode = 'gift'; }, 'enum']]
  },
  'serial-line.json': {
    good: [
      { type: 'hello', protocol: 1, product: 'Life Raft Mini', firmware: '0.1.0-alpha.1', board: 'xiao-esp32s3-sense', label: '4F2A', provisioned: false, network: 'owner' },
      { type: 'owner-network', ssid: 'Life Raft Owner 4F2A', password: 'example-only-2' }, { type: 'error', error: 'unknown_command' }, { type: 'ok', action: 'open-owner-network' }
    ],
    broken: [['another product', (d) => { d.product = 'ESPHome'; }, 'anyOf']]
  },
  'admin-requests.json#/$defs/sign_in': {
    good: [{ passphrase: 'x', client_time: T }, { passphrase: 'an example passphrase', client_time: null }],
    broken: [['empty passphrase', (d) => { d.passphrase = ''; }, 'minLength'], ['asks for a role', (d) => { d.role = 'owner'; }, 'not allowed']]
  },
  'admin-requests.json#/$defs/recover': {
    good: [{ recovery_code: CODE, passphrase: 'an example passphrase', client_time: null }],
    broken: [['new passphrase too short', (d) => { d.passphrase = 'short'; }, 'minLength']]
  },
  'admin-requests.json#/$defs/change_passphrase': {
    good: [{ passphrase: 'an example passphrase', new_passphrase: 'another example phrase' }],
    broken: [['new passphrase too short', (d) => { d.new_passphrase = 'short'; }, 'minLength']]
  },
  'admin-requests.json#/$defs/confirm': { good: [{ passphrase: 'x' }], broken: [['no passphrase', (d) => { delete d.passphrase; }, 'required']] },
  'admin-requests.json#/$defs/restore': {
    good: [{ passphrase: 'x', backup }],
    broken: [['backup from another main version', (d) => { d.backup.schema = 'liferaft.settings-backup/2'; }, 'const']]
  },
  'admin-requests.json#/$defs/board': { good: [{ mode: 'read_only', approve: true, hours: 48, letters: 280 }], broken: [['a month and a day', (d) => { d.hours = 745; }, 'maximum'], ['unknown mode', (d) => { d.mode = 'all'; }, 'enum']] },
  'admin-requests.json#/$defs/supply': { good: [{ name: 'Water', unit: 'gallons', have: 125, use: 30 }, { name: 'Batteries', unit: '', have: 0, use: 0 }], broken: [['text for a number', (d) => { d.have = '12'; }, 'type'], ['no name', (d) => { d.name = ''; }, 'minLength']] },
  'admin-requests.json#/$defs/note': { good: [{ text: 'Fictional' }], broken: [['too long', (d) => { d.text = 'x'.repeat(161); }, 'maxLength']] },
  'admin-requests.json#/$defs/safety': { good: [{ on: true }, { on: false }], broken: [['text', (d) => { d.on = 'yes'; }, 'type']] },
  'admin-requests.json#/$defs/home': {
    good: [homeSettings, { theme: 'harbor', hidden: [], featured: [] }],
    broken: [
      ['unknown color', (d) => { d.theme = 'neon'; }, 'enum'],
      ['hides the administration', (d) => { d.hidden = ['administration']; }, 'enum'],
      ['the same twice', (d) => { d.hidden = ['games', 'games']; }, 'uniqueItems'],
      ['five featured', (d) => { d.featured = ['guide:a', 'guide:b', 'guide:c', 'guide:d', 'guide:e']; }, 'maxItems'],
      ['a web address', (d) => { d.featured = ['http://example.org']; }, 'pattern'],
      ['no English', (d) => { delete d.welcome.en; }, 'required'],
      ['markup to run', (d) => { d.script = 'x'; }, 'not allowed']
    ]
  },
  'admin-requests.json#/$defs/message_state': { good: [{ state: 'hidden' }], broken: [['waiting again', (d) => { d.state = 'waiting'; }, 'enum']] },
  'admin-requests.json#/$defs/package': {
    good: [{ visibility: 'public', manifest_sha256: SHA }],
    broken: [['approval without the exact version', (d) => { delete d.manifest_sha256; }, 'required']]
  },
  'admin-requests.json#/$defs/package_delete': { good: [{ manifest_sha256: SHA }], broken: [['no version named', (d) => { delete d.manifest_sha256; }, 'required']] },
  'admin-requests.json#/$defs/activate': { good: [{ version: '0.1.1', passphrase: 'x' }], broken: [['no version', (d) => { delete d.version; }, 'required']] },
  'admin-requests.json#/$defs/reset': { good: [{ confirm: 'ERASE', passphrase: 'x' }], broken: [['small letters', (d) => { d.confirm = 'erase'; }, 'const']] },
  'admin-requests.json#/$defs/region': {
    good: [{ country: 'US', emergency_number: '911' }, { country: null, emergency_number: null }],
    broken: [['number with letters', (d) => { d.emergency_number = '911;x'; }, 'pattern']]
  },
  'settings-backup.json': {
    good: [backup],
    broken: [['too few rounds', (d) => { d.rounds = 1000; }, 'minimum'], ['readable password', (d) => { d.password = 'x'; }, 'not allowed']]
  },
  'accepted.json': {
    good: [
      { schema: 'liferaft.accepted/1', action: 'restart', in_seconds: 2, next_owner_network: null },
      { schema: 'liferaft.accepted/1', action: 'owner_wifi', in_seconds: 2, next_owner_network: { ssid: 'Life Raft Owner 81C3', password: 'example-only-4' } },
      { schema: 'liferaft.accepted/1', action: 'reset', in_seconds: 2, next_owner_network: { ssid: 'Life Raft Owner 81C3', password: 'example-only-3' } }
    ],
    broken: [['unknown action', (d) => { d.action = 'format'; }, 'enum']]
  },
  'recovery-code.json': { good: [{ schema: 'liferaft.recovery-code/1', recovery_code: CODE }], broken: [['easily misread letters', (d) => { d.recovery_code = CODE.replace('A', 'O'); }, 'pattern']] },
  'diagnostic-report.json': {
    good: [{
      schema: 'liferaft.diagnostic-report/1', product: 'Life Raft Mini', firmware: '0.1.0-alpha.1', board: 'xiao-esp32s3-sense', capabilities: device.capabilities, status,
      power_mode: 'EMERGENCY', counts: { announcements: 0, packages: 0, packages_public: 0, packages_damaged: 0 }, selftest
    }],
    broken: [['holds the identity', (d) => { d.device_id = device.device_id; }, 'not allowed'], ['holds the hotspot name', (d) => { d.ssid = 'x'; }, 'not allowed']]
  },
  'check-in.json': {
    good: [
      { schema: 'liferaft.checkin/1', counter: 42, clock: { unix: null, quality: 'unverified' }, next_seconds: 3600, sleeping: true, status: checkin, acks: [{ id: '00000000-0000-4000-8000-000000000001', state: 'done' }] },
      { schema: 'liferaft.checkin/1', counter: 43, clock: { unix: 1800000000, quality: 'set' }, next_seconds: 300, sleeping: false, acks: [], status: { ...checkin,
        content_version: '2026-12-25-0a1b2c3d', battery: { percent: 80, state: 'charging' }, undervoltage: false, storage: { free_bytes: 5, total_bytes: 10 }, selftest: { at: null, passed: true },
        backup: { at: 1800000000, verified: true }, restore_tested: 1800000000, radio: { network: 'meshtastic', usb: true, firmware: true, messaging: true, transmits: null }, guest_wifi: true, returned_update: '0.1.0-alpha.6' } }
    ],
    broken: [
      ['a place', (d) => { d.status.position = [1, 2]; }, 'not allowed'], ['a guest count', (d) => { d.status.guests = 3; }, 'not allowed'], ['something left out', (d) => { delete d.status.undervoltage; }, 'required'],
      ['more than full', (d) => { d.status.battery.percent = 101; }, 'maximum'], ['a used number of zero', (d) => { d.counter = 0; }, 'minimum'], ['an unknown ability', (d) => { d.status.supports = ['factory_reset']; }, 'enum'],
      ['an unknown answer', (d) => { d.acks[0].state = 'maybe'; }, 'enum']
    ]
  },
  'check-in-answer.json': {
    good: [{ schema: 'liferaft.checkin-answer/1', counter: 42, server_time: 1800000000, actions: [
      { id: '00000000-0000-4000-8000-000000000001', type: 'self_test', params: {}, expires_in: 600 }, { id: '00000000-0000-4000-8000-000000000002', type: 'guest_wifi', params: { on: true }, expires_in: 600 },
      { id: '00000000-0000-4000-8000-000000000003', type: 'publish_notice', params: { title: 'Water', message: 'Boil it first.', hours: 24 }, expires_in: 0 }] }],
    broken: [['an unknown action', (d) => { d.actions[0].type = 'factory_reset'; }, 'anyOf'], ['a command', (d) => { d.actions[0].params = { shell: 'x' }; }, 'anyOf'], ['no time limit', (d) => { delete d.actions[0].expires_in; }, 'anyOf']]
  }
};

// Platform contracts are additive; existing schemas remain unchanged.
module.exports["platform-capabilities.json"]={good:[{"product":"mini","hardware":"Example board","version":"1.0.0","architecture":"esp32","heap_free":null,"ram_total":null,"storage_free":null,"storage_total":null,"external_storage":"absent","power":"unknown","max_transfers":null,"features":["guides"],"schema":"liferaft.platform-capabilities/1"}],broken:[["unknown field",d=>{d.unexpected=true},"not allowed"],["missing schema",d=>{delete d.schema},"required"]]};
module.exports["depot-catalog.json"]={good:[{"revision":1,"created":"2026-12-26","entries":[],"schema":"liferaft.depot-catalog/1"}],broken:[["unknown field",d=>{d.unexpected=true},"not allowed"],["missing schema",d=>{delete d.schema},"required"]]};
module.exports["depot-progress.json"]={good:[{"package":"example-area","version":"1.0.0","state":"queued","received_bytes":0,"total_bytes":5,"reason":"none","schema":"liferaft.depot-progress/1"}],broken:[["unknown field",d=>{d.unexpected=true},"not allowed"],["missing schema",d=>{delete d.schema},"required"]]};
module.exports["platform-service.json"]={good:[{"id":"example-service","architecture":["arm64"],"ram_bytes":1000,"storage_bytes":1000,"cpu_threads":1,"network":"offline","license":"Apache-2.0","access":"owner","data_access":"none","health":"unconfigured","shutdown":"stop","enabled":false,"schema":"liferaft.platform-service/1"}],broken:[["unknown field",d=>{d.unexpected=true},"not allowed"],["missing schema",d=>{delete d.schema},"required"]]};
module.exports["platform-content.json"]={good:[{"id":"example-area","version":"1.0.0","kind":"region","language":"en","region":"Example region","source":"Example publisher","license":"CC0-1.0","review":"unreviewed","published":"2026-12-26","priority":2,"schema":"liferaft.platform-content/1"}],broken:[["unknown field",d=>{d.unexpected=true},"not allowed"],["missing schema",d=>{delete d.schema},"required"]]};
module.exports["platform-ai-status.json"]={good:[{"provider":"none","available":false,"enabled":false,"scope":"none","power":"unknown","reason":"disabled","schema":"liferaft.platform-ai-status/1"}],broken:[["unknown field",d=>{d.unexpected=true},"not allowed"],["missing schema",d=>{delete d.schema},"required"]]};
