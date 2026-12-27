// What every screen uses: asking the server, dialogs, language, and moving between screens. Created by Robel.
import { ES, WORDS } from './texts.js'
import { PAGES, GROUPS } from './pages.js'

const store = { get: k => { try { return localStorage.getItem('lr.' + k) } catch { return null } }, set: (k, v) => { try { localStorage.setItem('lr.' + k, v) } catch { /* private window */ } } }
export const me = { lang: store.get('lang') ?? ((navigator.language || 'en').startsWith('es') ? 'es' : 'en') }
let session = null, turn = 0, timer = null, skew = 0            // how far this browser's clock is from the server's
export const missing = new Set()

// Text. English is the key, so that a missing translation is still readable.
export const t = (text, v = {}) => { let s = text; if (me.lang === 'es') { if (ES[text] === undefined) missing.add(text); else s = ES[text] } return s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '') }
export const word = code => { const w = WORDS[code]; if (!w) { missing.add(code); return String(code).replaceAll('_', ' ') } return w[me.lang === 'es' ? 1 : 0] }
export const clock = () => Date.now() + skew
export const when = at => at ? new Intl.DateTimeFormat(me.lang, { dateStyle: 'medium', timeStyle: 'short' }).format(at) : t('never')
export const day = at => at ? new Intl.DateTimeFormat(me.lang, { dateStyle: 'medium', timeZone: 'UTC' }).format(at) : ''
export const ago = at => { if (!at) return t('never'); const s = Math.round((at - clock()) / 1000), f = new Intl.RelativeTimeFormat(me.lang, { numeric: 'auto' }), a = Math.abs(s); return a < 60 ? f.format(s, 'second') : a < 3600 ? f.format(Math.round(s / 60), 'minute') : a < 86400 ? f.format(Math.round(s / 3600), 'hour') : f.format(Math.round(s / 86400), 'day') }
export const size = n => { let i = 0; while (n >= 1000 && i < 4) { n /= 1000; i++ } return `${new Intl.NumberFormat(me.lang, { maximumFractionDigits: i ? 1 : 0 }).format(n)} ${['B', 'KB', 'MB', 'GB', 'TB'][i]}` }
export const num = n => new Intl.NumberFormat(me.lang, { maximumFractionDigits: 2 }).format(n)
export const can = p => session?.permissions?.includes(p) ?? false
export const who = () => session

