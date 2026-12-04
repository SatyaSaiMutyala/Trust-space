/* Ledger Trace (payments) link — see services/ledgertrace.js:
 *   POST /api/ledgertrace/status       from Ledger Trace, X-API-Key: LEDGERTRACE_STATUS_KEY — where a rent invoice now stands
 *   POST /api/ledgertrace/send/:id     staff and admin — send (or send again) one rent invoice to Ledger Trace
 *   GET  /api/ledgertrace/config        staff and admin — { on, from }: whether it is connected and the first rent month sent
 *   GET  /api/ledgertrace/vendors       staff and admin — Ledger Trace's suppliers (VEN-0042 …) to map the owners to
 *   PUT  /api/ledgertrace/vendors       staff and admin (Owners: full) — { map: { ownerId: 'VEN-0042' | '' } } stores the
 *                                       vendor code on each owner; rent is then filed under that supplier in Ledger Trace.
 *                                       New owners get their own code (OWN-0001, services/ownerCode.js) when created. */
import { Router } from 'express'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { env } from '../config/env.js'
import { sendToLedgerTrace, applyStatus, statusKeyOk, ledgerTraceOn, ledgerTraceFrom, ledgerTraceVendors } from '../services/ledgertrace.js'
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

export default router
