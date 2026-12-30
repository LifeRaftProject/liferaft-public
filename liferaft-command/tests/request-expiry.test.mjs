// Exercise the expiry sweep and device request history with fictional rows.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { ES, WORDS } from '../web/texts.js'
import * as checks from '../src/check.mjs'

const load = file => readFileSync(new URL(file, import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '').replace(/^export /gm, '')
const fleet = runInNewContext(load('../src/fleet.mjs') + '\n;fleet', { ...checks })
const pages = load('../web/pages.js')
const deadline = 1800000000000

function expire(state) {
  const a = { id: 'fixture', type: 'sync_content', params: '{}', created_by: 'Fixture',
    created: deadline - 10000, expires: deadline, state, ended: null,
    detail: state === 'accepted' ? 'acknowledged' : '',
    attempts: state === 'queued' ? 0 : 1, sent_at: state === 'queued' ? null : deadline - 5000 }
  let clock = deadline - 1
  const events = []
  const api = fleet({
    all(sql, at) {
      if (sql === 'SELECT * FROM devices') return []
      assert.match(sql, /state IN \('queued','sent','accepted'\) AND expires<=\?/)
      assert.equal(at, clock)
      return ['queued', 'sent', 'accepted'].includes(a.state) && a.expires <= at ? [a] : []
    },
    run(sql, state, ended, detail, id) {
      assert.equal(sql, 'UPDATE actions SET state=?, ended=?, detail=? WHERE id=?')
      assert.equal(id, a.id)
      Object.assign(a, { state, ended, detail })
    },
    audit: (...event) => events.push(event)
  }, () => clock, {})
  api.sweep()
  assert.equal(a.state, state)
  clock++
  api.sweep()
  api.sweep()
  assert.equal(events.length, 1)
  assert.equal(a.state, 'expired')
  assert.equal(a.ended, deadline)
  return api.actionShown(a)
}

async function requests(actions, lang) {
  const t = key => lang ? ES[key] ?? key : key
  const word = key => WORDS[key][lang]
  let rows
  const show = runInNewContext(pages + '\n;PAGES.device.show', {
    get: async key => {
      if (key === 'groups') return { items: [] }
      assert.equal(key, 'device?id=fixture')
      return { device: { name: 'Fixture', product: 'Pi', contact: 'never', checks: [] }, actions, samples: [] }
    },
    card: (title, content) => { if (title === t('Requests')) rows = content },
    t, word, badge: word, can: () => false,
    when: at => at ? new Intl.DateTimeFormat(lang ? 'es' : 'en', { dateStyle: 'medium', timeStyle: 'short' }).format(at) : t('never'),
    h: (tag, attrs, ...children) => children, head: () => {}, button: () => {}, facts: () => {},
    line: (...parts) => parts.flat(9).filter(Boolean).join(' ')
  })
  await show('fixture')
  return Array.from(rows)
}

for (const lang of [0, 1]) {
  test('expiry distinguishes an unoffered request from an unknown outcome, locale ' + lang, async () => {
    const rows = ['queued', 'sent', 'accepted'].map(expire)
    assert.deepEqual(rows.map(a => a.detail), ['never_sent', 'no_answer', 'no_answer'])
    assert.deepEqual(rows[1], rows[2])
    const rendered = await requests(rows, lang)
    assert.match(rendered[0], lang ? /antes de que Command la ofreciera/ : /before Command offered/)
    assert.match(rendered[1], lang ? /informe final/ : /final report/)
    assert.match(rendered[1], lang ? /Revisa el dispositivo/ : /Check the device/)
    assert.equal(rendered[1], rendered[2])
    assert.ok(rendered.every(text => text.includes(WORDS.expired[lang])))
  })
  test('incomplete or conflicting expiry history preserves uncertainty, locale ' + lang, async () => {
    const offered = expire('sent')
    const rendered = await requests([
      { ...offered, detail: 'never_sent' }, { ...offered, sent_at: null },
      { ...offered, sent_at: offered.created - 1 }, { ...offered, sent_at: offered.expires },
      { ...offered, attempts: 0 }, { ...offered, detail: '' }, { ...offered, detail: 'other' }
    ], lang)
    for (const text of rendered) assert.match(text, lang ? /desconoce el resultado/ : /Outcome unknown/)
  })
  test('null creation and numeric string bounds cannot establish an offer, locale ' + lang, async () => {
    const a = expire('sent')
    const rows = await requests([{ ...a, created: null }, { ...a, created: String(a.created) },
      { ...a, expires: String(a.expires) }], lang)
    for (const text of rows) assert.match(text, lang ? /desconoce el resultado/ : /Outcome unknown/)
  })
  for (const field of ['created', 'expires', 'sent_at']) {
    test('expiry rejects malformed ' + field + ', locale ' + lang, async () => {
      const a = expire('accepted')
      const cases = [null, String(a[field]), NaN, undefined, false, a[field] + 0.5, Number.MAX_SAFE_INTEGER + 1]
      const rows = await requests(cases.map(value => ({ ...a, [field]: value })), lang)
      for (const text of rows) assert.match(text, lang ? /desconoce el resultado/ : /Outcome unknown/)
    })
  }
  test('unformattable dates and reversed expiry bounds preserve uncertainty, locale ' + lang, async () => {
    const a = expire('queued')
    const rows = await requests([{ ...a, created: 'invalid' }, { ...a, created: Number.MAX_SAFE_INTEGER },
      { ...a, created: null }, { ...a, expires: a.created }, { ...a, expires: a.created - 1 }], lang)
    for (const text of rows) assert.match(text, lang ? /desconoce el resultado/ : /Outcome unknown/)
  })
  test('an offer at creation or just before expiry is valid, locale ' + lang, async () => {
    const a = expire('sent')
    const rows = await requests([{ ...a, sent_at: a.created }, { ...a, sent_at: a.expires - 1 }], lang)
    for (const text of rows) assert.match(text, lang ? /informe final/ : /final report/)
  })
  test('other outcomes keep existing labels, including retry exhaustion, locale ' + lang, async () => {
    const cases = [['failed', 'no_answer'], ['cancelled', 'device_revoked'], ['cancelled', 'by_person'],
      ['done', ''], ['refused', ''], ['accepted', '']]
    const rendered = await requests(cases.map(([state, detail]) => ({ ...expire('sent'), state, detail })), lang)
    cases.forEach(([state, detail], i) => {
      assert.ok(rendered[i].includes(WORDS[state][lang]))
      if (detail) assert.ok(rendered[i].includes(WORDS['why.' + detail][lang]))
      assert.doesNotMatch(rendered[i], /before expiry|vencimiento|Outcome unknown|desconoce el resultado/i)
    })
  })
}
