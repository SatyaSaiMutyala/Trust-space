/*
 * Rent invoices → Ledger Trace (the payments app), and its status back.
 *
 * SEND      POST {LEDGERTRACE_URL}/api/truspace/rent-invoice/      X-Api-Key: LEDGERTRACE_API_KEY
 *   Each rent invoice is sent once, as it is generated (the 1st for advance leases, the last day of the month for arrears leases). Ledger Trace registers it as a contract document
 *   under the owner and runs it through its approval and payment workflow. The TruSpace invoice id is the key there,
 *   so sending again never makes a second document. A send that fails is kept on the invoice (lt.error) and someone
 *   presses "Send again" on the web — nothing here retries on a timer.
 *
 * STATUS    POST /api/ledgertrace/status (from Ledger Trace)       X-API-Key: LEDGERTRACE_STATUS_KEY
 *   Ledger Trace reports each stage change: Submitted (AP verifying), Verified (CMD approval), Approved (payment
 *   queue), Paid (with paid on, UTR, amount). The invoice follows: its status, the payment details, the activity log,
 *   and the owner's notification. Once an invoice is in Ledger Trace, approval and payment happen only there.
 *
 * Electricity, water and maintenance are not sent (rent only). From AIMS_FROM on, rent and maintenance go to AIMS
 * instead, and reach Ledger Trace from there (services/aims.js); this link keeps serving the months before it.
 */
import crypto from 'node:crypto'
import { env } from '../config/env.js'
import { models } from '../models/index.js'
import { notify } from './notify.js'
import { viaAims } from './aims.js'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const perLabel = p => (p ? `${MONTHS[+p.slice(5, 7) - 1]} ${p.slice(0, 4)}` : '')
const SYSTEM = { _id: 'ledgertrace', name: 'Ledger Trace', role: 'system' }
const ORDER = { Submitted: 1, Verified: 2, Approved: 3, Paid: 4 }

export const ledgerTraceOn = () => !!(env.ledgertrace.url && env.ledgertrace.apiKey)
const todayIST = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)
/** The first rent month that goes to Ledger Trace: LEDGERTRACE_FROM, or the current month when it is not set. */
export const ledgerTraceFrom = () => env.ledgertrace.from || todayIST().slice(0, 7)

/** May this invoice go to Ledger Trace? Returns the reason it may not, or ''. */
export function cannotSend(inv) {
  if (!inv) return 'Invoice not found.'
  if (inv.type !== 'Rent') return 'Only rent invoices go to Ledger Trace for now.'
  if (inv.lt?.ref) return `Already in Ledger Trace as ${inv.lt.ref}.`
  if (inv.aims?.srn) return `In AIMS as ${inv.aims.srn}: it goes to Ledger Trace from there.`
  if (viaAims(inv)) return `Rent for ${perLabel(inv.period)} goes through AIMS, not straight to Ledger Trace.`
  if (inv.status === 'Paid') return 'This invoice is already paid.'
  if (inv.status === 'Rejected') return 'A rejected invoice is not sent.'
  if (inv.period < ledgerTraceFrom()) return `Rent before ${perLabel(ledgerTraceFrom())} is not sent: earlier months are handled in Ledger Trace by hand, so sending would enter it twice.`
  return ''
}

async function payloadOf(inv) {
  const [O, P, L] = await Promise.all([
    models.owners.findById(inv.ownerId).lean(), models.properties.findById(inv.propertyId).lean(), inv.leaseId ? models.leases.findById(inv.leaseId).lean() : null,
  ])
  const bankLine = O ? [O.bankName || O.bank, O.bankBranch, O.acctNo ? `A/c ••••${String(O.acctNo).slice(-4)}` : '', O.ifsc ? `IFSC ${O.ifsc}` : ''].filter(Boolean).join(' · ') : ''
  const tdsRate = inv.tdsRate ?? (inv.base ? Math.round((inv.tds || 0) * 10000 / inv.base) / 100 : 0)
  return {
    invoiceId: inv._id, number: inv.number, type: inv.type, voucher: !!inv.voucher,
    period: inv.period, periodLabel: perLabel(inv.period), date: inv.date, dueDate: inv.dueDate,
    base: inv.base, gst: inv.gst || 0, gstMode: inv.voucher ? 'None' : inv.gst ? 'Forward' : inv.rcm ? 'RCM' : 'None',
    total: inv.total, net: inv.net,
    tds: { section: O && !O.pan ? '206AA' : '194-I', rate: tdsRate, amount: inv.tds || 0 },
    desc: inv.desc || '',
    owner: { name: O?.name || inv.ownerId, vendorCode: O?.vendorCode || '', pan: O?.pan || '', gstin: O?.gstin || '', bank: !!(O?.acctNo || O?.bankName), bankLine, tdsRate },
    property: { code: P?.code || '', name: P?.name || '', type: P?.type || '' },
    lease: { ref: L?.ref || '', start: L?.start || '', end: L?.end || '' },
  }
}

