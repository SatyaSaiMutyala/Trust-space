/*
 * Match with Ledger Trace — in bulk, from its Supplier Ledger. Rent and maintenance invoices that are not paid here
 * are looked for in Ledger Trace's Supplier Ledger (read-only: GET /api/truspace/supplier-ledger/), which holds every
 * supplier's invoices and payments — including ones filed under a typed name or an old spelling — and the journals
 * and sheet figures entered by hand. Nothing is changed until someone ticks the pairs and applies them; applying marks
 * the invoice paid with the payment's date, UTR, amount and TDS, and remembers which ledger entry it was.
 *
 * Owners are found by NAME: vendor codes are often missing, or one owner has several suppliers there. Each owner's
 * name is compared with every ledger's (titles and company words dropped, initials counted), and all that fit are
 * read. Then each invoice is paired on the AMOUNT first and the MONTH second, from one month before to two months
 * after its own month, because the two often file the same rent under different months:
 *   Match  the amount agrees and the month is the same           — ticked to apply
 *   Check  the amount agrees but the month differs, or the month agrees but the amount differs, or it is a hand
 *          entry (journal, sheet figure) rather than a bill — shown, not ticked
 * One ledger entry is never paired with two invoices here (best fit wins), nor with one already linked elsewhere.
 */
import { models } from '../models/index.js'
import { ApiError, badRequest } from '../utils/ApiError.js'
import { notify } from './notify.js'
import { ledgerTraceOn, ltSupplierLedger, kindOf, SYNC_TYPES } from './ledgertrace.js'

const near = (a, b) => Math.abs((+a || 0) - (+b || 0)) <= 1
const perAdd = (p, n) => { const d = new Date(Date.UTC(+p.slice(0, 4), +p.slice(5, 7) - 1 + n, 1)); return d.toISOString().slice(0, 7) }
const perGap = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7))
const lastDay = p => new Date(Date.UTC(+p.slice(0, 4), +p.slice(5, 7), 0)).toISOString().slice(0, 10)
/** Is Ledger Trace's month m within one month before to two months after our month p? */
const inWindow = (p, m) => { const g = perGap(p, m); return g >= -1 && g <= 2 }
const inr = n => '₹' + Math.round(+n || 0).toLocaleString('en-IN')
const DOWN = /could not be reached|did not answer|update Ledger Trace/
const SYSTEM = { _id: 'ledgertrace', name: 'Ledger Trace', role: 'system' }
/** Supplier Ledger entries that never pay a bill: TDS, advances, debit notes. */
const NOT_PAYMENT = /^(TDS|Advance|Debit note|Bank return|Purchase|Opening balance)/
/** Bills that are clearly not rent or maintenance (water, power, phone…): never offered. */
const OTHER_BILL = /water|electric|power|\beb\b|internet|broadband|phone|diesel|repair/i

/* ---- finding an owner's ledgers by name ---- */
const NOISE = new Set(['mr', 'mrs', 'ms', 'miss', 'smt', 'sri', 'shri', 'sree', 'dr', 'pvt', 'private', 'ltd', 'limited', 'llp', 'co', 'company', 'and', 'the', 'garu'])
const words = s => String(s || '').toLowerCase().replace(/m\/s/g, ' ').replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w && !NOISE.has(w))
/** 0..1: how far two names are the same person (an initial counts against a word starting with it; one full word must agree). */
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
/** The ledgers that are this owner's: by their name (and the Ledger Trace name their vendor code was mapped to). */
function ledgersOf(owner, names) {
  const keys = [owner.name, owner.vendorName].filter(Boolean)
  return names.map(n => ({ n, s: Math.max(...keys.map(k => nameScore(k, n))) })).filter(x => x.s >= 0.75).sort((a, b) => b.s - a.s).slice(0, 5).map(x => x.n)
}

/** Every entry of a ledger that could pay a rent or maintenance bill: its bills, and hand entries paying out. */
function entriesOf(L) {
  const bills = (L.bills || []).map(b => ({
    key: b.ref, ledger: L.name, ref: b.ref, kind: kindOf(b) || (OTHER_BILL.test(b.category || '') ? 'Other' : ''), category: b.category || '', period: b.period || '', months: b.months || [], invDate: b.invDate || '',
    total: +b.total || 0, tds: +b.tds || 0, net: +b.net || 0, paidAmount: +b.paidAmount || 0, paidOn: b.paidOn || '', utr: b.utr || '', linkedTo: b.linkedTo || '',
    paid: b.paidAmount > 0 && b.paidAmount >= b.net - 1, part: b.paidAmount > 0 && b.paidAmount < b.net - 1,
  }))
  const hand = (L.other || []).filter(e => e.dr > 0 && !NOT_PAYMENT.test(e.type || '')).map(e => ({
    key: `${e.type}·${e.ref || ''}·${e.date}·${e.dr}`, ledger: L.name, ref: e.ref || e.type, kind: kindOf({ category: e.narr }), category: e.narr || e.type, period: e.narr || '',
    months: e.months?.length ? e.months : [String(e.date).slice(0, 7)], invDate: e.date, total: +e.dr, tds: 0, net: +e.dr, paidAmount: +e.dr, paidOn: e.date, utr: e.ref || '', linkedTo: '', paid: true, hand: true,
  }))
  return bills.concat(hand)
}

