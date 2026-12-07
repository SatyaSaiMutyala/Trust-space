/* Trust Legal (contracts) link — see services/trustlegal.js:
 *   GET /api/legal/properties                       from Trust Legal, X-API-Key: TRUSTLEGAL_API_KEY — every property
 *                                                   with its site code, for the "Property" field on a contract
 *   GET /api/legal/properties/:id                   from Trust Legal (same key) — one property with its current lease's
 *                                                   terms and owners, to fill the Create Contract form
 *   GET /api/legal/contracts?propertyId=            staff and admin — the contracts filed under that property
 *   GET /api/legal/contracts/:id                    staff and admin — one contract with all its details
 *   GET /api/legal/contracts/:id/document           staff and admin (or ?t= media token) — the contract PDF
 *   GET /api/legal/contracts/:id/files/:fileId      staff and admin (or ?t= media token) — an attachment or scan */
import { Router } from 'express'
import { requireAuth, requireMediaOrAuth, requireRole } from '../middleware/auth.js'
import { env } from '../config/env.js'
import { trustLegalKeyOk, propertiesForLegal, propertyDetailsForLegal, legalContracts, legalContract, pipeLegalFile, trustLegalOn } from '../services/trustlegal.js'
import { ok } from '../utils/respond.js'
import { ApiError, badRequest } from '../utils/ApiError.js'

const router = Router()
const staff = requireRole('admin', 'staff')
const wrap = async fn => { try { return await fn() } catch (e) { throw e instanceof ApiError ? e : new ApiError(e.status || 502, e.message, { code: 'trustlegal' }) } }

router.get('/properties', async (req, res) => {
  if (!env.trustlegal.apiKey) throw new ApiError(503, 'Trust Legal is not configured here (set TRUSTLEGAL_API_KEY).', { code: 'not_configured' })
  if (!trustLegalKeyOk(req.get('x-api-key'))) throw new ApiError(401, 'Invalid API key.', { code: 'unauthenticated' })
  const list = await propertiesForLegal()
  return ok(res, `${list.length} properties.`, list)
})

router.get('/properties/:id', async (req, res) => {
  if (!env.trustlegal.apiKey) throw new ApiError(503, 'Trust Legal is not configured here (set TRUSTLEGAL_API_KEY).', { code: 'not_configured' })
  if (!trustLegalKeyOk(req.get('x-api-key'))) throw new ApiError(401, 'Invalid API key.', { code: 'unauthenticated' })
  const d = await propertyDetailsForLegal(req.params.id)
  if (!d) throw new ApiError(404, 'No such property.', { code: 'not_found' })
  return ok(res, d.property.name, d)
})

router.get('/contracts', requireAuth, staff, async (req, res) => {
  const pid = String(req.query.propertyId || '').trim()
  if (!pid) throw badRequest('Choose a property.')
  if (!trustLegalOn()) return ok(res, 'Trust Legal is not connected.', { on: false, contracts: [] })
  const list = await wrap(() => legalContracts(pid))
  return ok(res, `${list.length} contract${list.length === 1 ? '' : 's'} in Trust Legal.`, { on: true, contracts: list })
})

router.get('/contracts/:id', requireAuth, staff, async (req, res) => {
  const c = await wrap(() => legalContract(req.params.id))
  return ok(res, c.title || 'Contract', c)
})

router.get('/contracts/:id/document', requireMediaOrAuth, staff, async (req, res) => {
  await wrap(() => pipeLegalFile(req.params.id, 'document', res, req.query.download === '1'))
})

router.get('/contracts/:id/files/:fileId', requireMediaOrAuth, staff, async (req, res) => {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(req.params.fileId)) throw badRequest('Unknown file.')
  await wrap(() => pipeLegalFile(req.params.id, `files/${req.params.fileId}`, res, req.query.download === '1'))
})

export default router
