/*
 * Rent & maintenance invoices → AIMS (Overheads → Service Receipts), and their status back.
 *
 * SEND      POST {AIMS_URL}/api/export/truspace/invoice/            X-Api-Key: AIMS_API_KEY
 *   Each rent and maintenance invoice from AIMS_FROM on is sent once, as it is generated (the 1st for advance leases, the
 *   last day of the month for arrears leases). AIMS books it as a Service Order and a Service Receipt (SRN) against the AIMS service the
 *   lease, owner and type are mapped to, with the figures worked out here. The SRN then goes on to Ledger Trace from AIMS,
 *   where it is approved and paid. The TruSpace invoice id is the key there: sending again never books a second one.
 *   A send that fails is kept on the invoice (aims.error) for "Send again to AIMS".
 *
 * STATUS    GET {AIMS_URL}/api/export/truspace/status/?id=…         (Ledger Trace → AIMS SRN → here)
 *   Asked every hour, and whenever someone presses "Check status". The invoice follows: status, paid date, UTR, amount.
 *
 * MAPPING   lease.aims = { "<ownerId>|Rent": { no: 'SVC-RNT-FAC-0001', provider } } — set only by /api/aims/links.
 *
 * Months before AIMS_FROM are never sent on their own: they stay with the direct Ledger Trace link (services/ledgertrace.js).
 * One of them can still be sent by hand ("Send to AIMS" on the invoice) when it is not in Ledger Trace yet.
 */
import { env } from '../config/env.js'
import { models } from '../models/index.js'
import { notify } from './notify.js'
import { makeCtx, schedRow } from '../../../shared/calc/index.js'
import { deriveInvoice } from '../resources/derive.js'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const perLabel = p => (p ? `${MONTHS[+p.slice(5, 7) - 1]} ${p.slice(0, 4)}` : '')
const perAdd = (p, n) => new Date(Date.UTC(+p.slice(0, 4), +p.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7)
const perEnd = p => new Date(Date.UTC(+p.slice(0, 4), +p.slice(5, 7), 0)).toISOString().slice(0, 10)
const todayIST = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)
const SYSTEM = { _id: 'aims', name: 'AIMS', role: 'system' }

export const AIMS_TYPES = ['Rent', 'Maintenance']
export const aimsOn = () => !!(env.aims.url && env.aims.apiKey)
/** The first month that goes to AIMS. */
export const aimsFrom = () => env.aims.from
/** Is this month's rent and maintenance handled through AIMS (and so never sent straight to Ledger Trace)? */
export const viaAims = inv => aimsOn() && AIMS_TYPES.includes(inv?.type) && inv.period >= aimsFrom()
export const linkKey = (ownerId, type) => `${ownerId}|${type}`

/** May this invoice go to AIMS? Returns the reason it may not, or ''. */
export function cannotSend(inv) {
  if (!inv) return 'Invoice not found.'
  if (!AIMS_TYPES.includes(inv.type)) return 'Only rent and maintenance invoices go to AIMS.'
  if (inv.aims?.srn) return `Already in AIMS as ${inv.aims.srn}.`
  if (inv.lt?.ref) return `Already in Ledger Trace as ${inv.lt.ref}.`
  if (inv.status === 'Paid') return 'This invoice is already paid.'
  if (inv.status === 'Rejected') return 'A rejected invoice is not sent.'
  return ''
}

