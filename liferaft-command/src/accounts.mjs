// Who may sign in and what each role may do. Guests of a Life Raft never have an account here.
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import { sha } from './store.mjs'

export const secret = (n = 24) => randomBytes(n).toString('base64url')
const derive = (pw, salt) => scryptSync(pw.normalize('NFC'), salt, 32, { N: 65536, r: 8, p: 2, maxmem: 128 * 1024 * 1024 })
const MINUTE = 60000
export const RECENT = 15 * MINUTE, LONGEST = 480 * MINUTE

const HOUSEHOLD = ['view', 'inventory.view', 'incidents.respond']
const OPERATOR = [...HOUSEHOLD, 'inventory.edit', 'incidents.manage', 'actions.queue', 'content.view', 'alerts.manage', 'diagnostics.view']
const ADMIN = [...OPERATOR, 'devices.manage', 'groups.manage', 'content.manage', 'releases.manage', 'deployments.manage', 'users.manage', 'integrations.manage', 'backups.manage', 'audit.view', 'settings.manage', 'emergency']
export const ROLES = { admin: ADMIN, operator: OPERATOR, household: HOUSEHOLD, support: ['diagnostics.view'] }
export const may = (session, permission) => ROLES[session.role]?.includes(permission) ?? false

const words = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const code = () => Array.from(randomBytes(20), b => words[b % 32]).join('').replace(/(.{5})(?=.)/g, '$1-')
const bare = text => text.toUpperCase().replace(/[^A-Z2-9]/g, '')

export function weak(password) {
  if (typeof password !== 'string' || password.length < 15 || password.length > 256) return 'use_15_to_256_characters'
  if (/[\p{Cc}]/u.test(password)) return 'use_plain_characters'
  return new Set(password.toLowerCase()).size < 5 ? 'use_more_different_letters' : null
}

export function accounts(store, now) {
  const { get, all, run, audit } = store
  const sessions = new Map(), tries = new Map()
  let support = null
  const nobody = secret()
  const idle = () => store.setting('idle_minutes', 15) * MINUTE

  // Guessing is slow for each address, and a crowd of addresses is slow together.
  function busy(from) {
    const t = now()
    for (const [k, list] of tries) { const left = list.filter(a => t - a < MINUTE); if (left.length) tries.set(k, left); else tries.delete(k) }
    if ((tries.get(from)?.length ?? 0) >= 5 || (tries.get('*')?.length ?? 0) >= 30) return true
    for (const k of [from, '*']) tries.set(k, [...tries.get(k) ?? [], t])
    return false
  }
  const right = (user, password) => { const d = derive(password, user?.salt ?? nobody); return !!user && timingSafeEqual(d, user.digest) }
  function open(user, extra = {}) {
    const id = secret(), t = now(), s = { ref: randomUUID(), user: user.id, name: user.name, role: user.role, all: !!user.all_groups, start: t, last: t, auth: t, csrf: secret(), must_change: !!user.must_change, ...extra }
    sessions.set(id, s)
    return { id, s }
  }
  const close = test => { for (const [k, s] of sessions) if (test(s)) sessions.delete(k) }
  function of(id) {
    const t = now(), s = sessions.get(id)
    for (const [k, v] of sessions) if (v.until ? t >= v.until : t - v.last >= idle() || t - v.start >= LONGEST) sessions.delete(k)
    return s && sessions.has(id) ? s : null
  }
  const setPassword = (id, password, change = 0) => { const salt = secret(); run('UPDATE users SET salt=?, digest=?, must_change=? WHERE id=?', salt, derive(password, salt), change, id) }
  function newCodes(user) {
    run('DELETE FROM recovery WHERE user_id=?', user)
    const codes = Array.from({ length: 8 }, code)
    for (const c of codes) run('INSERT INTO recovery(user_id,digest) VALUES(?,?)', user, sha(bare(c)))
    return codes
  }
  const byName = name => name === undefined ? (all('SELECT * FROM users').length === 1 ? get('SELECT * FROM users') : undefined) : get('SELECT * FROM users WHERE name=?', String(name))
  return {
    sessions, of, open, close, busy, newCodes,
    calm: from => { tries.delete(from) },
    any: () => !!get('SELECT 1 FROM users'),
    add(name, role, password, { change = 1, allGroups = 1, groups = [] } = {}) {
      const id = randomUUID(), salt = secret()
      run('INSERT INTO users(id,name,role,salt,digest,created,must_change,all_groups) VALUES(?,?,?,?,?,?,?,?)', id, name, role, salt, derive(password, salt), now(), change, allGroups)
      for (const g of groups) run('INSERT INTO user_groups VALUES(?,?)', id, g)
      return id
    },
    signIn(name, password) { const u = byName(name); return right(u, password) && !u.disabled ? u : null },
    again: (s, password) => right(get('SELECT * FROM users WHERE id=?', s.user), password),
    setPassword,
    recover(name, typed, password) {
      const u = byName(name), row = u && !u.disabled && get('SELECT * FROM recovery WHERE user_id=? AND digest=? AND used IS NULL', u.id, sha(bare(String(typed))))
      if (!row) return null
      run('UPDATE recovery SET used=? WHERE id=?', now(), row.id)
      setPassword(u.id, password)
      close(s => s.user === u.id)
      return { ...u, must_change: 0 }
    },
    lastAdmin: id => !get("SELECT 1 FROM users WHERE role='admin' AND disabled IS NULL AND id<>?", id),
    list: () => all('SELECT id,name,role,created,disabled,must_change,all_groups FROM users ORDER BY name').map(u => ({ ...u, groups: all('SELECT group_id FROM user_groups WHERE user_id=?', u.id).map(g => g.group_id),
      codes_left: get('SELECT count(*) n FROM recovery WHERE user_id=? AND used IS NULL', u.id).n })),
    // One person who helps, for a short time, who sees diagnostics and nothing else.
    support: {
      start(minutes, by) { const text = code(); support = { digest: sha(bare(text)), until: now() + minutes * MINUTE, by, ref: randomUUID() }; close(s => s.role === 'support'); return { code: text, until: support.until } },
      end() { const was = !!support; support = null; close(s => s.role === 'support'); return was },
      now: () => support && now() < support.until ? { until: support.until, by: support.by, used: !!support.used } : null,
      enter(typed) {
        if (!support || support.used || now() >= support.until || sha(bare(String(typed))) !== support.digest) return null
        support.used = true
        return open({ id: 'support', name: 'Support', role: 'support', all_groups: 1 }, { until: support.until })
      }
    },
    audit
  }
}
