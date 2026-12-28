/* Utility and repair bills — electricity, water and other (repair) bills lodged by owners and reimbursed by TrustLab.
 *
 * Electricity and water: an invoice of type Electricity or Water carries `reading` — the connection it is for, the
 * meter readings (or units for a flat, shared or tanker supply), the rate per unit, fixed charges, taxes %, the minimum
 * amount payable and any arrears. The amount payable is the higher of (consumption + fixed + taxes) and the minimum,
 * plus arrears.
 *
 * Other bills: an invoice of type Other carries `repair` — what was fixed, the repair ticket, the contractor and their
 * invoice, when the owner paid it, the bill amount and its GST. The owner claims the bill amount plus GST; TrustLab may
 * approve a different amount when verifying.
 *
 * Connections (one per meter or supply at a property) hold the agreed rate, fixed charge, minimum and taxes; every bill
 * is checked against its connection and its earlier bills (billChecks).
 */
import { perLabel } from './util.js'

export const BILL_TYPES = ['Electricity', 'Water', 'Other']
export const UTILITY_TYPES = ['Electricity', 'Water']
export const CONN_BASIS = ['Board meter', 'Sub-meter', 'Shared meter', 'Flat monthly', 'Tanker']
export const CONN_PAID_AS = ['Board bill, reimbursed to owner', 'Owner invoice']
export const REPAIR_CATS = ['Plumbing', 'Electrical', 'Civil and leakage', 'Air conditioning', 'Carpentry and doors', 'Painting', 'Other repair']
export const SETTLE = ['Reimburse to owner', 'Adjust against next rent']
export const unitOf = kind => (kind === 'Water' ? 'KL' : 'kWh')
/** A connection billed by meter readings (opening and closing). */
export const metered = c => !!c && ['Board meter', 'Sub-meter'].includes(c.basis)
/** A flat monthly charge: no units, the rate is the month's charge. */
export const flat = c => !!c && c.basis === 'Flat monthly'

const n = v => (v === '' || v === null || v === undefined || !isFinite(+v) ? 0 : +v)
const r2 = v => Math.round(v * 100) / 100

/** Units on a utility bill: closing − opening for a metered one, else the units entered (1 month for a flat charge). */
export function billUnits(R, c) {
  if (!R) return 0
  if (R.close !== undefined && R.close !== '' && R.close !== null && R.open !== undefined && R.open !== '' && R.open !== null) return Math.max(0, n(R.close) - n(R.open))
  if (flat(c)) return 1
  return Math.max(0, n(R.units))
}

/** The charges on an electricity or water bill. */
export function utilityBill(R, c) {
  const units = billUnits(R, c)
  const cons = r2(units * n(R?.rate)), fixed = n(R?.fixed)
  const tax = r2((cons + fixed) * n(R?.taxPct) / 100)
  const sub = r2(cons + fixed + tax), min = n(R?.min)
  const minApplied = min > 0 && sub < min
  const cur = Math.max(sub, min), total = Math.round(cur + n(R?.arrears))
  return { units, cons, fixed, tax, sub, min, minApplied, cur, arrears: n(R?.arrears), total, perUnit: units && !flat(c) ? r2(cur / units) : null }
}

/** The amounts on a repair bill: claimed = bill + GST; payable = approved when set, else claimed. */
export function repairBill(X) {
  const amount = n(X?.amount), gst = Math.round(amount * n(X?.gstPct) / 100), claim = amount + gst
  const approved = X && X.approved !== undefined && X.approved !== null && X.approved !== '' ? Math.round(n(X.approved)) : null
  return { amount, gst, claim, approved, total: approved ?? claim }
}

/** What the invoice's amount (base) is for a bill: utility or repair. null when it is not a bill with details. */
export function billBase(inv, c) {
  if (UTILITY_TYPES.includes(inv?.type) && inv.reading && inv.reading.rate !== undefined && inv.reading.rate !== '') return utilityBill(inv.reading, c).total
  if (inv?.type === 'Other' && inv.repair) return repairBill(inv.repair).total
  return null
}

/**
 * Checks on one bill. ctx: { invoices (all), connection, tickets } — earlier bills on the same connection come from
 * invoices. Returns [[k, text]] with k = ok | bad | warn.
 */
