/*
 * Match with Ledger Trace — in bulk. Rent and maintenance invoices that are not paid here, for months Ledger Trace
 * handled by hand, are looked up there (read-only: GET /api/truspace/rent-lookup/ by the owner's vendor code) and
 * paired with the paid document that is theirs. Nothing is changed until someone ticks the pairs and applies them;
 * applying copies the payment (date, UTR, amount, TDS) from Ledger Trace and links the document (syncFromLedgerTrace).
 *
 * Dates often disagree between the two: rent for October filed in Ledger Trace as November, or under the month it was
 * paid. So each invoice is looked for one month before and up to two months after its own month, and the pairing is
 * scored on the amount first and the month second:
 *   Match  the amount agrees and the month is the same           — ticked to apply
 *   Check  the amount agrees but the month differs, or the month agrees but the amount differs — shown, not ticked
 * A Ledger Trace document is never paired with two invoices here (best score wins), nor with one it is not linked to.
 */
import { models } from '../models/index.js'
import { ApiError, badRequest } from '../utils/ApiError.js'
import { ledgerTraceOn, ltLookup, kindOf, SYNC_TYPES, syncFromLedgerTrace, ledgerTraceVendors } from './ledgertrace.js'

const near = (a, b) => Math.abs((+a || 0) - (+b || 0)) <= 1
const perAdd = (p, n) => { const d = new Date(Date.UTC(+p.slice(0, 4), +p.slice(5, 7) - 1 + n, 1)); return d.toISOString().slice(0, 7) }
const perGap = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7))
const WINDOW = [-1, 0, 1, 2]
const DOWN = /could not be reached|did not answer|update Ledger Trace/

/* ---- finding an owner's suppliers in Ledger Trace by name ----
   Vendor codes are often missing or point at one of several suppliers the owner has there, so the owner's name is
   compared with every supplier's: titles (Mr, Smt, Sri, Dr, M/s) and company words (Pvt, Ltd, LLP) are dropped, an
   initial counts against a word starting with it, and at least one full word must agree. */
const NOISE = new Set(['mr', 'mrs', 'ms', 'miss', 'smt', 'sri', 'shri', 'sree', 'dr', 'm/s', 'ms/', 'pvt', 'private', 'ltd', 'limited', 'llp', 'co', 'company', 'and', 'the', 'garu'])
const words = s => String(s || '').toLowerCase().replace(/m\/s/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w && !NOISE.has(w))
/** 0..1: how far two names are the same person. */
export function nameScore(a, b) {
  const A = words(a), B = words(b)
  if (!A.length || !B.length) return 0
  const [S, L] = A.length <= B.length ? [A, B] : [B, A]
  const left = [...L]; let got = 0, full = 0
  S.forEach(w => {
    let k = left.indexOf(w)
    if (k >= 0 && w.length > 1) { got += 1; full += 1; left.splice(k, 1); return }
    k = left.findIndex(x => (w.length === 1 && x[0] === w) || (x.length === 1 && w[0] === x))
    if (k >= 0) { got += 0.6; left.splice(k, 1) }
  })
  return full ? got / S.length : 0
}
/** Ledger Trace supplier codes to look under for an owner: their own code and every supplier whose name fits. */
function suppliersOf(owner, vendors) {
  const out = new Map()
  if (owner.vendorCode) out.set(owner.vendorCode, { code: owner.vendorCode, name: owner.vendorName || '', how: 'code' })
  vendors.map(v => ({ v, s: nameScore(owner.name, v.name) })).filter(x => x.s >= 0.75).sort((a, b) => b.s - a.s).slice(0, 4)
    .forEach(({ v }) => { const code = v.ltCode || v.code; if (![...out.values()].some(x => x.code === code || x.code === v.code)) out.set(code, { code, name: v.name, how: 'name' }) })
  return [...out.values()]
}

/** Run fn over items, a few at a time. */
async function pool(items, n, fn) {
  const out = []; let i = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]) } }))
  return out
}

