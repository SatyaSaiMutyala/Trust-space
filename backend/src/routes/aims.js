/* AIMS link (rent & maintenance booked there as service receipts) — see services/aims.js. Staff and admin only:
 *   GET  /api/aims/config        { on, from }: whether it is connected and the first month sent
 *   POST /api/aims/send/:id      send (or send again) one invoice
 *   POST /api/aims/reopen/:id    admin only — unlock an invoice whose document was deleted there, to correct and resend it
 *   POST /api/aims/refresh       { id? } ask AIMS where the unpaid invoices (or one) are now
 *   GET  /api/aims/links         every lease, owner and type that is invoiced, with its AIMS service — and AIMS's lists
 *   PUT  /api/aims/links         { rows: [{ leaseId, ownerId, type, service }] }
 *   POST /api/aims/service       define a missing service in AIMS and choose it */
import { Router } from 'express'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { aimsOn, aimsFrom, sendToAims, refreshFromAims, linkRows, aimsMasters, saveLinks, createService } from '../services/aims.js'
import { reopenInvoice } from '../services/reopen.js'
import { ok } from '../utils/respond.js'
import { ApiError, badRequest } from '../utils/ApiError.js'

const router = Router()
router.use(requireAuth, requireRole('admin', 'staff'))
const who = req => req.user.name || req.user.email
const run = async fn => { try { return await fn() } catch (e) { if (e.status && !(e instanceof ApiError)) throw new ApiError(e.status, e.message, { code: 'aims' }); throw e } }

router.get('/config', (req, res) => ok(res, aimsOn() ? `Rent and maintenance from ${aimsFrom()} go to AIMS.` : 'AIMS is not connected.', { on: aimsOn(), from: aimsFrom() }))

router.post('/send/:id', async (req, res) => {
  const r = await sendToAims(req.params.id, who(req))
  if (!r.ok) throw badRequest(r.message)
  return ok(res, r.message, r)
})

router.post('/reopen/:id', requireRole('admin'), async (req, res) => {
  const r = await run(() => reopenInvoice(req.params.id, who(req)))
  return ok(res, r.message, r)
})

router.post('/refresh', async (req, res) => {
  const r = await run(() => refreshFromAims(req.body?.id ? { ids: [String(req.body.id)] } : {}))
  return ok(res, `${r.changed ? `${r.changed} invoice${r.changed === 1 ? '' : 's'} updated` : 'Already up to date'}${r.ltError ? ' · Ledger Trace did not answer AIMS, so some may be behind' : ''}.`, r)
})

router.get('/links', async (req, res) => {
  const [rows, m] = await run(() => Promise.all([linkRows(), aimsMasters()]))
  return ok(res, `${rows.filter(r => r.service).length} of ${rows.length} mapped.`, { rows, services: m.services, vendors: m.vendors, heads: m.heads, depts: m.depts, branches: m.branches })
})

router.put('/links', async (req, res) => {
  const rows = req.body?.rows
  if (!Array.isArray(rows) || !rows.length) throw badRequest('Send { rows: [{ leaseId, ownerId, type, service }] }.')
  const n = await run(() => saveLinks(rows))
  return ok(res, n ? `${n} AIMS service${n === 1 ? '' : 's'} saved.` : 'Nothing changed.', { changed: n })
})

router.post('/service', async (req, res) => {
  const s = await run(() => createService(req.body || {}, who(req)))
  return ok(res, `${s.no} created in AIMS for ${s.provider}.`, s)
})

export default router
