// Private, offline characterization. Exercise only the v1 shape and read-only preview.
// No sessions, device handlers, signing, queue or database.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { ES, WORDS } from '../web/texts.js'
import * as validators from '../src/check.mjs'

const source = readFileSync(new URL('../src/fleet.mjs', import.meta.url), 'utf8')
const { fleet, CHECKIN, ACTIONS } = runInNewContext(
  source.replace(/^import .*$/gm, '').replace(/^export /gm, '') + '\n;({ fleet, CHECKIN, ACTIONS })',
  { ...validators })
const now = 1800000000000
const id = '11111111-1111-4111-8111-111111111111'
const params = { profile_id: '22222222-2222-4222-8222-222222222222' }
function report(supports, acks = []) {
  return { schema: 'liferaft.checkin/1', counter: 1, clock: { unix: null, quality: 'unverified' },
    next_seconds: 300, sleeping: false, acks,
    status: { firmware: 'fixture', board: 'raspberry-pi-4', content_version: null, supports,
      languages: ['en', 'es'], battery: { percent: null, state: 'unknown' }, undervoltage: null,
      storage: null, selftest: null, backup: null, restore_tested: null, radio: null,
      guest_wifi: null, returned_update: null } }
}
const pages = readFileSync(new URL('../web/pages.js', import.meta.url), 'utf8')
const type = 'sync_content'
function preview(age, advertised, sleeping = false) {
  const body = report(advertised ? ['refresh_status', type] : ['refresh_status'])
  body.sleeping = sleeping
  validators.fields(body, CHECKIN)
  const seen = now - age
  const device = { id, name: 'Fixture', seen, next_at: seen + body.next_seconds * 1000,
    sleeping, status: JSON.stringify(body.status) }
  const store = { get(sql, target, action) {
    assert.equal(target, id)
    if (sql === 'SELECT * FROM devices WHERE id=?') return device
    assert.match(sql, /^SELECT 1 FROM actions WHERE device_id=/)
    assert.equal(action, type)
    return undefined
  } }
  return fleet(store, () => now, {}).preview({ all: true }, [id], type, params)[0]
}

test('five-minute report interval with exact contact boundaries', () => {
  for (const [age, sleeping, contact] of [
    [300000, false, 'online'], [300001, false, 'late'], [750000, false, 'late'],
    [750001, false, 'missed'], [600000, true, 'sleeping'], [600001, true, 'missed'],
    [86400000, false, 'missed']
  ]) {
    for (const advertised of [true, false]) {
      const row = preview(age, advertised, sleeping)
      assert.equal(row.contact, contact)
      assert.equal(row.possible, advertised)
      assert.equal(row.why, advertised ? null : 'not_supported')
      assert.equal(row.expected, advertised ? now : null)
      assert.equal('seen' in row, false)
    }
  }
})

async function dialog(row, lang) {
  let result
  const word = k => WORDS[k][lang]
  const t = (key, args = {}) => (lang ? ES[key] ?? key : key).replace(/\{(\w+)\}/g, (_, k) => args[k])
  const view = runInNewContext(pages.replace(/^import .*$/m, '').replace(/^export const /gm, 'const ') +
    '\n;request', {
    t, word, ago: () => 'now', h: (tag, attrs, ...parts) => parts, line: (...parts) => parts,
    badge: (code, text) => text ?? word(code),
    get: async key => {
      if (key === 'actions') return { types: { [type]: ACTIONS[type] } }
      assert.equal(key, 'content')
      return { profiles: [] }
    },
    post: async path => {
      assert.equal(path, 'actions/preview')
      return { targets: [row].flat() }
    },
    ask: async opts => { result = { confirm: true, ok: opts.ok, text: JSON.stringify(opts.intro) }; return null },
    tell: async (_, list) => { result = { confirm: false, text: JSON.stringify(list) } }
  })
  await view([row].flat().map(x => x.device_id), type, params)
  return result
}

for (const lang of [0, 1]) {
  test('advertised sync retains contact badge and preview only, locale ' + lang, async () => {
    for (const age of [0, 300001, 750001]) {
      const row = preview(age, true)
      const result = await dialog(row, lang)
      assert.equal(result.confirm, true)
      assert.ok(result.text.includes(WORDS[row.contact][lang]))
    }
  })
  test('unsupported sync cannot be confirmed even after missed contact, locale ' + lang, async () => {
    for (const age of [0, 300001, 750001]) {
      const result = await dialog(preview(age, false), lang)
      assert.equal(result.confirm, false)
      assert.ok(result.text.includes(lang ? ES['Not possible'] : 'Not possible'))
    }
  })
  test('missed and current negative capability reports are distinguishable, locale ' + lang, async () => {
    const fresh = await dialog(preview(0, false), lang)
    const missed = await dialog(preview(750001, false), lang)
    assert.notEqual(missed.text, fresh.text)
    assert.ok(fresh.text.includes(WORDS.online[lang]))
    const late = await dialog(preview(300001, false), lang)
    assert.ok(late.text.includes(WORDS.late[lang]))
    assert.ok(missed.text.includes(WORDS.missed[lang]))
    assert.match(missed.text, lang ? /últim[ao]/i : /last (report|check-in)/i)
  })
  test('mixed selection counts only the eligible request, locale ' + lang, async () => {
    const blocked = { ...preview(750001, false), device_id: '33333333-3333-4333-8333-333333333333', name: 'Second' }
    const result = await dialog([preview(0, true), blocked], lang)
    assert.equal(result.confirm, true)
    const key = 'Ask {n} devices'
    assert.equal(result.ok, (lang ? ES[key] : key).replace('{n}', '1'))
    assert.ok(result.text.includes(lang ? ES['Not possible'] : 'Not possible'))
    assert.ok(result.text.includes(WORDS.missed[lang]))
  })
}