// Page parts
export function h(tag, attrs, ...kids) {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v)
    else if (['value', 'checked', 'disabled', 'selected', 'hidden'].includes(k)) e[k] = v
    else e.setAttribute(k, v === true ? '' : v)
  }
  e.append(...kids.flat(9).filter(k => k !== null && k !== undefined && k !== false && k !== '').map(k => k instanceof Node ? k : String(k)))
  return e
}
const NS = 'http://www.w3.org/2000/svg'
export const svg = (tag, attrs, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.append(...kids.flat()); return e }
const ICONS = {
  dashboard: '<rect x="3" y="3" width="8" height="8" rx="1.8"/><rect x="13" y="3" width="8" height="5" rx="1.8"/><rect x="13" y="10" width="8" height="11" rx="1.8"/><rect x="3" y="13" width="8" height="8" rx="1.8"/>',
  shield: '<path d="M12 2.5 4.5 5.8v5.7c0 5 3.2 8.9 7.5 10.3 4.3-1.4 7.5-5.3 7.5-10.3V5.8L12 2.5Z"/><path d="m9 12 2 2 4-4"/>',
  alert: '<path d="M10.3 3.6 1.8 18.4A2 2 0 0 0 3.5 21h17a2 2 0 0 0 1.7-2.6L13.7 3.6a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4.5"/><circle cx="12" cy="17" r=".7" fill="currentColor"/>',
  devices: '<rect x="3" y="4" width="18" height="6.5" rx="1.8"/><rect x="3" y="13.5" width="18" height="6.5" rx="1.8"/><circle cx="7" cy="7.2" r=".9" fill="currentColor"/><circle cx="7" cy="16.8" r=".9" fill="currentColor"/>',
  folder: '<path d="M3 6.5A2 2 0 0 1 5 4.5h4.2l2 2.2H19a2 2 0 0 1 2 2v9.8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6.5Z"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/><path d="M12 8H7.8a2.3 2.3 0 1 1 0-4.5C10.5 3.5 12 8 12 8Zm0 0h4.2a2.3 2.3 0 1 0 0-4.5C13.5 3.5 12 8 12 8Z"/>',
  update: '<path d="M12 3v11"/><path d="m7.5 9.5 4.5 4.5 4.5-4.5"/><path d="M4 17.5v1.5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1.5"/>',
  book: '<path d="M2.5 5A2.5 2.5 0 0 1 5 2.5h7v18H5A2.5 2.5 0 0 0 2.5 21V5Z"/><path d="M21.5 5A2.5 2.5 0 0 0 19 2.5h-7v18h7a2.5 2.5 0 0 1 2.5.5V5Z"/>',
  sync: '<path d="M20 11A8 8 0 0 0 6.3 5.3L4 7.5"/><path d="M4 3.5v4h4"/><path d="M4 13a8 8 0 0 0 13.7 5.7L20 16.5"/><path d="M20 20.5v-4h-4"/>',
  box: '<path d="M4 8l8-4 8 4v8l-8 4-8-4V8z"/><path d="m4 8 8 4 8-4M12 12v8"/>',
  map: '<polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/>',
  incident: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4"/>',
  radio: '<rect x="5" y="8" width="14" height="13.5" rx="2"/><line x1="16.5" y1="2" x2="16.5" y2="8"/><rect x="8" y="11" width="8" height="4" rx="1"/><line x1="8.5" y1="18" x2="10.5" y2="18"/><line x1="13.5" y1="18" x2="15.5" y2="18"/>',
  power: '<path d="M13 2 4.5 13.5h6.3L9.5 22 19.5 10.5h-6.3L13 2Z"/>',
  check: '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="m8 12.2 2.6 2.6L16.2 9"/>',
  plug: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-6 6v4"/><line x1="9" y1="21" x2="15" y2="21"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><circle cx="16.5" cy="9" r="2.5"/><path d="M3 19.5v-1.6A4.6 4.6 0 0 1 7.6 13.3h2.8A4.6 4.6 0 0 1 15 17.9v1.6"/><path d="M15.5 13.6a4.2 4.2 0 0 1 5.5 4v1.9"/>',
  lock: '<rect x="4" y="10.5" width="16" height="10.5" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/><circle cx="12" cy="15.8" r="1.2" fill="currentColor"/>',
  backup: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6"/><path d="M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
  pulse: '<polyline points="2.5 12 6.5 12 9.2 5.5 14.2 18.5 17.2 12 21.5 12"/>',
  list: '<line x1="8" y1="6" x2="20" y2="6"/><line x1="8" y1="12" x2="20" y2="12"/><line x1="8" y1="18" x2="20" y2="18"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
  settings: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/>',
  info: '<circle cx="12" cy="12" r="9.2"/><line x1="12" y1="11" x2="12" y2="16.5"/><circle cx="12" cy="7.6" r=".8" fill="currentColor"/>',
  search: '<circle cx="11" cy="11" r="7.2"/><line x1="16.5" y1="16.5" x2="21.2" y2="21.2"/>',
  menu: '<line x1="3.5" y1="6.5" x2="20.5" y2="6.5"/><line x1="3.5" y1="12" x2="20.5" y2="12"/><line x1="3.5" y1="17.5" x2="20.5" y2="17.5"/>',
  collapse: '<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="9" y1="4" x2="9" y2="20"/>'
}
export function icon(name) { const e = svg('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }); e.innerHTML = ICONS[name] ?? ICONS.info; return e }
const TONE = { good: 'ok', attention: 'warn', bad: 'crit', unknown: 'sleep', online: 'ok', sleeping: 'sleep', late: 'warn', missed: 'crit', never: 'sleep', revoked: 'crit', queued: 'info', sent: 'info', accepted: 'info', running: 'info', done: 'ok', failed: 'crit', refused: 'crit', cancelled: 'sleep', expired: 'warn', interrupted: 'warn' }
export const badge = (code, text) => h('span', { class: `badge badge-${TONE[code] ?? 'info'}` }, text ?? word(code))
export const button = (text, run, o = {}) => h('button', { type: 'button', class: `btn ${o.danger ? 'btn-danger' : o.main ? '' : 'btn-secondary'} ${o.small === false ? '' : 'btn-sm'}`, disabled: o.disabled, title: o.why, onclick: guard(run) }, o.icon && icon(o.icon), text)
export const card = (title, ...kids) => h('section', { class: 'card' }, title && h('div', { class: 'card-head' }, h('h2', {}, title)), kids)
export const head = (title, about, ...actions) => h('div', { class: 'page-header' }, h('div', {}, h('h1', { tabindex: '-1' }, title), about && h('p', {}, about)), h('div', { class: 'btn-row' }, actions))
export const note = (text, kind = '') => h('div', { class: `callout ${kind && `callout-${kind}`}` }, text)
export const empty = text => h('p', { class: 'muted' }, text)
export const line = (left, ...right) => h('div', { class: 'row-line' }, h('div', {}, left), h('div', { class: 'btn-row' }, right))
export const table = (heads, rows) => h('div', { class: 'table-wrap', tabindex: 0, role: 'region', 'aria-label': heads.filter(Boolean)[0] }, h('table', { class: 'data-table' }, h('thead', {}, h('tr', {}, heads.map(x => h('th', { scope: 'col' }, x)))), h('tbody', {}, rows.map(r => h('tr', {}, r.map(c => h('td', {}, c)))))))
export const facts = pairs => h('dl', { class: 'kv-grid' }, pairs.filter(Boolean).map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]))
export function qr(text) { const q = window.LRQr.encode(text), e = svg('svg', { class: 'qr', viewBox: `-4 -4 ${q.size + 8} ${q.size + 8}`, role: 'img', 'aria-label': text }); let d = ''; for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.get(x, y)) d += `M${x} ${y}h1v1h-1z`; e.append(svg('path', { d, fill: '#16222C' })); return e }
export function toast(text, bad) { const e = h('div', { class: `toast ${bad ? 'crit' : ''}` }, text); document.getElementById('toasts').append(e); setTimeout(() => e.remove(), bad ? 9000 : 5000) }
export function print(node) { const box = h('div', { class: 'print-this' }, node), main = document.querySelector('.main-view'); main.append(box); document.body.classList.add('printing'); window.print(); document.body.classList.remove('printing'); box.remove() }
export function save(name, data) { const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000) }

