// Checks the offline quick start and the printable reference against this source.
// Needs only Node.js, works offline, changes nothing. Run from anywhere:
//   node liferaft-docs/offline-quick-start/check.mjs
import {existsSync, readFileSync, realpathSync} from 'node:fs'
import {dirname, join, normalize, relative} from 'node:path'
import {fileURLToPath} from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = realpathSync(join(here, '..', '..'))
const read = path => readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
const problems = []
const fail = (where, what) => problems.push(`${where}: ${what}`)
let passed = 0
const ok = () => { passed++ }

const decode = text => text
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
const flat = text => text.replace(/\s+/g, ' ').trim()
const markdownText = text => flat(text.replace(/`/g, '').replace(/\*\*/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'))
const htmlText = text => flat(decode(text.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ')))

const facts = JSON.parse(read(join(here, 'facts.json')))
const markdown = read(join(here, 'README.md'))
const html = read(join(here, 'reference.html'))
const texts = {'README.md': markdownText(markdown), 'reference.html': htmlText(html)}
if (!/^[0-9a-f]{40}$/.test(facts.reviewedPublicSource) || !markdown.includes(facts.reviewedPublicSource) || !html.includes(facts.reviewedPublicSource.slice(0,8))) fail('facts.json', 'reviewed public snapshot missing')
else ok()

// 1. Every fact still stands in its source, and both pages still show it.
const sourceFiles = new Set(["liferaft-mini/VERSION","liferaft-docs/DEVICE_COMPATIBILITY.md","liferaft-mini/profiles/network.json","liferaft-docs/RECOVERY.md","liferaft-mini/VERSIONS.md","liferaft-mini/frontend/src/locales/setup.en.json","liferaft-installer/VERSION","liferaft-installer/README.md","liferaft-installer/READ ME FIRST.txt","liferaft-pi/Cargo.toml","INSTALL.md","liferaft-pi/README.md","liferaft-command/package.json","liferaft-command/README.md","liferaft-command/docs/UNRAID.md","BUILDING.md","liferaft-docs/RELEASE_KEYS_PROCEDURE.md","liferaft-command/server.mjs"])
const ids = new Set()
for (const fact of facts.facts) {
  const where = `fact ${fact.id}`
  if (ids.has(fact.id)) fail(where, 'id used twice')
  ids.add(fact.id)
  const source = normalize(join(root, fact.source))
  if (relative(root, source).startsWith('..') || !sourceFiles.has(fact.source)) { fail(where, 'source is outside the reviewed file list'); continue }
  if (!existsSync(source)) { fail(where, `source ${fact.source} is missing`); continue }
  if (relative(root, realpathSync(source)).startsWith('..')) { fail(where, 'source link leaves the source tree'); continue }
  const said = read(source)
  if (fact.whole ? said.trim() !== fact.evidence : !said.includes(fact.evidence)) fail(where, `${fact.source} no longer says ${JSON.stringify(fact.evidence)}${fact.whole ? ' as its whole text' : ''}`)
  else ok()
  for (const name of facts.documents) {
    if (!texts[name].toLowerCase().includes(flat(fact.shown).toLowerCase())) fail(where, `${name} does not show ${JSON.stringify(fact.shown)}`)
    else ok()
  }
}

// 2. Markdown links are local files or exactly reviewed public release records.
// This checks citations only, not release availability, authenticity or current status.
const expectedTags = ['mini-0.1.3','desktop-v0.1.0-alpha.1','command-container-v0.2.0-alpha.1-2','android-v0.3.0-alpha.5','p0-preview.39']
const releaseURLs = new Set(expectedTags.map(tag => 'https://github.com/LifeRaftProject/liferaft-public/releases/tag/' + tag))
if (JSON.stringify(facts.releases.map(r => r.tag)) !== JSON.stringify(expectedTags)) fail('facts.json', 'release review list changed')
else ok()
for (const entry of facts.releases) {
  const expected = 'https://github.com/LifeRaftProject/liferaft-public/releases/tag/' + entry.tag
  if (!releaseURLs.has(entry.url) || entry.url !== expected || entry.reviewedOn !== '2026-12-28' ||
      !markdown.includes('](' + expected + ')') || !texts['reference.html'].includes(entry.tag))
    fail('facts.json', 'release evidence missing or changed: ' + entry.tag)
  else ok()
}

for (const [, target] of markdown.matchAll(/\]\(([^)\s]+)\)/g)) {
  if (/^[a-z]+:/i.test(target)) {
    if (!releaseURLs.has(target)) fail('README.md', `unexpected external link ${target}`)
    else ok()
    continue
  }
  if (target.startsWith('#')) { fail('README.md', `unexpected anchor ${target}`); continue }
  const path = join(here, decodeURIComponent(target.split('#')[0]))
  if (!existsSync(path)) fail('README.md', `link ${target} points at nothing`)
  else ok()
}

// 3. Every path named in a source note on the printed sheet exists.
for (const [, block] of html.matchAll(/<p class="source">([\s\S]*?)<\/p>/g)) {
  for (const [, code] of block.matchAll(/<code>([^<]+)<\/code>/g)) {
    const path = decode(code)
    if (path === 'VERSION') continue
    if (!existsSync(join(root, path))) fail('reference.html', `source ${path} is missing`)
    else ok()
  }
}

// 4. The printed sheet stands alone: no scripts, nothing loaded from elsewhere, working anchors.
const forbidden = [
  [/<script\b/i, 'has a script'],
  [/\son[a-z]+\s*=/i, 'has an inline event handler'],
  [/<(link|iframe|img|object|embed|video|audio|source)\b/i, 'loads an outside file'],
  [/@import|url\(/i, 'loads a style from elsewhere'],
  [/\s(?:src|href|srcset|action|formaction)\s*=\s*(?!["']#)/i, 'links somewhere other than itself']
]
for (const [pattern, what] of forbidden) {
  if (pattern.test(html)) fail('reference.html', what)
  else ok()
}
const anchors = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]))
for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) {
  if (!anchors.has(id)) fail('reference.html', `anchor #${id} points at nothing`)
  else ok()
}

// 5. Readable without a mouse or a screen: language, one main heading, no skipped levels, labelled tables.
if (!/<html lang="[a-z]{2}">/.test(html)) fail('reference.html', 'no language on <html>')
else ok()
if (!/<title>[^<]+<\/title>/.test(html)) fail('reference.html', 'no title')
else ok()
const levels = [...html.matchAll(/<h([1-6])\b/g)].map(match => Number(match[1]))
if (levels.filter(level => level === 1).length !== 1) fail('reference.html', 'needs exactly one <h1>')
else ok()
levels.forEach((level, index) => {
  if (index && level > levels[index - 1] + 1) fail('reference.html', `heading level jumps to h${level}`)
})
for (const [cell] of html.matchAll(/<th\b[^>]*>/g)) {
  if (!/scope="(col|row)"/.test(cell)) fail('reference.html', `header cell without scope: ${cell}`)
  else ok()
}
for (const [, label] of html.matchAll(/<span class="status[^"]*">([^<]+)<\/span>/g)) {
  if (!['Real device', 'Emulator', 'Not tried'].includes(label)) fail('reference.html', `unknown status label ${label}`)
  else ok()
}

// 6. Plain files: one Markdown title, no tabs, no trailing spaces, a final newline.
if ((markdown.match(/^# /gm) || []).length !== 1) fail('README.md', 'needs exactly one top heading')
else ok()
for (const [name, text] of [['README.md', markdown], ['reference.html', html], ['facts.json', read(join(here, 'facts.json'))]]) {
  text.split('\n').forEach((line, index) => {
    if (/\t/.test(line)) fail(name, `tab on line ${index + 1}`)
    if (/ +$/.test(line)) fail(name, `trailing space on line ${index + 1}`)
  })
  if (!text.endsWith('\n')) fail(name, 'no newline at the end')
  else ok()
}

// 7. Narrow hygiene canaries: email, attribution lines and unexpected numeric addresses. Manual review is still required.
const allowedAddresses = new Set(['192.168.219.1', '192.168.50.1', '192.168.51.1', '127.0.0.1'])
for (const [name, text] of [['README.md', markdown], ['reference.html', html]]) {
  if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(text)) fail(name, 'holds a mail address')
  else ok()
  if (/created by|written by|generated by|co-authored/i.test(text)) fail(name, 'holds an attribution line')
  else ok()
  for (const [address] of text.matchAll(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g)) {
    if (!allowedAddresses.has(address)) fail(name, `holds the address ${address}`)
    else ok()
  }
}

const recovery = read(join(root, 'liferaft-docs/RECOVERY.md'))
if (!recovery.includes('[Offline quick start and printable recovery reference](offline-quick-start/README.md)')) fail('RECOVERY.md', 'quick start link missing')
else ok()

if (problems.length) {
  console.error(`Offline quick start: ${problems.length} problem(s), ${passed} checks passed`)
  for (const problem of problems) console.error(`- ${problem}`)
  process.exitCode = 1
} else {
  console.log(`Offline quick start: ${passed} checks passed, ${facts.facts.length} facts traced to their sources`)
}
