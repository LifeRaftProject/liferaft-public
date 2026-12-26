#!/usr/bin/env node
/* Tests of the built-in guides and of the builder that protects them.
     node liferaft-mini/content/tests/test-guides.js                       */
'use strict';
const zlib = require('zlib');
const { build, numbersOf, GUIDES, SOURCES } = require('../tools/build-guides.js');

let passed = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) { passed += 1; return; }
  failures.push(detail ? `${name}: ${detail}` : name);
}
const copy = (value) => JSON.parse(JSON.stringify(value));
const problemsAfter = (change) => {
  const guides = copy(GUIDES);
  const sources = copy(SOURCES);
  change(guides, sources);
  return build(guides, sources).problems;
};
const refuses = (name, pattern, change) => {
  const problems = problemsAfter(change);
  check(`builder refuses ${name}`, problems.some((p) => pattern.test(p)), problems.join(' | ') || 'no problem reported');
};
const guide = (guides, id) => guides.find((g) => g.id === id);

/* The real guides */
const { documents, problems } = build();
check('the guides build without problems', problems.length === 0, problems.join(' | '));
const [en, es] = documents;
check('both languages carry the same guides in the same order', en.guides.map((g) => g.id).join() === es.guides.map((g) => g.id).join());
const lists = en.guides.filter((g) => g.section === 'checklists');
check('50 guides and 11 checklists', en.guides.length - lists.length === 50 && lists.length === 11, `${en.guides.length - lists.length} and ${lists.length}`);
check('every checklist is made of steps to tick, now, next and later', lists.every((g) => g.blocks.map((b) => b.type).join() === 'heading,checks,heading,checks,heading,checks'));
check('both languages tick the same steps', lists.every((g) => JSON.stringify(g.blocks.map((b) => (b.items || []).map((i) => i.id))) === JSON.stringify(es.guides.find((e) => e.id === g.id).blocks.map((b) => (b.items || []).map((i) => i.id)))));
const SHORTCUTS = ['cpr-adult', 'choking', 'bleeding', 'burns', 'water-safe', 'power-outage'];
check('exactly the six shortcuts of the home page', en.guides.filter((g) => g.shortcut).map((g) => g.id).join() === SHORTCUTS.join(), en.guides.filter((g) => g.shortcut).map((g) => g.id).join());
const sections = new Set(en.guides.map((g) => g.section));
['first_aid', 'checklists', 'water', 'food', 'shelter', 'power', 'comms', 'reference'].forEach((s) => check(`section ${s} has guides`, sections.has(s)));
documents.forEach((d) => d.guides.forEach((g) => {
  check(`${d.language}/${g.id} has a dated source`, g.sources.length > 0 && g.sources.every((s) => /^\d{4}-\d{2}-\d{2}$/.test(s.date) && /^https?:\/\//.test(s.url)));
  check(`${d.language}/${g.id} never links to itself`, !(g.related || []).includes(g.id));
}));
/* Two titles are the same word in both languages. */
const SAME_TITLE = ['tornado', 'walkie-talkies'];
es.guides.forEach((g, i) => check(`${g.id} is translated`, (g.title !== en.guides[i].title || SAME_TITLE.includes(g.id)) && g.summary !== en.guides[i].summary));

/* Facts whose loss would be dangerous. Each came from the page named as its source. */
const textOf = (d, id) => JSON.stringify(d.guides.find((g) => g.id === id).blocks);
const must = [
  ['cpr-adult', /100 to 120/], ['cpr-adult', /about 2 inches \(5 cm\)/], ['cpr-child', /Two helpers: 15 pushes/],
  ['cpr-child', /baby's head level/], ['alphabet-morse', /"S","Sierra","• • •"/], ['alphabet-morse', /"O","Oscar","— — —"/],
  ['choking-baby', /up to 5/], ['bleeding', /not on a joint/], ['poison', /poison center of your country/],
  ['eye-chemical', /No water on dry lime/], ['electric', /Stay in the car/], ['seizure', /Don't start CPR during the seizure/],
  ['shock', /only if they are awake/], ['heart-attack', /never for somebody who is allergic/], ['generator-co', /Everybody goes outside now/],
  ['frostbite', /can't freeze again/], ['diarrhea', /no wet diaper for 3 hours/],
  ['check-power', /only outdoors, at least 6 meters \(20 feet\)/], ['check-power', /40°F/], ['check-water', /boiling, bleach and filters can’t make the water safe/],
  ['check-storm', /30 minutes after the storm/], ['check-leave', /Go now/], ['check-car', /never drive through water/], ['check-solar', /never touch bare contacts/]
];
must.forEach(([id, pattern]) => check(`${id} keeps ${pattern}`, pattern.test(textOf(en, id))));
check('no guide names an emergency number itself', !/\b(911|112|999)\b/.test(JSON.stringify(documents.map((d) => d.guides.map((g) => [g.title, g.summary, g.blocks])))));

/* Nothing that looks personal, nothing that points outside but the sources. The names of real people are not written down here:
   tools/public-release/verify-public.mjs looks for them with a private list. */
const all = JSON.stringify(documents);
const PERSONAL = [/@[a-z0-9-]+\.[a-z]/i, /[A-Z]:\\+[A-Z]/i, /\/home\/|\/Users\//, /\b(?:10|127|169\.254|192\.168)\.\d+\.\d+\b/, /\+?\b\d[- .(]*(?:\d[- .()]*){9,}\b/, /<script/i, /created by/i];
PERSONAL.forEach((p) => check(`guides hold nothing that matches ${p}`, !p.test(all)));
/* The check has to notice what it is looking for. All of this is made up. */
const PLANTED = ['write to canary@example.org', 'in C:\\Users\\canary', 'in /home/canary', 'at 192.168.77.5', 'call 1-202-555-0143', 'a <script>', 'Created by Canary'];
PLANTED.forEach((text) => check(`notices: ${text}`, PERSONAL.some((p) => p.test(JSON.stringify([text])))));
documents.forEach((d) => {
  const size = zlib.gzipSync(JSON.stringify(d), { level: 9 }).length;
  check(`${d.language} stays under 32 KB compressed`, size < 32 * 1024, `${size} bytes`);
});

/* The builder's own guards */
check('numbers are compared as sets', JSON.stringify(numbersOf('100 to 120, 2½ and 1.5')) === JSON.stringify(numbersOf('1.5, 2½ y de 120 a 100')));
refuses('a guide without a source', /has no source/, (g) => { guide(g, 'cpr-adult').sources = []; });
refuses('an unknown source', /unknown source/, (g) => { guide(g, 'cpr-adult').sources = ['nobody']; });
refuses('a missing translation', /needs one English and one Spanish/, (g) => { guide(g, 'cpr-adult').title = ['CPR']; });
refuses('an empty translation', /needs one English and one Spanish/, (g) => { guide(g, 'cpr-adult').title = ['CPR', ' ']; });
refuses('different numbers in the two languages', /different numbers/, (g) => { guide(g, 'cpr-adult').summary = ['Push 100 times', 'Presione 110 veces']; });
refuses('a direct emergency number', /emergency number directly/, (g) => { guide(g, 'cpr-adult').summary = ['Call 911', 'Llame al 911']; });
refuses('an emergency number at the end of the English text', /emergency number directly/, (g) => { guide(g, 'cpr-adult').summary = ['Call 911', 'Llame ya al 911']; });
refuses('a placeholder in one language only', /different placeholders/, (g) => { guide(g, 'cpr-adult').summary = ['Call {emergency}', 'Llame']; });
refuses('an unknown placeholder', /unknown placeholder/, (g) => { guide(g, 'cpr-adult').summary = ['Call {name}', 'Llame a {name}']; });
refuses('markup', /contains < or >/, (g) => { guide(g, 'cpr-adult').summary = ['<b>Now</b>', 'Ahora']; });
refuses('an unknown kind of block', /unknown kind/, (g) => { guide(g, 'cpr-adult').blocks.push(['video', 'a', 'b']); });
refuses('a table with a missing cell', /cells for/, (g) => { guide(g, 'cpr-adult').blocks.push(['table', ['A', 'A'], ['B', 'B'], [['1', '1']]]); });
refuses('two guides with the same id', /used twice/, (g) => { g.push(copy(guide(g, 'cpr-adult'))); });
refuses('an unknown related guide', /unknown related guide/, (g) => { guide(g, 'cpr-adult').related = ['nothing-here']; });
refuses('a source nobody uses', /is not used/, (g, s) => { s.orphan = copy(s['medline-cpr']); });
refuses('a guide in an unknown section', /section/, (g) => { guide(g, 'cpr-adult').section = 'fun'; });
refuses('a checklist step used twice', /used twice/, (g) => { const items = guide(g, 'check-power').blocks[1]; items.push([...items[1]]); });
refuses('a checklist step without an id', /needs one English and one Spanish/, (g) => { guide(g, 'check-power').blocks[1][1] = ['Stay', 'Quédese']; });
refuses('a step with a drawing that does not exist', /no drawing nothing-here/, (g) => { const steps = guide(g, 'cpr-adult').blocks.find((b) => b[0] === 'steps'); steps[1] = [steps[1][0], steps[1][1], 'nothing-here']; });

/* A phone that asks for less movement, and the page without a script, show each drawing's first frame. */
const { PICTURES, still } = require('../../../liferaft-shared/pictures/draw.js');
const used = build().pictures;
for (const [id, { body }] of Object.entries(PICTURES)) {
  check(`drawing ${id} is on a step`, Object.hasOwn(used, id));
  for (const [, element, attribute, first] of body.matchAll(/<(?:path|circle|g)\b([^<>]*)><animate attributeName="([a-z]+)" values="([^;"]+)/g)) {
    const drawn = new RegExp(`\\s${attribute}="([^"]*)"`).exec(element);
    check(`drawing ${id} rests on its first ${attribute}`, drawn ? drawn[1] === first : attribute === 'opacity' && first === '1', first.slice(0, 40));
  }
  for (const [, type, first] of body.matchAll(/<animateTransform attributeName="transform" type="([a-z]+)" values="([^;"]+)/g)) check(`drawing ${id} rests where it starts`, type === 'translate' && first === '0 0', first);
  check(`drawing ${id} is whole without its movement`, !/<animate/.test(still(body)) && !/script|href|style=|\son[a-z]+=/i.test(body));
}

console.log(`Guides: ${passed} passed, ${failures.length} failed`);
failures.forEach((failure) => console.log(`  - ${failure}`));
process.exit(failures.length ? 1 : 0);
