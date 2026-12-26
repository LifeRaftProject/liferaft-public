/* Demonstration and tests only: invented packages and notices.
   "Example Town" doesn't exist. No real place, person or network is described. */
'use strict';
const crypto = require('crypto');
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const both = (en, es) => ({ en, es });
const DAY = '2026-12-24';
const source = { name: 'Invented for the demonstration', date: DAY };

const map = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" font-family="sans-serif" font-size="20"><path fill="#F6F4EE" d="M0 0h800v500H0z"/><path fill="#BFE0E4" d="M0 380q200-60 400 0t400 0v120H0z"/><g stroke="#8A8F94" stroke-width="16" fill="none"><path d="M0 200h800M260 0v390M560 0v380"/></g><g fill="#083F42"><circle cx="200" cy="140" r="16"/><circle cx="480" cy="260" r="16"/><circle cx="640" cy="120" r="16"/></g><g fill="#16222C"><text x="60" y="110">1 Example Hall</text><text x="420" y="310">2 Water point</text><text x="600" y="90">3 Clinic</text><text x="330" y="450">Invented River</text><text x="20" y="35" font-weight="700">EXAMPLE TOWN: INVENTED MAP</text></g></svg>';

function pack(id, title, items, options = {}) {
  const files = {};
  const list = items.map((item) => {
    const entries = {};
    for (const [language, [name, type, body]] of Object.entries(item.files)) {
      files[name] = { type, body };
      entries[language] = { path: name, size: Buffer.byteLength(body), sha256: sha(body) };
    }
    return { version: '1.0.0', source, license: 'CC0-1.0', verified: DAY, keywords: [], ...item, files: entries };
  });
  const index = JSON.stringify({ schema: 'liferaft.content-index/1', package: id, version: '1.0.0', items: list });
  files['index.json'] = { type: 'application/json', body: index };
  const manifest = {
    schema: 'liferaft.content-manifest/1', id, version: '1.0.0', title, publisher: 'Example publisher', created: DAY, visibility: options.visibility || 'public',
    compatibility: { products: ['mini'], min_mini: '0.1.0' }, dependencies: [], index: 'index.json',
    files: Object.entries(files).map(([name, file]) => ({ path: name, size: Buffer.byteLength(file.body), sha256: sha(file.body) }))
  };
  return { manifest, sha256: sha(JSON.stringify(manifest)), files, signature: options.signature || 'none', damaged: Boolean(options.damaged) };
}

const guide = (language, title, summary, text) => JSON.stringify({
  schema: 'liferaft.guide-document/1', language, version: '2026.12.24', verified: DAY,
  guides: [{ id: 'example-meeting', section: 'guides', title, summary, blocks: [{ type: 'steps', items: text }], sources: [source] }]
});

function packages() {
  return [
    pack('example-town', both('Example Town', 'Pueblo de Ejemplo'), [
      { id: 'town-map', section: 'maps', kind: 'map', title: both('Example Town map', 'Mapa del Pueblo de Ejemplo'), summary: both('An invented town.', 'Un pueblo inventado.'), languages: ['en', 'es'], keywords: ['map', 'mapa'],
        map: { area: both('Example Town', 'Pueblo de Ejemplo'), north: 'up', scale: '1 : 10,000', drawn: DAY, places: [{ name: both('Example Hall', 'Sala de Ejemplo'), detail: both('Invented meeting point', 'Punto de encuentro inventado'), x: 25, y: 28 }, { name: both('Water point', 'Punto de agua'), x: 60, y: 52 }, { name: both('Clinic', 'Clínica'), x: 80, y: 24 }] },
        files: { any: ['maps/town.svg', 'image/svg+xml', map] } },
      { id: 'meeting', section: 'guides', kind: 'guide', title: both('Example meeting plan', 'Plan de encuentro de ejemplo'), languages: ['en', 'es'],
        files: { en: ['guides/meeting.en.json', 'application/json', guide('en', 'Example meeting plan', 'Invented steps.', ['Go to Example Hall.', 'Wait for the others.'])], es: ['guides/meeting.es.json', 'application/json', guide('es', 'Plan de encuentro de ejemplo', 'Pasos inventados.', ['Vaya a la Sala de Ejemplo.', 'Espere a los demás.'])] } },
      { id: 'contact-sheet', section: 'downloads', kind: 'download', title: both('Empty contact sheet', 'Hoja de contactos vacía'), languages: ['en'], files: { any: ['files/contacts.txt', 'text/plain; charset=utf-8', 'Name:\nPhone:\nMeeting point:\n'] } }
    ], { signature: 'valid' }),
    pack('example-notes', both('Example notes', 'Notas de ejemplo'), [{ id: 'note', section: 'reference', kind: 'article', title: both('Example article', 'Artículo de ejemplo'), languages: ['en'], files: { any: ['article.html', 'text/html; charset=utf-8', '<!doctype html><title>Example</title><h1>Example article</h1><p>Invented text.</p>'] } }]),
    pack('example-damaged', both('Example with a damaged file', 'Ejemplo con un archivo dañado'), [{ id: 'broken', section: 'downloads', kind: 'download', title: both('Broken', 'Dañado'), languages: ['en'], files: { any: ['x.txt', 'text/plain', 'x'] } }], { damaged: true }),
    pack('example-private', both('Example for the owner only', 'Ejemplo solo para el dueño'), [{ id: 'own', section: 'reference', kind: 'download', title: both('Own', 'Propio'), languages: ['en'], files: { any: ['own.txt', 'text/plain', 'CANARY-PRIVATE-PACKAGE'] } }], { visibility: 'private' })
  ];
}

const notices = (now) => [
  { id: 'n-00000001', level: 'urgent', title: both('Example: boil water before drinking', 'Ejemplo: hierva el agua antes de beber'), message: both('This is an invented notice. It shows how an urgent notice looks.', 'Este es un aviso inventado. Muestra cómo se ve un aviso urgente.'), source: both('Example committee', 'Comité de ejemplo'), posted: now, expires: null },
  { id: 'n-00000002', level: 'info', title: both('Example: meeting at 5 PM', 'Ejemplo: reunión a las 5 PM'), message: both('This is an invented notice. The meeting is at Example Hall.', 'Este es un aviso inventado. La reunión es en la Sala de Ejemplo.'), posted: now, expires: null }
];
/* The board's first messages in the demonstration. Invented people. */
const messages = () => [
  { seq: 1, posted: null, name: 'Amber Otter', text: 'Example message: we have two spare blankets at Example Hall.', category: 'supplies', parent: null, state: 'visible', reports: 0 },
  { seq: 2, posted: null, name: 'Nutria Azul', text: 'Mensaje de ejemplo: ¿alguien tiene un cargador de teléfono?', category: 'general', parent: null, state: 'visible', reports: 0 },
  { seq: 3, posted: null, name: 'Blue Heron', text: 'Example reply: I have a charger. I am by the main door.', category: 'general', parent: 2, state: 'visible', reports: 0 }
];
/* What an owner might put on the home page. */
const home = () => ({ theme: 'harbor', name: 'Example Hall', welcome: both('Example welcome: water is at the north door.', 'Bienvenida de ejemplo: el agua está en la puerta norte.'), hidden: [], featured: ['guide:water-safe'] });
module.exports = { packages, notices, messages, home };
