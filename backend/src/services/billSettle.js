/*
 * Repair bills settled "Adjust against next rent": TrustLab pays them with the owner's next rent instead of separately.
 *
 * When a rent invoice is marked paid here and the amount transferred is more than the rent's net payable, the extra pays
 * that owner's approved repair bills on the same lease that wait for the rent (oldest first, each only in full). Those
 * bills are marked paid with the rent's date and UTR; the rent keeps its own net as its paid amount and lists them in
 * `withBills`. Rent paid through AIMS / Ledger Trace carries only the rent, so the bills stay open there.
 */
import { models } from '../models/index.js'

export const ADJUST = 'Adjust against next rent'
const isWaiting = b => b.type === 'Other' && b.repair?.settle === ADJUST && b.status === 'Approved'

/** Bills waiting for this lease and owner's rent. */
export async function waitingBills(leaseId, ownerId) {
  const bills = await models.invoices.find({ leaseId, ownerId, type: 'Other', status: 'Approved', 'repair.settle': ADJUST }).lean()
  return bills.filter(isWaiting).sort((a, b) => (a.date || '').localeCompare(b.date || '') || String(a.number).localeCompare(String(b.number)))
}

/** Before a rent invoice is stored: when it turns paid with more than its net, take the bills the extra covers.
 *  Returns the bills to mark paid (and sets rec.paidAmount back to the rent's own share, rec.withBills). */
export async function takeBillsForRent(rec, existing) {
  if (rec.type !== 'Rent' || rec.status !== 'Paid' || existing?.status === 'Paid' || !rec.leaseId || !rec.ownerId) return []
  let extra = Math.round((+rec.paidAmount || 0) - (+rec.net || 0))
  if (extra <= 0) return []
  const out = []
  for (const b of await waitingBills(rec.leaseId, rec.ownerId)) {
    const amt = Math.round(+b.net || 0)
    if (amt > 0 && amt <= extra + 1) { out.push(b); extra -= amt }
  }
  if (!out.length) return []
  const used = out.reduce((a, b) => a + Math.round(+b.net || 0), 0)
  rec.paidAmount = Math.round((+rec.paidAmount || 0) - used)
  rec.withBills = (rec.withBills || []).concat(out.map(b => ({ id: b._id, number: b.number, amount: Math.round(+b.net || 0) })))
  return out
}

/** After the rent is stored: mark the bills it carried as paid. */
export async function markBillsPaid(bills, rent, by) {
  const at = new Date().toISOString()
  for (const b of bills) {
    await models.invoices.updateOne({ _id: b._id, status: 'Approved' }, {
      $set: { status: 'Paid', paidDate: rent.paidDate, utr: rent.utr || '', paidAmount: Math.round(+b.net || 0), tdsDeducted: 0, paidBy: 'Bank', withRent: rent.number, updatedAt: at },
      $push: { log: { at, by: by || 'TruSpace', text: `Paid with rent ${rent.number} · UTR ${rent.utr || '—'}` } },
    })
  }
}
