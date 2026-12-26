#!/usr/bin/env node
/* Life Raft Mini: checks the built-in guides and checklists, and writes one file for each language.
     node liferaft-mini/content/tools/build-guides.js --out FOLDER
     node liferaft-mini/content/tools/build-guides.js --check
   A guide without a source, with a missing translation, or with different
   numbers in the two languages stops the build.                              */
'use strict';
const fs = require('fs');
const path = require('path');
const SOURCES = require('../sources.js');
const { PICTURES } = require('../../../liferaft-shared/pictures/draw.js');
const GUIDES = [...require('../guides-first-aid.js'), ...require('../guides-home.js'), ...require('../checklists.js')];
const { checker } = require('../../../liferaft-shared/js/load-schemas.js');

const VERSION = '2026.12.26';
const LANGUAGES = ['en', 'es'];
const BLOCKS = { text: 'text', heading: 'text', warning: 'text', note: 'text', steps: 'items', list: 'items', checks: 'checks', table: 'table' };

/* The numbers of a sentence, so that both languages can be compared. */
function numbersOf(text) {
  return (text.match(/\d+(?:[.,]\d+)*|[½¼¾⅛]/g) || []).sort();
}

function build(guides = GUIDES, sources = SOURCES) {
  const problems = [];
  const seen = new Set();
  const documents = LANGUAGES.map((language) => ({ schema: 'liferaft.guide-document/1', language, version: VERSION, verified: '2026-12-24', guides: [] }));
  const usedSources = new Set();
  const usedPictures = new Set();

  const pair = (where, value) => {
    if (!Array.isArray(value) || value.length !== 2 || value.some((text) => typeof text !== 'string' || !text.trim())) {
      problems.push(`${where}: needs one English and one Spanish text`);
      return ['?', '?'];
    }
    const [en, es] = value;
    if (JSON.stringify(numbersOf(en)) !== JSON.stringify(numbersOf(es))) problems.push(`${where}: different numbers, "${en}" / "${es}"`);
    if ((en.match(/\{[a-z]+\}/g) || []).join() !== (es.match(/\{[a-z]+\}/g) || []).join()) problems.push(`${where}: different placeholders`);
    if (/[<>]/.test(en + ' ' + es)) problems.push(`${where}: contains < or >`);
    if ((en + es).replace(/\{emergency\}/g, '').match(/\{/)) problems.push(`${where}: unknown placeholder`);
    if (/\b(911|112|999)\b/.test(en + ' ' + es)) problems.push(`${where}: names an emergency number directly, use {emergency}`);
    if (/ {2,}|^\s|\s$/.test(en) || / {2,}|^\s|\s$/.test(es)) problems.push(`${where}: stray spaces`);
    return value;
  };

  for (const guide of guides) {
    const where = guide.id;
    if (seen.has(guide.id)) problems.push(`${where}: used twice`);
    seen.add(guide.id);
    const title = pair(`${where} title`, guide.title);
    const summary = pair(`${where} summary`, guide.summary);
    const shortcut = guide.shortcut ? pair(`${where} shortcut`, guide.shortcut) : null;
    if (!guide.sources || !guide.sources.length) problems.push(`${where}: has no source`);
    (guide.sources || []).forEach((id) => { if (!sources[id]) problems.push(`${where}: unknown source ${id}`); else usedSources.add(id); });

    const blocks = [[], []];
    const ticks = new Set(); // the ids of a checklist's steps, which people's ticks hang on
    guide.blocks.forEach((block, i) => {
      const [type, ...rest] = block;
      const at = `${where} block ${i + 1}`;
      if (!BLOCKS[type]) { problems.push(`${at}: unknown kind ${type}`); return; }
      if (BLOCKS[type] === 'text') {
        const texts = pair(at, rest);
        blocks.forEach((list, l) => list.push({ type, text: texts[l] }));
      } else if (BLOCKS[type] === 'items') {
        /* A step is [English, Spanish], with a drawing's name third when it has one. */
        const items = rest.map((item, n) => {
          const drawing = Array.isArray(item) && item.length === 3 ? item[2] : null;
          const texts = pair(`${at}.${n + 1}`, drawing === null ? item : item.slice(0, 2));
          if (drawing !== null && !Object.hasOwn(PICTURES, drawing)) { problems.push(`${at}.${n + 1}: no drawing ${drawing}`); return { texts, drawing: null }; }
          if (drawing !== null) { usedPictures.add(drawing); pair(`drawing ${drawing}`, PICTURES[drawing].alt); }
          return { texts, drawing };
        });
        blocks.forEach((list, l) => {
          const pictures = {};
          items.forEach((item, n) => { if (item.drawing) pictures[n] = { id: item.drawing, alt: PICTURES[item.drawing].alt[l] }; });
          list.push({ type, items: items.map((item) => item.texts[l]), ...(Object.keys(pictures).length ? { pictures } : {}) });
        });
      } else if (BLOCKS[type] === 'checks') {
        const items = rest.map((item, n) => {
          const [id, ...texts] = Array.isArray(item) ? item : [];
          if (ticks.has(id)) problems.push(`${at}.${n + 1}: step ${id} used twice`);
          ticks.add(id);
          return { id, texts: pair(`${at}.${n + 1}`, texts) };
        });
        blocks.forEach((list, l) => list.push({ type, items: items.map((item) => ({ id: item.id, text: item.texts[l] })) }));
      } else {
        const columns = rest.filter((part) => typeof part[0] === 'string').map((part, n) => pair(`${at} column ${n + 1}`, part));
        const rows = rest.filter((part) => Array.isArray(part[0])).map((row, n) => {
          if (row.length !== columns.length) problems.push(`${at} row ${n + 1}: ${row.length} cells for ${columns.length} columns`);
          return row.map((cell, c) => pair(`${at} row ${n + 1}.${c + 1}`, cell));
        });
        blocks.forEach((list, l) => list.push({ type, columns: columns.map((c) => c[l]), rows: rows.map((row) => row.map((cell) => cell[l])) }));
      }
    });

    documents.forEach((document, l) => {
      const entry = { id: guide.id, section: guide.section, title: title[l], summary: summary[l], keywords: guide.keywords };
      if (shortcut) entry.shortcut = shortcut[l];
      if (guide.verified) entry.verified = guide.verified;
      if (guide.related) entry.related = guide.related;
      entry.blocks = blocks[l];
      entry.sources = (guide.sources || []).filter((id) => sources[id]).map((id) => ({ name: sources[id].name[l], url: l ? sources[id].url_es : sources[id].url, date: sources[id].read }));
      document.guides.push(entry);
    });
  }
  guides.forEach((guide) => (guide.related || []).forEach((id) => { if (!seen.has(id)) problems.push(`${guide.id}: unknown related guide ${id}`); }));
  Object.keys(sources).forEach((id) => { if (!usedSources.has(id)) problems.push(`source ${id} is not used`); });

  const check = checker();
  documents.forEach((document) => check.validate('guide-document.json', document).forEach((e) => problems.push(`${document.language}${e.path}: ${e.rule}`)));
  const pictures = Object.fromEntries([...usedPictures].sort().map((id) => [id, PICTURES[id].body]));
  return { documents, problems, pictures };
}

module.exports = { build, numbersOf, VERSION, LANGUAGES, GUIDES, SOURCES };

if (require.main === module) {
  const { documents, problems } = build();
  if (problems.length) {
    console.error(`Guides: ${problems.length} problems`);
    problems.forEach((problem) => console.error(`  - ${problem}`));
    process.exit(1);
  }
  const out = process.argv.indexOf('--out');
  if (out !== -1) {
    const folder = path.resolve(process.argv[out + 1]);
    fs.mkdirSync(folder, { recursive: true });
    documents.forEach((document) => fs.writeFileSync(path.join(folder, `guides.${document.language}.json`), JSON.stringify(document)));
  }
  const zlib = require('zlib');
  const size = documents.map((d) => `${d.language} ${zlib.gzipSync(JSON.stringify(d), { level: 9 }).length} bytes compressed`).join(', ');
  console.log(`Guides: ${documents[0].guides.length} in ${documents.length} languages, ${Object.keys(SOURCES).length} sources, ${size}`);
}
