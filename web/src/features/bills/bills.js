/* Electricity, water and other (repair) bills: helpers shared by the bill pages, the lodge form and the bill panel in the
   invoice drawer. A bill is an invoice of type Electricity, Water or Other; the maths and checks are in @calc/utility.js. */
import { S, ALL, actor, isOwner, save, openDrawer } from '../../store/store'
import { nowISO, perAdd, CUR, nextInvNumber } from '../../domain/utils'
import { invState } from '../../domain/lease'
import { utilityBill, repairBill, billChecks, unitOf } from '@calc/utility.js'

export * from '@calc/utility.js'

/** Page route → bill type. */
export const ROUTE_TYPE = { 'bills-elec': 'Electricity', 'bills-water': 'Water', 'bills-other': 'Other' }
export const TYPE_ROUTE = Object.fromEntries(Object.entries(ROUTE_TYPE).map(([k, v]) => [v, k]))
/** Invoice-number prefix of each bill type: EB/26-27/001, WB/…, RB/… (per owner). */
const PREFIX = { Electricity: 'EB', Water: 'WB', Other: 'RB' }

export const connOf = id => (id ? S.connections.find(c => c.id === id) || ALL.connections.find(c => c.id === id) : null)
/** A bill lodged here: on a connection (electricity, water) or with repair details (other). */
export const isBill = i => !!i && ((['Electricity', 'Water'].includes(i.type) && !!i.reading?.connectionId) || (i.type === 'Other' && !!i.repair))
/** Its figures: utility (units, charges, minimum, payable) or repair (amount, GST, claimed, approved). */
export const figuresOf = i => (i.type === 'Other' ? repairBill(i.repair || { amount: i.base }) : utilityBill(i.reading || {}, connOf(i.reading?.connectionId)))
export const checksOf = i => billChecks(i, { invoices: S.invoices, connection: connOf(i.reading?.connectionId), tickets: S.tickets })
export const failsOf = i => (isBill(i) ? checksOf(i).filter(x => x[0] === 'bad').length : 0)

/** Status as the bill pages say it. */
export function billState(i) {
  const s = invState(i)
  if (s === 'Submitted') return 'Awaiting verification'
  if (s === 'Paid' && i.type === 'Other') return 'Reimbursed'
  if (s === 'Approved') return 'Approved, to pay'
  if (s === 'Returned') return 'Returned to owner'
  return s
}
export const STATE_K = { 'Awaiting verification': 'warn', Verified: 'info', 'Approved, to pay': 'info', Paid: 'ok', Reimbursed: 'ok', Overdue: 'bad', 'Returned to owner': 'bad', Rejected: 'bad' }

/** The last n months, oldest first, ending with this month. */
export const lastMonths = (n = 6) => Array.from({ length: n }, (_, k) => perAdd(CUR, k - n + 1))
export const unitLabel = (type, c) => (c?.unit || unitOf(type))

/** Save a bill (new or edited). The amounts are recalculated by the API from the readings or the repair bill. */
export async function saveBill(rec, { old, files = [] }) {
  const owned = ALL.invoices.filter(i => i.ownerId === rec.ownerId).map(i => i.number)
  const number = old?.number || nextInvNumber(PREFIX[rec.type], rec.date, owned)
  const resubmit = old?.status === 'Returned'
  const inv = {
    ...(old || {}), ...rec, number,
    gst: 0, rcm: 0, tds: 0, total: rec.base, net: rec.base, source: 'Uploaded',
    files: (old?.files || []).concat(files),
    status: old && !resubmit ? old.status : 'Submitted',
    log: (old?.log || []).concat({ at: nowISO(), by: actor(), text: !old ? (isOwner() ? 'Bill lodged by owner' : 'Bill lodged by the facilities team') : resubmit ? 'Corrected and sent again for verification' : 'Bill edited' }),
  }
  if (resubmit) delete inv.reason
  const saved = await save('invoices', inv)
  if (S.invoices.some(x => x.id === saved.id)) openDrawer({ kind: 'invoiceView', id: saved.id })
  return saved
}

export const ADJUST = 'Adjust against next rent'
/** Approved repair bills waiting to be paid with this lease and owner's next rent. */
export const waitingBills = (leaseId, ownerId) => S.invoices.filter(b => b.type === 'Other' && b.leaseId === leaseId && b.ownerId === ownerId && b.status === 'Approved' && b.repair?.settle === ADJUST).sort((a, b) => (a.date || '').localeCompare(b.date || ''))

/** Send a bill back to the owner to correct (reason shown to them). */
export async function returnBill(id, reason) {
  const i = S.invoices.find(x => x.id === id)
  Object.assign(i, { status: 'Returned', reason, log: (i.log || []).concat({ at: nowISO(), by: actor(), text: 'Returned to owner: ' + reason }) })
  await save('invoices', i)
}

/** Verify a bill; for a repair bill, with the amount TrustLab approves and how it is settled. */
export async function verifyBill(id, { approved, settle } = {}) {
  const i = S.invoices.find(x => x.id === id)
  const fails = failsOf(i)
  if (i.type === 'Other' && i.repair && approved !== undefined) i.repair = { ...i.repair, approved: approved === '' ? null : +approved, settle: settle || i.repair.settle || 'Reimburse to owner' }
  i.status = 'Verified'
  i.log = (i.log || []).concat({ at: nowISO(), by: actor(), text: `Verified${fails ? ` with ${fails} failed check${fails > 1 ? 's' : ''} accepted` : ''}${i.type === 'Other' && i.repair?.approved != null ? ` · approved ₹${(+i.repair.approved).toLocaleString('en-IN')}` : ''}` })
  await save('invoices', i)
}