/** What the page shows of a Ledger Trace document. */
const docView = d => ({ vendor: d.vendor || '', vcode: d._code || '', ref: d.ref, status: d.status, stage: d.stageLabel, category: d.category || '', period: d.period || '', invDate: d.invDate || '', net: d.net, total: d.total, tds: d.tds, paidAmount: d.paidAmount, paidOn: d.paidOn || d.payments?.at(-1)?.date || '', utr: d.utr || d.payments?.at(-1)?.utr || '' })

/** How well a paid document fits an invoice: { score, amount: 'net'|'total'|'base'|'', gap }. */
function fit(inv, d, months) {
  const amount = near(d.net, inv.net) || near(d.paidAmount, inv.net) ? 'net' : near(d.total, inv.total) ? 'total' : near(d.base, inv.base) ? 'base' : ''
  const gap = Math.min(...months.map(m => Math.abs(perGap(inv.period, m))))
  const kind = kindOf(d) === inv.type ? 1 : 0
  return { score: (amount === 'net' ? 6 : amount ? 5 : 0) + (gap === 0 ? 3 : gap === 1 ? 1 : 0) + kind, amount, gap }
}

/**
 * Find the pairs. { from, upto: 'YYYY-MM', types: ['Rent','Maintenance'] } →
 * { rows: [{ invoice…, match: {doc…, amount, gap, sure} | null, options: [doc…], note }], counts, months }
 */