/** How well a paid entry fits an invoice: { score, amount: 'net'|'total'|'base'|'', gap }. */
function fit(inv, e) {
  const amount = near(e.paidAmount, inv.net) || near(e.net, inv.net) ? 'net' : near(e.total, inv.total) || near(e.paidAmount + e.tds, inv.total) ? 'total' : near(e.total, inv.base) ? 'base' : ''
  const ms = (e.months.length ? e.months : [String(e.paidOn).slice(0, 7)]).filter(m => inWindow(inv.period, m))
  if (!ms.length) return { score: -1, amount, gap: Math.min(...(e.months.length ? e.months : [String(e.paidOn).slice(0, 7)]).map(m => Math.abs(perGap(inv.period, m)))) } // too far from our month: never paired by itself
  const gap = Math.min(...ms.map(m => Math.abs(perGap(inv.period, m))))
  return { score: (amount === 'net' ? 6 : amount ? 5 : 0) + (gap === 0 ? 3 : gap === 1 ? 1 : 0) + (e.kind === inv.type ? 1 : 0) - (e.hand ? 1 : 0), amount, gap }
}
const view = (e, f) => ({ key: e.key, ledger: e.ledger, ref: e.ref, hand: !!e.hand, category: e.category, period: e.period, months: e.months, invDate: e.invDate, total: e.total, tds: e.tds, net: e.net, paidAmount: e.paidAmount, paidOn: e.paidOn, utr: e.utr, amount: f.amount, gap: f.gap })

/** Read the owners' ledgers for the months around [from, upto]: { byOwner: {ownerId: [ledger names]}, entries: {name: [...]} } */
async function readLedgers(owners, from, upto) {
  const dFrom = perAdd(from, -1) + '-01', dTo = lastDay(perAdd(upto, 3))
  const ask = async names => { try { return await ltSupplierLedger(dFrom, dTo, names) } catch (e) { throw new ApiError(DOWN.test(e.message) ? 502 : 400, e.message) } }
  const names = (await ask()).map(x => x.name)
  const byOwner = Object.fromEntries(owners.map(o => [o._id, ledgersOf(o, names)]))
  const want = [...new Set(Object.values(byOwner).flat())]
  const ledgers = []
  for (let i = 0; i < want.length; i += 25) ledgers.push(...await ask(want.slice(i, i + 25)))
  return { byOwner, entries: Object.fromEntries(ledgers.map(L => [L.name, entriesOf(L)])) }
}

/**
 * Find the pairs. { from, upto: 'YYYY-MM', types } →
 * { rows: [{ invoice…, ledgers, match: {entry…, amount, gap, sure} | null, options: [entry…], note }], counts }
 */
