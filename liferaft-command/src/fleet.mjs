// Devices, how they check in, what they are asked to do, and what that says about readiness.
// A device always begins the conversation. Command never connects to one.
import { randomUUID, verify, sign, createPublicKey } from 'node:crypto'
import { sha } from './store.mjs'
import { secret } from './accounts.mjs'
import { fields, refuse, text, name, id, whole, number, flag, one, orNull, maybe, list, object } from './check.mjs'

const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
export const PRODUCTS = ['Pi', 'Mini']

// What a device can be asked for. "risk" needs the password again, and a typed confirmation from the page.
export const ACTIONS = {
  refresh_status: { params: {}, hours: 24 },
  self_test: { params: {}, hours: 72 },
  save_backup: { params: {}, hours: 72 },
  sync_content: { params: { profile_id: id }, hours: 168 },
  publish_notice: { params: { title: text(1, 80), message: text(1, 600), title_es: maybe(text(0, 80)), message_es: maybe(text(0, 600)), hours: whole(1, 168) }, hours: 24 },
  power_mode: { params: { mode: one('normal', 'balanced', 'saver') }, hours: 72 },
  guest_wifi: { params: { on: flag }, hours: 12, risk: true },
  restart: { params: {}, hours: 12, risk: true },
  stage_update: { params: { release: text(1, 80), sha256: text(64, 64, /^[0-9a-f]+$/) }, hours: 168, permission: 'releases.manage' },
  start_update: { params: { release: text(1, 80) }, hours: 24, risk: true, permission: 'releases.manage' }
}
const OPEN = "('queued','sent','accepted')"

const time = whole(1577836800, 4102444800)          // seconds, 2020 to 2100
const STATUS = {
  firmware: text(1, 44), board: text(1, 60), content_version: orNull(text(1, 80)), supports: list(v => Object.hasOwn(ACTIONS, v), 20), languages: list(text(2, 12, /^[a-z]{2}(-[A-Z]{2})?$/), 12),
  battery: object({ percent: orNull(whole(0, 100)), state: one('unknown', 'charging', 'discharging', 'external') }), undervoltage: orNull(flag),
  storage: orNull(object({ free_bytes: whole(0, 2 ** 50), total_bytes: whole(1, 2 ** 50) })), selftest: orNull(object({ at: orNull(time), passed: flag })),
  backup: orNull(object({ at: orNull(time), verified: flag })), restore_tested: orNull(time),
  radio: orNull(object({ network: one('meshtastic', 'meshcore', 'unknown'), usb: flag, firmware: flag, messaging: flag, transmits: orNull(flag) })), guest_wifi: orNull(flag), returned_update: orNull(text(1, 44))
}
const CHECKIN = { schema: one('liferaft.checkin/1'), counter: whole(1, Number.MAX_SAFE_INTEGER), clock: object({ unix: orNull(time), quality: one('set', 'unverified') }), next_seconds: whole(30, 30 * 86400), sleeping: flag,
  status: object(STATUS), acks: list(object({ id, state: one('accepted', 'done', 'failed', 'refused'), detail: maybe(text(0, 200)) }), 50) }

