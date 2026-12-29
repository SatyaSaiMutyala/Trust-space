/* Ledger Trace (payments) link — see services/ledgertrace.js:
 *   POST /api/ledgertrace/status       from Ledger Trace, X-API-Key: LEDGERTRACE_STATUS_KEY — where a rent invoice now stands
 *   POST /api/ledgertrace/send/:id     staff and admin — send (or send again) one rent invoice to Ledger Trace
 *   GET  /api/ledgertrace/config        staff and admin — { on, from }: whether it is connected and the first rent month sent
 *   GET  /api/ledgertrace/vendors       staff and admin — Ledger Trace's suppliers (VEN-0042 …) to map the owners to
 *   PUT  /api/ledgertrace/vendors       staff and admin (Owners: full) — { map: { ownerId: 'VEN-0042' | '' } } stores the
 *                                       vendor code on each owner; rent is then filed under that supplier in Ledger Trace.
 *                                       New owners get their own code (OWN-0001, services/ownerCode.js) when created.
 *   POST /api/ledgertrace/sync/:id      staff and admin — sync one invoice from Ledger Trace by the owner's vendor code and
 *                                       the month ({ ref } to pick one when several match)
 *   POST /api/ledgertrace/sync          staff and admin — { period, ownerIds?, type?: 'Rent' | 'Maintenance' }: sync every
 *                                       invoice of that type and month (default rent) */
import { Router } from 'express'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { env } from '../config/env.js'
import { sendToLedgerTrace, applyStatus, statusKeyOk, ledgerTraceOn, ledgerTraceFrom, ledgerTraceVendors, syncFromLedgerTrace, syncMonthFromLedgerTrace, SYNC_TYPES } from '../services/ledgertrace.js'
import { matchPreview, matchApply } from '../services/ltMatch.js'
import { models, toApi } from '../models/index.js'
import { notify } from '../services/notify.js'
import { ok } from '../utils/respond.js'
import { ApiError, badRequest } from '../utils/ApiError.js'

const router = Router()

router.post('/status', async (req, res) => {
  if (!env.ledgertrace.statusKey) throw new ApiError(503, 'Ledger Trace status updates are not configured here (set LEDGERTRACE_STATUS_KEY).', { code: 'not_configured' })
  if (!statusKeyOk(req.get('x-api-key'))) throw new ApiError(401, 'Invalid API key.', { code: 'unauthenticated' })
  try {
    const inv = await applyStatus(req.body || {})
    return ok(res, `${inv.number} is now ${inv.status}.`, { id: inv._id, number: inv.number, status: inv.status })
  } catch (e) {
    if (e.status) throw new ApiError(e.status, e.message)
    throw e
  }
})

/** Is Ledger Trace connected, and from which rent month are invoices sent? (for the web's "Send to Ledger Trace" button) */
router.get('/config', requireAuth, requireRole('admin', 'staff'), (req, res) => ok(res, ledgerTraceOn() ? `Rent from ${ledgerTraceFrom()} goes to Ledger Trace.` : 'Ledger Trace is not connected.', { on: ledgerTraceOn(), from: ledgerTraceFrom() }))

router.post('/send/:id', requireAuth, requireRole('admin', 'staff'), async (req, res) => {
  const r = await sendToLedgerTrace(req.params.id, req.user.name || req.user.email)
  if (!r.ok) throw badRequest(r.message)
  return ok(res, r.message, r)
})

const vendorsOrThrow = async () => {
  try { return await ledgerTraceVendors() } catch (e) { throw new ApiError(e.status || 502, e.message, { code: 'ledgertrace' }) }
}

router.get('/vendors', requireAuth, requireRole('admin', 'staff'), async (req, res) => {
  const vendors = await vendorsOrThrow()
  return ok(res, `${vendors.length} vendors in Ledger Trace.`, vendors)
})

router.put('/vendors', requireAuth, requireRole('admin', 'staff'), async (req, res) => {
  const map = req.body?.map
  if (!map || typeof map !== 'object' || Array.isArray(map) || !Object.keys(map).length) throw badRequest('Send { map: { ownerId: "VEN-0042" } } — at least one owner.')
  const want = Object.fromEntries(Object.entries(map).map(([id, c]) => [String(id), String(c ?? '').trim().toUpperCase()]))
  const bad = Object.values(want).find(c => c && !/^(VEN|OWN)-\d{1,9}$/.test(c))
  if (bad) throw badRequest(`“${bad}” is not a vendor code (VEN-0042 or OWN-0001).`)
  const owners = await models.owners.find({ _id: { $in: Object.keys(want) } }).lean()
  const missing = Object.keys(want).filter(id => !owners.some(o => o._id === id))
  if (missing.length) throw badRequest(`No owner found with id “${missing[0]}”.`)
  const now = id => (owners.find(o => o._id === id)?.vendorCode || '')
  const vendors = Object.entries(want).some(([id, c]) => c && c !== now(id)) ? await vendorsOrThrow() : []
  const byCode = new Map(vendors.map(v => [v.code, v]))
  const unknown = Object.entries(want).map(([id, c]) => c && c !== now(id) && !byCode.has(c) ? c : '').find(Boolean)
  if (unknown) throw badRequest(`Vendor ${unknown} is not in Ledger Trace (deleted, or merged into another). Refresh the list and choose again.`)
  // one Ledger Trace supplier per owner: two owners on one vendor would mix their rent and TDS in one account
  const after = new Map((await models.owners.find({ vendorCode: { $nin: [null, ''] } }, { name: 1, vendorCode: 1 }).lean()).map(o => [o._id, o]))
  for (const [id, c] of Object.entries(want)) { if (c) after.set(id, { ...(after.get(id) || owners.find(o => o._id === id)), vendorCode: c }); else after.delete(id) }
  const seen = new Map()
  for (const o of after.values()) {
    if (seen.has(o.vendorCode)) throw badRequest(`${o.vendorCode} is chosen for both ${seen.get(o.vendorCode).name} and ${o.name}. One vendor can be mapped to one owner only.`)
    seen.set(o.vendorCode, o)
  }
  const at = new Date().toISOString(), by = req.user.name || req.user.email || req.user.id
  let set = 0, cleared = 0
  for (const O of owners) {
    const c = want[O._id]
    if ((O.vendorCode || '') === c) continue
    const upd = c ? { $set: { vendorCode: c, vendorName: byCode.get(c)?.name || O.vendorName || '', vendorMapped: { at, by }, updatedAt: at } } : { $unset: { vendorCode: 1, vendorName: 1, vendorMapped: 1 }, $set: { updatedAt: at } }
    await models.owners.updateOne({ _id: O._id }, upd)
    notify.afterSave('owners', toApi(O), toApi(await models.owners.findById(O._id).lean()), req.user)
    if (c) set++; else cleared++
  }
  const msg = set || cleared ? [set ? `${set} owner${set === 1 ? '' : 's'} mapped to Ledger Trace vendors` : '', cleared ? `${cleared} mapping${cleared === 1 ? '' : 's'} removed` : ''].filter(Boolean).join(' · ') + '.' : 'Nothing changed.'
  return ok(res, msg, { set, cleared })
})