export async function matchPreview({ from, upto, types = SYNC_TYPES, aims = false, propertyId = '' }) {
  if (!ledgerTraceOn()) throw badRequest('Ledger Trace is not connected (set LEDGERTRACE_URL and LEDGERTRACE_API_KEY).')
  // every rent / maintenance invoice, to say what is shown and why the rest is not
  const where = propertyId ? { propertyId } : {}
  const every = await models.invoices.find({ ...where, type: { $in: types } }, { status: 1, period: 1, aims: 1 }).lean()
  const unpaid = x => !['Paid', 'Rejected'].includes(x.status)
  const inRange = x => x.period <= upto && (!from || x.period >= from)
  const left = {
    total: every.length, paid: every.filter(x => x.status === 'Paid').length, rejected: every.filter(x => x.status === 'Rejected').length,
    unpaid: every.filter(unpaid).length,
    later: every.filter(x => unpaid(x) && x.period > upto).length, earlier: every.filter(x => unpaid(x) && from && x.period < from).length,
  }
  const q = { ...where, type: { $in: types }, status: { $nin: ['Paid', 'Rejected'] }, period: { $lte: upto, ...(from ? { $gte: from } : {}) } }
  const all = await models.invoices.find(q).sort({ period: 1, number: 1 }).lean()
  const viaAims = all.filter(i => i.aims?.srn).length
  const invs = aims ? all : all.filter(i => !i.aims?.srn)
  const counts0 = { ...left, inRange: every.filter(x => unpaid(x) && inRange(x)).length, viaAims, aims }
  if (!invs.length) return { from: from || null, upto, types, propertyId, rows: [], ledger: [], counts: { ...counts0, invoices: 0, sure: 0, check: 0, none: 0 } }
  const [owners, props] = await Promise.all([
    models.owners.find({ _id: { $in: [...new Set(invs.map(i => i.ownerId))] } }, { name: 1, vendorCode: 1, vendorName: 1 }).lean(),
    models.properties.find({ _id: { $in: [...new Set(invs.map(i => i.propertyId))] } }, { name: 1, code: 1 }).lean(),
  ])
  const O = Object.fromEntries(owners.map(o => [o._id, o])), P = Object.fromEntries(props.map(p => [p._id, p]))
  const { byOwner, entries } = await readLedgers(owners, from || invs[0].period, upto)
  const linked = new Map((await models.invoices.find({ 'lt.ref': { $exists: true, $ne: '' } }, { 'lt.ref': 1 }).lean()).map(x => [x.lt.ref, x._id]))

  const rows = invs.map(i => {
    const o = O[i.ownerId] || {}, p = P[i.propertyId] || {}
    const names = byOwner[i.ownerId] || []
    const base = { id: i._id, number: i.number, type: i.type, period: i.period, status: i.status, srn: i.aims?.srn || '', net: i.net, total: i.total, tds: i.tds || 0, owner: o.name || '', property: p.name || '', propertyCode: p.code || '', ledgers: names }
    if (!names.length) return { ...base, cands: [], note: `No ledger in Ledger Trace’s Supplier Ledger with the name “${o.name || ''}”.` }
    const mine = names.flatMap(n => entries[n] || [])
      .filter(e => (!e.linkedTo || e.linkedTo === i._id) && (!linked.has(e.key) || linked.get(e.key) === i._id))
      .filter(e => e.kind === i.type || !e.kind)
    const cands = mine.filter(e => e.paid).map(e => ({ e, ...fit(i, e) })).filter(c => c.score >= 0 && (c.amount || (c.gap === 0 && !c.e.hand)))
    const near3 = mine.filter(e => fit(i, e).score >= 0) // what the ledger has in our months, whatever the amount
    const part = near3.filter(e => e.part)
    const seenTxt = near3.slice(0, 4).map(e => `${e.ref} (${e.months.join(', ') || String(e.paidOn).slice(0, 7)}) ${e.paid ? 'paid' : e.part ? 'part paid' : 'unpaid'} ${inr(e.paid || e.part ? e.paidAmount : e.net)}`).join('; ')
    const note = cands.length ? ''
      : part.length ? `Part paid in Ledger Trace: ${part.slice(0, 2).map(e => `${e.ref} — ${inr(e.paidAmount)} of ${inr(e.net)}`).join(', ')}.`
      : near3.length ? `No payment of ${inr(i.net)} in ${names.join(' / ')} for ${i.period} (±). It has: ${seenTxt}.`
      : `${names.join(' / ')} has nothing for ${i.period} or the months beside it.`
    // one property at a time: every paid entry of the owner's ledgers can be chosen by hand, nearest month first
    const any = propertyId ? mine.filter(e => e.paid).map(e => ({ e, ...fit(i, e) })).filter(c => !cands.some(x => x.e.key === c.e.key)) : []
    return { ...base, cands, any, note }
  })

  // pair: best score first, each entry and each invoice once
  const pairs = rows.flatMap(r => r.cands.map(c => ({ r, c }))).sort((a, b) => b.c.score - a.c.score || a.c.gap - b.c.gap)
  const usedKey = new Set(), done = new Set()
  pairs.forEach(({ r, c }) => {
    if (done.has(r.id) || usedKey.has(c.e.key)) return
    usedKey.add(c.e.key); done.add(r.id)
    r.match = { ...view(c.e, c), sure: !!c.amount && c.gap === 0 && !c.e.hand }
  })
  const out = rows.map(({ cands, any, ...r }) => {
    const options = cands.filter(c => !usedKey.has(c.e.key) || c.e.key === r.match?.key).sort((a, b) => b.score - a.score).map(c => view(c.e, c))
    const more = any.filter(c => !usedKey.has(c.e.key)).sort((a, b) => a.gap - b.gap || b.score - a.score).map(c => ({ ...view(c.e, c), far: true }))
    const note = r.match ? '' : cands.length ? 'Its Ledger Trace entry fits another invoice better.' : r.note
    return { ...r, match: r.match || null, options: options.concat(more), note }
  })
  const counts = { ...counts0, invoices: out.length, sure: out.filter(r => r.match?.sure).length, check: out.filter(r => r.match && !r.match.sure).length, none: out.filter(r => !r.match).length, viaAims }
  // one property: what Ledger Trace has paid to its owners, month by month, and which invoice here each is paired with
  const ledger = !propertyId ? [] : [...new Map(invs.flatMap(i => (byOwner[i.ownerId] || []).flatMap(n => entries[n] || [])).filter(e => e.paid && (!types.length || !e.kind || types.includes(e.kind))).map(e => [e.key, e])).values()]
    .map(e => ({ ...view(e, { amount: '', gap: 0 }), kind: e.kind || '', pairedTo: out.find(r => r.match?.key === e.key)?.id || linked.get(e.key) || e.linkedTo || '' }))
    .sort((a, b) => String(a.months[0] || a.paidOn).localeCompare(String(b.months[0] || b.paidOn)))
  return { from: from || null, upto, types, propertyId, rows: out, ledger, counts }
}

