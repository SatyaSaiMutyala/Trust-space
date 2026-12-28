/* Invoice actions and form submissions (prototype ACT.invStep / invReject / dlInvoice / exportCsv, SUBMIT.invoice / reject / pay). */
import { S, prop, owner, save, actor, isOwner, role, inScope, openDrawer, toast, refreshRecord } from '../../store/store'
import { callApi } from '../../app/store'
import { settleWithDeposit } from '../../store/actions'
import { nowISO, by, inr, num, perLabel, addDays, TODAY } from '../../domain/utils'
import { leaseOf, calc, schedRow, statementCsv, adjFor } from '../../domain/lease'
import { invoiceHTML } from '../../domain/documents'
import { uploadFiles, offerDownload } from '../../services/files'

/** Move an invoice to Verified / Approved, logging who did it (franchise premises use neutral wording). */
export async function invStep(id, s) {
  const i = S.invoices.find(x => x.id === id); i.status = s
  i.log = (i.log || []).concat({ at: nowISO(), by: actor(), text: prop(i.propertyId)?.managedBy === 'franchise' ? (s === 'Verified' ? 'Verified' : 'Approved for payment') : s === 'Verified' ? 'Verified by Accounts Payable' : 'Approved for payment by CMD' })
  await save('invoices', i)
}

export function dlInvoice(id) { const i = S.invoices.find(x => x.id === id); offerDownload(`${i.number.replace(/[^\w-]+/g, '_')}.html`, invoiceHTML(i)) }

export function exportCsv() { const inv = S.invoices.filter(inScope).sort(by('date')); offerDownload(`TruSpace-statement-${TODAY}.csv`, statementCsv(inv, owner)) }

export async function rejectInvoice(id, fd) {
  const i = S.invoices.find(x => x.id === id); i.status = 'Rejected'; i.reason = fd.get('reason')
  i.log = (i.log || []).concat({ at: nowISO(), by: actor(), text: 'Rejected: ' + i.reason }); await save('invoices', i)
}

export async function payInvoice(id, fd, carried = []) {
  const i = S.invoices.find(x => x.id === id)
  Object.assign(i, { status: 'Paid', paidDate: fd.get('paidDate'), utr: fd.get('utr'), paidAmount: num(fd.get('paidAmount')), tdsDeducted: num(fd.get('tdsDeducted')) })
  i.log = (i.log || []).concat({ at: nowISO(), by: actor(), text: `Paid ${inr(i.paidAmount)} · UTR ${i.utr}${i.tdsDeducted ? ' · TDS ' + inr(i.tdsDeducted) : ''}` })
  await save('invoices', i)
  for (const b of carried) await refreshRecord('invoices', b) // repair bills paid with this rent (marked by the API)
}

/**
 * SUBMIT.invoice. gst = GST checkbox state (checked && !disabled) or undefined when the box is absent.
 * dup = object whose .ok flag is set after the first duplicate warning (the prototype's f.dataset.dupOk).
 */
/** Create an invoice, or with `id` rewrite an existing one (status, workflow log and payment details are kept; new files are added). */
export async function submitInvoice(fd, { gst, dup, id }) {
  const old = id ? S.invoices.find(i => i.id === id) : null
  const pid = fd.get('propertyId'); const L = leaseOf(pid); const type = fd.get('type'); const period = fd.get('period')
  const oid = isOwner() ? role().ownerId : (fd.get('ownerId') || L.ownerId)
  const d0 = S.invoices.find(i => i.id !== id && i.leaseId === L.id && i.type === type && i.period === period && i.status !== 'Rejected' && (i.ownerId || L.ownerId) === oid)
  if (d0 && ['Rent', 'Maintenance'].includes(type) && !(old && old.type === type && old.period === period && (old.ownerId || L.ownerId) === oid && old.leaseId === L.id)) { toast(`${type} for ${perLabel(period)} is already invoiced (${d0.number}). It can’t be raised twice.`, 'warning'); return }
  if (d0 && type !== 'Other' && !dup.ok) { dup.ok = true; toast(`${type} for ${perLabel(period)} already exists (${d0.number}). Submit again to add another.`, 'warning'); return }
  const c = calc(L, type, fd.get('base'), period, gst, oid)
  const files = await uploadFiles(fd.getAll('files').filter(x => x.size))
  if (fd.get('mode') === 'upload' && !files.length && !(old?.files || []).length) { toast('Attach the invoice copy to upload it.', 'warning'); return }
  const reading = type === 'Electricity' ? { open: num(fd.get('ropen')), close: num(fd.get('rclose')), rate: num(fd.get('rrate')), fixed: num(fd.get('rfixed')) } : undefined
  const date = fd.get('date')
  const inv = {
    number: fd.get('number'), propertyId: pid, leaseId: L.id, ownerId: oid, type, period, date,
    dueDate: (() => { const dd = schedRow(L, period)?.due || period + '-' + String(L.dueDay || 5).padStart(2, '0'); return dd < date ? addDays(date, 7) : dd })(),
    base: c.base, gst: c.gst, rcm: c.rcm, tds: c.tds, total: c.total, net: c.net, source: fd.get('mode') === 'upload' ? 'Uploaded' : 'Generated', files, status: 'Submitted',
    desc: fd.get('desc') + (reading ? ` · ${reading.open}–${reading.close} kWh @ ₹${reading.rate}` : ''), reading,
    log: [{ at: nowISO(), by: actor(), text: isOwner() ? 'Invoice submitted by owner' : 'Recorded by TrustLab on owner’s behalf' }],
  }
  if (old) {
    Object.assign(inv, { files: (old.files || []).concat(files), status: old.status, log: (old.log || []).concat({ at: nowISO(), by: actor(), text: `Invoice edited${old.number !== inv.number ? ` (was ${old.number})` : ''}` }) })
    const saved = await save('invoices', Object.assign({}, old, inv))
    openDrawer({ kind: 'invoiceView', id: saved.id }); return
  }
  const saved = await save('invoices', inv)
  if (type === 'Rent' && adjFor(L, period, oid)) await settleWithDeposit(L)
  openDrawer({ kind: 'invoiceView', id: saved.id })
}

/** Send (or send again) one rent or maintenance invoice to AIMS, where it becomes a service receipt. */
export async function sendToAims(id) {
  try { const r = await callApi('aimsSend', id); toast(r.message, 'success') } catch (e) { toast(e.message, 'error') }
  await refreshRecord('invoices', id)
}

/** Admin: unlock an invoice whose document was deleted in AIMS / Ledger Trace, to correct it and send it again. True when open. */
export async function reopenInvoice(id) {
  let done = false
  try { const r = await callApi('aimsReopen', id); toast(r.message, 'success'); done = true } catch (e) { toast(e.message, 'error') }
  await refreshRecord('invoices', id)
  return done
}

/** Ask AIMS where one invoice is now (Ledger Trace → AIMS → here). */
export async function checkAims(id) {
  try { const r = await callApi('aimsRefresh', id); toast(r.message, r.data?.changed ? 'success' : 'info') } catch (e) { toast(e.message, 'error') }
  await refreshRecord('invoices', id)
}

/** An invoice linked to a Ledger Trace document before AIMS was connected: take that document's latest status. */
export async function checkLedgerTrace(id, ref) {
  try { const r = await callApi('ledgertraceSync', { id, ref }); toast(r.message, 'success') } catch (e) { toast(e.message, 'error') }
  await refreshRecord('invoices', id)
}