async function post(path, body) {
  const url = env.ledgertrace.url.replace(/\/+$/, '') + path
  const res = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Api-Key': env.ledgertrace.apiKey },
    body: JSON.stringify(body), signal: AbortSignal.timeout(env.ledgertrace.timeoutMs),
  })
  let j = {}; try { j = await res.json() } catch { /* not json */ }
  if (!res.ok || !j.ok) throw new Error(j.error || `Ledger Trace answered HTTP ${res.status}`)
  return j
}

/** Every supplier Ledger Trace can file rent under: [{ code: 'VEN-0042', name, gstin, pan, category, status }]. */
export async function ledgerTraceVendors() {
  if (!ledgerTraceOn()) throw Object.assign(new Error('Ledger Trace is not connected (set LEDGERTRACE_URL and LEDGERTRACE_API_KEY).'), { status: 503 })
  const url = env.ledgertrace.url.replace(/\/+$/, '') + '/api/truspace/vendors/'
  let res
  try {
    res = await fetch(url, { headers: { Accept: 'application/json', 'X-Api-Key': env.ledgertrace.apiKey }, signal: AbortSignal.timeout(env.ledgertrace.timeoutMs) })
  } catch (e) {
    throw Object.assign(new Error(e.name === 'TimeoutError' ? 'Ledger Trace did not answer in time.' : 'Ledger Trace could not be reached.'), { status: 502 })
  }
  let j = {}; try { j = await res.json() } catch { /* not json */ }
  if (res.status === 404) throw Object.assign(new Error('This Ledger Trace does not offer its vendor list yet — update Ledger Trace first.'), { status: 502 })
  if (!res.ok || !j.ok) throw Object.assign(new Error(j.error || `Ledger Trace answered HTTP ${res.status}`), { status: 502 })
  return j.vendors || []
}

/**
 * Send one invoice. Returns { ok, ref?, existing?, message }. The outcome is kept on the invoice either way:
 * lt = { ref, stage, label, sentAt, by } when it got through, lt = { error, triedAt, by } when it did not.
 */
/** Mark an invoice "not sent" without calling Ledger Trace (it was unreachable earlier in the same run). */
export async function markNotSent(id, by, message) {
  const at = new Date().toISOString()
  await models.invoices.updateOne({ _id: id }, { $set: { lt: { error: message, triedAt: at, by }, updatedAt: at } })
}

export async function sendToLedgerTrace(id, by = 'TruSpace') {
  if (!ledgerTraceOn()) return { ok: false, message: 'Ledger Trace is not connected (set LEDGERTRACE_URL and LEDGERTRACE_API_KEY).' }
  const inv = await models.invoices.findById(id).lean()
  const why = cannotSend(inv)
  if (why) return { ok: false, message: why }
  const at = new Date().toISOString()
  try {
    const j = await post('/api/truspace/rent-invoice/', await payloadOf(inv))
    const lt = { ref: j.ref, stage: j.stage, label: j.label, sentAt: at, by }
    // Registered in Ledger Trace = Submitted here, until Ledger Trace reports it moving on
    const status = j.existing ? {} : { status: 'Submitted' }
    await models.invoices.updateOne({ _id: id }, { $set: { lt, ...status, updatedAt: at }, $push: { log: { at, by, text: `${j.existing ? 'Already in' : 'Sent to'} Ledger Trace as ${j.ref}` } } })
    return { ok: true, ref: j.ref, existing: !!j.existing, message: `${inv.number} ${j.existing ? 'is already in' : 'sent to'} Ledger Trace as ${j.ref}.` }
  } catch (e) {
    const message = e.name === 'TimeoutError' ? 'Ledger Trace did not answer in time.' : /fetch failed|ECONNREFUSED|ENOTFOUND/.test(e.message) ? 'Ledger Trace could not be reached.' : e.message
    await models.invoices.updateOne({ _id: id }, { $set: { lt: { error: message, triedAt: at, by }, updatedAt: at } })
    return { ok: false, failed: true, message: `${inv.number} not sent to Ledger Trace: ${message}` }
  }
}

