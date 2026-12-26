/* Life Raft: reads all shared schemas from disk, for tools and tests. */
'use strict';
const fs = require('fs');
const path = require('path');
const { create } = require('./schema.js');

const DIR = path.join(__dirname, '..', 'schemas');

function readAll() {
  const all = {};
  for (const name of fs.readdirSync(DIR).sort()) {
    if (name.endsWith('.json')) all[name] = JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8'));
  }
  return all;
}

/* The schema files that one schema needs, itself included. */
function closure(all, names) {
  const wanted = new Set();
  const visit = (name) => {
    if (wanted.has(name)) return;
    if (!all[name]) throw new Error(`No schema named ${name}`);
    wanted.add(name);
    for (const ref of JSON.stringify(all[name]).matchAll(/"\$ref":"([a-z-]+\.json)/g)) visit(ref[1]);
  };
  names.forEach(visit);
  return [...wanted].sort();
}

/* Without comments and titles, for pages that carry schemas with them. */
function compact(schema) {
  if (Array.isArray(schema)) return schema.map(compact);
  if (schema && typeof schema === 'object') {
    const out = {};
    for (const [key, value] of Object.entries(schema)) {
      if (['$comment', 'description', '$schema', '$id'].includes(key)) continue;
      if (key === 'title' && typeof value === 'string') continue;
      out[key] = compact(value);
    }
    return out;
  }
  return schema;
}

module.exports = { readAll, closure, compact, checker: () => create(readAll()) };
