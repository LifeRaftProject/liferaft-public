import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { ES, WORDS } from '../web/texts.js'

// Use the real page functions with fictional dependencies. Dialogs always cancel.
const source = readFileSync(new URL('../web/pages.js', import.meta.url), 'utf8')
function view(lang, seen = true, admin = true, contact = 'online') {
  const t = (key, args = {}) => (lang ? ES[key] ?? key : key).replace(/\{(\w+)\}/g, (_, k) => args[k])
  const calls = [], buttons = new Map()
  const ui = (...parts) => parts
  const devices = seen ? [{ id: 'fixture', product: 'Pi', name: 'Fixture', seen: 1, readiness: 'unknown', contact }] : []
  const context = {
    t, word: key => WORDS[key]?.[lang] ?? key, can: k => admin && k === 'devices.manage',
    h: (tag, attrs, ...children) => ({ tag, children, replaceChildren() {} }),
    head: ui, note: ui, empty: ui, card: ui, table: ui, badge: ui, line: ui, ago: () => '5 min',
    button: (label, click) => buttons.set(label, click),
    ask: async options => { calls.push(options); return null },
    tell: async (...parts) => { calls.push({ info: parts }) },
    get: async key => {
      if (key === 'devices') return { items: devices, pending: [] }
      if (key === 'groups') return { items: [] }
      if (key === 'actions') return { types: { refresh_status: { hours: 24 } } }
      assert.fail('unexpected read')
    },
    post: async path => {
      assert.equal(path, 'actions/preview')
      return { targets: [{ name: 'Fixture', contact, expected: 1, possible: contact !== 'unsupported', why: 'not_supported' }] }
    }
  }
  const page = runInNewContext(source.replace(/^import .*$/m, '').replaceAll('export const ', 'const ') +
    '\n;({ show: PAGES.devices.show, request })', context)
  return { ...page, calls, buttons, t }
}
for (const lang of [0, 1]) {
  test('pairing limitations remain visible after a prior check-in, locale ' + lang, async () => {
    for (const seen of [true, false]) {
      const v = view(lang, seen)
      await v.show()
      await v.buttons.get(v.t('Add a device'))()
      const dialog = v.calls[0]
      const intro = JSON.stringify(dialog.intro)
      assert.equal(dialog.ok, v.t('Make the code'))
      assert.deepEqual(Array.from(dialog.fields[0].options, row => row[0]), ['Pi', 'Mini'])
      assert.match(intro, lang ? /Mini no puede/ : /Mini firmware cannot/)
      assert.match(intro, lang ? /Pi por cable/ : /wired Pi/)
      assert.match(intro, lang ? /hardware físico/ : /hardware/)
      assert.match(intro, lang ? /su propia clave/ : /its own key/)
      assert.match(intro, lang ? /actualizar el estado/ : /status refresh/)
      assert.match(intro, lang ? /reiniciar/ : /restart/)
      assert.match(intro, lang ? /diez minutos/ : /ten minutes/)
      assert.match(intro, lang ? /en los dos/ : /on both/)
    }
  })
  test('no product picker without device management, locale ' + lang, async () => {
    const v = view(lang, true, false)
    await v.show()
    assert.equal(v.buttons.size, 0)
  })
  for (const contact of ['online', 'sleeping', 'late', 'missed', 'unsupported']) {
    test('request preview ' + contact + ', locale ' + lang, async () => {
      const v = view(lang, true, true, contact)
      await v.request(['fixture'], 'refresh_status', {})
      const [dialog] = v.calls
      if (contact === 'unsupported') {
        assert.ok(JSON.stringify(dialog.info).includes(WORDS['why.not_supported'][lang]))
        assert.equal(dialog.ok, undefined)
      } else {
        const rendered = JSON.stringify(dialog.intro)
        assert.match(rendered, contact === 'online' ? /5 min/ : /24/)
        assert.match(rendered, lang ? /venza|vence/ : /expires/)
        assert.ok(rendered.includes(v.t('It only counts as done when the device says so.')))
        assert.equal(dialog.ok, v.t('Ask {n} devices', { n: 1 }))
        assert.doesNotMatch(rendered, /not awake|no está despierto|It gets this|Lo recibe/)
      }
    })
  }
}