export function billChecks(inv, { invoices = [], connection: c, tickets = [] } = {}) {
  const out = []
  const live = invoices.filter(x => x.id !== inv.id && x.status !== 'Rejected')
  if (inv.type === 'Other') {
    const X = inv.repair || {}
    const t = X.ticketId && tickets.find(k => k.id === X.ticketId)
    out.push(X.ticketId ? ['ok', `Linked to repair ticket ${t?.no || X.ticketId}.`] : ['bad', 'No repair ticket is linked: the issue was not logged in Repairs & tickets before the work was done.'])
    const f = inv.files || []
    const has = tag => f.some(x => x.tag === tag)
    out.push(has('invoice') || (f.length && !f.some(x => x.tag)) ? ['ok', 'Contractor invoice attached.'] : ['bad', 'Contractor invoice is missing.'])
    out.push(has('proof') ? ['ok', 'Proof of payment by the owner attached.'] : ['bad', 'No proof that the owner paid the contractor.'])
    const ph = f.filter(x => x.tag === 'photo').length
    out.push(ph ? ['ok', `${ph} photo${ph > 1 ? 's' : ''} of the completed work attached.`] : ['warn', 'No photos of the completed work.'])
    const dupe = X.billNo && live.find(x => x.type === 'Other' && x.repair?.billNo === X.billNo && (x.repair?.contractor || '').toLowerCase() === (X.contractor || '').toLowerCase())
    out.push(dupe ? ['bad', `The same contractor invoice is already lodged (${dupe.number}).`] : ['ok', 'This contractor invoice has not been lodged before.'])
    return out
  }
  const R = inv.reading || {}
  const unit = unitOf(inv.type)
  const hist = live.filter(x => x.type === inv.type && R.connectionId && x.reading?.connectionId === R.connectionId && x.period < inv.period).sort((a, b) => a.period.localeCompare(b.period))
  const last = hist[hist.length - 1]
  if (metered(c)) {
    if (!last) out.push(c && c.openReading !== undefined && c.openReading !== '' && c.openReading !== null && n(R.open) !== n(c.openReading)
      ? ['bad', `Opening reading ${n(R.open).toLocaleString('en-IN')} does not match the connection’s opening reading ${n(c.openReading).toLocaleString('en-IN')}.`]
      : ['warn', 'First bill on this connection. Check the opening reading against the take-over checklist.'])
    else if (n(R.open) !== n(last.reading?.close)) out.push(['bad', `Opening reading ${n(R.open).toLocaleString('en-IN')} does not match the last closing reading ${n(last.reading?.close).toLocaleString('en-IN')} (${perLabel(last.period)}).`])
    else out.push(['ok', 'Opening reading matches the last closing reading.'])
    if (n(R.close) < n(R.open)) out.push(['bad', 'Closing reading is lower than the opening reading.'])
  }
  const h3 = hist.slice(-3)
  if (h3.length && !flat(c)) {
    const avg = h3.reduce((s, x) => s + billUnits(x.reading, c), 0) / h3.length
    const u = billUnits(R, c), d = avg ? (u / avg - 1) * 100 : 0
    out.push(d > 25 ? ['warn', `Units are ${Math.round(d)}% above the ${h3.length}-month average of ${Math.round(avg).toLocaleString('en-IN')} ${unit}.`] : ['ok', `Units are within 25% of the ${h3.length}-month average (${Math.round(avg).toLocaleString('en-IN')} ${unit}).`])
  }
  if (c) {
    const per = flat(c) ? 'month' : unit
    out.push(n(R.rate) > n(c.rate) + 0.001 ? ['bad', `Rate ₹${n(R.rate)} is above the agreed rate ₹${n(c.rate)} per ${per}.`] : ['ok', `Rate is within the agreed rate of ₹${n(c.rate)} per ${per}.`])
    if (n(R.fixed) > n(c.fixed) + 0.5) out.push(['warn', `Fixed charges ₹${n(R.fixed).toLocaleString('en-IN')} are above the usual ₹${n(c.fixed).toLocaleString('en-IN')}.`])
  } else out.push(['warn', 'No connection is chosen, so the rate can’t be checked.'])
  const dupe = R.billNo && live.find(x => x.type === inv.type && x.reading?.billNo === R.billNo && (!R.connectionId || x.reading?.connectionId === R.connectionId))
  out.push(dupe ? ['bad', `Another bill carries the same bill number (${dupe.number}).`] : ['ok', 'Bill number is not a duplicate.'])
  const again = R.connectionId && live.find(x => x.type === inv.type && x.reading?.connectionId === R.connectionId && x.period === inv.period)
  if (again) out.push(['warn', `A bill for this connection and month is already lodged (${again.number}).`])
  out.push((inv.files || []).length ? ['ok', 'Bill copy attached.'] : ['warn', 'No bill copy attached.'])
  return out
}
export const failedChecks = (inv, ctx) => billChecks(inv, ctx).filter(x => x[0] === 'bad').length
