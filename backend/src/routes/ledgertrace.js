/* Ledger Trace (payments) link — see services/ledgertrace.js:
 *   POST /api/ledgertrace/status       from Ledger Trace, X-API-Key: LEDGERTRACE_STATUS_KEY — where a rent invoice now stands
 *   POST /api/ledgertrace/send/:id     staff and admin — send (or send again) one rent invoice to Ledger Trace
 *   GET  /api/ledgertrace/config        staff and admin — { on, from }: whether it is connected and the first rent month sent */
import { Router } from 'express'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { env } from '../config/env.js'
import { sendToLedgerTrace, applyStatus, statusKeyOk, ledgerTraceOn, ledgerTraceFrom } from '../services/ledgertrace.js'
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

export default router