// The server
export class Problem extends Error { constructor(code, status, fields) { super(WORDS['e.' + code] ? word('e.' + code) : t('That did not work ({code}).', { code: String(code).replaceAll('_', ' ') })); this.code = code; this.status = status; this.fields = fields ?? {} } }
async function call(method, path, body, key, quiet) {
  let r, j
  try {
    r = await fetch('/api/v1/' + path, { method, signal: AbortSignal.timeout(60000), headers: { ...(quiet ? { 'X-Refresh': '1' } : {}), ...(body ? { 'Content-Type': 'application/json', 'X-CSRF-Token': session?.csrf ?? '', 'Idempotency-Key': key } : {}) }, body: body && JSON.stringify(body) })
    j = await r.json()
  } catch { throw new Problem('server_unavailable', 0) }
  if (!r.ok) {
    const code = typeof j?.error?.code === 'string' ? j.error.code : 'server_unavailable'
    if (r.status === 401 && session) { session = null; turn++; signIn(word('e.sign_in_required')) }
    throw new Problem(code, r.status, j?.error?.field_errors)
  }
  return j
}
// A request that isn't complete is treated like no answer: nothing on a screen is ever made up from half of one.
const PARTS = { devices: ['items', 'pending', 'events'], groups: ['items'], actions: ['items'], alerts: ['items'], content: ['files', 'profiles', 'sources', 'removals', 'jobs'], releases: ['items', 'files'], packages: ['items'], inventory: ['items'], incidents: ['items'], integrations: ['items'], users: ['items', 'sessions'], backups: ['items'], audit: ['items'], readiness: ['own', 'problems', 'incidents'], device: ['actions', 'samples'] }
export async function get(path) {
  const j = await call('GET', path, null, null, refreshing), name = path.split('?')[0]
  if (!j || typeof j !== 'object' || (PARTS[name] ?? []).some(k => !Array.isArray(j[k])) || name === 'device' && typeof j.device?.id !== 'string') throw new Problem('answer_incomplete', 200)
  return j
}
export async function post(path, body = {}, key = crypto.randomUUID()) {
  try { return await call('POST', path, body, key) }
  catch (e) {
    if (e.code !== 'sign_in_again') throw e
    if (!await reauth()) throw new Problem('not_confirmed', 403)
    return call('POST', path, body, key)
  }
}
const reauth = () => ask({ title: t('Your password, please'), intro: t('This is an important change, and you signed in a while ago.'), fields: [{ key: 'password', label: t('Password'), type: 'password', auto: 'current-password' }], ok: t('Continue') }, v => call('POST', 'account/reauth', v, crypto.randomUUID()))
export const guard = run => async e => { const b = e?.currentTarget; if (b?.dataset?.busy) return; if (b?.dataset) b.dataset.busy = '1'; try { await run(e) } catch (x) { if (!(x instanceof Problem)) console.error(x); toast(x instanceof Problem ? x.message : t('Something went wrong on this page.'), true) } finally { if (b?.dataset) delete b.dataset.busy } }

