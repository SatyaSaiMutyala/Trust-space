/* Trust Legal (contracts) link.
 *   In:  Trust Legal reads the property list (name + site code) for its "Property" field — routes/legal.js.
 *   Out: a property's Contracts tab reads the contracts filed under that property in Trust Legal, and opens their
 *        documents through here, so the shared key never reaches the browser.
 * Trust Legal's side: GET /api/truspace/contracts?property_id=, /api/truspace/contracts/:id,
 * /api/truspace/contracts/:id/document and /api/truspace/contracts/:id/files/:fileId — all with X-Api-Key. */
import crypto from 'node:crypto'
import { Readable } from 'node:stream'
import { env } from '../config/env.js'
import { models } from '../models/index.js'

export const trustLegalOn = () => !!(env.trustlegal.url && env.trustlegal.apiKey)

/** Is this the shared key Trust Legal sends? */
export function trustLegalKeyOk(given) {
  const want = env.trustlegal.apiKey
  if (!want || !given) return false
  const a = Buffer.from(String(given)), b = Buffer.from(want)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

/** Every property (not in Trash) for Trust Legal's dropdown: [{ id, code, name, city, state, branch, status }]. */
export async function propertiesForLegal() {
  const rows = await models.properties.find({}, { name: 1, code: 1, city: 1, state: 1, branch: 1, status: 1 }).sort({ name: 1 }).lean()
  return rows.map(p => ({ id: String(p._id), code: p.code || '', name: p.name || '', city: p.city || '', state: p.state || '', branch: p.branch || '', status: p.status || '' }))
}

/** One property with what a Real Estate & Facilities contract needs, for Trust Legal to fill its Create Contract form:
 *  the premises, the current (latest non-draft, else latest) lease's terms and its owners. No bank details. */
export async function propertyDetailsForLegal(id) {
  const P = await models.properties.findById(id).lean().catch(() => null)
  if (!P) return null
  const leases = await models.leases.find({ propertyId: String(P._id) }).sort({ start: -1 }).lean()
  const L = leases.find(l => l.status !== 'Draft') || leases[0] || null
  const ownerRows = L ? (L.owners?.length ? L.owners : [{ ownerId: L.ownerId }]) : (P.ownerId ? [{ ownerId: P.ownerId }] : [])
  const ids = [...new Set(ownerRows.map(o => o.ownerId).filter(Boolean))]
  const found = ids.length ? await models.owners.find({ _id: { $in: ids } }).lean() : []
  const byId = new Map(found.map(o => [String(o._id), o]))
  const owners = ids.map(i => byId.get(String(i))).filter(o => o && o.party !== 'Maintenance').map(o => {
    const a = o.addr || {}
    return {
      name: o.name || '', kind: o.kind || '', pan: o.pan || '', gstin: o.gstin || '', email: o.email || '', phone: o.phone || o.whatsapp || '',
      address: [a.line, a.city, a.state, a.pin].filter(Boolean).join(', '),
    }
  })
  const months = (a, b) => { if (!a || !b) return null; const [y1, m1, d1] = a.split('-').map(Number), [y2, m2, d2] = b.split('-').map(Number); return Math.round((y2 - y1) * 12 + (m2 - m1) + (d2 + 1 - d1) / 30.44) }
  return {
    property: {
      id: String(P._id), code: P.code || '', name: P.name || '', type: P.type || '', address: P.address || '', city: P.city || '', state: P.state || '',
      area: P.area || null, floors: P.floors || '', branch: P.branch || '', status: P.status || '',
    },
    lease: L ? {
      ref: L.ref || '', status: L.status || '', start: L.start || '', end: L.end || '', termMonths: months(L.start, L.end),
      lockIn: L.lockIn ?? null, lockInLessor: L.lockInLessor ?? null, notice: L.notice ?? null, noticeLessor: L.noticeLessor ?? null,
      rent: +L.rent || 0, deposit: +L.deposit || 0, advanceRent: +L.advanceRent || 0,
      maint: L.maintType === 'Fixed monthly' ? (+L.maint || 0) : 0, maintType: L.maintType || '', elec: L.elec || '',
      escPct: L.escPct ?? null, escEvery: L.escEvery ?? null, escType: L.escType || '',
      fitout: L.fitout ?? 0, dueDay: L.dueDay ?? null, payTiming: L.payTiming || '',
      gstMode: L.gstMode || '', tds: !!L.tds, stamp: +L.stamp || 0, registered: !!L.registered,
    } : null,
    owners,
  }
}

const off = () => Object.assign(new Error('Trust Legal is not connected (set TRUSTLEGAL_URL and TRUSTLEGAL_API_KEY).'), { status: 503 })
const base = () => env.trustlegal.url.replace(/\/+$/, '') + '/api/truspace'

async function call(path, accept = 'application/json') {
  if (!trustLegalOn()) throw off()
  let res
  try {
    res = await fetch(base() + path, { headers: { Accept: accept, 'X-Api-Key': env.trustlegal.apiKey }, signal: AbortSignal.timeout(env.trustlegal.timeoutMs) })
  } catch (e) {
    throw Object.assign(new Error(`Trust Legal could not be reached (${e.name === 'TimeoutError' ? 'timed out' : e.message}).`), { status: 502 })
  }
  return res
}

async function json(path) {
  const res = await call(path)
  let j = {}; try { j = await res.json() } catch { /* not json */ }
  if (res.status === 404) throw Object.assign(new Error(j.error || 'That contract is not in Trust Legal.'), { status: 404 })
  if (!res.ok || !j.ok) throw Object.assign(new Error(j.error || `Trust Legal answered HTTP ${res.status}.`), { status: 502 })
  return j.data
}

/** The contracts filed under one property in Trust Legal (newest first). */
export const legalContracts = propertyId => json(`/contracts?property_id=${encodeURIComponent(propertyId)}`)
/** One contract with everything entered when it was created. */
export const legalContract = id => json(`/contracts/${encodeURIComponent(id)}`)

/** Stream a contract's document (what = 'document') or one of its files (what = 'files/<id>') to the browser. */
export async function pipeLegalFile(id, what, res, download) {
  const r = await call(`/contracts/${encodeURIComponent(id)}/${what}${download ? '?download=1' : ''}`, '*/*')
  if (!r.ok) {
    let msg = ''; try { msg = (await r.json()).error || '' } catch { /* not json */ }
    throw Object.assign(new Error(msg || (r.status === 404 ? 'That document is not in Trust Legal.' : `Trust Legal answered HTTP ${r.status}.`)), { status: r.status === 404 ? 404 : 502 })
  }
  for (const h of ['content-type', 'content-length', 'content-disposition']) { const v = r.headers.get(h); if (v) res.setHeader(h, v) }
  res.setHeader('Cache-Control', 'private, no-store')
  Readable.fromWeb(r.body).pipe(res)
}
