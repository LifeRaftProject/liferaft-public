#!/usr/bin/env node
/* Builds the Mini's web pages.
     node liferaft-mini/frontend/tools/build.js --out FOLDER           production, for the firmware
     node liferaft-mini/frontend/tools/build.js --out FOLDER --demo    demonstration, always labeled
   Production takes only what tools/surfaces.json names. Demonstration material
   lives in demo/ and the production build has no code that could reach it. */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { readAll, closure, compact } = require('../../../liferaft-shared/js/load-schemas.js');
const guides = require('../../content/tools/build-guides.js');
const drawings = require('../../../liferaft-shared/pictures/draw.js');
const qr = require('../../../liferaft-shared/js/qr.js');

const FRONTEND = path.resolve(__dirname, '..');
const REPOSITORY = path.resolve(FRONTEND, '..', '..');
const SURFACES = JSON.parse(fs.readFileSync(path.join(__dirname, 'surfaces.json'), 'utf8'));
const NAMES = ['guest', 'setup', 'admin'];
const LANGUAGES = guides.LANGUAGES;
const NAME_ADDRESS = 'http://liferaft/';
const ADDRESS = require('../../profiles/network.js').read();
const NUMBER_ADDRESS = `http://${ADDRESS}/`;
/* {{address}} in any page, script or text becomes the number from profiles/network.json. */
const fill = (text) => text.replaceAll('{{address}}', ADDRESS);
const ESSENTIAL = ['cpr-adult', 'choking', 'bleeding', 'burns', 'water-safe', 'power-outage'];

const PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'";
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon'
};

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const read = (...parts) => fs.readFileSync(path.join(FRONTEND, ...parts), 'utf8').replace(/\r\n/g, '\n');
const escapeHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* Takes away comment lines, indentation and empty lines. Changes nothing inside a line,
   so what runs on the device can still be compared with the source by eye. */
function shrink(text) {
  let inComment = false;
  return text.split('\n').map((line) => line.trim()).filter((line) => {
    if (inComment) { if (line.includes('*/')) inComment = false; return false; }
    if (line.startsWith('/*')) { if (!line.includes('*/')) inComment = true; else if (!line.endsWith('*/')) throw new Error(`Code after a comment: ${line}`); return false; }
    return line !== '' && !line.startsWith('//');
  }).join('\n');
}

function texts(names, folder) {
  const all = {};
  for (const language of LANGUAGES) {
    all[language] = {};
    for (const name of names) Object.assign(all[language], JSON.parse(fs.readFileSync(path.join(folder, `${name}.${language}.json`), 'utf8')));
  }
  return all;
}

/* The six essential guides as one page without any script, for phones where
   the normal page doesn't work, and to keep. */
