// What a request may contain. Anything that isn't listed is refused, so a typing mistake never passes silently.
export class Refusal extends Error { constructor(status, code, fields = {}) { super(code); this.status = status; this.fields = fields } }
export const refuse = (status, code, fields) => { throw new Refusal(status, code, fields) }

export const text = (least, most, re) => v => typeof v === 'string' && v.trim().length >= least && v.length <= most && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(v) && (!re || re.test(v))
export const name = text(1, 48, /^[\p{L}\p{N} .,'’_()&+-]+$/u)
export const id = v => typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v)
export const whole = (least, most) => v => Number.isSafeInteger(v) && v >= least && v <= most
export const number = (least, most) => v => typeof v === 'number' && Number.isFinite(v) && v >= least && v <= most
export const flag = v => typeof v === 'boolean'
export const one = (...of) => v => of.includes(v)
export const orNull = test => v => v === null || test(v)
export const maybe = test => Object.assign(v => v === undefined || test(v), { optional: true })
export const list = (test, most = 200) => v => Array.isArray(v) && v.length <= most && v.every(test)
export const object = shape => v => { try { fields(v, shape); return true } catch { return false } }
export const any = () => true

export function fields(body, shape, loose = false) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) refuse(400, 'invalid_body')
  const wrong = {}
  for (const [k, test] of Object.entries(shape)) if (!(k in body) ? !test.optional : !test(body[k])) wrong[k] = k in body ? 'invalid' : 'missing'
  if (!loose) for (const k of Object.keys(body)) if (!Object.hasOwn(shape, k)) wrong[k] = 'unknown'
  if (Object.keys(wrong).length) refuse(400, 'check_these_fields', wrong)
  return body
}