export async function matchPreview({ from, upto, types = SYNC_TYPES }) {
  if (!ledgerTraceOn()) throw badRequest('Ledger Trace is not connected (set LEDGERTRACE_URL and LEDGERTRACE_API_KEY).')
  const q = { type: { $in: types }, status: { $nin: ['Paid', 'Rejected'] }, period: { $lte: upto, ...(from ? { $gte: from } : {}) } }
  const all = await models.invoices.find(q).sort({ period: 1, number: 1 }).lean()
  const viaAims = all.filter(i => i.aims?.srn).length
  const invs = all.filter(i => !i.aims?.srn)
  const [owners, props] = await Promise.all([
    models.owners.find({ _id: { $in: [...new Set(invs.map(i => i.ownerId))] } }, { name: 1, vendorCode: 1, vendorName: 1 }).lean(),
    models.properties.find({ _id: { $in: [...new Set(invs.map(i => i.propertyId))] } }, { name: 1, code: 1 }).lean(),
  ])
  const O = Object.fromEntries(owners.map(o => [o._id, o])), P = Object.fromEntries(props.map(p => [p._id, p]))

  // each owner's suppliers in Ledger Trace (own code + by name), then every (supplier, month) to ask about, once
  let vendors = []
  try { vendors = await ledgerTraceVendors() } catch (e) { if (DOWN.test(e.message)) throw new ApiError(502, e.message) }
  const SUP = Object.fromEntries(owners.map(o => [o._id, suppliersOf(o, vendors)]))
  const asks = new Map()
  invs.forEach(i => (SUP[i.ownerId] || []).forEach(({ code: v }) => WINDOW.forEach(n => { const m = perAdd(i.period, n); asks.set(`${v}|${m}`, { v, m }) })))
  const got = new Map(); let down = ''
  await pool([...asks.values()], 4, async ({ v, m }) => {
    if (down) return
    try { got.set(`${v}|${m}`, await ltLookup({ vendor: v, period: m })) } catch (e) { if (DOWN.test(e.message)) down = e.message; got.set(`${v}|${m}`, { error: e.message }) }
  })
  if (down) throw new ApiError(502, down)

  // documents already linked to an invoice here
  const linked = new Map((await models.invoices.find({ 'lt.ref': { $exists: true, $ne: '' } }, { 'lt.ref': 1 }).lean()).map(x => [x.lt.ref, x._id]))

  const rows = invs.map(i => {
    const o = O[i.ownerId] || {}, p = P[i.propertyId] || {}
    const base = { id: i._id, number: i.number, type: i.type, period: i.period, status: i.status, net: i.net, total: i.total, tds: i.tds || 0, owner: o.name || '', vendorCode: o.vendorCode || '', property: p.name || '', propertyCode: p.code || '' }
    const sups = SUP[i.ownerId] || []
    if (!sups.length) return { ...base, cands: [], note: `No supplier in Ledger Trace with the name “${o.name || ''}”${o.vendorCode ? ` or the code ${o.vendorCode}` : ''}.` }
    const seen = new Map(); let err = ''
    sups.forEach(({ code }) => WINDOW.forEach(n => {
      const m = perAdd(i.period, n); const r = got.get(`${code}|${m}`)
      if (!r) return; if (r.error) { if (!err) err = r.error; return }
      r.forEach(d => { const s = seen.get(d.ref) || { d: { ...d, _code: code }, months: [] }; if (!s.months.includes(m)) s.months.push(m); seen.set(d.ref, s) })
    }))
    const fits = [...seen.values()]
      .filter(({ d }) => (!d.linkedTo || d.linkedTo === i._id) && (!linked.has(d.ref) || linked.get(d.ref) === i._id))
      .filter(({ d }) => kindOf(d) === i.type || !kindOf(d))
    const paid = fits.filter(({ d }) => d.status === 'Paid').map(({ d, months }) => ({ d, ...fit(i, d, months) })).filter(c => c.amount || c.gap === 0)
    const waiting = fits.filter(({ d }) => d.status !== 'Paid').map(({ d }) => d)
    const errAll = sups.every(({ code }) => WINDOW.every(n => got.get(`${code}|${perAdd(i.period, n)}`)?.error))
    const note = errAll && !paid.length ? err
      : paid.length ? ''
      : waiting.length ? `In Ledger Trace as ${waiting.map(d => `${d.ref} (${d.stageLabel || d.status})`).slice(0, 2).join(', ')} — not paid there yet.`
      : seen.size ? 'Ledger Trace has documents for this owner around this month, but none for this amount.'
      : `Nothing paid in Ledger Trace for ${sups.map(x => x.name || x.code).join(' / ')} around this month.`
    return { ...base, suppliers: sups.map(x => `${x.name || ''} (${x.code})`.trim()), cands: paid, note }
  })

  // pair: best score first, each document and each invoice once
  const all3 = rows.flatMap(r => r.cands.map(c => ({ r, c }))).sort((a, b) => b.c.score - a.c.score || a.c.gap - b.c.gap)
  const usedDoc = new Set(), done = new Set()
  all3.forEach(({ r, c }) => {
    if (done.has(r.id) || usedDoc.has(c.d.ref)) return
    usedDoc.add(c.d.ref); done.add(r.id)
    r.match = { ...docView(c.d), amount: c.amount, gap: c.gap, sure: !!c.amount && c.gap === 0 }
  })
  const out = rows.map(({ cands, ...r }) => {
    const options = cands.filter(c => !usedDoc.has(c.d.ref) || c.d.ref === r.match?.ref).sort((a, b) => b.score - a.score).map(c => ({ ...docView(c.d), amount: c.amount, gap: c.gap }))
    const note = r.match ? '' : r.note || (cands.length ? 'Its Ledger Trace document fits another invoice better.' : '')
    return { ...r, match: r.match || null, options, note }
  })
  const counts = { invoices: out.length, sure: out.filter(r => r.match?.sure).length, check: out.filter(r => r.match && !r.match.sure).length, none: out.filter(r => !r.match).length, viaAims }
  return { from: from || null, upto, types, rows: out, counts }
}

/** Apply chosen pairs [{ id, ref, vendor }] (vendor: the supplier the document was found under): each invoice takes its document's payment. Stops if Ledger Trace goes down. */
export async function matchApply(pairs, by) {
  if (!ledgerTraceOn()) throw badRequest('Ledger Trace is not connected (set LEDGERTRACE_URL and LEDGERTRACE_API_KEY).')
  const refs = pairs.map(p => p.ref)
  if (new Set(refs).size !== refs.length) throw badRequest('One Ledger Trace document was chosen for two invoices.')
  const rows = []
  for (const { id, ref, vendor } of pairs) {
    const r = await syncFromLedgerTrace(id, by, { ref, vendor: vendor || undefined })
    rows.push({ id, ref, ok: r.ok, status: r.status, message: r.message })
    if (!r.ok && DOWN.test(r.message || '')) break
  }
  return { rows, done: rows.filter(r => r.ok).length, failed: rows.filter(r => !r.ok).length }
}