function essentialPage(documents, logo, pictures) {
  /* The drawings stand still here: this page has no script, so nothing could stop them. */
  const drawing = (one) => `<svg class="pic" viewBox="0 0 ${drawings.size.join(' ')}" role="img" aria-label="${escapeHtml(one.alt)}"><rect class="bg" width="${drawings.size[0]}" height="${drawings.size[1]}" rx="12"/>${drawings.still(pictures[one.id])}</svg>`;
  const words = {
    en: { title: 'Essential guides', call: 'Life in danger? Call your local emergency number first.', number: 'the emergency number', warning: 'Warning', note: 'Good to know', sources: 'Sources', checked: 'Compared with the sources on December 24, 2026.', back: 'Back to the Mini. Works only on its Wi-Fi:', returnLabel: 'Back to guides' },
    es: { title: 'Guías esenciales', call: '¿Hay una vida en peligro? Llame primero al número de emergencia local.', number: 'número de emergencia', warning: 'Advertencia', note: 'Conviene saber', sources: 'Fuentes', checked: 'Comparado con las fuentes el 24 de diciembre de 2026.', back: 'Volver a la Mini. Solo funciona en su Wi-Fi:', returnLabel: 'Volver a las guías' }
  };
  const css = shrink(read('src', 'css', 'offline.css') + read('src', 'css', 'offline-pictures.css') + read('src', 'css', 'essential-navigation.css'));
  const parts = documents.map((document) => {
    const w = words[document.language];
    const say = (text) => escapeHtml(text.replace(/\{emergency\}/g, w.number));
    const block = (one) => {
      if (one.type === 'heading') return `<h4>${say(one.text)}</h4>`;
      if (one.type === 'text') return `<p>${say(one.text)}</p>`;
      if (one.type === 'warning' || one.type === 'note') return `<p class="${one.type}"><strong>${w[one.type]}:</strong> ${say(one.text)}</p>`;
      if (one.type === 'steps' || one.type === 'list') { const tag = one.type === 'steps' ? 'ol' : 'ul'; return `<${tag}>${one.items.map((item, at) => `<li>${say(item)}${one.pictures && one.pictures[at] ? drawing(one.pictures[at]) : ''}</li>`).join('')}</${tag}>`; }
      return `<div class="table"><table><tr>${one.columns.map((c) => `<th>${say(c)}</th>`).join('')}</tr>${one.rows.map((row) => `<tr>${row.map((cell) => `<td>${say(cell)}</td>`).join('')}</tr>`).join('')}</table></div>`;
    };
    const list = ESSENTIAL.map((id) => document.guides.find((guide) => guide.id === id));
    if (list.some((guide) => !guide)) throw new Error('An essential guide is missing');
    return `<section lang="${document.language}" id="${document.language}" tabindex="-1">\n<h2>${w.title}</h2>\n<p class="call">${w.call}</p>\n<nav class="guide-index" aria-label="${w.title}">${list.map((guide) => `<a href="#${document.language}-${guide.id}">${escapeHtml(guide.title)}</a>`).join('')}</nav>\n${
      list.map((guide) => `<article id="${document.language}-${guide.id}" tabindex="-1"><h3>${escapeHtml(guide.title)}</h3><p>${say(guide.summary)}</p>${guide.blocks.map(block).join('')}<p class="small">${w.sources}: ${guide.sources.map((source) => escapeHtml(source.name)).join('; ')}.</p><a class="guide-return" href="#${document.language}">${w.returnLabel}</a></article>`).join('\n')
    }\n<p class="small">${w.checked}</p>\n<p>${w.back} <a href="${NAME_ADDRESS}">${NAME_ADDRESS}</a> · <a href="${NUMBER_ADDRESS}">${NUMBER_ADDRESS}</a></p>\n</section>`;
  });
  const csp = `default-src 'none'; style-src 'sha256-${crypto.createHash('sha256').update(css).digest('base64')}'; base-uri 'none'; form-action 'none'`;
  const html = `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta http-equiv="Content-Security-Policy" content="${csp}">\n<title>Life Raft Mini: essential guides / guías esenciales</title>\n<style>${css}</style>\n</head>\n<body>\n<header>${logo}<p><a href="#en">English</a> · <a href="#es" lang="es">Español</a></p></header>\n<main>\n${parts.join('\n')}\n</main>\n<footer><p>Created by Robel</p></footer>\n</body>\n</html>\n`;
  return { html, csp };
}

