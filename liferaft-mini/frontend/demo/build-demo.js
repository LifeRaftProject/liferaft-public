/* Adds the demonstration to the pages. Used only with --demo. */
'use strict';
const fs = require('fs');
const path = require('path');
const { readAll } = require('../../../liferaft-shared/js/load-schemas.js');
const guides = require('../../content/tools/build-guides.js');
const fixtures = require('./fixtures.js');

const PAGES = { guest: 'index.html', setup: 'setup.html', admin: 'admin.html' };
const RIBBON = '<div class="demo-ribbon" role="note"><p><strong>Demonstration.</strong> Everything here is invented. No device is connected. / <span lang="es">Demostración. Todo aquí es inventado. No hay ningún aparato conectado.</span></p><p><a href="index.html">Guest page</a> <a href="admin.html">Owner page</a> <a href="setup.html">Setup page</a> <a href="#" id="demo-reset">Start again</a></p></div>';

function page(html, name) {
  return html.replace('</head>', '<link rel="stylesheet" href="demo.css">\n<script src="demo.js"></script>\n</head>').replace(/<body>/, `<body data-demo="${name}">\n${RIBBON}`);
}

function files(put, documents) {
  const packages = fixtures.packages();
  const data = { schemas: readAll(), packages, guides: Object.fromEntries(documents.map((d) => [d.language, d])), content: { version: guides.VERSION, verified: '2026-12-24' }, version: fs.readFileSync(path.join(__dirname, '..', '..', 'VERSION'), 'utf8').trim(), notices: fixtures.notices(null), messages: fixtures.messages(), home: fixtures.home(), address: require('../../profiles/network.js').read() };
  const shared = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'liferaft-shared', 'js', 'schema.js'), 'utf8');
  put('demo.js', [shared, fs.readFileSync(path.join(__dirname, 'backend.js'), 'utf8'), `var LRDemoData = ${JSON.stringify(data)};`, fs.readFileSync(path.join(__dirname, 'demo-page.js'), 'utf8')].join('\n'), 'guest');
  put('demo.css', fs.readFileSync(path.join(__dirname, 'demo.css'), 'utf8'), 'guest');
  for (const one of packages) if (one.manifest.id !== 'example-private') for (const [name, file] of Object.entries(one.files)) put(`content/${one.manifest.id}/${name}`, file.body, 'guest');
}
module.exports = { PAGES, page, files };
