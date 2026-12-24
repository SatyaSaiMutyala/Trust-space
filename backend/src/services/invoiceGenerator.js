/*
 * Monthly rent and maintenance invoices, released on a fixed day by the lease's rent payment timing:
 *   Advance leases — on the 1st, for that month;   Arrears leases — on the last day of that month (28th–31st), for that same month (dated that day).
 * On that day (and on demand from the web), one rent invoice is created for every
 * owner of every active lease (a payment voucher for a co-share, who raises no invoice) — plus a separate maintenance
 * invoice where the lease has fixed monthly maintenance — from the lease's own rent schedule — escalation, rent-free months, pro-rata months and
 * advance-rent adjustments are already in that schedule (shared/calc). GST, TDS and net payable are then derived the
 * same way as for a hand-made invoice (resources/derive.js), so a generated invoice is identical to one typed in.
 *
 * Idempotent: a lease owner who already has a rent (or maintenance) invoice for the month (not rejected) is skipped, so the job can run
 * any number of times. Draft leases, terminated leases and months outside the lease term are skipped too.
 */
import mongoose from 'mongoose'
import { models } from '../models/index.js'
import { makeCtx, schedRow, terminationStopPeriod } from '../../../shared/calc/index.js'
import { deriveInvoice } from '../resources/derive.js'
import { newId } from '../utils/ids.js'
import { todayIST } from '../controllers/reportContext.js'
import { env } from '../config/env.js'
import { ledgerTraceOn, ledgerTraceFrom, sendToLedgerTrace, markNotSent } from './ledgertrace.js'
import { aimsOn, viaAims, sendToAims, maintSplit, refreshFromAims, markNotSent as notSentToAims } from './aims.js'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const perLabel = p => `${MONTHS[+p.slice(5, 7) - 1]} ${p.slice(0, 4)}`
const perEnd = p => { const d = new Date(Date.UTC(+p.slice(0, 4), +p.slice(5, 7), 0)); return d.toISOString().slice(0, 10) }
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
/** Indian financial year label for a date: 2026-10-01 → "26-27". */
/** The release day of a lease's invoices: the 1st for rent paid in advance, the month's last day (28th, 29th, 30th or 31st) for rent paid in arrears. */
const isArrears = L => L.payTiming === 'Arrears'
export const releaseDate = (L, period) => (isArrears(L) ? perEnd(period) : `${period}-01`)
const fyOf = d => { const y = +d.slice(0, 4), m = +d.slice(5, 7); const a = m >= 4 ? y : y - 1; return `${String(a).slice(2)}-${String(a + 1).slice(2)}` }

/** Record of each run (one per month), so the scheduler knows what it has done and the web can show "generated on …". */
// parts: when each release of the month ran for every lease — { advance: at, arrears: at } (the 1st and the last day)
const runSchema = new mongoose.Schema({ _id: String, period: String, ranAt: String, lastRunAt: String, by: String, lastBy: String, created: Number, skipped: Number, partial: Boolean, parts: mongoose.Schema.Types.Mixed, details: mongoose.Schema.Types.Mixed }, { versionKey: false })
export const InvoiceRun = mongoose.models.InvoiceRun || mongoose.model('InvoiceRun', runSchema)

