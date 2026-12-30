import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname } from 'node:path'
import { refuse, list, text, one } from './check.mjs'

export const source = one('off', 'manual', 'ferret')
export const categories = list(text(1, 40, /^[^:@\r\n\t]+$/), 30)
const uuid = text(36, 36, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
export const revision = v => v === 'legacy' || v === 'invalid' || uuid(v)
const invalid = Object.freeze({ source: 'off', revision: 'invalid', categories: Object.freeze([]) })

// Old installs have no source setting. Only a deliberate new choice leaves legacy mode.
export function selection(row) {
  let c
  try { c = JSON.parse(row.config) } catch { return invalid }
  if (!c || typeof c !== 'object' || Array.isArray(c) || ![0, 1].includes(row.enabled)) return invalid
  const legacy = !('source' in c || 'revision' in c)
  if (Object.keys(c).some(k => !['source', 'revision', 'categories'].includes(k))) return invalid
  if (!legacy && (!source(c.source) || !uuid(c.revision) || row.enabled !== +(c.source === 'ferret') || !categories(c.categories))) return invalid
  if (legacy && c.categories !== undefined && !list(text(1, 40), 30)(c.categories)) return invalid
  return Object.freeze({
    source: legacy ? row.enabled ? 'ferret' : 'manual' : c.source,
    revision: legacy ? 'legacy' : c.revision,
    categories: Object.freeze(c.categories ?? [])
  })
}

// The import root is operator-controlled. Reject links at the fixed subdirectory
// and leaf. Recheck the opened identity and bound reads even if the file grows.
export function fileInfo(file) {
  try {
    if (!lstatSync(dirname(file)).isDirectory()) return null
    const st = lstatSync(file, { bigint: true })
    return st.isFile() ? st : null
  } catch { return null }
}

export function snapshotFile(file) {
  const first = fileInfo(file)
  if (!first) refuse(409, 'snapshot_missing')
  const limit = 5 * 2 ** 20
  let fd
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const st = fstatSync(fd, { bigint: true })
    if (!st.isFile() || first.dev !== st.dev || first.ino !== st.ino) refuse(409, 'snapshot_missing')
    if (st.size > limit) refuse(409, 'answer_too_large')
    const bytes = Buffer.alloc(Number(st.size) + 1)
    let used = 0
    while (used < bytes.length) {
      const n = readSync(fd, bytes, used, bytes.length - used, null)
      if (!n) break
      used += n
    }
    const end = fstatSync(fd, { bigint: true }), path = fileInfo(file)
    if (used !== Number(st.size) || end.size !== st.size || end.ctimeNs !== st.ctimeNs ||
        path?.dev !== st.dev || path.ino !== st.ino) refuse(409, 'answer_not_understood')
    const raw = bytes.subarray(0, used)
    return { data: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)), digest: createHash('sha256').update(raw).digest('hex') }
  } catch (e) {
    if (e.status) throw e
    refuse(409, 'answer_not_understood')
  } finally { if (fd !== undefined) closeSync(fd) }
}