/** One call to AIMS. Throws an Error; .down = AIMS itself is unreachable or broken (not a refusal of this one invoice). */
async function ask(path, { body, params } = {}) {
  if (!aimsOn()) throw Object.assign(new Error('AIMS is not connected (set AIMS_URL and AIMS_API_KEY).'), { down: true, status: 503 })
  const url = env.aims.url.replace(/\/+$/, '') + '/api/export/truspace/' + path + (params ? '?' + params : '')
  let res
  try {
    res = await fetch(url, {
      method: body ? 'POST' : 'GET', headers: { Accept: 'application/json', 'X-Api-Key': env.aims.apiKey, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(env.aims.timeoutMs),
    })
  } catch (e) {
    throw Object.assign(new Error(e.name === 'TimeoutError' ? 'AIMS did not answer in time.' : 'AIMS could not be reached.'), { down: true, status: 502 })
  }
  let j = {}; try { j = await res.json() } catch { /* not json */ }
  if (res.ok && j.ok) return j
  if (res.status === 404) throw Object.assign(new Error('This AIMS does not take TruSpace invoices yet — update AIMS first.'), { down: true, status: 502 })
  throw Object.assign(new Error(j.error || `AIMS answered HTTP ${res.status}`), { down: ![400, 409].includes(res.status), status: res.status === 400 || res.status === 409 ? 400 : 502 })
}

async function payloadOf(inv, L, link, by) {
  const [O, P] = await Promise.all([models.owners.findById(inv.ownerId).lean(), models.properties.findById(inv.propertyId).lean()])
  const first = `${inv.period}-01`, last = perEnd(inv.period)
  return {
    invoiceId: inv._id, number: inv.number, type: inv.type, voucher: !!inv.voucher, service: link.no, by,
    period: inv.period, periodFrom: L.start > first && L.start <= last ? L.start : first, periodTo: L.end < last && L.end >= first ? L.end : last,
    payMode: L.payTiming === 'Arrears' ? 'Arrears' : 'Advance', date: inv.date, dueDate: inv.dueDate,
    base: inv.base, gst: inv.gst || 0, gstMode: inv.voucher ? 'None' : inv.gst ? 'Forward' : inv.rcm ? 'RCM' : 'None', total: inv.total, net: inv.net,
    tds: { section: O && !O.pan ? '206AA' : '194I', rate: inv.tdsRate ?? (inv.base ? Math.round((inv.tds || 0) * 10000 / inv.base) / 100 : 0), amount: inv.tds || 0 },
    desc: inv.desc || '', owner: { name: O?.name || inv.ownerId, gstin: O?.gstin || '' },
    property: { code: P?.code || '', name: P?.name || '' }, lease: { ref: L.ref || '' },
  }
}

/** Keep "not sent" on the invoice, with the reason. */
export async function markNotSent(id, by, message) {
  const at = new Date().toISOString()
  await models.invoices.updateOne({ _id: id }, { $set: { aims: { error: message, triedAt: at, by }, updatedAt: at } })
}

/** Send one invoice. Returns { ok, srn?, message, down? }; the outcome is kept on the invoice either way. */
export async function sendToAims(id, by = 'TruSpace') {
  if (!aimsOn()) return { ok: false, message: 'AIMS is not connected (set AIMS_URL and AIMS_API_KEY).' }
  const inv = await models.invoices.findById(id).lean()
  const why = cannotSend(inv)
  if (why) return { ok: false, message: why }
  const at = new Date().toISOString()
  try {
    const L = await models.leases.findById(inv.leaseId).lean()
    const link = L?.aims?.[linkKey(inv.ownerId, inv.type)]
    if (!link?.no) throw new Error(`No AIMS service is chosen for this lease’s ${inv.type.toLowerCase()} and owner. Map it in Leases → Map AIMS services.`)
    const j = await ask('invoice/', { body: await payloadOf(inv, L, link, by) })
    const label = 'SRN posted in AIMS, to be sent to LedgerTrace' // AIMS's own words, so the first check finds nothing new
    await models.invoices.updateOne({ _id: id }, {
      $set: { aims: { srn: j.srn, so: j.so, service: j.service, label, sentAt: at, by }, status: 'Submitted', updatedAt: at }, // Submitted until Ledger Trace moves it on
      $push: { log: { at, by, text: `${j.existing ? 'Already in' : 'Sent to'} AIMS as ${j.srn}` } },
    })
    return { ok: true, srn: j.srn, existing: !!j.existing, message: `${inv.number} ${j.existing ? 'is already in' : 'sent to'} AIMS as ${j.srn}.` }
  } catch (e) {
    await markNotSent(id, by, e.message)
    return { ok: false, down: !!e.down, reason: e.message, message: `${inv.number} not sent to AIMS: ${e.message}` }
  }
}

/** Take one answer of AIMS onto the invoice. Returns true when something changed. */
async function applyStatus(inv, row, ltDown) {
  const at = new Date().toISOString()
  const write = async (set, text) => {
    await models.invoices.updateOne({ _id: inv._id }, { $set: { ...set, updatedAt: at }, ...(text ? { $push: { log: { at, by: 'AIMS', text } } } : {}) })
    const fresh = await models.invoices.findById(inv._id).lean()
    if (inv.status !== fresh.status) notify.afterSave('invoices', { ...inv, id: inv._id }, { ...fresh, id: fresh._id }, SYSTEM)
    return true
  }
  if (!row) return false
  if (!row.found) return write({ aims: { error: `${row.label || `${inv.aims.srn} is no longer in AIMS`}.`, triedAt: at, was: inv.aims.srn }, status: 'Submitted' }, `${inv.aims.srn} is no longer booked in AIMS`)
  if (!row.lt && ltDown) return false // Ledger Trace did not answer AIMS: what is known here stands
  const lt = row.lt
  const aims = { ...inv.aims, srn: row.srn, so: row.so, label: row.label, ltRef: lt?.ref || '', stage: lt?.stage ?? null, note: lt?.rejected || '', partPaid: !!lt?.partPaid }
  const same = ['srn', 'so', 'label', 'ltRef', 'stage', 'note', 'partPaid'].every(k => (inv.aims[k] ?? '') === (aims[k] ?? '') || (!inv.aims[k] && !aims[k]))
  if (same && inv.status === row.status) return false
  const paid = row.status === 'Paid'
  const set = { aims, status: row.status }
  if (paid) {
    set.paidDate = lt.paidOn || ''; set.utr = lt.utr || ''; set.paidBy = 'Bank'
    if (lt.paidAmount != null) set.paidAmount = +lt.paidAmount
    if (inv.tdsDeducted == null) set.tdsDeducted = +inv.tds || 0 // AIMS pays the net: the invoice's TDS was cut
  }
  return write(set, `${row.srn}${lt?.ref ? ` · Ledger Trace ${lt.ref}` : ''}: ${row.label}${paid && lt.utr ? ` · UTR ${lt.utr}` : ''}${aims.note ? ` — ${aims.note}` : ''}`)
}

/** Ask AIMS where the unpaid invoices it holds are now (or only `ids`). Returns { asked, changed }. Throws if AIMS is down. */
export async function refreshFromAims({ ids } = {}) {
  if (!aimsOn()) return { asked: 0, changed: 0 }
  const invs = await models.invoices.find({ 'aims.srn': { $exists: true }, status: { $nin: ['Paid', 'Rejected'] }, ...(ids ? { _id: { $in: ids } } : {}) }).lean()
  let changed = 0, ltError = ''
  for (let k = 0; k < invs.length; k += 50) {
    const some = invs.slice(k, k + 50)
    const j = await ask('status/', { params: new URLSearchParams(some.map(i => ['id', i._id])) })
    ltError = j.ltError || ltError
    for (const inv of some) if (await applyStatus(inv, (j.status || {})[inv._id], !!j.ltError)) changed++
  }
  return { asked: invs.length, changed, ltError }
}

/** AIMS's live answer about one invoice: { found, srn, so, … }. Throws if AIMS is down. */
export async function aimsRow(id) {
  const row = ((await ask('status/', { params: new URLSearchParams([['id', id]]) })).status || {})[id]
  if (!row) throw Object.assign(new Error('AIMS did not say where this invoice is. Try again.'), { status: 502 })
  return row
}

/* ---------- mapping: which AIMS service each lease, owner and type is booked against ---------- */

/** Who is paid a lease's maintenance in a month: everyone's share, or the one payee chosen on the lease. */
export function maintSplit(L, row, ownerById) {
  if (!L.maintTo) return row.split
  const payee = row.split.find(x => x.ownerId === L.maintTo) // an owner on the lease keeps their GST status; anyone else is paid by voucher if a co-share
  return [{ ownerId: L.maintTo, maint: row.maint, mode: payee ? payee.mode : 'None', role: payee ? payee.role : (['Co-share', 'Maintenance'].includes(ownerById[L.maintTo]?.party) ? 'coShare' : 'owner') }]
}

/** Every lease, owner and type that will be invoiced, with the AIMS service chosen for it. */
export async function linkRows() {
  const today = todayIST(); const from = today.slice(0, 7)
  const [leases, owners, props] = await Promise.all([
    models.leases.find({ status: { $ne: 'Draft' }, end: { $gte: `${from}-01` } }).lean(), models.owners.find({}).lean(), models.properties.find({}).lean(),
  ])
  const ownerById = Object.fromEntries(owners.map(o => [o._id, { ...o, id: o._id }])); const propById = Object.fromEntries(props.map(p => [p._id, p]))
  const ctx = makeCtx({ today, owners: Object.values(ownerById) })
  const out = []
  for (const L of leases) {
    if (L.exit?.stage >= 5 || L.termination?.closed) continue
    const lease = { ...L, id: L._id }
    let period = [from, L.start.slice(0, 7)].sort().at(-1), row = schedRow(lease, period, ctx)
    for (let k = 0; k < 24 && row && !row.ch; k++) { const next = schedRow(lease, perAdd(period, 1), ctx); if (!next) break; period = perAdd(period, 1); row = next } // past the rent-free months
    if (!row) continue
    const rows = [...row.split.map(s => ['Rent', s, s.rent]), ...(L.maintType === 'Fixed monthly' && +L.maint > 0 ? maintSplit(L, row, ownerById).map(s => ['Maintenance', s, s.maint]) : [])]
    for (const [type, s, amount] of rows) {
      const O = ownerById[s.ownerId]
      if (!O || !(amount > 0)) continue
      const link = L.aims?.[linkKey(s.ownerId, type)]
      out.push({ leaseId: L._id, leaseRef: L.ref, propertyId: L.propertyId, property: propById[L.propertyId]?.name || '', city: propById[L.propertyId]?.city || '', ownerId: s.ownerId, owner: O.name, gstin: O.gstin || '', type, period, amount, gst: s.role !== 'coShare' && s.mode === 'Forward', payTiming: L.payTiming === 'Arrears' ? 'Arrears' : 'Advance', service: link?.no || '', provider: link?.provider || '' })
    }
  }
  // A lease that has ended (or is not invoiced from this month on) may still have an invoice waiting to go to AIMS: it needs mapping too.
  const have = new Set(out.map(r => `${r.leaseId}|${r.ownerId}|${r.type}`))
  const open = await models.invoices.find({ type: { $in: AIMS_TYPES }, status: { $nin: ['Paid', 'Rejected'] }, 'aims.srn': { $exists: false }, 'lt.ref': { $exists: false } }).sort({ period: -1 }).lean()
  const more = open.filter(i => i.leaseId && i.ownerId && !have.has(`${i.leaseId}|${i.ownerId}|${i.type}`))
  if (more.length) {
    const ls = Object.fromEntries((await models.leases.find({ _id: { $in: [...new Set(more.map(i => i.leaseId))] } }).lean()).map(L => [L._id, L]))
    for (const i of more) {
      const k = `${i.leaseId}|${i.ownerId}|${i.type}`, L = ls[i.leaseId], O = ownerById[i.ownerId]
      if (have.has(k) || !L || !O) continue
      have.add(k)
      const link = L.aims?.[linkKey(i.ownerId, i.type)]
      out.push({ leaseId: L._id, leaseRef: L.ref, propertyId: L.propertyId, property: propById[L.propertyId]?.name || '', city: propById[L.propertyId]?.city || '', ownerId: i.ownerId, owner: O.name, gstin: O.gstin || '', type: i.type, period: i.period, amount: +i.base || 0, gst: !i.voucher && +i.gst > 0, payTiming: L.payTiming === 'Arrears' ? 'Arrears' : 'Advance', service: link?.no || '', provider: link?.provider || '' })
    }
  }
  return out.sort((a, b) => a.property.localeCompare(b.property) || b.type.localeCompare(a.type) || a.owner.localeCompare(b.owner))
}

export const aimsMasters = () => ask('masters/')

const bad = message => Object.assign(new Error(message), { status: 400 })

/** rows: [{ leaseId, ownerId, type, service }] — service '' removes the choice. One service for one lease, owner and type. */
export async function saveLinks(rows) {
  const all = await linkRows(); const idOf = r => `${r.leaseId}|${r.ownerId}|${r.type}`
  const known = new Map(all.map(r => [idOf(r), r]))
  for (const r of rows) if (!known.has(idOf(r))) throw bad('That lease, owner and type is not invoiced here any more. Refresh and try again.')
  const want = new Map(rows.map(r => [idOf(r), String(r.service || '').trim()]))
  const services = new Map((await aimsMasters()).services.map(s => [s.no, s]))
  for (const [k, no] of want) if (no && no !== known.get(k).service && !services.has(no)) throw bad(`Service ${no} is not an approved, active service in AIMS.`)
  const used = new Map()
  for (const r of all) {
    const no = want.has(idOf(r)) ? want.get(idOf(r)) : r.service
    if (!no) continue
    if (used.has(no)) { const x = used.get(no); throw bad(`${no} is chosen for both ${x.owner} (${x.property}, ${x.type.toLowerCase()}) and ${r.owner} (${r.property}, ${r.type.toLowerCase()}). Each needs its own service.`) }
    used.set(no, r)
  }
  let changed = 0
  for (const [k, no] of want) {
    const r = known.get(k)
    if (no === r.service) continue
    const path = `aims.${linkKey(r.ownerId, r.type)}`
    await models.leases.updateOne({ _id: r.leaseId }, no ? { $set: { [path]: { no, provider: services.get(no).provider } } } : { $unset: { [path]: 1 } })
    changed++
  }
  return changed
}

/** Define the service in AIMS for a lease, owner and type that has none there, and choose it. */
export async function createService({ leaseId, ownerId, type, provider, head, branch, dept }, by) {
  const r = (await linkRows()).find(x => x.leaseId === leaseId && x.ownerId === ownerId && x.type === type)
  if (!r) throw bad('That lease, owner and type is not invoiced here any more. Refresh and try again.')
  if (r.service) throw bad(`It already has ${r.service}.`)
  const O = await models.owners.findById(ownerId).lean()
  const m = await deriveInvoice({ leaseId, ownerId, type, period: r.period, base: r.amount, gst: r.gst ? 1 : 0 }, null, { models })
  const { service } = await ask('service/', { body: {
    ref: `${leaseId}|${ownerId}|${type}`, provider, head, branch, dept, item: `${type} ${r.property}`, amount: m.base, tax: m.gst || 0,
    tdsRate: m.tds ? m.tdsRate || 0 : 0, tdsSection: O?.pan ? '194I' : '206AA', payMode: r.payTiming, from: `${r.period}-01`, by,
  } })
  await models.leases.updateOne({ _id: leaseId }, { $set: { [`aims.${linkKey(ownerId, type)}`]: { no: service.no, provider: service.provider } } })
  return service
}