/** The next invoice number for an owner in a financial year: <prefix>/<fy>/<seq>, continuing their own sequence. */
async function nextNumber(owner, date, taken) {
  const prefix = owner?.invPrefix || 'INV'; const fy = fyOf(date); const head = `${prefix}/${fy}/`
  const existing = await models.invoices.find({ ownerId: owner._id, number: new RegExp('^' + head.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }, { number: 1 }).setOptions({ withDeleted: true }).lean()
  let seq = existing.reduce((a, i) => Math.max(a, +i.number.slice(head.length) || 0), 0)
  let n; do { seq++; n = head + String(seq).padStart(3, '0') } while (taken.has(n))
  taken.add(n); return n
}

/**
 * Generate the rent invoices of one month. period "YYYY-MM" (default: the current month, IST).
 * Returns { period, created: [{ id, number, leaseRef, owner, net }], skipped: [{ leaseRef, owner?, reason }] }.
 */
/** leaseIds / ownerIds: only those (undefined = everyone). date: the invoice date (YYYY-MM-DD, any day, earlier ones too);
 *  missing = the lease's release day (the 1st, or the month’s last day for an arrears lease). timing: 'Advance' or 'Arrears' = only
 *  the leases paid that way (undefined = all). types: which invoices — Rent and/or Maintenance (default both). Maintenance is its
 *  own invoice, only for leases with "Fixed monthly" maintenance, from the same schedule (owner's share, escalation,
 *  part months); GST as on rent, TDS only when the lease ticks "TDS on maintenance". */
export const GEN_TYPES = ['Rent', 'Maintenance']
export async function generateRentInvoices({ period, by = 'TruSpace', status, leaseIds, ownerIds, date: invDate, types = GEN_TYPES, timing } = {}) {
  types = GEN_TYPES.filter(t => types.includes(t)); if (!types.length) types = ['Rent']
  const today = todayIST(); period = period || today.slice(0, 7)
  if (!/^\d{4}-\d{2}$/.test(period)) throw new Error('period must look like 2026-11')
  status = status || env.invoices.autoStatus
  const [leases, owners, existing] = await Promise.all([
    models.leases.find({ status: { $ne: 'Draft' }, start: { $lte: perEnd(period) }, end: { $gte: period + '-01' }, ...(timing === 'Arrears' ? { payTiming: 'Arrears' } : timing === 'Advance' ? { payTiming: { $ne: 'Arrears' } } : {}), ...(leaseIds ? { _id: { $in: leaseIds } } : {}), ...(ownerIds ? { $or: [{ ownerId: { $in: ownerIds } }, { 'owners.ownerId': { $in: ownerIds } }, { maintTo: { $in: ownerIds } }] } : {}) }).lean(),
    models.owners.find({}).lean(),
    models.invoices.find({ type: { $in: types }, period, status: { $ne: 'Rejected' } }, { leaseId: 1, ownerId: 1, number: 1, type: 1 }).lean(),
  ])
  const ownerById = Object.fromEntries(owners.map(o => [o._id, { ...o, id: o._id }]))
  const ctx = makeCtx({ today, owners: Object.values(ownerById) })
  const have = new Set(existing.map(i => `${i.type}|${i.leaseId}|${i.ownerId}`))
  const taken = new Set(existing.map(i => i.number))
  const created = [], skipped = []
  if (leaseIds) { // chosen leases that do not run this month say so, instead of quietly producing nothing
    const running = new Set(leases.map(L => L._id))
    for (const L of await models.leases.find({ _id: { $in: leaseIds.filter(id => !running.has(id)) } }, { ref: 1, status: 1, start: 1, end: 1 }).lean()) skipped.push({ leaseRef: L.ref, reason: L.status === 'Draft' ? 'Lease is a draft' : period < L.start.slice(0, 7) ? `Lease starts ${L.start}` : `Lease ended ${L.end}` })
  }
  const chosen = ownerIds ? new Set(ownerIds) : null
  if (chosen) { // chosen owners with no running lease this month say so
    const on = new Set(leases.flatMap(L => [L.ownerId, ...(L.owners || []).map(o => o.ownerId), ...(L.maintTo ? [L.maintTo] : [])]))
    for (const id of ownerIds.filter(id => !on.has(id))) skipped.push({ leaseRef: '—', owner: ownerById[id]?.name || id, reason: 'No running lease this month' })
  }
  let aimsDown = '' // the same for AIMS
  let ltDown = '' // set at the first failed send: the rest of the run is marked not sent instead of each waiting on Ledger Trace
  for (const L of leases) {
    const lease = { ...L, id: L._id }
    if (L.exit && L.exit.stage >= 5) { skipped.push({ leaseRef: L.ref, reason: 'Lease terminated' }); continue }
    const stopAt = terminationStopPeriod(lease) // a closed termination: the final part-month is paid in the settlement
    if (stopAt && period >= stopAt) { skipped.push({ leaseRef: L.ref, reason: `Terminated — rent settled up to ${lease.termination.summary?.cut || stopAt}` }); continue }
    if (L.exit && L.exit.effective && L.exit.effective < period + '-01') { skipped.push({ leaseRef: L.ref, reason: `Vacated on ${L.exit.effective}` }); continue }
    const row = schedRow(lease, period, ctx)
    if (!row) { skipped.push({ leaseRef: L.ref, reason: 'Month outside the lease term' }); continue }
    const fixedMaint = L.maintType === 'Fixed monthly' && +L.maint > 0
    for (const type of types) {
      const rent = type === 'Rent'
      if (!rent && !fixedMaint) continue // no fixed maintenance on this lease: nothing to bill (actuals are raised by hand)
      if (rent && !row.ch) { skipped.push({ leaseRef: L.ref, type, reason: 'Rent-free month' }); continue }
      // maintenance paid to one payee (lease → "Maintenance paid to"): the whole month's maintenance to them alone — an
      // owner on the lease (their GST status), or anyone else in Owners (a payment voucher if a co-share, no GST)
      const split = rent ? row.split : maintSplit(L, row, ownerById)
      for (const s of split) {
        if (chosen && !chosen.has(s.ownerId)) continue // only the owners chosen
        const O = ownerById[s.ownerId]; const who = O?.name || s.ownerId
        if (!O) { skipped.push({ leaseRef: L.ref, owner: who, type, reason: 'Owner record missing' }); continue }
        if (have.has(`${type}|${L._id}|${s.ownerId}`)) { skipped.push({ leaseRef: L.ref, owner: who, type, reason: 'Already invoiced' }); continue }
        const base = rent ? s.rent - s.adj : s.maint
        if (base <= 0) { if (rent && s.rent > 0) skipped.push({ leaseRef: L.ref, owner: who, type, reason: 'Fully adjusted against advance rent' }); continue } // no share of it (e.g. a maintenance-only payee): nothing to say
        const date = invDate || releaseDate(L, period)
        const due = row.due && row.due >= date ? row.due : addDays(date, 7)
        const notes = rent ? (row.notes || []).filter(n => !/^Rent-free/.test(n)) : []
        const voucher = s.role === 'coShare' // not on the agreement: a payment voucher instead of an invoice (no GST, TDS on their PAN)
        const what = rent ? (voucher ? 'Rent share' : 'Rent') : (voucher && !L.maintTo ? 'Maintenance share' : 'Maintenance')
        const rec = {
          number: await nextNumber(voucher ? { ...O, invPrefix: O.invPrefix || 'PAY' } : O, date, taken), propertyId: L.propertyId, leaseId: L._id, ownerId: s.ownerId, type, period, date, dueDate: due,
          base, gst: voucher ? 0 : rent ? s.gst : (s.mode === 'Forward' ? 1 : 0), source: 'Generated', generated: true, voucher, files: [], status,
          desc: `${what} for ${perLabel(period)}${notes.length ? ' · ' + notes.join(' · ') : ''}`,
          log: [{ at: new Date().toISOString(), by, text: `${voucher ? 'Payment voucher generated' : 'Generated'} from the lease schedule${rent ? '' : ' (maintenance)'} for ${perLabel(period)}${status === 'Verified' ? ' · checked against the agreement' : ''}` }],
        }
        const full = await deriveInvoice(rec, null, { models })
        const now = new Date().toISOString()
        const doc = await models.invoices.create({ _id: newId(), ...full, createdAt: now, updatedAt: now })
        have.add(`${type}|${L._id}|${s.ownerId}`)
        // only where AIMS is not connected: rent goes straight on to Ledger Trace for payment (once; a failure stays on the invoice for "Send again" — no retry timer); maintenance stays here
        let lt = null, aims = null
        if (viaAims(doc)) { // from AIMS_FROM on, rent and maintenance are booked in AIMS (an SRN) and reach Ledger Trace from there
          if (aimsDown) { await notSentToAims(doc._id, by, aimsDown); aims = { ok: false, message: aimsDown } }
          else { aims = await sendToAims(doc._id, by); if (aims.down) aimsDown = `Not sent — AIMS failed earlier in this run (${aims.reason}). Use Send again.` }
        } else if (rent && !aimsOn() && ledgerTraceOn() && period >= ledgerTraceFrom()) {
          if (ltDown) { await markNotSent(doc._id, by, ltDown); lt = { ok: false, message: ltDown } } // one failure is enough: no waiting on every invoice
          else { lt = await sendToLedgerTrace(doc._id, by); if (lt.failed) ltDown = `Not sent — Ledger Trace failed earlier in this run (${lt.message.replace(/^.*?: /, '')}). Use Send again.` }
        }
        created.push({ id: doc._id, number: doc.number, type, date: doc.date, leaseRef: L.ref, owner: who, vendorCode: O.vendorCode || '', net: doc.net, ...(lt ? { ledgerTrace: lt.ok ? lt.ref : `not sent: ${lt.message}` } : {}), ...(aims ? { aims: aims.ok ? aims.srn : `not sent: ${aims.reason || aims.message}` } : {}) })
      }
    }
  }
  // One record per month: when it was first generated, the last run, and everything created so far (later runs only add the missing ones).
  const prev = await InvoiceRun.findById(`rent-${period}`).lean()
  const now = new Date().toISOString()
  const some = !!(leaseIds || ownerIds)
  const parts = some ? (prev?.parts || null) : { ...(prev?.parts || {}), ...(timing !== 'Arrears' ? { advance: now } : {}), ...(timing !== 'Advance' ? { arrears: now } : {}) }
  const run = { _id: `rent-${period}`, period, ranAt: prev?.ranAt || now, lastRunAt: now, by: prev?.by || by, lastBy: by, partial: some ? (prev ? !!prev.partial : true) : false, parts, created: (prev?.created || 0) + created.length, skipped: skipped.length, details: { created: [...(prev?.details?.created || []), ...created], skipped } }
  await InvoiceRun.findByIdAndUpdate(run._id, run, { upsert: true })
  return { period, created, skipped, ranAt: run.ranAt, lastRunAt: now }
}

/**
 * Generate rent for several months and/or chosen leases or owners. periods: ["2026-11", "2026-12"]; leaseIds / ownerIds:
 * undefined = everyone; dates: { "2026-12": "2026-12-05" } the invoice date per month (missing = the 1st).
 * Each month runs on its own (already-invoiced leases are skipped, as always). Returns { periods, created, skipped, months }.
 */
export async function generateRentFor({ periods, leaseIds, ownerIds, dates = {}, by = 'TruSpace', types } = {}) {
  const months = []
  for (const period of [...new Set(periods)].sort()) {
    const r = await generateRentInvoices({ period, by, leaseIds, ownerIds, date: dates[period], types })
    months.push({ period, created: r.created.map(c => ({ ...c, period })), skipped: r.skipped.map(s => ({ ...s, period })) })
  }
  return { periods: months.map(m => m.period), months, created: months.flatMap(m => m.created), skipped: months.flatMap(m => m.skipped) }
}

export const lastRun = period => InvoiceRun.findById(`rent-${period || todayIST().slice(0, 7)}`).lean()

/* ---------- scheduler: two releases a month, catching up after downtime ----------
   On or after the 1st: the advance leases' invoices for the month. On or after the month’s last day: the arrears leases' invoices for
   the same month. A run for chosen leases or owners only does not count. A month whose run record predates the two
   releases (no "parts") was generated for every lease at once, so both count as done. */
const partsOf = run => !run ? {} : run.parts || (run.partial ? {} : { advance: run.ranAt, arrears: run.ranAt })
async function release(period, timing) {
  const r = await generateRentInvoices({ period, by: 'TruSpace (monthly)', timing })
  console.log(`${timing} rent & maintenance for ${perLabel(period)}: ${r.created.length} generated, ${r.skipped.length} skipped`)
  return r
}
let timer = null
export async function runIfDue(today = todayIST()) {
  const period = today.slice(0, 7), day = +today.slice(8, 10)
  const out = []
  // last month's arrears release missed (the server was down on its last day): catch up, dated that last day
  const lastP = (() => { const d = new Date(Date.UTC(+period.slice(0, 4), +period.slice(5, 7) - 2, 1)); return d.toISOString().slice(0, 7) })()
  const last = partsOf(await InvoiceRun.findById(`rent-${lastP}`).lean())
  if (last.advance && !last.arrears) out.push(await release(lastP, 'Arrears'))
  const now = partsOf(await InvoiceRun.findById(`rent-${period}`).lean())
  if (!now.advance) out.push(await release(period, 'Advance'))
  if (day >= +perEnd(period).slice(8) && !now.arrears) out.push(await release(period, 'Arrears'))
  return out.length ? out : null
}
/** Checks every hour whether a release is due: the advance leases on the 1st, the arrears leases on the month’s last day (or the first start after). */
export function startInvoiceScheduler() {
  if (!env.invoices.autoGenerate || timer) return
  const tick = async () => {
    await runIfDue().catch(e => console.error('Rent invoice generation failed:', e.message))
    await refreshFromAims().catch(e => console.error('AIMS status check failed:', e.message)) // Ledger Trace → AIMS SRN → here
  }
  setTimeout(tick, 15 * 1000) // shortly after start-up (catch-up), then hourly
  timer = setInterval(tick, 60 * 60 * 1000)
  if (timer.unref) timer.unref()
}
export function stopInvoiceScheduler() { if (timer) { clearInterval(timer); timer = null } }
