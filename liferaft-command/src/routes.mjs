// Everything a signed-in person can ask for. Each line says which permission it needs, whether the password must be recent,
// and exactly what a request may contain. What isn't in this list doesn't exist.
import { randomUUID } from 'node:crypto'
import { existsSync, statSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { ACTIONS, PRODUCTS } from './fleet.mjs'
import { ROLES, may, weak } from './accounts.mjs'
import { digest } from './content.mjs'
import { diagnostics } from './system.mjs'
import { refuse, text, name, id, whole, number, flag, one, orNull, maybe, list, any } from './check.mjs'
import { categories, revision, source } from './supplies.mjs'

const MIN = 60000, DAY = 86400000
const phrase = text(12, 256), password = v => typeof v === 'string' && v.length <= 256

export function routes({ store, fleet, users, lib, saves, links, dirs, now, version, started }) {
  const { all, get, run, set, setting } = store
  const table = new Map()
  const on = (path, permission, options, handler) => table.set(path, { permission, ...options, handler })
  const need = (row, code) => row ?? refuse(404, code)
  const emergency = () => setting('emergency', null)
  const calm = () => { if (emergency()) refuse(409, 'emergency_mode_is_on') }
  const note = (s, action, ref, detail) => store.audit(s.name, action, ref, detail)

  // Your own account
  on('account/reauth', null, { shape: { password } }, (b, s, x) => { if (users.busy(x.from)) refuse(429, 'wait_one_minute'); if (!users.again(s, b.password)) refuse(403, 'wrong_password'); users.calm(x.from); s.auth = now(); return { recent_until: s.auth + 15 * MIN } })
  on('account/password', null, { shape: { password, new_password: any } }, (b, s, x) => {
    if (users.busy(x.from)) refuse(429, 'wait_one_minute')
    if (!users.again(s, b.password)) refuse(403, 'wrong_password')
    const bad = weak(b.new_password) ?? (b.new_password === b.password ? 'choose_a_new_password' : null); if (bad) refuse(400, bad)
    users.setPassword(s.user, b.new_password); s.must_change = false; s.auth = now()
    users.close(o => o.user === s.user && o !== s); note(s, 'Password changed', s.user); return { changed: true }
  })
  on('account/recovery', null, { shape: {}, recent: true, secret: true }, (b, s) => { if (s.role === 'support') refuse(403, 'not_allowed'); const codes = users.newCodes(s.user); note(s, 'New recovery codes', s.user); return { codes } })

  // Devices
  on('get devices', 'view', {}, (q, s) => {
    const items = fleet.visible(s).map(d => fleet.shown(d))
    return { api_version: '1.0', items, total_count: items.length, next_cursor: null, server_time: now(), pending: may(s, 'devices.manage') ? [...fleet.pending].map(([token_id, p]) => ({ token_id, product: p.product, expires_at: p.until, fingerprint: p.fingerprint ?? null })) : [],
      events: may(s, 'audit.view') ? all('SELECT at,action,ref FROM audit ORDER BY id DESC LIMIT 10') : [] }
  })
  on('get device', 'view', {}, (q, s) => { const d = fleet.mine(s, q.id); return { device: fleet.shown(d), actions: fleet.actions(s, d.id), samples: all('SELECT at,percent,state,undervoltage FROM samples WHERE device_id=? ORDER BY at DESC LIMIT 500', d.id).reverse() } })
  on('devices/edit', 'devices.manage', { shape: { device_id: id, name, notes: text(0, 500), groups: list(id, 50) } }, (b, s) => {
    const d = fleet.mine(s, b.device_id)
    run('UPDATE devices SET name=?, notes=? WHERE id=?', b.name.trim(), b.notes.trim(), d.id)
    run('DELETE FROM group_devices WHERE device_id=?', d.id)
    for (const g of new Set(b.groups)) { need(get('SELECT 1 x FROM groups WHERE id=?', g), 'group_unavailable'); run('INSERT INTO group_devices VALUES(?,?)', g, d.id) }
    note(s, 'Device changed', d.id, b.name.trim()); return { device: fleet.shown(get('SELECT * FROM devices WHERE id=?', d.id)) }
  })
  on('devices/revoke', 'devices.manage', { shape: { device_id: any }, recent: true }, (b, s) => { if (!id(b.device_id)) refuse(404, 'device_unavailable'); fleet.mine(s, b.device_id); fleet.revoke(b.device_id); note(s, 'Key revoked', b.device_id); return { revoked: true } })
  on('devices/forget', 'devices.manage', { shape: { device_id: id }, recent: true }, (b, s) => { const d = fleet.mine(s, b.device_id); if (!d.revoked) refuse(409, 'revoke_it_first'); set('blocked', [...new Set([...setting('blocked', []), d.fingerprint])]); run('DELETE FROM devices WHERE id=?', d.id); note(s, 'Device forgotten', d.id, d.name); return { forgotten: true } })
  on('enrollment/tokens', 'devices.manage', { loose: true, shape: { product_type: any, ttl_sec: any }, recent: true, secret: true, status: 201 }, (b, s, x) => { if (!PRODUCTS.includes(b.product_type) || b.ttl_sec !== 600) refuse(400, 'invalid_profile'); const t = fleet.token(b.product_type, x.key); note(s, 'Pairing started', t.token_id); return t })
  on('enrollment/commit', 'devices.manage', { loose: true, shape: { token_id: any }, recent: true, status: 201 }, (b, s, x) => {
    const p = fleet.pending.get(b.token_id)
    if (p?.fingerprint && setting('blocked', []).includes(p.fingerprint)) refuse(409, 'key_already_registered')
    const r = fleet.commit(b); x.forget(p.request, { token_id: b.token_id, closed: true }); note(s, 'Key registered', r.device.id, r.device.name); return r
  })
  on('enrollment/cancel', 'devices.manage', { loose: true, shape: { token_id: any }, recent: true }, (b, s, x) => { const p = fleet.pending.get(b.token_id) ?? refuse(410, 'code_expired_or_used'); fleet.pending.delete(b.token_id); x.forget(p.request, { token_id: b.token_id, closed: true }); note(s, 'Pairing cancelled', b.token_id); return { cancelled: true } })

  on('get groups', 'view', {}, (q, s) => ({ items: all('SELECT * FROM groups ORDER BY name').map(g => ({ ...g, devices: all('SELECT device_id FROM group_devices WHERE group_id=?', g.id).map(d => d.device_id).filter(d => fleet.inScope(s, d)) })).filter(g => s.all || get('SELECT 1 FROM user_groups WHERE user_id=? AND group_id=?', s.user, g.id)) }))
  on('groups/save', 'groups.manage', { shape: { id: maybe(id), name, about: text(0, 200) } }, (b, s) => {
    if (get('SELECT 1 FROM groups WHERE name=? AND id<>?', b.name.trim(), b.id ?? '')) refuse(409, 'name_in_use')
    const g = b.id ?? randomUUID()
    if (b.id) { if (!run('UPDATE groups SET name=?, about=? WHERE id=?', b.name.trim(), b.about.trim(), g).changes) refuse(404, 'group_unavailable') } else run('INSERT INTO groups VALUES(?,?,?)', g, b.name.trim(), b.about.trim())
    note(s, 'Group saved', g, b.name.trim()); return { id: g }
  })
  on('groups/delete', 'groups.manage', { shape: { id }, recent: true }, (b, s) => { if (!run('DELETE FROM groups WHERE id=?', b.id).changes) refuse(404, 'group_unavailable'); note(s, 'Group deleted', b.id); return { deleted: true } })

  // Asking devices for something
  const target = { device_ids: list(id, 100), type: one(...Object.keys(ACTIONS)), params: any }
  const allowed = (s, type) => { if (!may(s, ACTIONS[type].permission ?? 'actions.queue')) refuse(403, 'not_allowed'); if (['stage_update', 'start_update'].includes(type)) calm() }
  const known = b => {
    if (b.type === 'sync_content') need(get('SELECT 1 x FROM profiles WHERE id=?', String(b.params?.profile_id)), 'profile_unavailable')
    if (['stage_update', 'start_update'].includes(b.type)) { const r = need(get('SELECT * FROM releases WHERE version=? AND product=?', String(b.params?.release), get('SELECT product FROM devices WHERE id=?', b.device_ids[0])?.product ?? ''), 'release_unavailable'); if (b.params.sha256 && b.params.sha256 !== r.sha256) refuse(409, 'release_unavailable'); if (b.device_ids.some(d => get('SELECT product FROM devices WHERE id=?', d)?.product !== r.product)) refuse(409, 'different_products') }
  }
  on('get actions', 'view', {}, (q, s) => { fleet.sweep(); return { items: fleet.actions(s), types: Object.fromEntries(Object.entries(ACTIONS).map(([k, a]) => [k, { risk: !!a.risk, hours: a.hours, allowed: may(s, a.permission ?? 'actions.queue') }])) } })
  on('actions/preview', 'actions.queue', { shape: target, free: true }, (b, s) => { allowed(s, b.type); fleet.sweep(); return { targets: fleet.preview(s, b.device_ids, b.type, b.params) } })
  on('actions/queue', 'actions.queue', { shape: { ...target, hours: maybe(whole(1, 720)) }, status: 202 }, (b, s, x) => { allowed(s, b.type); if (ACTIONS[b.type].risk) x.recent(); fleet.sweep(); known(b); return { items: fleet.queue(s, b.device_ids, b.type, b.params, b.hours) } })
  on('actions/cancel', 'actions.queue', { shape: { id } }, (b, s) => ({ action: fleet.cancel(s, b.id) }))

  on('get alerts', 'view', {}, (q, s) => { fleet.sweep(); return { items: fleet.alerts(s) } })
  on('alerts/ack', 'alerts.manage', { shape: { id } }, (b, s) => { if (!fleet.alerts(s).some(a => a.id === b.id)) refuse(404, 'alert_unavailable'); run('UPDATE alerts SET acked=?, acked_by=? WHERE id=? AND acked IS NULL', now(), s.name, b.id); note(s, 'Alert seen', b.id); return { seen: true } })

  // How ready is this household? A number is only given for what is known, next to how much is unknown.
  function summary(s) {
    fleet.sweep()
    const devices = fleet.visible(s).filter(d => !d.revoked).map(d => fleet.shown(d)), checks = devices.flatMap(d => d.checks.map(c => ({ ...c, device: d.name, device_id: d.id })))
    const count = (list, k) => list.filter(c => c.state === k).length
    const last = get('SELECT made, verified, result FROM backups ORDER BY made DESC LIMIT 1'), drill = get('SELECT closed FROM incidents WHERE drill=1 AND closed IS NOT NULL ORDER BY closed DESC LIMIT 1'), integrity = setting('integrity', null)
    // Use the library's exact receipt match. A stale receipt still counts as a row.
    const coverage = get('SELECT (SELECT count(*) FROM files) AS total, (SELECT count(*) FROM verified_files) AS eligible')
    const own = [
      !last ? { check: 'command_backup', state: 'unknown', at: null, why: 'no_record' } : { check: 'command_backup', at: last.verified ?? last.made, ...(last.result === 'damaged' ? { state: 'bad', why: 'failed' } : !last.verified ? { state: 'attention', why: 'not_checked' } : now() - last.verified > 90 * DAY ? { state: 'attention', why: 'too_old' } : { state: 'good', why: 'verified' }) },
      !drill ? { check: 'drill', state: 'unknown', at: null, why: 'no_record' } : { check: 'drill', at: drill.closed, ...(now() - drill.closed > 180 * DAY ? { state: 'attention', why: 'too_old' } : { state: 'good', why: 'tried' }) },
      integrity?.bad ? { check: 'library', at: integrity.at, state: 'bad', why: 'failed' }
        : integrity?.withheld || coverage.eligible !== coverage.total ? { check: 'library', state: 'attention', at: null, why: 'unverified_copies' }
        : !coverage.eligible || !integrity?.files ? { check: 'library', state: 'unknown', at: null, why: 'no_record' }
        : { check: 'library', at: integrity.at, ...(now() - integrity.at > 90 * DAY ? { state: 'attention', why: 'too_old' } : { state: 'good', why: 'verified' }) }
    ]
    const every = [...checks, ...own], contact = Object.fromEntries(['online', 'sleeping', 'late', 'missed', 'never'].map(k => [k, devices.filter(d => d.contact === k).length]))
    return { server_time: now(), devices: devices.length, contact, checks: Object.fromEntries(['good', 'attention', 'bad', 'unknown'].map(k => [k, count(every, k)])), own, by_check: Object.fromEntries([...new Set(checks.map(c => c.check))].map(k => { const l = checks.filter(c => c.check === k); return [k, Object.fromEntries(['good', 'attention', 'bad', 'unknown'].map(v => [v, count(l, v)]))] })),
      problems: every.filter(c => c.state !== 'good').sort((a, b) => 'bad attention unknown'.indexOf(a.state) - 'bad attention unknown'.indexOf(b.state)).slice(0, 200),
      alerts: fleet.openAlertCount(s), actions_waiting: devices.reduce((total, d) => total + d.waiting, 0), incidents: all('SELECT id,title,drill,opened FROM incidents WHERE closed IS NULL'), emergency: emergency() }
  }
  on('get readiness', 'view', {}, (q, s) => summary(s))
  on('emergency', 'emergency', { shape: { on: flag, reason: text(0, 200) }, recent: true }, (b, s) => {
    if (b.on === !!emergency()) refuse(409, b.on ? 'already_on' : 'already_off')
    set('emergency', b.on ? { since: now(), by: s.name, reason: b.reason.trim() } : null); note(s, b.on ? 'Emergency mode on' : 'Emergency mode off', '', b.reason.trim()); return { emergency: emergency() }
  })

  // Library
  on('get content', 'content.view', {}, () => {
    const rows = lib.files(), ids = new Set(rows.map(f => f.id)), paths = new Set(rows.map(f => f.path))
    const files = rows.map(f => ({ ...f, path: f.path.slice(37), public: !!f.public, earlier: existsSync(join(dirs.previous, f.path)) }))
    const profiles = all('SELECT * FROM profiles ORDER BY name').map(p => ({
      ...p, files: all('SELECT file_id FROM profile_files WHERE profile_id=?', p.id).map(f => f.file_id).filter(id => ids.has(id))
    }))
    const jobs = all('SELECT * FROM jobs ORDER BY started DESC, rowid DESC LIMIT 30').map(j => {
      const report = JSON.parse(j.report)
      // An old integrity failure can name a withheld file. Package error
      // details belong to the separate administrator package view.
      if (Array.isArray(report.bad)) report.bad = report.bad.filter(path => paths.has(path))
      if (j.kind === 'package') delete report.fields
      return { ...j, report }
    })
    return { files, profiles, jobs, withheld: get('SELECT count(*) n FROM files').n - files.length,
      sources: all('SELECT * FROM sources ORDER BY name'), removals: lib.removals(),
      integrity: setting('integrity', null), target: setting('content_version', null), import_folder: existsSync(dirs.import) }
  })
  on('content/details', 'content.manage', { shape: { id, public: flag, license: text(0, 300), lang: text(0, 12), expires: orNull(whole(0, 4102444800000)), may_share: flag } }, (b, s, x) => {
    const f = need(get('SELECT * FROM files WHERE id=?', b.id), 'file_unavailable')
    if (b.public) lib.allowOrigin(f.origin)
    if (b.public && !f.public) x.recent()
    if (b.public && (!b.license.trim() || !b.may_share)) refuse(400, 'license_needed_to_share', { license: 'missing' })
    run('UPDATE files SET public=?, license=?, lang=?, expires=? WHERE id=?', +b.public, b.license.trim(), b.lang.trim(), b.expires, b.id); note(s, b.public ? 'File may be shared' : 'File is private', b.id, f.path.slice(37)); return { saved: true }
  })
  on('content/earlier', 'content.manage', { shape: { id }, recent: true, wait: true }, async (b, s) => { await lib.goBack(b.id); note(s, 'Earlier version is back', b.id); return { done: true } })
  on('content/check', 'content.manage', { shape: {}, wait: true, status: 202 }, async () => ({ job_id: lib.check().job_id }))
  on('content/target', 'content.manage', { shape: { version: orNull(text(1, 80)) } }, (b, s) => { set('content_version', b.version); note(s, 'Wanted content version', '', b.version ?? 'none'); return { saved: true } })
  on('sources/save', 'content.manage', { shape: { id: maybe(id), name, folder: text(0, 200), enabled: flag, every_hours: orNull(whole(1, 720)), quota_gb: number(0.1, 4000) }, recent: true, wait: true }, async (b, s) => {
    await lib.source(b.folder)
    if (b.id && get('SELECT 1 FROM files WHERE origin=? LIMIT 1', b.id)) lib.allowOrigin(b.id)
    if (get('SELECT 1 FROM sources WHERE name=? AND id<>?', b.name.trim(), b.id ?? '')) refuse(409, 'name_in_use')
    const i = b.id ?? randomUUID(), quota = Math.round(b.quota_gb * 1e9)
    if (b.id) { if (!run('UPDATE sources SET name=?, folder=?, enabled=?, every_hours=?, quota=? WHERE id=?', b.name.trim(), b.folder, +b.enabled, b.every_hours, quota, i).changes) refuse(404, 'source_unavailable') } else run('INSERT INTO sources(id,name,folder,enabled,every_hours,quota) VALUES(?,?,?,?,?,?)', i, b.name.trim(), b.folder, +b.enabled, b.every_hours, quota)
    note(s, 'Source saved', i, b.name.trim()); return { id: i }
  })
  on('sources/preview', 'content.manage', { shape: { id }, free: true, wait: true }, b => lib.preview(b.id))
  on('sources/sync', 'content.manage', { shape: { id }, wait: true, status: 202 }, async (b, s) => { const j = lib.sync(b.id); note(s, 'Copying started', b.id); return { job_id: j.job_id } })
  on('sources/remove-files', 'content.manage', { shape: { id, paths: list(text(1, 400), 1000) }, recent: true }, (b, s) => { calm(); lib.remove(b.id, b.paths); note(s, 'Files taken out of the library', b.id, `${b.paths.length}`); return { removed: b.paths.length } })
  on('jobs/stop', 'content.manage', { shape: { id } }, (b, s) => { (lib.stop.get(b.id) ?? refuse(409, 'job_not_running')).abort(); note(s, 'Job stopped', b.id); return { stopping: true } })
  on('profiles/save', 'content.manage', { shape: { id: maybe(id), name, files: list(id, 5000) } }, (b, s) => store.tx(() => {
    if (get('SELECT 1 FROM profiles WHERE name=? AND id<>?', b.name.trim(), b.id ?? '')) refuse(409, 'name_in_use')
    const i = b.id ?? randomUUID(), selected = new Set(b.files)
    for (const f of selected) need(get('SELECT 1 FROM verified_files WHERE id=?', f), 'file_unavailable')
    if (b.id) { if (!run('UPDATE profiles SET name=?, version=version+1, changed=? WHERE id=?', b.name.trim(), now(), i).changes) refuse(404, 'profile_unavailable') } else run('INSERT INTO profiles(id,name,changed) VALUES(?,?,?)', i, b.name.trim(), now())
    run('DELETE FROM profile_files WHERE profile_id=?', i)
    for (const f of selected) run('INSERT INTO profile_files VALUES(?,?)', i, f)
    note(s, 'Collection saved', i, b.name.trim()); return { id: i }
  }))
  on('profiles/delete', 'content.manage', { shape: { id } }, (b, s) => { if (!run('DELETE FROM profiles WHERE id=?', b.id).changes) refuse(404, 'profile_unavailable'); note(s, 'Collection deleted', b.id); return { deleted: true } })

  // Program versions, from files in import/releases
  const folder = join(dirs.import, 'releases')
  on('get releases', 'actions.queue', {}, () => ({ items: all('SELECT * FROM releases ORDER BY added DESC'), files: existsSync(folder) ? readdirSync(folder, { withFileTypes: true }).filter(f => f.isFile() && /^[\w][\w.-]{0,100}\.(liferaft|bin|zip)$/.test(f.name)).map(f => ({ name: f.name, bytes: statSync(join(folder, f.name)).size })) : [] }))
  on('releases/add', 'releases.manage', { shape: { product: one(...PRODUCTS), version: text(1, 44, /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/), file: text(1, 110, /^[\w][\w.-]{0,100}\.(liferaft|bin|zip)$/), notes: text(0, 1000) }, recent: true, wait: true, status: 201 }, async (b, s) => {
    const p = join(folder, b.file); if (!existsSync(p) || !statSync(p).isFile()) refuse(404, 'file_unavailable')
    if (get('SELECT 1 FROM releases WHERE product=? AND version=?', b.product, b.version)) refuse(409, 'version_already_used')
    const sum = await digest(p), i = randomUUID()
    if (get('SELECT 1 FROM releases WHERE sha256=?', sum)) refuse(409, 'file_already_added')
    run('INSERT INTO releases VALUES(?,?,?,?,?,?,?,?)', i, b.product, b.version, b.file, statSync(p).size, sum, b.notes.trim(), now()); note(s, 'Version added', i, `${b.product} ${b.version}`); return { id: i, sha256: sum }
  })

  // Packages for other people
  on('get packages', 'deployments.manage', {}, () => ({ items: all('SELECT * FROM deployments ORDER BY created DESC').map(d => ({ ...d, report: d.report && JSON.parse(d.report), job: get("SELECT state,detail,done,total,report FROM jobs WHERE kind='package' AND ref=?", d.id) })).map(d => d.job ? { ...d, job: { ...d.job, report: JSON.parse(d.job.report) } } : d) }))
  on('packages/build', 'deployments.manage', { shape: { kind: one('fresh', 'gift', 'household', 'community', 'demonstration', 'managed'), product: one(...PRODUCTS), label: text(1, 60), profile_id: orNull(id) }, recent: true, wait: true, status: 202 }, async (b, s) => { const j = lib.package(b, s.name); note(s, 'Clean package started', j.id, b.kind); return { id: j.id, job_id: j.job_id } })
  on('get packages/file', 'deployments.manage', { raw: true }, q => { const d = need(get('SELECT * FROM deployments WHERE id=? AND file IS NOT NULL', q.id), 'package_unavailable'); return { path: join(dirs.packages, d.file), name: `life-raft-${d.kind}.zip`, type: 'application/zip' } })

  // Supplies. Never sent to a device, and never to a guest.
  const disabled = () => links.supplies().source === 'off'
  const requireInventory = () => { if (disabled()) refuse(409, 'integration_off') }
  on('get inventory', 'inventory.view', {}, () => disabled() ? { disabled: true, items: [] } : ({ items: all('SELECT * FROM items ORDER BY category, name') }))
  on('inventory/save', 'inventory.edit', { shape: { id: maybe(id), name: text(1, 80), category: text(1, 40), location: text(0, 80), quantity: number(0, 1e9), unit: text(0, 20), least: number(0, 1e9), expires: orNull(whole(0, 4102444800000)), notes: text(0, 500) } }, (b, s) => {
    requireInventory()
    const i = b.id ?? randomUUID(), v = [b.name.trim(), b.category.trim(), b.location.trim(), b.quantity, b.unit.trim(), b.least, b.expires, b.notes.trim(), now()]
    if (b.id) { if (!run('UPDATE items SET name=?,category=?,location=?,quantity=?,unit=?,least=?,expires=?,notes=?,changed=? WHERE id=?', ...v, i).changes) refuse(404, 'item_unavailable') } else run('INSERT INTO items(name,category,location,quantity,unit,least,expires,notes,changed,id) VALUES(?,?,?,?,?,?,?,?,?,?)', ...v, i)
    note(s, 'Supply saved', i); return { id: i }
  })
  on('inventory/delete', 'inventory.edit', { shape: { id } }, (b, s) => { requireInventory(); if (!run('DELETE FROM items WHERE id=?', b.id).changes) refuse(404, 'item_unavailable'); note(s, 'Supply deleted', b.id); return { deleted: true } })
  on('inventory/choose', 'inventory.edit', { shape: { id, keep: one('here', 'ferret') } }, (b, s) => {
    requireInventory()
    const i = need(get('SELECT * FROM items WHERE id=? AND conflict IS NOT NULL', b.id), 'nothing_to_choose')
    run('UPDATE items SET quantity=?, external_quantity=?, conflict=NULL, changed=? WHERE id=?', b.keep === 'here' ? i.quantity : i.conflict, i.conflict, now(), b.id); note(s, 'Quantity chosen', b.id, b.keep); return { chosen: true }
  })

  // Incidents and practice. The encrypted notebook of a hub is something else, and never comes here.
  const KIND = one('power', 'weather', 'water', 'medical', 'evacuation', 'communication', 'other')
  on('get incidents', 'view', {}, () => ({ items: all('SELECT * FROM incidents ORDER BY closed IS NOT NULL, opened DESC LIMIT 200').map(i => ({ ...i, drill: !!i.drill, log: all('SELECT * FROM incident_log WHERE incident_id=? ORDER BY at, rowid', i.id) })) }))
  on('incidents/open', 'incidents.manage', { shape: { title: text(1, 80), kind: KIND, drill: flag, summary: text(0, 1000), tasks: list(text(1, 200), 40) }, status: 201 }, (b, s) => {
    const i = randomUUID(); run('INSERT INTO incidents(id,title,kind,drill,summary,opened,opened_by) VALUES(?,?,?,?,?,?,?)', i, b.title.trim(), b.kind, +b.drill, b.summary.trim(), now(), s.name)
    for (const t of b.tasks) run("INSERT INTO incident_log(id,incident_id,at,by,kind,text) VALUES(?,?,?,?,'task',?)", randomUUID(), i, now(), s.name, t.trim())
    note(s, b.drill ? 'Practice started' : 'Incident opened', i); return { id: i }
  })
  const live = i => { const r = need(get('SELECT * FROM incidents WHERE id=?', i), 'incident_unavailable'); if (r.closed) refuse(409, 'incident_closed'); return r }
  on('incidents/note', 'incidents.respond', { shape: { id, kind: one('note', 'task', 'checkin'), text: text(1, 1000) }, status: 201 }, (b, s) => { live(b.id); if (b.kind === 'task' && !may(s, 'incidents.manage')) refuse(403, 'not_allowed'); const l = randomUUID(); run('INSERT INTO incident_log(id,incident_id,at,by,kind,text) VALUES(?,?,?,?,?,?)', l, b.id, now(), s.name, b.kind, b.text.trim()); return { id: l } })
  on('incidents/task', 'incidents.respond', { shape: { id, done: flag } }, (b, s) => { const l = need(get("SELECT * FROM incident_log WHERE id=? AND kind='task'", b.id), 'task_unavailable'); live(l.incident_id); run('UPDATE incident_log SET done=? WHERE id=?', b.done ? now() : null, b.id); return { saved: true } })
  on('incidents/close', 'incidents.manage', { shape: { id, outcome: text(0, 1000) } }, (b, s) => { const i = live(b.id); run('UPDATE incidents SET closed=?, outcome=? WHERE id=?', now(), b.outcome.trim(), b.id); note(s, i.drill ? 'Practice ended' : 'Incident closed', b.id); return { closed: true } })

  // Connections to other programs
  on('get integrations', 'integrations.manage', {}, () => ({ items: ['home_assistant', 'ferret'].map(i => links.shown(i)) }))
  on('integrations/home', 'integrations.manage', { shape: { enabled: flag, url: text(1, 200), entities: list(text(3, 90, /^[a-z_]+\.[a-z0-9_]{1,80}$/), 30), secret: maybe(text(0, 1000)) }, recent: true, secret: true }, (b, s) => { const r = links.save('home_assistant', b.enabled, { url: b.url, entities: b.entities }, b.secret); note(s, 'Home Assistant saved', '', b.enabled ? 'on' : 'off'); return r })
  on('integrations/supplies', 'integrations.manage', { recent: true, shape: { source, revision, categories, all: flag } }, (b, s) => {
    if (b.all !== (b.categories.length === 0)) refuse(400, 'supplies_categories')
    const r = links.save('ferret', b.source === 'ferret', {
      source: b.source, revision: b.revision, categories: b.source === 'ferret' ? [...new Set(b.categories.map(x => x.trim()))] : []
    })
    note(s, 'Supplies saved', '', b.source)
    return r
  })
  on('integrations/ferret', 'integrations.manage', { shape: { enabled: flag, categories: maybe(list(text(1, 40), 30)) }, recent: true }, (b, s) => { const categories = [...new Set((b.categories ?? []).map(x => x.trim()).filter(Boolean))]; const r = links.save('ferret', b.enabled, { categories }); note(s, 'Ferret saved', '', b.enabled ? 'on' : 'off'); return r })
  on('integrations/read', 'integrations.manage', { shape: { id: one('home_assistant', 'ferret'), revision: maybe(revision) }, wait: true, free: true }, async (b, s) => { const l = await links.read(b.id, b.revision, s); return b.id === 'ferret' ? l : { items: l.slice(0, 50), count: l.length } })
  on('integrations/import', 'integrations.manage', { shape: { revision: maybe(revision), review: maybe(id) }, wait: true }, async (b, s) => { const r = await links.importItems(b.revision, s, b.review); note(s, 'Ferret snapshot read', '', JSON.stringify(r)); return r })

  // People
  const person = u => need(get('SELECT * FROM users WHERE id=?', u), 'user_unavailable')
  const place = b => { for (const g of b.groups) need(get('SELECT 1 x FROM groups WHERE id=?', g), 'group_unavailable') }
  on('get users', 'users.manage', {}, (q, s) => ({ items: users.list(), roles: ROLES, sessions: [...users.sessions.values()].map(o => ({ ref: o.ref, name: o.name, role: o.role, start: o.start, last: o.last, here: o === s })), support: users.support.now(), idle_minutes: setting('idle_minutes', 15) }))
  on('users/add', 'users.manage', { shape: { name, role: one('admin', 'operator', 'household'), password: any, all_groups: flag, groups: list(id, 50) }, recent: true, status: 201, secret: true }, (b, s) => {
    const bad = weak(b.password); if (bad) refuse(400, bad)
    if (get('SELECT 1 FROM users WHERE name=?', b.name.trim()) || b.name.trim().toLowerCase() === 'support') refuse(409, 'name_in_use')
    place(b); const u = users.add(b.name.trim(), b.role, b.password, { allGroups: +(b.role === 'admin' || b.all_groups), groups: b.groups }); note(s, 'Person added', u, `${b.name.trim()}, ${b.role}`); return { id: u }
  })
  on('users/edit', 'users.manage', { shape: { id, role: one('admin', 'operator', 'household'), disabled: flag, all_groups: flag, groups: list(id, 50) }, recent: true }, (b, s) => {
    const u = person(b.id); if ((b.role !== 'admin' || b.disabled) && u.role === 'admin' && !u.disabled && users.lastAdmin(u.id)) refuse(409, 'last_administrator')
    place(b); run('UPDATE users SET role=?, disabled=?, all_groups=? WHERE id=?', b.role, b.disabled ? u.disabled ?? now() : null, +(b.role === 'admin' || b.all_groups), u.id)
    run('DELETE FROM user_groups WHERE user_id=?', u.id); for (const g of new Set(b.groups)) run('INSERT INTO user_groups VALUES(?,?)', u.id, g)
    users.close(o => o.user === u.id && o !== s); if (u.id === s.user) { s.role = b.role; s.all = !!(b.role === 'admin' || b.all_groups) }
    note(s, 'Person changed', u.id, `${u.name}, ${b.role}${b.disabled ? ', off' : ''}`); return { saved: true }
  })
  on('users/password', 'users.manage', { shape: { id, password: any }, recent: true, secret: true }, (b, s) => { const u = person(b.id); if (u.id === s.user) refuse(409, 'use_your_own_account_page'); const bad = weak(b.password); if (bad) refuse(400, bad); users.setPassword(u.id, b.password, 1); users.close(o => o.user === u.id); note(s, 'Temporary password set', u.id, u.name); return { saved: true } })
  on('users/delete', 'users.manage', { shape: { id }, recent: true }, (b, s) => { const u = person(b.id); if (u.id === s.user) refuse(409, 'not_yourself'); if (u.role === 'admin' && users.lastAdmin(u.id)) refuse(409, 'last_administrator'); users.close(o => o.user === u.id); run('DELETE FROM users WHERE id=?', u.id); note(s, 'Person deleted', u.id, u.name); return { deleted: true } })
  on('sessions/end', 'users.manage', { shape: { ref: id } }, (b, s) => { if (b.ref === s.ref) refuse(409, 'not_yourself'); users.close(o => o.ref === b.ref); note(s, 'Session ended', b.ref); return { ended: true } })
  on('support/start', 'users.manage', { shape: { minutes: one(15, 30, 60) }, recent: true, secret: true, status: 201 }, (b, s) => { const r = users.support.start(b.minutes, s.name); note(s, 'Support access opened', '', `${b.minutes} minutes, diagnostics only`); return r })
  on('support/end', 'users.manage', { shape: {} }, (b, s) => { users.support.end(); note(s, 'Support access ended'); return { ended: true } })

  // The server itself
  on('get backups', 'backups.manage', {}, () => ({ items: all('SELECT * FROM backups ORDER BY made DESC') }))
  on('backups/make', 'backups.manage', { shape: { passphrase: phrase }, recent: true, secret: true, status: 201, wait: true }, async (b, s) => { const r = saves.make(b.passphrase); note(s, 'Backup made', r.id, r.file); return r })
  on('backups/verify', 'backups.manage', { shape: { id, passphrase: phrase }, secret: true, wait: true }, async (b, s) => { const r = saves.verify(b.id, b.passphrase); note(s, 'Backup checked', b.id, r.result); return r })
  on('get backups/file', 'backups.manage', { raw: true }, q => ({ path: saves.path(q.id), name: saves.row(q.id).file, type: 'application/octet-stream' }))
  on('get diagnostics', 'diagnostics.view', {}, (q, s) => { const d = diagnostics(store, dirs, started, now); return { ...d, version, jobs: all('SELECT kind,state,started,ended,detail FROM jobs ORDER BY started DESC LIMIT 20'), devices: Object.fromEntries(fleet.visible(s).map((x, i) => [`device ${i + 1}`, { product: x.product, contact: fleet.contact(x), firmware: x.status ? JSON.parse(x.status).firmware : null }])) } })
  on('get audit', 'audit.view', {}, q => { const before = Number(q.before) || Number.MAX_SAFE_INTEGER, items = all('SELECT id,at,actor,action,ref,detail FROM audit WHERE id<? ORDER BY id DESC LIMIT 100', before); return { items, next: items.length === 100 ? items.at(-1).id : null, problem_at: store.auditProblem() } })
  on('get settings', 'view', {}, () => ({ idle_minutes: setting('idle_minutes', 15), site_name: setting('site_name', ''), version, device_checkins: dirs.device_listener, created_by: 'Robel' }))
  on('settings/save', 'settings.manage', { shape: { idle_minutes: whole(5, 60), site_name: text(0, 48) }, recent: true }, (b, s) => { set('idle_minutes', b.idle_minutes); set('site_name', b.site_name.trim()); note(s, 'Settings saved'); return { saved: true } })
  return table
}