router.post('/sync/:id', requireAuth, requireRole('admin', 'staff'), async (req, res) => {
  const r = await syncFromLedgerTrace(req.params.id, req.user.name || req.user.email, { ref: req.body?.ref ? String(req.body.ref) : undefined })
  if (r.choose) return ok(res, r.message, r)
  if (!r.ok) throw badRequest(r.message)
  return ok(res, r.message, r)
})

router.post('/sync', requireAuth, requireRole('admin', 'staff'), async (req, res) => {
  const period = String(req.body?.period || '')
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw badRequest('The month must look like 2026-10.')
  if (!ledgerTraceOn()) throw badRequest('Ledger Trace is not connected (set LEDGERTRACE_URL and LEDGERTRACE_API_KEY).')
  const ownerIds = Array.isArray(req.body?.ownerIds) && req.body.ownerIds.length ? req.body.ownerIds.map(String) : undefined
  const type = req.body?.type === undefined ? 'Rent' : String(req.body.type)
  if (!SYNC_TYPES.includes(type)) throw badRequest('Choose Rent or Maintenance.')
  const r = await syncMonthFromLedgerTrace(period, req.user.name || req.user.email, { ownerIds, type })
  const msg = r.rows.length ? [`${r.synced} of ${r.rows.length} synced`, r.choose ? `${r.choose} to choose` : '', r.failed ? `${r.failed} not found` : '', r.noCode ? `${r.noCode} without a vendor code` : ''].filter(Boolean).join(' · ') + '.' : `No invoices of owners with a vendor code for that month${r.noCode ? ` (${r.noCode} without a vendor code)` : ''}.`
  return ok(res, msg, r)
})

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
/** Bulk match: find each unpaid rent / maintenance invoice's payment in Ledger Trace's Supplier Ledger (reads only). */
router.post('/match', requireAuth, requireRole('admin', 'staff'), async (req, res) => {
  const upto = String(req.body?.upto || ''), from = req.body?.from ? String(req.body.from) : ''
  if (!MONTH.test(upto)) throw badRequest('“Up to” must be a month like 2026-11.', { upto: 'Bad month' })
  if (from && (!MONTH.test(from) || from > upto)) throw badRequest('“From” must be a month on or before “Up to”.', { from: 'Bad month' })
  const types = (Array.isArray(req.body?.types) && req.body.types.length ? req.body.types.map(String) : SYNC_TYPES).filter(t => SYNC_TYPES.includes(t))
  if (!types.length) throw badRequest('Choose Rent, Maintenance or both.')
  const propertyId = req.body?.propertyId ? String(req.body.propertyId).slice(0, 80) : ''
  const r = await matchPreview({ from, upto, types, aims: req.body?.aims === true, propertyId })
  const c = r.counts
  return ok(res, c.invoices ? `${c.invoices} unpaid invoice${c.invoices === 1 ? '' : 's'}: ${c.sure} match, ${c.check} to check, ${c.none} not found in Ledger Trace.` : 'No unpaid invoices in those months.', r)
})

/** Bulk match: apply the ticked pairs [{ id, key }] — each invoice is marked paid from its Supplier Ledger entry. */
router.post('/match/apply', requireAuth, requireRole('admin', 'staff'), async (req, res) => {
  const pairs = (Array.isArray(req.body?.pairs) ? req.body.pairs : []).map(p => ({ id: String(p?.id || ''), key: String(p?.key || '').slice(0, 200) })).filter(p => p.id && p.key)
  if (!pairs.length) throw badRequest('Tick at least one invoice to mark paid.')
  if (pairs.length > 500) throw badRequest('At most 500 at a time.')
  const month = v => (MONTH.test(String(v || '')) ? String(v) : '')
  const r = await matchApply(pairs, req.user.name || req.user.email, { from: month(req.body?.from), upto: month(req.body?.upto) })
  return ok(res, `${r.done} invoice${r.done === 1 ? '' : 's'} marked paid from Ledger Trace${r.failed ? ` · ${r.failed} not done` : ''}.`, r)
})

export default router
