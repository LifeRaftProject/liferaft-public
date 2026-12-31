// Local, optional owner review. No transport, persistence or publishing.
(() => {
'use strict'
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x)
const nameOK = x => typeof x === 'string' && x.length > 0 && x.length <= 96 &&
  x.trim() === x && !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(x)
const labels = new Map([
  ['normal', 'Normal reported'], ['limited', 'Limited service reported'],
  ['interrupted', 'Interruption reported'], ['unknown', 'Status unknown']
])
const incidents = new Map([
  ['ongoing', 'Incident reported ongoing'], ['resolved', 'Incident reported resolved'],
  ['unknown', 'Incident status unknown']
])
const time = x => Number.isSafeInteger(x) && x >= 0 && x <= 8640000000000000
const iso = x => time(x) ? new Date(x).toISOString() : null

function normalize(raw, component, source, now) {
  if (raw?.component !== component || raw.source !== source ||
      !labels.has(raw.status) || !incidents.has(raw.incident)) return null
  const { reportedAt, retrievedAt, expiresAt } = raw
  for (const t of [reportedAt, retrievedAt]) {
    if (t != null && (!time(t) || t > now)) return null
  }
  if (time(reportedAt) && time(retrievedAt) && reportedAt > retrievedAt) return null
  if (expiresAt != null && (!time(expiresAt) ||
      (time(reportedAt) && expiresAt <= reportedAt))) return null
  return { status: raw.status, incident: raw.incident, reportedAt, retrievedAt, expiresAt }
}

function row(component, source, input, now, maxAge) {
  const read = raw => normalize(raw, component, source, now)
  const prior = read(input?.prior)
  const latest = input?.latest
  const candidate = read(latest?.report)
  let report = prior
  let update = input?.prior == null ? 'No update supplied' : prior ? 'Prior report only' : 'Invalid prior report'
  let attemptedAt = null
  if (latest?.kind === 'failed') {
    update = 'Refresh failed'
    if (time(latest.at) && latest.at <= now && (!time(prior?.retrievedAt) || latest.at >= prior.retrievedAt))
      attemptedAt = iso(latest.at)
  } else if (latest != null) {
    if (latest.kind !== 'received' || !candidate) {
      update = 'Invalid report'
    } else if (prior && ['reportedAt', 'retrievedAt'].some(key =>
      time(prior[key]) && (!time(candidate[key]) || candidate[key] < prior[key]))) {
      update = 'Older or incomplete update'
    } else if (prior && prior.reportedAt === candidate.reportedAt &&
      ['status', 'incident', 'expiresAt'].some(key => candidate[key] !== prior[key])) {
      update = 'Conflicting update'
    } else {
      report = candidate
      update = 'Report received'
    }
  }
  const {status = 'unknown', incident = 'unknown', reportedAt, retrievedAt, expiresAt} = report ?? {}
  const freshness = !report ? 'No report' :
    time(expiresAt) && now >= expiresAt ? 'Expired' :
    time(reportedAt) && now - reportedAt >= maxAge ? 'Stale' :
    !time(reportedAt) || !time(retrievedAt) ? 'Age unknown' : 'Recent'
  return {
    source: source, reported: labels.get(status), incident: incidents.get(incident),
    reportedAt: iso(reportedAt), retrievedAt: iso(retrievedAt), expiresAt: iso(expiresAt),
    freshness, update, attemptedAt, retained: !!prior && report === prior
  }
}

function card({enabled, component, feeds, now, maxAge = 3600000} = {}) {
  if (enabled !== true) return null
  if (!nameOK(component) || !time(now) || !time(maxAge) || maxAge === 0)
    throw new RangeError('Invalid component, clock or age limit')
  const keys = Object.keys(feeds ?? {})
  if (!object(feeds) || keys.length > 12 || !keys.every(nameOK)) throw new RangeError('Invalid source list')
  const rows = keys.sort()
    .map(k => row(component, k, feeds[k], now, maxAge))
  const recent = rows.filter(r => r.freshness === 'Recent' && r.update === 'Report received')
  const disagree = (key, unknown) =>
    new Set(recent.map(r => r[key]).filter(value => value !== unknown)).size > 1
  const conflict = disagree('reported', labels.get('unknown')) ||
    disagree('incident', incidents.get('unknown')) || rows.some(r => r.update === 'Conflicting update')
  const known = recent.filter(r => r.reported !== labels.get('unknown'))
  const summary = conflict ? 'Reports disagree' : !known.length ? 'Current status unknown' :
    known.length !== rows.length ? 'Partial reports' : known[0].reported
  return {
    component: component, asOf: iso(now), maxAge, summary, rows,
    note: 'Unverified snapshot. Local connectivity and service reachability are unknown.'
  }
}

function weather(input, now) {
  const {area, coverage, messages, retrievedAt, maxAge} = input
  if (!nameOK(area) || !['complete','partial','unknown'].includes(coverage) ||
      !Array.isArray(messages) || messages.length > 64 || !time(now)) throw Error()
  const age = !time(retrievedAt) || retrievedAt > now || !time(maxAge) || !maxAge ?
    'Freshness unknown' : now - retrievedAt >= maxAge ? 'Stale' : 'Recently retrieved'
  // Canonical UTC instants here are integer milliseconds, not raw CAP strings.
  const key = m => {
    if (!nameOK(m?.sender) || !nameOK(m.identifier) || !time(m.sent)) throw Error()
    return JSON.stringify([m.sender,m.identifier,m.sent])
  }
  const rows = new Map()
  for (const message of messages) {
    const id = key(message)
    const {kind, refs, effectiveAt, expiresAt, summary} = message
    if (!['Alert','Update','Cancel'].includes(kind) || !nameOK(summary) ||
        !Array.isArray(refs) || refs.length > 16 || (kind === 'Alert' && refs.length) ||
        (effectiveAt != null && !time(effectiveAt)) ||
        (expiresAt != null && (!time(expiresAt) || expiresAt <= (effectiveAt ?? message.sent)))) throw Error()
    const targets = [...new Set(refs.map(key))].sort()
    const signature = JSON.stringify([kind,targets,effectiveAt,expiresAt,summary])
    const old = rows.get(id)
    if (old) {
      if (signature !== old.signature) old.conflict = true
      continue
    }
    rows.set(id,{id,kind,summary,sent:message.sent,sender:message.sender,identifier:message.identifier,
      targets,signature,effectiveAt,expiresAt,links:[],flags:[]})
  }
  const list = [...rows.values()].sort((a,b)=>b.sent-a.sent || (a.id < b.id ? -1 : 1))
  for (const m of list) {
    if (m.conflict) m.flags.push('Conflicting copies')
    if (m.sent > now || (time(retrievedAt) && m.sent > retrievedAt)) m.flags.push('Time inconsistent')
    if (m.kind !== 'Alert' && !m.targets.length) m.flags.push('Relationship unknown')
    if (m.flags.length) continue
    for (const target of m.targets) {
      const prior = rows.get(target)
      if (!prior) m.flags.push('Earlier message missing')
      else if (prior.conflict || prior.sent >= m.sent || prior.kind === 'Cancel')
        m.flags.push('Relationship uncertain')
      else prior.links.push(m.kind)
    }
  }
  const entries = list.map(m => {
    if (m.links.length > 1) m.flags.push('Competing references')
    else if (m.links.length) m.flags.push(m.links[0] === 'Cancel' ? 'Cancellation referenced' : 'Update referenced')
    const validity = time(m.expiresAt) && m.expiresAt <= now ? 'Report expired' :
      time(m.effectiveAt) && m.effectiveAt > now ? 'Not yet effective' :
      !time(m.effectiveAt) || !time(m.expiresAt) ? 'Validity unknown' : 'Expires ' + iso(m.expiresAt)
    return [m.sender,m.identifier,m.kind,iso(m.sent),m.conflict ? 'Conflicting text withheld' : m.summary,
      validity,...new Set(m.flags)].join(' · ')
  })
  const failed = input.failedAt == null ? [] : ['Last attempt failed: ' +
    (time(input.failedAt) && input.failedAt <= now && (!time(retrievedAt) || input.failedAt >= retrievedAt) ?
      iso(input.failedAt) : 'time unknown')]
  return [area + ' · Query coverage: ' + coverage + ' · Retrieved: ' + (iso(retrievedAt) ?? 'unknown') + ' · ' + age,
    'Unverified message history. References apply only to named reports. Current conditions unknown.',
    ...failed, ...(entries.length ? entries : ['No messages in this snapshot.'])]
}

function review(input, now) {
  if (!object(input) || input.schema !== 'liferaft-report-v1') throw Error()
  if (input.type === 'weather') return weather(input,now)
  if (input.type !== 'service') throw Error()
  const c = card({...input,now})
  if (!c) return ['Service display off']
  const stamp = x => x ?? 'unknown'
  return [c.component + ' · ' + c.summary,c.note,'Stale after ' + c.maxAge / 60000 + ' min',...c.rows.map(r =>
    [r.source,r.retained ? 'Previous report' : '',r.reported,r.incident,r.freshness,r.update,
      'Reported: ' + stamp(r.reportedAt),'Retrieved: ' + stamp(r.retrievedAt),
      'Expires: ' + stamp(r.expiresAt),r.attemptedAt && 'Attempted: ' + r.attemptedAt].filter(Boolean).join(' · '))]
}

function attach(doc) {
  const get = id => doc.getElementById(id)
  const picker = get('report-file'), results = get('report-results'), status = get('report-status')
  let generation = 0
  function clear() {
    generation++
    results.replaceChildren()
    status.textContent = ''
  }
  const panel = get('report-review')
  panel.addEventListener('toggle', () => {
    if (!panel.open) { clear(); picker.value = '' }
  })
  picker.addEventListener('change', async () => {
    clear()
    const file = picker.files[0], token = generation
    if (!file || !panel.open) return
    try {
      if (file.size > 65536) throw Error()
      const bytes = await file.arrayBuffer()
      if (token !== generation || !panel.open) return
      if (bytes.byteLength > 65536) throw Error()
      const input = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
      const now = Date.now()
      const lines = review(input,now)
      for (const line of lines) {
        const p = doc.createElement('p')
        p.textContent = line
        results.append(p)
      }
      status.textContent = 'Local review only · ' + iso(now)
    } catch {
      if (token === generation && panel.open) status.textContent = 'Cannot read this snapshot. Check its format and size.'
    }
  })
  get('review-controls').hidden = false
}
if (typeof module !== 'undefined') module.exports = {card, review, attach}
else attach(document)
})()