/** Apply chosen pairs [{ id, key }]: each invoice is marked paid from its Supplier Ledger entry, read again from
 *  Ledger Trace here (what the page sent is not trusted). */
export async function matchApply(pairs, by, { from = '', upto = '' } = {}) {
  if (!ledgerTraceOn()) throw badRequest('Ledger Trace is not connected (set LEDGERTRACE_URL and LEDGERTRACE_API_KEY).')
  const keys = pairs.map(p => p.key)
  if (new Set(keys).size !== keys.length) throw badRequest('One Ledger Trace entry was chosen for two invoices.')
  const invs = await models.invoices.find({ _id: { $in: pairs.map(p => p.id) } }).lean()
  const I = Object.fromEntries(invs.map(i => [i._id, i]))
  if (!invs.length) return { rows: pairs.map(p => ({ ...p, ok: false, message: 'Invoice not found.' })), done: 0, failed: pairs.length }
  const owners = await models.owners.find({ _id: { $in: [...new Set(invs.map(i => i.ownerId))] } }, { name: 1, vendorName: 1 }).lean()
  const periods = invs.map(i => i.period).sort()
  const ok = p => /^\d{4}-\d{2}$/.test(p || '')
  const { byOwner, entries } = await readLedgers(owners, ok(from) && from < periods[0] ? from : periods[0], ok(upto) && upto > periods.at(-1) ? upto : periods.at(-1))
  const taken = new Map((await models.invoices.find({ 'lt.ref': { $in: keys } }, { 'lt.ref': 1 }).lean()).map(x => [x.lt.ref, x._id]))
  const rows = []
  for (const { id, key } of pairs) {
    const inv = I[id]
    const no = (message) => rows.push({ id, key, ok: false, message })
    if (!inv) { no('Invoice not found.'); continue }
    if (inv.status === 'Paid' || inv.status === 'Rejected') { no(`${inv.number} is ${inv.status.toLowerCase()} already.`); continue }
    if (taken.has(key) && taken.get(key) !== id) { no(`${key} is already linked to another invoice here.`); continue }
    const e = (byOwner[inv.ownerId] || []).flatMap(n => entries[n] || []).find(x => x.key === key)
    if (!e) { no(`${inv.number}: that entry was not found in the owner’s Supplier Ledger.`); continue }
    if (!e.paid) { no(`${inv.number}: ${e.ref} is not fully paid in Ledger Trace.`); continue }
    if (e.linkedTo && e.linkedTo !== id) { no(`${e.ref} belongs to another TruSpace invoice.`); continue }
    const at = new Date().toISOString()
    const set = {
      status: 'Paid', paidDate: String(e.paidOn).slice(0, 10), utr: e.utr || '', paidAmount: Math.round(e.paidAmount * 100) / 100, paidBy: 'Bank',
      ...(inv.tdsDeducted == null ? { tdsDeducted: e.tds > 0 ? e.tds : +inv.tds || 0 } : {}),
      lt: { ref: key, ledger: e.ledger, synced: true, syncedAt: at, by, doc: { ...e } }, updatedAt: at,
    }
    const text = `${inv.aims?.srn ? `In AIMS as ${inv.aims.srn}; ` : ''}Marked paid from Ledger Trace’s Supplier Ledger (${e.ledger}): ${e.ref} · paid ${set.paidDate}${e.utr ? ` · UTR ${e.utr}` : ''} · ${inr(e.paidAmount)}${near(e.paidAmount, inv.net) ? '' : ` (net here ${inr(inv.net)})`}`
    await models.invoices.updateOne({ _id: id }, { $set: set, $push: { log: { at, by, text } } })
    taken.set(key, id)
    const fresh = await models.invoices.findById(id).lean()
    notify.afterSave('invoices', { ...inv, id }, { ...fresh, id }, SYSTEM)
    rows.push({ id, key, ok: true, status: 'Paid', message: `${inv.number} marked paid from ${e.ref}.` })
  }
  return { rows, done: rows.filter(r => r.ok).length, failed: rows.filter(r => !r.ok).length }
}
