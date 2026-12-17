/*
 * Admin: take back an invoice that was already sent, to correct it and send it again — any month.
 *
 * An invoice in AIMS or Ledger Trace is locked here. Once its document has been deleted (or rejected) there, this clears
 * the link, so it can be edited and sent like a new one. The TruSpace invoice id is the key in both systems: while the
 * old document still stands, sending again only answers with that one and the correction never arrives — so both are
 * asked first, and the invoice stays locked until the document is gone.
 */
import { models } from '../models/index.js'
import { aimsRow } from './aims.js'
import { ledgerTraceHas } from './ledgertrace.js'

const bad = (message, status = 409) => Object.assign(new Error(message), { status })

/** Returns { number, message }. Throws { status, message } with the reason it stays locked. */
export async function reopenInvoice(id, by) {
  const inv = await models.invoices.findById(id).lean()
  if (!inv) throw bad('Invoice not found.', 404)
  if (inv.status === 'Paid') throw bad(`${inv.number} is paid, so it can’t be sent again.`)
  const srn = inv.aims?.srn || '', direct = inv.lt?.ref || '', ref = direct || inv.aims?.ltRef || ''
  if (!srn && !direct) throw bad(`${inv.number} is not locked: edit it and send it again.`)

  if (srn) {
    const row = await aimsRow(id)
    if (row.found) throw bad(`${row.srn || srn} is still in AIMS${row.so ? ` (order ${row.so})` : ''}. Delete or reject the receipt and its order there first, then try again.`)
  }
  let unsure = ''
  if (ref) {
    const there = await ledgerTraceHas(inv, ref)
    // Sent from here (through AIMS): the document carries this invoice's id, so it must go first. Only linked to a
    // Ledger Trace document by a sync: nothing here keys it, so the link is simply let go — never a dead end.
    if (there.found && srn) throw bad(`${ref} is still in Ledger Trace. Delete it there first, then try again.`)
    if (there.found) unsure = ` ${ref} is still in Ledger Trace and is no longer linked here; “Check status” may link it again.`
    else if (there.error) unsure = ` Ledger Trace could not be checked (${there.error}): make sure ${ref} is right there.`
  }

  const at = new Date().toISOString(), was = [srn, ref].filter(Boolean).join(' · ')
  // only if it is still linked to the same documents (a status may have arrived meanwhile)
  const r = await models.invoices.updateOne({ _id: id, status: { $ne: 'Paid' }, ...(srn ? { 'aims.srn': srn } : {}), ...(direct ? { 'lt.ref': direct } : {}) }, {
    $set: { aims: { reopenedAt: at, by, was }, status: 'Submitted', updatedAt: at }, $unset: { lt: 1 },
    $push: { log: { at, by, text: `Reopened for correction (was ${was})` } },
  })
  if (!r.matchedCount) throw bad(`${inv.number} changed meanwhile. Open it again.`)
  return { number: inv.number, message: `${inv.number} is open for correction. Save the changes, then send it again.${unsure}` }
}