export function fleet(store, now, keys) {
  const { all, get, run, audit } = store
  const pending = new Map()
  let claims = []

  const alertScope = `(? OR (a.device_id <> '' AND EXISTS (
    SELECT 1 FROM group_devices g JOIN user_groups u ON u.group_id=g.group_id
    WHERE g.device_id=a.device_id AND u.user_id=?)))`
  const alertArgs = s => [s.all ? 1 : 0, s.all ? null : s.user]
  const inScope = (s, device) => s.all || !!get('SELECT 1 FROM group_devices g JOIN user_groups u ON u.group_id=g.group_id WHERE g.device_id=? AND u.user_id=?', device, s.user)
  const mine = (s, device) => { const d = get('SELECT * FROM devices WHERE id=?', device); if (!d || !inScope(s, d.id)) refuse(404, 'device_unavailable'); return d }

  // Sleeping is a plan that a device told us about. It only becomes "missed" when it didn't come back in time.
  function contact(d, t = now()) {
    if (d.revoked) return 'revoked'
    if (!d.seen) return 'never'
    const slack = Math.max(5 * MINUTE, (d.next_at - d.seen) * (d.sleeping ? 0.25 : 1.5))
    if (t <= d.next_at) return d.sleeping ? 'sleeping' : 'online'
    if (t <= d.next_at + slack) return d.sleeping ? 'sleeping' : 'late'
    return 'missed'
  }
  function readiness(d, t = now()) {
    const s = d.status && JSON.parse(d.status), c = contact(d, t), out = []
    const add = (check, state, at = null, why = '') => out.push({ check, state, at, why })
    const age = at => t - at * 1000, dated = (at, days) => at && age(at) >= -DAY && age(at) <= days * DAY
    add('contact', { online: 'good', sleeping: 'good', late: 'attention', missed: 'bad', never: 'unknown', revoked: 'bad' }[c], d.seen, c)
    if (!s) { for (const k of ['self_test', 'backup', 'restore', 'power', 'clock', 'content', 'storage']) add(k, 'unknown', null, 'never_reported'); return out }
    const old = c === 'missed' || c === 'revoked'            // what it said last may no longer be true
    const say = (k, good, bad, at, why) => add(k, old ? 'unknown' : good ? 'good' : bad ? 'bad' : 'attention', at ? at * 1000 : d.seen, old ? 'out_of_date' : why)
    if (!s.selftest) add('self_test', 'unknown', null, 'no_record'); else if (!s.selftest.at) add('self_test', 'unknown', null, 'no_date'); else say('self_test', s.selftest.passed && dated(s.selftest.at, 30), !s.selftest.passed, s.selftest.at, !s.selftest.passed ? 'failed' : dated(s.selftest.at, 30) ? 'passed' : 'too_old')
    if (!s.backup) add('backup', 'unknown', null, 'no_record'); else if (!s.backup.at) add('backup', 'unknown', null, 'no_date'); else say('backup', s.backup.verified && dated(s.backup.at, 90), false, s.backup.at, !s.backup.verified ? 'not_checked' : dated(s.backup.at, 90) ? 'verified' : 'too_old')
    if (!s.restore_tested) add('restore', 'unknown', null, 'never_tried'); else say('restore', dated(s.restore_tested, 365), false, s.restore_tested, dated(s.restore_tested, 365) ? 'tried' : 'too_old')
    const p = s.battery.percent
    if (s.undervoltage) say('power', false, true, null, 'undervoltage')
    else if (s.battery.state === 'external' && p === null) say('power', true, false, null, 'external')
    else if (p === null) add('power', 'unknown', null, 'not_measured')
    else say('power', p >= 40 || s.battery.state === 'charging', p < 15 && s.battery.state !== 'charging', null, s.battery.state)
    if (s.clock.quality !== 'set' || !s.clock.unix) add('clock', old ? 'unknown' : 'attention', d.seen, 'unverified'); else say('clock', Math.abs(s.clock.unix * 1000 - d.seen) < 5 * MINUTE, false, null, Math.abs(s.clock.unix * 1000 - d.seen) < 5 * MINUTE ? 'right' : 'wrong')
    const wanted = store.setting('content_version', null)
    if (!wanted || !s.content_version) add('content', 'unknown', null, wanted ? 'never_reported' : 'no_target'); else say('content', s.content_version === wanted, false, null, s.content_version === wanted ? 'current' : 'older')
    if (!s.storage) add('storage', 'unknown', null, 'not_measured'); else { const left = s.storage.free_bytes / s.storage.total_bytes; say('storage', left >= 0.1, left < 0.03, null, left >= 0.1 ? 'enough' : 'low') }
    return out
  }
  const verdict = list => list.some(c => c.state === 'bad') ? 'bad' : list.some(c => c.state === 'attention') ? 'attention' : list.some(c => c.state === 'unknown') ? 'unknown' : 'good'

  function shown(d, t = now()) {
    const checks = readiness(d, t), s = d.status ? JSON.parse(d.status) : null
    return { id: d.id, name: d.name, product: d.product, fingerprint: d.fingerprint, enrolled: d.enrolled, revoked: d.revoked, notes: d.notes, seen: d.seen, next_at: d.next_at, contact: contact(d, t), status: s,
      groups: all('SELECT group_id FROM group_devices WHERE device_id=?', d.id).map(g => g.group_id), readiness: verdict(checks) === 'unknown' ? 'UNKNOWN' : verdict(checks).toUpperCase(), checks,
      waiting: get(`SELECT count(*) n FROM actions WHERE device_id=? AND state IN ${OPEN}`, d.id).n }
  }
  const visible = s => all('SELECT * FROM devices ORDER BY enrolled DESC').filter(d => inScope(s, d.id))
  const actionShown = a => ({ id: a.id, batch: a.batch, device_id: a.device_id, type: a.type, params: JSON.parse(a.params), created: a.created, created_by: a.created_by, expires: a.expires, state: a.state, attempts: a.attempts, most: a.most, sent_at: a.sent_at, ended: a.ended, detail: a.detail })

  function finish(a, state, detail = '') { run('UPDATE actions SET state=?, ended=?, detail=? WHERE id=?', state, now(), detail, a.id) }
  function expire() {
    for (const a of all(`SELECT * FROM actions WHERE state IN ${OPEN} AND expires<=?`, now())) {
      // Nobody knows whether something that was handed over has happened.
      finish(a, 'expired', a.state === 'queued' ? 'never_sent' : 'no_answer')
      audit('system', 'Action expired', a.id, a.type)
    }
  }

  function alarm(device, kind, level, on, detail = '') {
    const open = get('SELECT * FROM alerts WHERE kind=? AND device_id IS ? AND closed IS NULL', kind, device)
    if (on && !open) run('INSERT INTO alerts(id,device_id,kind,level,detail,opened) VALUES(?,?,?,?,?,?)', randomUUID(), device, kind, level, detail, now())
    else if (on && (open.detail !== detail || open.level !== level)) run('UPDATE alerts SET detail=?, level=? WHERE id=?', detail, level, open.id)
    else if (!on && open) run('UPDATE alerts SET closed=? WHERE id=?', now(), open.id)
  }
  function sweep() {
    expire()
    const t = now()
    for (const d of all('SELECT * FROM devices')) {
      const c = contact(d, t), s = d.status && JSON.parse(d.status), live = c !== 'missed' && c !== 'revoked' && s
      alarm(d.id, 'missed_checkin', 'bad', c === 'missed')
      // Without news from it, an old alert stays as it is.
      if (c === 'missed') continue
      const p = s?.battery.percent ?? null, low = !!live && p !== null && p < 25 && s.battery.state !== 'charging'
      alarm(d.id, 'battery_low', p !== null && p < 15 ? 'bad' : 'attention', low, low ? String(p) : '')
      alarm(d.id, 'undervoltage', 'bad', !!live && s.undervoltage === true)
      alarm(d.id, 'selftest_failed', 'bad', !!live && s.selftest?.passed === false)
      alarm(d.id, 'storage_low', 'attention', !!live && !!s.storage && s.storage.free_bytes / s.storage.total_bytes < 0.1)
      alarm(d.id, 'update_returned', 'attention', !!live && !!s.returned_update, live && s.returned_update || '')
    }
  }

  function serverKeyOf() { return keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') }
  const signed = (d, headers, raw, purpose) => {
    const sig = headers['x-life-raft-signature']
    if (typeof sig !== 'string' || sig.length > 200) return false
    try { return verify(null, Buffer.concat([Buffer.from(`liferaft-${purpose}-v1\n`), raw]), createPublicKey({ key: Buffer.from(d.public_key, 'base64'), type: 'spki', format: 'der' }), Buffer.from(sig, 'base64')) } catch { return false }
  }
  // One answer for every reason, so that nobody learns which devices exist.
  function device(headers, raw, purpose) {
    const d = get('SELECT * FROM devices WHERE id=? AND revoked IS NULL', String(headers['x-life-raft-device'] ?? ''))
    if (!d || !signed(d, headers, raw, purpose)) refuse(403, 'device_denied')
    return d
  }
  const answer = (purpose, body) => { const bytes = Buffer.from(JSON.stringify(body)); return { bytes, signature: sign(null, Buffer.concat([Buffer.from(`liferaft-${purpose}-answer-v1\n`), bytes]), keys.privateKey).toString('base64') } }

  function checkin(headers, raw, b) {
    const d = device(headers, raw, 'checkin')
    fields(b, CHECKIN)
    // A copy of an older check-in changes nothing.
    if (b.counter <= d.counter) refuse(409, 'counter_already_used', { counter: String(d.counter) })
    const t = now(), first = !d.seen
    for (const ack of b.acks) {
      const a = get('SELECT * FROM actions WHERE id=? AND device_id=?', ack.id, d.id)
      // The deadline is authoritative even if the periodic expiry sweep has not run yet.
      if (!a || a.expires <= t || !['sent', 'accepted'].includes(a.state)) continue
      if (ack.state === 'accepted') { run("UPDATE actions SET state='accepted', detail=? WHERE id=?", ack.detail ?? '', a.id); continue }
      finish(a, ack.state, ack.detail ?? '')
      audit('device', `Action ${ack.state}`, a.id, `${a.type}, ${d.name}`)
    }
    run('UPDATE devices SET counter=?, seen=?, next_at=?, sleeping=?, status=? WHERE id=?', b.counter, t, t + b.next_seconds * 1000, b.sleeping ? 1 : 0, JSON.stringify({ ...b.status, clock: b.clock }), d.id)
    const last = get('SELECT at FROM samples WHERE device_id=? ORDER BY at DESC LIMIT 1', d.id)
    if (!last || t - last.at >= 10 * MINUTE) run('INSERT INTO samples VALUES(?,?,?,?,?)', d.id, t, b.status.battery.percent, b.status.battery.state, b.status.undervoltage === null ? null : +b.status.undervoltage)
    run('DELETE FROM samples WHERE device_id=? AND at<?', d.id, t - 30 * DAY)
    if (first) audit('device', 'First check-in', d.id, d.name)
    sweep()
    const list = []
    for (const a of all("SELECT * FROM actions WHERE device_id=? AND state IN ('queued','sent') ORDER BY created, rowid LIMIT 10", d.id)) {
      // It is handed over again until the device says something about it. A device does each number only once.
      if (a.attempts >= a.most) { finish(a, 'failed', 'no_answer'); audit('system', 'Action failed', a.id, `${a.type}, ${d.name}`); continue }
      run("UPDATE actions SET state='sent', attempts=attempts+1, sent_at=? WHERE id=?", t, a.id)
      list.push({ id: a.id, type: a.type, params: JSON.parse(a.params), expires_in: Math.floor((a.expires - t) / 1000) })
    }
    return answer('checkin', { schema: 'liferaft.checkin-answer/1', counter: b.counter, server_time: Math.floor(t / 1000), actions: list })
  }

  return {
    pending, inScope, mine, shown, visible, contact, readiness, verdict, sweep, alarm, device, answer, checkin, actionShown, serverKeyOf,
    tidy() { for (const [k, v] of pending) if (now() >= v.until) pending.delete(k) },
    token(product, request) {
      if (pending.size >= 8) refuse(409, 'cancel_unused_codes')
      const token_id = randomUUID(), pairing_code = secret(), until = now() + 600000
      pending.set(token_id, { digest: sha(pairing_code), until, product, request })
      // With the number of this server's key, a device can tell another server in the same network apart.
      return { token_id, pairing_code, expires_at: until, server_fingerprint: sha(Buffer.from(serverKeyOf(), 'base64')) }
    },
    // A claim can't approve itself. Somebody has to compare the number with what the device shows.
    claim(b) {
      const t = now()
      claims = claims.filter(a => t - a < MINUTE)
      if (claims.length >= 30) refuse(429, 'too_many_claims')
      claims.push(t)
      const p = pending.get(b.token_id)
      if (!p || p.fingerprint || typeof b.pairing_code !== 'string' || !/^[\w-]{32}$/.test(b.pairing_code) || sha(b.pairing_code) !== p.digest) refuse(403, 'claim_denied')
      let der, key, good
      try {
        der = Buffer.from(b.public_key, 'base64'); key = createPublicKey({ key: der, type: 'spki', format: 'der' })
        good = key.asymmetricKeyType === 'ed25519' && der.equals(key.export({ type: 'spki', format: 'der' })) && verify(null, Buffer.from(['liferaft-command-v1', b.token_id, b.pairing_code, p.product].join('\n')), key, Buffer.from(b.signature, 'base64'))
      } catch { refuse(400, 'invalid_key_or_proof') }
      if (!good) refuse(403, 'proof_denied')
      p.key = der.toString('base64'); p.fingerprint = sha(der); delete p.digest
      return { fingerprint: p.fingerprint }
    },
    // The device asks whether it was approved. It learns its number and the key that signs every answer from here.
    claimed(headers, raw, b) {
      const d = get('SELECT * FROM devices WHERE token=? AND revoked IS NULL', String(b.token_id)), p = pending.get(b.token_id)
      const key = d?.public_key ?? p?.key
      if (!key || !signed({ public_key: key }, headers, raw, 'claim')) refuse(403, 'claim_denied')
      return d ? { state: 'approved', device_id: d.id, server_key: serverKeyOf() } : { state: 'waiting' }
    },
    commit(b) {
      const p = pending.get(b.token_id)
      if (!p) refuse(410, 'code_expired_or_used')
      if (!p.fingerprint || b.confirmed_fingerprint !== p.fingerprint || !name(b.name)) refuse(400, 'check_name_and_fingerprint')
      const device = randomUUID()
      if (!run('INSERT OR IGNORE INTO devices(id,name,product,fingerprint,public_key,enrolled,token) VALUES(?,?,?,?,?,?,?)', device, b.name.trim(), p.product, p.fingerprint, p.key, now(), b.token_id).changes) refuse(409, 'key_already_registered')
      pending.delete(b.token_id)
      return { device: { id: device, name: b.name.trim(), fingerprint: p.fingerprint } }
    },
    revoke(device) {
      if (!run('UPDATE devices SET revoked=? WHERE id=? AND revoked IS NULL', now(), device).changes) refuse(404, 'device_unavailable')
      for (const a of all(`SELECT * FROM actions WHERE device_id=? AND state IN ${OPEN}`, device)) finish(a, 'cancelled', 'device_revoked')
      sweep()
    },
    // Says for each device what would happen, without doing anything.
    preview(s, targets, type, params) {
      const kind = Object.hasOwn(ACTIONS, type) ? ACTIONS[type] : refuse(400, 'unknown_action')
      fields(params, kind.params)
      return [...new Set(targets)].map(device => {
        const d = mine(s, device), status = d.status && JSON.parse(d.status), c = contact(d)
        const why = d.revoked ? 'revoked' : !status ? 'never_checked_in' : !status.supports.includes(type) ? 'not_supported' : get(`SELECT 1 FROM actions WHERE device_id=? AND type=? AND state IN ${OPEN}`, d.id, type) ? 'already_waiting' : null
        return { device_id: d.id, name: d.name, contact: c, possible: !why, why, expected: why ? null : Math.max(d.next_at, now()) }
      })
    },
    queue(s, targets, type, params, hours) {
      const list = this.preview(s, targets, type, params), batch = randomUUID(), kind = ACTIONS[type]
      const no = list.filter(d => !d.possible)
      if (!list.length || no.length) refuse(409, 'not_possible_for_all', Object.fromEntries(no.map(d => [d.device_id, d.why])))
      const until = now() + Math.min(hours ?? kind.hours, 720) * HOUR
      const made = list.map(d => { const a = randomUUID(); run('INSERT INTO actions(id,batch,device_id,type,params,created,created_by,expires,state,most) VALUES(?,?,?,?,?,?,?,?,?,?)', a, batch, d.device_id, type, JSON.stringify(params), now(), s.name, until, 'queued', 5); audit(s.name, 'Action queued', a, `${type}, ${d.name}`); return a })
      return made.map(a => actionShown(get('SELECT * FROM actions WHERE id=?', a)))
    },
    cancel(s, action) {
      const a = get('SELECT * FROM actions WHERE id=?', action)
      if (!a || !inScope(s, a.device_id)) refuse(404, 'action_unavailable')
      // What a device already has can't be called back.
      if (a.state !== 'queued') refuse(409, ['sent', 'accepted'].includes(a.state) ? 'device_already_has_it' : 'action_already_ended')
      finish(a, 'cancelled', 'by_person'); audit(s.name, 'Action cancelled', a.id, a.type)
      return actionShown(get('SELECT * FROM actions WHERE id=?', a.id))
    },
    actions(s, device) {
      const rows = device ? all('SELECT * FROM actions WHERE device_id=? ORDER BY created DESC, rowid DESC LIMIT 100', mine(s, device).id) : all('SELECT * FROM actions ORDER BY created DESC, rowid DESC LIMIT 300').filter(a => inScope(s, a.device_id))
      return rows.map(actionShown)
    },
    alerts(s) {
      return all(`SELECT a.*, d.name AS device FROM alerts a LEFT JOIN devices d ON d.id=a.device_id
        WHERE ${alertScope} ORDER BY a.closed IS NOT NULL, a.opened DESC LIMIT 300`, ...alertArgs(s))
    },
    openAlertCount(s) {
      return get(`SELECT count(*) AS n FROM alerts a WHERE a.closed IS NULL AND ${alertScope}`, ...alertArgs(s)).n
    }
  }
}