// One kind of dialog for every question. It stays open, with what was typed, until the server said yes.
export function ask({ title, intro, fields = [], ok, danger, wide }, run) {
  return new Promise(done => {
    let result = false
    const inputs = {}, before = document.activeElement
    const make = f => {
      const id = 'f-' + f.key; let e, read
      if (f.type === 'checks') { const list = f.options.map(([v, l]) => { const c = h('input', { type: 'checkbox', checked: f.value?.includes(v) }); c.dataset.v = v; return h('label', { class: 'check-label' }, c, ' ', l) }); e = h('div', { class: 'choices', role: 'group', 'aria-label': f.label }, list.length ? list : empty(t('Nothing to choose from yet.'))); read = () => [...e.querySelectorAll('input:checked')].map(c => c.dataset.v) }
      else if (f.type === 'select') { e = h('select', { id }, f.options.map(([v, l]) => h('option', { value: v, selected: v === f.value }, l))); read = () => e.value === '' ? null : e.value }
      else if (f.type === 'check') { e = h('input', { id, type: 'checkbox', checked: !!f.value }); read = () => e.checked }
      else if (f.type === 'area') { e = h('textarea', { id, maxlength: f.max, value: f.value ?? '' }); read = () => e.value }
      else { e = h('input', { id, type: f.type ?? 'text', maxlength: f.max, min: f.min, max: f.type === 'number' ? f.most : null, step: f.step, autocomplete: f.auto ?? 'off', value: f.value ?? '' }); read = () => f.type === 'number' ? e.value === '' ? null : Number(e.value) : f.type === 'date' ? e.value ? Date.parse(e.value) : null : e.value }
      const err = h('p', { class: 'error', id: id + '-e' }); e.setAttribute('aria-describedby', id + '-e')
      inputs[f.key] = { read, err, e }
      return f.type === 'check' ? h('div', { class: 'field' }, h('label', { class: 'check-label' }, e, ' ', f.label), f.hint && h('span', { class: 'field-hint' }, f.hint), err) : h('div', { class: 'field' }, h(f.type === 'checks' ? 'span' : 'label', { class: 'field-label', for: f.type === 'checks' ? null : id }, f.label), f.hint && h('span', { class: 'field-hint' }, f.hint), e, err)
    }
    const general = h('p', { class: 'error', role: 'alert' }), go = h('button', { type: 'submit', class: `btn ${danger ? 'btn-danger' : ''}` }, ok ?? t('Save'))
    const form = h('form', { class: 'form-grid', novalidate: true, onsubmit: async e => {
      e.preventDefault(); if (go.disabled) return
      general.textContent = ''; for (const i of Object.values(inputs)) { i.err.textContent = ''; i.e.removeAttribute('aria-invalid') }
      go.disabled = true
      try { result = await run(Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.read()]))) ?? true; box.close() }
      catch (x) {
        if (!(x instanceof Problem)) console.error(x)
        let first
        for (const [k, v] of Object.entries(x.fields ?? {})) if (inputs[k]) { inputs[k].err.textContent = word('field.' + v); inputs[k].e.setAttribute('aria-invalid', 'true'); first ??= inputs[k].e }
        const others = Object.entries(x.fields ?? {}).filter(([k]) => !inputs[k]).map(([k, v]) => `${k}: ${WORDS['why.' + v] ? word('why.' + v) : word('field.' + v)}`)
        general.textContent = (x instanceof Problem ? x.message : t('Something went wrong on this page.')) + (others.length ? ' ' + others.slice(0, 6).join('. ') : ''); (first ?? go).focus()
      } finally { go.disabled = false }
    } }, h('h2', {}, title), intro && (intro instanceof Node ? intro : h('p', {}, intro)), fields.map(make), general, h('div', { class: 'btn-row' }, go, h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => box.close() }, t('Cancel'))))
    const box = h('dialog', { class: 'modal-dialog', 'aria-label': title }, form)
    box.addEventListener('close', () => { box.remove(); before?.isConnected && before.focus?.(); done(result) })
    document.body.append(box); box.showModal()
  })
}
export const sure = (title, intro, ok, run, danger = true) => ask({ title, intro, ok, danger }, async () => { await run(); return true })
export const tell = (title, ...body) => new Promise(done => { const box = h('dialog', { class: 'modal-dialog', 'aria-label': title }, h('div', { class: 'stack' }, h('h2', {}, title), body, h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn', onclick: () => box.close() }, t('Done'))))); box.addEventListener('close', () => { box.remove(); done() }); document.body.append(box); box.showModal() })

// Moving around
export const go = (page, id) => { const next = `#${page}${id ? '/' + id : ''}`; if (location.hash === next) show(); else location.hash = next }
let refreshing = false
export async function show(quiet = false) {
  if (!session) return
  const mine = ++turn, [name, id] = location.hash.slice(1).split('/'), page = PAGES[name] && (!PAGES[name].needs || can(PAGES[name].needs)) ? name : session.role === 'support' ? 'diagnostics' : 'dashboard', main = document.querySelector('.main-view')
  if (!main) return
  if (!quiet) main.setAttribute('aria-busy', 'true')
  let body
  refreshing = quiet
  try { const work = PAGES[page].show(decodeURIComponent(id ?? '')); refreshing = false; body = await work }
  catch (e) {
    refreshing = false
    if (mine !== turn || !session) return
    if (!(e instanceof Problem)) console.error(e)
    body = [head(t(PAGES[page].title)), h('div', { class: 'state-box', role: 'alert' }, h('h2', {}, t('This is unavailable right now')), h('p', {}, e instanceof Problem ? e.message : t('Something went wrong on this page.')), h('p', {}, t('Nothing old or invented is shown in its place.')), button(t('Try again'), () => show(), { main: true }))]
  }
  // A slower answer for a page that was left, or for an older question, is dropped.
  if (mine !== turn || !session) return
  const spot = quiet ? scrollY : 0
  // Keep the in-progress estimate across background device refreshes only.
  if (quiet && page === 'power' && Array.isArray(body)) {
    const priorField = main.querySelector('lr-field')
    const fieldIndex = body.findIndex(item => item?.localName === 'lr-field')
    const draft = main.querySelector('#power-name')
    if (priorField?.shadowRoot?.activeElement || draft === document.activeElement) return
    if (draft?.value) {
      const replacement = body.find(item => item?.querySelector?.('#power-name'))
      if (replacement) replacement.querySelector('#power-name').value = draft.value
    }
    if (priorField && fieldIndex !== -1) body[fieldIndex] = priorField
    const previous = main.querySelector('lr-energy')
    const index = body.findIndex(item => item?.localName === 'lr-energy')
    if (previous && index !== -1 && previous.lang === body[index].lang) {
      if (previous.shadowRoot?.activeElement) return
      body[index] = previous
    }
  }
  main.replaceChildren(...[body].flat(9).filter(Boolean)); main.removeAttribute('aria-busy'); document.title = `${t(PAGES[page].title)} · Life Raft Command`
  for (const a of document.querySelectorAll('[data-page]')) { const on = a.dataset.page === (PAGES[page].under ?? page); if (on) a.setAttribute('aria-current', a.classList.contains('mob-nav-btn') ? 'true' : 'page'); else a.removeAttribute('aria-current') }
  if (quiet) scrollTo(0, spot); else { scrollTo(0, 0); document.body.classList.remove('mobile-nav-open'); if (moved) main.querySelector('h1')?.focus({ preventScroll: true }) }
  moved = true
}
let moved = false
function tick() { clearInterval(timer); timer = setInterval(async () => { if (!session || document.hidden || document.querySelector('dialog[open]') || document.activeElement?.matches('input,select,textarea') || String(getSelection())) return; try { const s = await call('GET', 'session', null, null, true); if (!s.authenticated) { session = null; turn++; return signIn(word('e.sign_in_required')) } Object.assign(session, s); skew = s.server_time - Date.now(); ribbon() } catch { return offline(true) } offline(false); show(true) }, 30000) }
function offline(on) { const e = document.getElementById('offline'); if (e) e.hidden = !on }

function look() { const r = document.documentElement; r.lang = me.lang; const dark = store.get('theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); if (dark === 'dark') r.dataset.theme = 'dark'; else delete r.dataset.theme; if (store.get('contrast') === 'high') r.dataset.contrast = 'high'; else delete r.dataset.contrast; if (store.get('text') === 'large') r.dataset.text = 'large'; else delete r.dataset.text }
export const looks = { get: store.get, set(k, v) { store.set(k, v); if (k === 'lang') me.lang = v; look(); if (session) shell(); else signIn() } }
const flip = () => [button(me.lang === 'es' ? 'English' : 'Español', () => looks.set('lang', me.lang === 'es' ? 'en' : 'es')), button(document.documentElement.dataset.theme ? t('Light') : t('Dark'), () => looks.set('theme', document.documentElement.dataset.theme ? 'light' : 'dark'))]

function ribbon() { const e = document.getElementById('emergency'); if (!e) return; const m = session.emergency; e.hidden = !m; if (m) e.replaceChildren(h('span', {}, t('Emergency mode is on since {when}, by {who}. Updates and removing files are paused.', { when: when(m.since), who: m.by }), m.reason && ` ${m.reason}`), can('emergency') ? button(t('End it'), emergency) : '') }
export const emergency = async () => {
  const on = !session.emergency
  const r = await ask({ title: on ? t('Turn on emergency mode?') : t('End emergency mode?'), intro: on ? t('Everyone who uses Command sees a banner. Installing updates and removing files from the library stop until you end it. Nothing is sent to any device or person.') : t('Updates and removing files work again.'), fields: on ? [{ key: 'reason', label: t('Reason (optional)'), max: 200 }] : [], ok: on ? t('Turn on') : t('End it'), danger: on }, v => post('emergency', { on, reason: v.reason ?? '' }))
  if (r) { session.emergency = r.emergency; ribbon(); show() }
}

function shell() {
  const item = id => h('a', { class: 'nav-item', href: '#' + id, 'data-page': id, title: t(PAGES[id].title) }, h('span', { class: 'nav-item-main' }, icon(PAGES[id].icon), h('span', { class: 'nav-label' }, t(PAGES[id].title))))
  const ok = id => !PAGES[id].needs || can(PAGES[id].needs)
  document.getElementById('app').replaceChildren(
    h('a', { class: 'skip-link', href: '#main', onclick: e => { e.preventDefault(); document.getElementById('main').focus() } }, t('Skip to the page')),
    h('div', { id: 'emergency', class: 'emergency-ribbon', role: 'status', hidden: true }), h('div', { id: 'offline', class: 'mode-ribbon', role: 'alert', hidden: true }, t('Command does not answer right now. What you see may be old.')),
    h('div', { class: 'app-shell' },
      h('aside', { class: 'sidebar' }, h('div', { class: 'sidebar-head' }, h('a', { class: 'brand-lockup', href: '#dashboard' }, h('img', { src: '/icon.png', alt: '', width: 36, height: 36 }), h('span', { class: 'brand-titles' }, h('strong', {}, 'Life Raft Command'), h('small', {}, session.site_name || t('Devices and readiness')))), h('button', { type: 'button', class: 'rail-collapse-btn', 'aria-label': t('Make the menu smaller'), onclick: () => document.body.classList.toggle('sidebar-collapsed') }, icon('collapse'))),
        h('nav', { class: 'sidebar-nav', 'aria-label': t('Menu') }, GROUPS.map(([title, ids]) => ids.some(ok) && h('div', { class: 'nav-section' }, h('div', { class: 'nav-section-title' }, t(title)), ids.filter(ok).map(item)))), h('div', { class: 'sidebar-foot' }, h('span', { class: 'sidebar-foot-text' }, t('Created by Robel')))),
      h('div', { class: 'workspace-col' }, h('header', { class: 'topbar' }, h('div', { class: 'topbar-left' }, h('button', { type: 'button', class: 'btn btn-secondary mobile-menu-btn', onclick: () => document.body.classList.toggle('mobile-nav-open') }, icon('menu'), t('Menu')), h('span', { class: 'muted' }, `${session.name} · ${word('role.' + session.role)}`)), h('div', { class: 'topbar-right btn-row' }, flip(), button(t('Sign out'), async () => { await call('POST', 'logout', {}, crypto.randomUUID()); session = null; turn++; signIn() }))),
        h('main', { class: 'main-view', id: 'main', tabindex: '-1' }), h('footer', { class: 'app-footer' }, `Life Raft Command ${session.version} · ${t('Created by Robel')}`))),
    h('nav', { class: 'mobile-bottom-nav', 'aria-label': t('Quick menu') }, ['dashboard', 'devices', 'alerts', 'incidents', 'content'].filter(ok).map(id => h('button', { type: 'button', class: 'mob-nav-btn', 'data-page': id, onclick: () => go(id) }, icon(PAGES[id].icon), t(PAGES[id].short ?? PAGES[id].title)))))
  ribbon(); show()
}
export const showCodes = codes => tell(t('Your recovery codes'), h('p', {}, t('Print or write these down now, and keep them somewhere safe at home. Each one works once, if you forget your password. They are not shown again.')), h('div', { class: 'codes' }, codes.map(c => h('code', {}, c))), button(t('Print'), () => { const w = document.querySelector('.codes'); print([h('h1', {}, 'Life Raft Command'), h('p', {}, t('Recovery codes. Each one works once.')), w.cloneNode(true)]) }))

async function signIn(message, mode) {
  clearInterval(timer); document.body.classList.remove('mobile-nav-open'); for (const d of document.querySelectorAll('dialog[open]')) d.close()
  const app = document.getElementById('app'), seen = turn; let s
  try { s = await call('GET', 'session') } catch (e) { return app.replaceChildren(h('main', { class: 'sign-in state-box', role: 'alert' }, h('h1', {}, t('Command does not answer')), h('p', {}, e.message), button(t('Try again'), () => signIn(), { main: true }))) }
  if (seen !== turn) return
  if (s.authenticated) return enter(s)
  mode = s.setup ? 'setup' : mode ?? 'login'
  const T = { setup: t('Create the owner account'), login: t('Sign in'), recover: t('Use a recovery code'), support: t('Support access') }[mode]
  const field = (key, label, type = 'text', auto = 'off', hint) => h('div', { class: 'field' }, h('label', { class: 'field-label', for: 's-' + key }, label), hint && h('span', { class: 'field-hint' }, hint), h('input', { id: 's-' + key, name: key, type, autocomplete: auto }))
  const error = h('p', { class: 'error', role: 'alert' }, message), send = h('button', { class: 'btn', type: 'submit' }, T)
  const form = h('form', { class: 'card form-grid', novalidate: true, onsubmit: async e => {
    e.preventDefault(); if (send.disabled) return; error.textContent = ''; send.disabled = true
    const v = Object.fromEntries(new FormData(form)); let codes
    try { if (mode === 'setup' || mode === 'recover') { if (v.password !== v.twice) throw new Problem('passwords_differ', 0); delete v.twice } const r = await call('POST', mode, v, crypto.randomUUID()); form.reset(); codes = r.recovery_codes; await enter(r); if (codes) await showCodes(codes) }
    catch (x) { error.textContent = x instanceof Problem ? x.message : t('Something went wrong on this page.') } finally { send.disabled = false }
  } }, h('img', { src: '/icon.png', alt: '' }), h('h1', {}, T),
  mode === 'setup' && [h('p', {}, t('Command is new here. The person with the private code from its window becomes the owner.')), field('code', t('Private code'))],
  mode === 'recover' && h('p', {}, t('Type one of your printed codes and choose a new password.')), mode === 'support' && field('code', t('Support code')),
  mode !== 'support' && field('name', t('Name'), 'text', 'username'), mode === 'recover' && field('code', t('Recovery code')),
  mode !== 'support' && field('password', mode === 'login' ? t('Password') : t('New password'), 'password', mode === 'login' ? 'current-password' : 'new-password', mode === 'login' ? null : t('15 characters or more. Four or five unrelated words are easy to remember.')),
  ['setup', 'recover'].includes(mode) && field('twice', t('The same password again'), 'password', 'new-password'), error, send,
  !s.setup && h('div', { class: 'btn-row' }, mode !== 'login' ? button(t('Back'), () => signIn()) : [button(t('I forgot my password'), () => signIn('', 'recover')), button(t('Support access'), () => signIn('', 'support'))]))
  app.replaceChildren(h('main', { class: 'sign-in stack' }, h('div', { class: 'btn-row' }, flip()), form, h('p', { class: 'muted' }, t('Created by Robel')))); document.title = `${T} · Life Raft Command`; form.querySelector('input')?.focus()
}
async function enter(s) {
  if (typeof s.csrf !== 'string' || !Array.isArray(s.permissions)) throw new Problem('answer_incomplete', 200)
  session = s; skew = s.server_time - Date.now(); turn++
  if (s.must_change) {
    const r = await ask({ title: t('Choose your own password'), intro: t('The password you were given only works once.'), fields: [{ key: 'password', label: t('The password you were given'), type: 'password', auto: 'current-password' }, { key: 'new_password', label: t('New password'), type: 'password', auto: 'new-password', hint: t('15 characters or more. Four or five unrelated words are easy to remember.') }] }, v => post('account/password', v))
    if (!r) { await call('POST', 'logout', {}, crypto.randomUUID()).catch(() => {}); session = null; return signIn() }
    s.must_change = false
  }
  moved = false; shell(); tick()
}
addEventListener('hashchange', () => { if (location.hash !== '#main') show() }); addEventListener('keydown', e => { if (e.key === 'Escape') document.body.classList.remove('mobile-nav-open') })
look(); signIn()
window.LifeRaftTest = { missing }