/* What changed in each version, as one page without any script. Every page's bottom line links to it. */
function changesPage(version) {
  const { changes, project } = require('../../content/changes.js');
  const words = {
    en: { title: 'What’s new', now: 'This Life Raft Mini runs version', project: 'Project website (needs internet):', back: 'Back', locale: 'en-US' },
    es: { title: 'Novedades', now: 'Esta Life Raft Mini usa la versión', project: 'Sitio del proyecto (necesita internet):', back: 'Volver', locale: 'es-US' }
  };
  const css = shrink(read('src', 'css', 'offline.css'));
  const parts = LANGUAGES.map((language, l) => {
    const w = words[language];
    const day = (date) => new Intl.DateTimeFormat(w.locale, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
    const list = changes.map((one) => `<article><h3>${escapeHtml(one.version)} · ${escapeHtml(day(one.date))}</h3><ul>${one.items.map((item) => `<li>${escapeHtml(item[l])}</li>`).join('')}</ul></article>`).join('\n');
    return `<section lang="${language}" id="${language}">\n<h2>${w.title}</h2>\n<p>${w.now} ${escapeHtml(version)}.</p>\n${list}\n<p>${w.project} <a href="${project}" rel="noopener noreferrer">${project.replace('https://', '')}</a></p>\n<p><a href="./">${w.back}</a></p>\n</section>`;
  });
  const csp = `default-src 'none'; img-src 'self'; style-src 'sha256-${crypto.createHash('sha256').update(css).digest('base64')}'; base-uri 'none'; form-action 'none'`;
  const html = `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta http-equiv="Content-Security-Policy" content="${csp}">\n<title>What’s new · Life Raft Mini</title>\n<style>${css}</style>\n</head>\n<body>\n<header><img src="assets/mini-dark.svg" alt="Life Raft Mini"><p><a href="./">Back</a> · <a href="#es">Español</a></p></header>\n<main>\n${parts.join('\n')}\n</main>\n<footer><p>Created by Robel</p></footer>\n</body>\n</html>\n`;
  return { html, csp };
}

/* Everything as { path, data, type, surfaces, cache, csp } */
function assemble({ version, demo }) {
  const schemas = readAll();
  const files = new Map();
  const put = (at, data, surface, extra = {}) => {
    const body = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const before = files.get(at);
    if (before) {
      if (!before.data.equals(body)) throw new Error(`Two different files for ${at}`);
      if (!before.surfaces.includes(surface)) before.surfaces.push(surface);
      return;
    }
    files.set(at, { path: at, data: body, type: TYPES[path.extname(at)], surfaces: [surface], cache: 'check', csp: null, served_at: [`/${at}`], ...extra });
  };
  const hashed = (name, extension, text, surface) => {
    const at = `${name}.${sha256(text).slice(0, 10)}${extension}`;
    put(at, text, surface, { cache: 'forever' });
    return at;
  };

  const { documents, problems, pictures } = guides.build();
  if (problems.length) throw new Error(`The guides have problems: ${problems[0]}`);
  const guideFiles = {};
  for (const document of documents) guideFiles[document.language] = hashed(`guides-${document.language}`, '.json', JSON.stringify(document), 'guest');
  const portalCode = hashed('portal', '.svg', qr.svg(NUMBER_ADDRESS), 'guest');

  const kit = path.join(REPOSITORY, SURFACES.brand_kit);
  for (const name of NAMES) {
    const surface = SURFACES[name];
    for (const [at, from] of Object.entries(surface.brand)) put(at, fs.readFileSync(path.join(kit, from)), name);
    const wanted = {};
    for (const file of closure(schemas, surface.schemas)) wanted[file] = compact(schemas[file]);
    const config = { version, content: guides.VERSION, pages: demo ? demo.PAGES : { guest: 'index.html', setup: 'setup', admin: 'admin' } };
    if (name === 'guest') { delete config.pages; } /* guests never learn the owner's addresses */
    if (name === 'guest') Object.assign(config, { guides: guideFiles, portalCode, pictures });
    if (name === 'admin') config.guides = guideFiles;   // to offer each guide by its title for the home page
    const shared = ['schema.js', ...(surface.shared_js || [])].map((file) => shrink(fs.readFileSync(path.join(REPOSITORY, 'liferaft-shared', 'js', file), 'utf8').replace(/\r\n/g, '\n')));
    const script = [
      ...shared, '(function () {', "'use strict';",
      `var CONFIG = ${JSON.stringify(config)};`,
      `var TEXT = ${JSON.stringify(texts(surface.texts, path.join(FRONTEND, 'src', 'locales')))};`,
      `var SCHEMAS = ${JSON.stringify(wanted)};`,
      ...surface.js.map((file) => shrink(read('src', 'js', file))), '})();', ''
    ].join('\n');
    const css = hashed(name === 'guest' ? 'guest' : 'owner', '.css', surface.css.map((file) => shrink(read('src', 'css', file))).join('\n') + '\n', name);
    const js = hashed(name, '.js', fill(script), name);
    const { project } = require('../../content/changes.js');
    let page = fill(read('src', 'pages', surface.page)).replace('{{csp}}', PAGE_CSP).replace('{{css}}', css).replace('{{js}}', js)
      .replace('{{version}}', () => escapeHtml(version)).replace('{{project}}', () => project).replace('{{project_name}}', () => project.replace('https://', ''));
    if (demo) page = demo.page(page, name);
    if (page.includes('{{')) throw new Error(`Unfilled placeholder in ${surface.page}`);
    put(name === 'guest' ? 'index.html' : `${name}.html`, page, name, { csp: `${PAGE_CSP}; frame-ancestors 'none'`, served_at: surface.served_at });
  }

  const icons = JSON.parse(fs.readFileSync(path.join(kit, 'web', 'manifest-icons.json'), 'utf8')).icons;
  for (const one of icons) if (!files.has(one.src)) throw new Error(`The manifest names ${one.src}, but the guest surface doesn't have it`);
  put('manifest.webmanifest', JSON.stringify({
    id: './', name: 'Life Raft Mini', short_name: 'Life Raft', description: 'Emergency information from a Life Raft Mini nearby', lang: 'en',
    start_url: './', scope: './', display: 'standalone', background_color: '#F6F4EE', theme_color: '#083F42', icons
  }, null, 1), 'guest');

  const logo = fs.readFileSync(path.join(kit, 'lockups', 'mini-dark.svg'), 'utf8').replace(/<\?xml[^>]*\?>\s*/, '').replace('<svg ', '<svg role="img" aria-label="Life Raft Mini" ').trim();
  const essential = essentialPage(documents, logo, pictures);
  put('offline.html', essential.html, 'guest', { csp: `${essential.csp}; frame-ancestors 'none'` });
  const news = changesPage(version);
  for (const name of NAMES) put('changes.html', news.html, name, { csp: `${news.csp}; frame-ancestors 'none'` });
  if (demo) demo.files(put, documents);
  return [...files.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
}

/* Text files travel compressed. The table tells the firmware what to send with each file. */
function describe(files, version, kind) {
  return {
    schema: 'liferaft.web-assets/1', kind, version, address: ADDRESS, content: guides.VERSION,
    files: files.map((file) => {
      const packed = /^(text|application|image\/svg)/.test(file.type) ? zlib.gzipSync(file.data, { level: 9 }) : null;
      return {
        path: file.path, served_at: file.served_at, surfaces: file.surfaces, type: file.type, cache: file.cache, csp: file.csp,
        size: file.data.length, sha256: sha256(file.data), packed_size: packed ? packed.length : null
      };
    })
  };
}

function build({ out, version, demo = false }) {
  const files = assemble({ version, demo: demo ? require('../demo/build-demo.js') : null });
  const table = describe(files, version, demo ? 'demonstration' : 'production');
  fs.rmSync(out, { recursive: true, force: true });
  for (const file of files) {
    const target = path.join(out, 'www', file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.data);
  }
  fs.writeFileSync(path.join(out, 'assets.json'), JSON.stringify(table, null, 1) + '\n');
  return table;
}

module.exports = { build, assemble, describe, shrink, texts, SURFACES, NAMES, PAGE_CSP, FRONTEND, REPOSITORY, LANGUAGES, NAME_ADDRESS, NUMBER_ADDRESS, ADDRESS };

if (require.main === module) {
  const at = process.argv.indexOf('--out');
  if (at === -1 || !process.argv[at + 1]) { console.error('Usage: build.js --out FOLDER [--demo]'); process.exit(2); }
  const out = path.resolve(process.argv[at + 1]);
  if (fs.existsSync(out) && fs.readdirSync(out).length && !fs.existsSync(path.join(out, 'assets.json'))) {
    console.error(`${out} holds other files. Choose an empty folder.`); process.exit(2);
  }
  const version = fs.readFileSync(path.join(FRONTEND, '..', 'VERSION'), 'utf8').trim();
  const table = build({ out, version, demo: process.argv.includes('--demo') });
  const packed = (surface) => table.files.filter((file) => file.surfaces.includes(surface)).reduce((sum, file) => sum + (file.packed_size || file.size), 0);
  console.log(`${table.kind} ${version}: ${table.files.length} files, compressed ${NAMES.map((name) => `${name} ${(packed(name) / 1000).toFixed(1)} KB`).join(', ')}`);
}