/** Is this the key Ledger Trace sends with a status? */
export function statusKeyOk(given) {
  const want = env.ledgertrace.statusKey
  if (!want || !given) return false
  const a = Buffer.from(String(given)), b = Buffer.from(want)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

/**
 * Apply a status from Ledger Trace: { invoiceId, number, ltRef, stage, stageLabel, status, note, paidOn?, utr?, paidAmount?, mode? }.
 * Returns the updated invoice, or throws { status, message }.
 */
export async function applyStatus(b) {
  const inv = b.invoiceId ? await models.invoices.findById(String(b.invoiceId)).lean() : null
  if (!inv) throw Object.assign(new Error(`No TruSpace invoice ${b.invoiceId || b.number || ''}.`), { status: 404 })
  if (!ORDER[b.status]) throw Object.assign(new Error('status must be Submitted, Verified, Approved or Paid.'), { status: 400 })
  if (inv.status === 'Paid' && b.status !== 'Paid') throw Object.assign(new Error(`${inv.number} is already paid here; ignoring “${b.status}”.`), { status: 409 })
  const at = new Date().toISOString()
  const set = { status: b.status, lt: { ...(inv.lt || {}), ref: b.ltRef || inv.lt?.ref, stage: b.stage, label: b.stageLabel || '', updatedAt: at }, updatedAt: at }
  delete set.lt.error
  if (b.status === 'Paid') {
    if (b.paidOn) set.paidDate = String(b.paidOn).slice(0, 10)
    if (b.utr) set.utr = String(b.utr)
    if (b.paidAmount != null) set.paidAmount = +b.paidAmount
    if (inv.tdsDeducted == null) set.tdsDeducted = +inv.tds || 0 // Ledger Trace pays the net: the invoice's TDS was cut
    if (b.mode) set.payMode = String(b.mode)
  }
  const text = `Ledger Trace ${b.ltRef || ''}: ${b.stageLabel || b.status}${b.status === 'Paid' && b.utr ? ` · UTR ${b.utr}` : ''}${b.note ? ` — ${b.note}` : ''}`
  await models.invoices.updateOne({ _id: inv._id }, { $set: set, $push: { log: { at, by: 'Ledger Trace', text } } })
  const fresh = await models.invoices.findById(inv._id).lean()
  if (inv.status !== fresh.status) notify.afterSave('invoices', { ...inv, id: inv._id }, { ...fresh, id: fresh._id }, SYSTEM)
  return fresh
}

/* ---------- Sync from Ledger Trace: an invoice raised here for a month already handled there by hand ----------
 * Ledger Trace is asked for the owner's document of that month by the owner's vendor code (read-only there:
 * GET /api/truspace/rent-lookup/). The one found is linked to the invoice (lt.ref) and its stage, payments and
 * figures are copied here (lt.doc); the status follows it (Paid with the UTR and date). Several documents for the
 * month: the one whose amount matches; none clear → the caller is asked to choose. A document already linked to
 * another invoice here is never used twice. Pressing Sync again refreshes it. */
const near = (a, b) => Math.abs((+a || 0) - (+b || 0)) <= 1
/** Invoice types that can be synced, and how a Ledger Trace document's category says which it is ("PAYMENT TOWARDS
 *  MAINTENANCE…", "REPAIRS & MAINTENANCE", "MAINTANATNCE" typos; "RENT", "PAYMENT TOWARDS RENT…"). */
export const SYNC_TYPES = ['Rent', 'Maintenance']
export const kindOf = d => /maint/i.test(d.category || '') ? 'Maintenance' : /\brent\b/i.test(d.category || '') ? 'Rent' : ''

export async function ltLookup(params) {
  const url = env.ledgertrace.url.replace(/\/+$/, '') + '/api/truspace/rent-lookup/?' + new URLSearchParams(params)
  let res
  try {
    res = await fetch(url, { headers: { Accept: 'application/json', 'X-Api-Key': env.ledgertrace.apiKey }, signal: AbortSignal.timeout(env.ledgertrace.timeoutMs) })
  } catch (e) {
    throw new Error(e.name === 'TimeoutError' ? 'Ledger Trace did not answer in time.' : 'Ledger Trace could not be reached.')
  }
  let j = {}; try { j = await res.json() } catch { /* not json */ }
  if (res.status === 404 && !j.error) throw new Error('This Ledger Trace cannot look invoices up yet — update Ledger Trace first.')
  if (!res.ok || !j.ok) throw new Error(j.error || `Ledger Trace answered HTTP ${res.status}`)
  return j.docs || []
}

/** The Supplier Ledger (read-only there: GET /api/truspace/supplier-ledger/): without names, [{ name, entries }] of
 *  every ledger with entries in the dates; with names, [{ name, bills, other }] for those ledgers. */
export async function ltSupplierLedger(from, to, names = []) {
  const q = new URLSearchParams({ from, to }); names.forEach(n => q.append('name', n))
  const url = env.ledgertrace.url.replace(/\/+$/, '') + '/api/truspace/supplier-ledger/?' + q
  let res
  try {
    res = await fetch(url, { headers: { Accept: 'application/json', 'X-Api-Key': env.ledgertrace.apiKey }, signal: AbortSignal.timeout(Math.max(env.ledgertrace.timeoutMs, 30000)) })
  } catch (e) {
    throw new Error(e.name === 'TimeoutError' ? 'Ledger Trace did not answer in time.' : 'Ledger Trace could not be reached.')
  }
  let j = {}; try { j = await res.json() } catch { /* not json */ }
  if (res.status === 404 && !j.error) throw new Error('This Ledger Trace cannot share its Supplier Ledger yet — update Ledger Trace first.')
  if (!res.ok || !j.ok) throw new Error(j.error || `Ledger Trace answered HTTP ${res.status}`)
  return j.ledgers || []
}

/** Is this document still in Ledger Trace? { found } or { error } when it cannot be told. */
export async function ledgerTraceHas(inv, ref) {
  if (!ledgerTraceOn()) return { error: 'Ledger Trace is not connected.' }
  const O = await models.owners.findById(inv.ownerId).lean()
  const code = inv.lt?.vendor || O?.vendorCode // the supplier it was found under, when matched by name
  if (!code) return { error: `${O?.name || 'This owner'} has no vendor code.` }
  try { return { found: (await ltLookup({ vendor: code, period: inv.period, ref })).length > 0 } } catch (e) { return { error: e.message } }
}

/** Returns { ok: true, ref, status, message } | { ok: false, choose: [docs], message } | { ok: false, message }. */
/** vendor: the Ledger Trace supplier to look under (from a bulk match by name); else the owner's own vendor code. */
export async function syncFromLedgerTrace(id, by = 'TruSpace', { ref, vendor } = {}) {
  if (!ledgerTraceOn()) return { ok: false, message: 'Ledger Trace is not connected (set LEDGERTRACE_URL and LEDGERTRACE_API_KEY).' }
  const inv = await models.invoices.findById(id).lean()
  if (!inv) return { ok: false, message: 'Invoice not found.' }
  if (inv.status === 'Rejected') return { ok: false, message: 'A rejected invoice is not synced.' }
  if (inv.aims?.srn) return { ok: false, message: `In AIMS as ${inv.aims.srn}: its status comes from there.` }
  if (!SYNC_TYPES.includes(inv.type)) return { ok: false, message: `Only rent and maintenance invoices are synced from Ledger Trace (this is ${inv.type}).` }
  const O = await models.owners.findById(inv.ownerId).lean()
  const code = vendor || inv.lt?.vendor || O?.vendorCode
  if (!code) return { ok: false, message: `${O?.name || 'This owner'} has no vendor code.` }
  const want = ref || inv.lt?.ref || ''
  let docs
  try { docs = await ltLookup({ vendor: code, period: inv.period, ...(want ? { ref: want } : {}) }) } catch (e) { return { ok: false, message: e.message } }
  // never one document for two invoices here
  const used = new Set((await models.invoices.find({ _id: { $ne: inv._id }, 'lt.ref': { $in: docs.map(d => d.ref) } }, { 'lt.ref': 1 }).lean()).map(x => x.lt.ref))
  const unlinked = docs.filter(d => !used.has(d.ref) && (!d.linkedTo || d.linkedTo === inv._id))
  // rent matches rent and maintenance matches maintenance: the other one is never taken; the vendor's electricity or
  // water bills of the month are left out too (unless no document says rent / maintenance at all)
  const same = unlinked.filter(d => kindOf(d) === inv.type)
  const free = want ? unlinked : same.length ? same : unlinked.filter(d => !kindOf(d))
  const label = `${inv.type === 'Rent' ? '' : inv.type.toLowerCase() + ' of '}${O?.name || ''} (${code}), ${perLabel(inv.period)}`
  if (!free.length) return { ok: false, message: unlinked.length ? `Nothing in Ledger Trace for ${label}.` : docs.length ? `The Ledger Trace document for ${label} is already linked to another invoice here.` : want ? `${want} was not found in Ledger Trace for ${label}.` : `Nothing in Ledger Trace for ${label}.` }
  // the paid document wins (Ledger Trace often holds the AIMS rent invoice, unpaid, beside the payment voucher that
  // was paid); among several paid ones, the one whose net is ours; only unpaid ones → the same by amount
  const paid = free.filter(x => x.status === 'Paid')
  const pool = want ? free : paid.length ? paid : free
  let d = pool.length === 1 ? pool[0] : null
  if (!d) { const m = pool.filter(x => near(x.net, inv.net)); if (m.length === 1) d = m[0] }
  if (!d && !paid.length) { const m = pool.filter(x => near(x.net, inv.net) || near(x.total, inv.total) || near(x.base, inv.base)); if (m.length === 1) d = m[0] }
  if (!d) return { ok: false, choose: pool, message: `${pool.length} ${paid.length && !want ? 'paid ' : ''}documents in Ledger Trace for ${label} — choose the one for ${inv.number}.` }

  const at = new Date().toISOString()
  const keepPaid = inv.status === 'Paid' && d.status !== 'Paid' // never undo a payment recorded here
  const status = keepPaid ? 'Paid' : d.status
  const set = { status, lt: { ref: d.ref, stage: d.stage, label: d.stageLabel, synced: true, syncedAt: at, by, doc: d, ...(code !== O?.vendorCode ? { vendor: code } : {}) }, updatedAt: at }
  if (d.status === 'Paid') {
    const last = d.payments.at(-1) || {}
    set.paidDate = d.paidOn || last.date || ''
    set.utr = d.utr || last.utr || ''
    set.paidAmount = d.paidAmount
    if (inv.tdsDeducted == null) set.tdsDeducted = +d.tds > 0 ? +d.tds : +inv.tds || 0 // the TDS Ledger Trace cut, else the invoice's
    set.payMode = d.mode || last.mode || ''
    set.paidBy = 'Bank'
  }
  const text = `Synced from Ledger Trace ${d.ref}: ${d.stageLabel}${d.status === 'Paid' ? ` · paid ${d.paidOn || ''}${set.utr ? ` · UTR ${set.utr}` : ''}` : ''}${!near(d.net, inv.net) ? ` · Ledger Trace net ₹${d.net} (here ₹${inv.net})` : ''}`
  await models.invoices.updateOne({ _id: inv._id }, { $set: set, $push: { log: { at, by, text } } })
  const fresh = await models.invoices.findById(inv._id).lean()
  notify.afterSave('invoices', { ...inv, id: inv._id }, { ...fresh, id: fresh._id }, SYSTEM)
  return { ok: true, ref: d.ref, status, message: `${inv.number} synced with Ledger Trace ${d.ref} — ${status}${d.status === 'Paid' && set.utr ? `, UTR ${set.utr}` : ''}.` }
}

/** Sync every invoice of a month (owners with a vendor code; chosen owners only when ownerIds is given). */
export async function syncMonthFromLedgerTrace(period, by, { ownerIds, type = 'Rent' } = {}) {
  const owners = await models.owners.find({ vendorCode: { $nin: [null, ''] }, ...(ownerIds ? { _id: { $in: ownerIds } } : {}) }, { _id: 1 }).lean()
  const invs = await models.invoices.find({ period, type, status: { $ne: 'Rejected' }, ownerId: { $in: owners.map(o => o._id) } }, { number: 1 }).sort({ number: 1 }).lean()
  const rows = []
  for (const i of invs) {
    const r = await syncFromLedgerTrace(i._id, by)
    rows.push({ id: i._id, number: i.number, ok: r.ok, choose: !!r.choose, message: r.message })
    if (!r.ok && /could not be reached|did not answer|update Ledger Trace/.test(r.message)) break // Ledger Trace down: stop
  }
  const coded = new Set(owners.map(o => o._id))
  const without = await models.invoices.countDocuments({ period, type, status: { $ne: 'Rejected' }, ownerId: ownerIds ? { $in: ownerIds.filter(id => !coded.has(id)) } : { $nin: [...coded] } })
  return { period, rows, synced: rows.filter(r => r.ok).length, choose: rows.filter(r => r.choose).length, failed: rows.filter(r => !r.ok && !r.choose).length, noCode: without }
}
