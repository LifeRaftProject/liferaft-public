import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { ES, WORDS } from '../web/texts.js'

const source = file => readFileSync(new URL('../web/' + file, import.meta.url), 'utf8')
const helpers = source('app.js').split('\n').filter(s => /^export const (t|word|num|size) = /.test(s)).join('\n')
const pages = source('pages.js').replace(/^import .*$/m, '')
const MiB = 2 ** 20, GiB = 2 ** 30

// Render the real library and open the real local planner. No write handler.
async function render(lang, rows, manage = false) {
  const elements = [], buttons = new Map(), notes = [], missing = new Set()
  const ui = (...parts) => parts
  const h = (tag, attrs, ...children) => {
    const el = { tag, attrs, children, value: tag === 'select' ? children.flat()[0].attrs.value : attrs.value ?? '' }
    elements.push(el)
    return el
  }
  const data = {
    files: rows.map(row => ({ path: 'fixture.txt', kind: 'document', public: true, ...row })),
    profiles: [{ name: 'Reviewed', version: 3, files: rows.map(r => r.id) }],
    withheld: 1, integrity: { at: 1, bad: 0, files: rows.length }
  }
  const ctx = {
    h, ES, WORDS, missing, me: { lang }, card: ui, line: ui, badge: ui, empty: ui,
    head: ui, table: ui, note: (...args) => notes.push(args), tell: ui,
    button: (label, cb) => { buttons.set(label, cb); return label },
    when: () => 'fixture', clock: () => 100, can: k => manage && k === 'content.manage',
    get: async path => { assert.equal(path, 'content'); return data }
  }
  const { show, t, word, size } = runInNewContext((helpers + '\n' + pages).replaceAll('export const ', 'const ') +
    '\n;({ show: PAGES.content.show, t, word, size })', ctx)
  const screen = await show()
  const [, , fields, result] = await buttons.get(t('Plan content'))()
  const controls = new Map(fields.children.map(label => {
    assert.equal(label.tag, 'label')
    const [name, control] = label.children
    assert.ok(name && ['select', 'input'].includes(control.tag))
    return [name, control]
  }))
  assert.equal(result.attrs.role, 'status')
  function budget(value, unit = 'MiB', collection = '') {
    controls.get(t('Storage budget (whole units)')).value = value
    controls.get(t('Unit')).value = unit
    controls.get(t('Collection')).value = collection
    fields.attrs.oninput()
    return result.textContent
  }
  return { t, word, size, screen, elements, buttons, notes, controls, budget, missing }
}

for (const lang of ['en', 'es']) {
  test('library labels, role controls and visible warning, ' + lang, async () => {
    const rows = [{ id: 'one', bytes: 1500000 }, { id: 'two', bytes: 500000, public: false }]
    const { t, word, size, screen, elements, buttons, notes, controls, budget, missing } = await render(lang, rows)
    assert.equal(size(1500000), lang === 'es' ? '1,5 MB' : '1.5 MB')
    assert.ok(JSON.stringify(screen).includes(t('{n} files, {size}, version {v}', { n: 2, size: size(2000000), v: 3 })))
    assert.deepEqual(notes.map(n => n[1]), ['warn', 'warn'])
    assert.equal(notes[0][0], word('why.unverified_copies'))
    assert.equal(buttons.has(t('Check every file')), false)
    assert.equal(buttons.has(t('New collection')), false)
    for (const name of ['Find a file', 'Kind']) assert.ok(elements.some(el => el.attrs['aria-label'] === t(name)))
    for (const key of ['Product', 'Collection', 'Kind', 'Storage budget (whole units)', 'Unit']) assert.ok(controls.has(t(key)))
    assert.ok(budget('2', 'MiB', '0').includes(t('Collection incomplete or includes private files. Check it before planning.')))
    assert.deepEqual([...missing], [])
    const admin = await render(lang, rows, true)
    assert.ok(admin.buttons.has(t('Check every file')))
    assert.ok(admin.buttons.has(t('New collection')))
    assert.deepEqual([...admin.missing], [])
  })
  test('exact binary budgets and single-byte shortfall, ' + lang, async () => {
    for (const [unit, bytes] of [['MiB', MiB], ['GiB', GiB]]) {
      const { t, budget, missing } = await render(lang, [{ id: 'one', bytes }, { id: 'missing', bytes: 2, missing: 1 }])
      assert.ok(budget('1', unit).includes(t('Remaining budget: {size}.', { size: '0 B' })))
      assert.ok(budget('1', unit, '0').includes(t('Collection incomplete or includes private files. Check it before planning.')))
      for (const invalid of ['', '0.5', '-1', '9007199254740992']) {
        assert.ok(budget(invalid, unit).includes(t('Enter a nonnegative whole number within the supported range.')))
      }
      assert.deepEqual([...missing], [])
      const over = await render(lang, [{ id: 'one', bytes: bytes + 1 }])
      assert.ok(over.budget('1', unit).includes(t('Shortfall: {size}.', { size: '1 B' })))
    }
    const unknown = await render(lang, [{ id: 'one', bytes: null }])
    assert.ok(unknown.budget('1').includes(unknown.t('Cannot compare sizes.')))
  })
}
