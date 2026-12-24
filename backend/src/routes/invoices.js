/* Rent and maintenance invoice generation (staff and admin):
 *   POST /api/invoices/generate        { periods?: ["2026-11", …], leaseIds?: [...], ownerIds?: [...], dates?: {…},
 *                                        types?: ["Rent", "Maintenance"] } — those invoices for those months (default:
 *                                      this month, both types) for those leases / owners (default: everyone); { period } still works
 *   GET  /api/invoices/generate        ?period=2026-11         — what the last run for that month did
 *   GET  /api/invoices/rent-list       ?from=2026-10&to=2026-12&timing=Advance|Arrears&types=Rent,Maintenance — the Excel list
 * Mounted before the generic /api/invoices/:id routes. */
import { Router } from 'express'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { generateRentInvoices, generateRentFor, lastRun, GEN_TYPES } from '../services/invoiceGenerator.js'
import { ok } from '../utils/respond.js'
import { badRequest } from '../utils/ApiError.js'
import { count } from '../utils/text.js'
import { rentListWorkbook, monthsBetween, TIMINGS, LIST_TYPES } from '../services/rentList.js'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const perLabel = p => `${MONTHS[+p.slice(5, 7) - 1]} ${p.slice(0, 4)}`
const todayIST = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)
const router = Router()
/** "3 rent and 2 maintenance invoices" — by type, in the order generated. */
const what = created => {
  const n = t => created.filter(c => (c.type || 'Rent') === t).length
  const parts = GEN_TYPES.map(t => [t.toLowerCase(), n(t)]).filter(([, k]) => k)
  if (parts.length === 1) return count(parts[0][1], `${parts[0][0]} invoice`, `${parts[0][0]} invoices`)
  return `${parts.map(([t, k]) => `${k} ${t}`).join(' and ')} invoices`
}
const staffOnly = [requireAuth, requireRole('admin', 'staff')] // only these two paths — everything else under /invoices falls through to the generic routes

router.get('/rent-list', ...staffOnly, async (req, res) => {
  const now = todayIST().slice(0, 7)
  const from = String(req.query.from || now), to = String(req.query.to || from)
  if (![from, to].every(p => /^\d{4}-(0[1-9]|1[0-2])$/.test(p))) throw badRequest('The months must look like 2026-11.', { from: 'Use YYYY-MM', to: 'Use YYYY-MM' })
  if (to < from) throw badRequest('“To” must be the same month as “From” or later.')
  const periods = monthsBetween(from, to)
  if (periods.length > 36) throw badRequest('Choose at most 36 months at a time.')
  const timing = req.query.timing ? String(req.query.timing) : undefined
  if (timing && !TIMINGS.includes(timing)) throw badRequest('Rent paid must be Advance or Arrears (or leave it out for both).')
  const types = req.query.types ? String(req.query.types).split(',').filter(t => LIST_TYPES.includes(t)) : LIST_TYPES
  if (!types.length) throw badRequest('Choose Rent, Maintenance or both.')
  const { buf } = await rentListWorkbook({ periods, timing, types })
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition', `attachment; filename="truspace-rent-list-${from}${to !== from ? '-to-' + to : ''}${timing ? '-' + timing.toLowerCase() : ''}.xlsx"`)
  res.send(buf)
})

router.post('/generate', ...staffOnly, async (req, res) => {
  const b = req.body || {}
  // months: { periods: [...] } for one or several, or the older { period }; none = the current month
  const periods = Array.isArray(b.periods) ? b.periods.map(String) : b.period !== undefined ? [String(b.period)] : []
  const bad = periods.find(p => !/^\d{4}-(0[1-9]|1[0-2])$/.test(p))
  if (bad !== undefined) throw badRequest('The month must look like 2026-11.', { period: 'Use YYYY-MM' })
  if (periods.length > 36) throw badRequest('Choose at most 36 months at a time.')
  const now = todayIST().slice(0, 7)
  // leases: { leaseIds: [...] } for chosen ones; missing = every running lease
  let leaseIds
  if (b.leaseIds !== undefined) {
    if (!Array.isArray(b.leaseIds) || !b.leaseIds.length) throw badRequest('Choose at least one lease, or leave the list out for every lease.')
    leaseIds = [...new Set(b.leaseIds.map(String))].slice(0, 1000)
  }
  // owners: { ownerIds: [...] } for chosen ones; missing = every owner
  let ownerIds
  if (b.ownerIds !== undefined) {
    if (!Array.isArray(b.ownerIds) || !b.ownerIds.length) throw badRequest('Choose at least one owner, or leave the list out for every owner.')
    ownerIds = [...new Set(b.ownerIds.map(String))].slice(0, 1000)
  }
  // invoice dates: { dates: { '2026-12': '2026-12-05' } } — any real date, earlier ones too; missing = the lease's release day (1st, or the last day of the month for arrears)
  const dates = {}
  if (b.dates !== undefined) {
    if (!b.dates || typeof b.dates !== 'object' || Array.isArray(b.dates)) throw badRequest('Send the invoice dates as { "2026-12": "2026-12-05" }.')
    for (const [p, d] of Object.entries(b.dates)) {
      if (!periods.includes(p)) continue
      const v = String(d || '')
      if (!v) continue
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v + 'T00:00:00Z')) || new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) !== v) throw badRequest(`“${v}” is not a date (YYYY-MM-DD).`, { dates: 'Use YYYY-MM-DD' })
      dates[p] = v
    }
  }
  // types: { types: ['Rent', 'Maintenance'] }; missing = both
  let types
  if (b.types !== undefined) {
    if (!Array.isArray(b.types) || !b.types.length || b.types.some(t => !GEN_TYPES.includes(t))) throw badRequest('Choose Rent, Maintenance or both.', { types: 'Rent and/or Maintenance' })
    types = [...new Set(b.types)]
  }
  if (periods.length <= 1 && !leaseIds && !ownerIds && !Object.keys(dates).length) { // one month for everyone: the original behaviour and wording
    const r = await generateRentInvoices({ period: periods[0], by: req.user.name || req.user.email, types })
    const msg = r.created.length ? `${what(r.created)} generated for ${perLabel(r.period)}${r.skipped.length ? ` · ${r.skipped.length} skipped` : ''}.` : `Nothing to generate for ${perLabel(r.period)} — ${r.skipped.length ? 'every lease is already invoiced or not due' : 'no active leases'}.`
    return ok(res, msg, r)
  }
  const r = await generateRentFor({ periods: periods.length ? periods : [now], leaseIds, ownerIds, dates, types, by: req.user.name || req.user.email })
  const months = r.periods.map(perLabel).join(', ')
  const msg = r.created.length ? `${what(r.created)} generated for ${months}${r.skipped.length ? ` · ${r.skipped.length} skipped` : ''}.` : `Nothing to generate for ${months} — ${r.skipped.length ? 'everything chosen is already invoiced or not due' : 'no active leases'}.`
  return ok(res, msg, r)
})

router.get('/generate', ...staffOnly, async (req, res) => {
  const run = await lastRun(req.query.period)
  return ok(res, run ? `Rent invoices for ${perLabel(run.period)} were generated on ${run.ranAt.slice(0, 10)}.` : 'Not generated yet for this month.', run)
})

export default router
