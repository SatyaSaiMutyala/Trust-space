/*
 * Register invoice (service order), the module Trust OPM has under Payment activity.
 *
 * AIMS holds everything: the providers, their purchase orders and balances, the invoices, their attachments (AWS S3,
 * in this application's own folder) and the live status. Nothing is stored here. This route adds the key, the
 * application's name and the signed-in user's name to each call; none of the three is taken from the browser.
 *
 *   GET  /api/register-invoice/masters            providers, services, branches and options for the form
 *   GET  /api/register-invoice/pos?provider=      that provider's purchase orders with a balance left
 *   GET  /api/register-invoice/list?offset&limit&q  what this application raised, with its status now
 *   GET  /api/register-invoice/file?key=          one attachment
 *   POST /api/register-invoice/submit             multipart: id, data (JSON), files[]
 *   POST /api/register-invoice/delete             {no}: administrators only; AIMS refuses once LedgerTrace has it
 */
import express, { Router } from 'express'
import { env } from '../config/env.js'
import { requireAuth, requireRole } from '../middleware/auth.js'

const router = Router()
router.use(requireAuth, requireRole('admin', 'staff')) // per-person access: module “register” (auth/modules.js)

const SOURCE = 'trustspace' // how AIMS knows this application; it decides the S3 folder, so do not change it
const MAX_BODY = '55mb' // five files of 10 MB, which is what AIMS accepts

const conf = () => env.registerInvoice
const maySubmit = (req, res, next) => next() // requireAuth has already refused view-only accounts
const mayDelete = (req, res, next) => (req.user.role === 'admin' ? next() : fail(res, 403, 'Only an administrator can delete an invoice'))

const fail = (res, status, error, more) => res.status(status).json({ ok: false, error, ...more })

/** One call to AIMS. Answers the request itself and returns null when there is no answer to pass on. */
async function ask(res, what, { params, body, seconds = 30 } = {}) {
  const { url, key } = conf()
  if (!url || !key) { fail(res, 503, 'This module is not connected to AIMS yet. IT needs to set AIMS_INVOICE_KEY on this server'); return null }
  let r
  try {
    r = await fetch(`${url.replace(/\/+$/, '')}/api/export/invoices/${what}/${params ? '?' + new URLSearchParams(params) : ''}`, {
      method: body ? 'POST' : 'GET', headers: { Accept: 'application/json', 'X-Api-Key': key }, body, signal: AbortSignal.timeout(seconds * 1000),
    })
  } catch (e) {
    console.warn('[register-invoice] AIMS did not answer:', e.message)
    // an invoice may have been saved before the line dropped; its id makes a second try safe
    if (body) fail(res, 504, 'AIMS did not answer in time', { unsure: true })
    else fail(res, 504, 'AIMS could not be reached. Try again shortly')
    return null
  }
  if (r.status === 401 || r.status === 403) {
    console.error('[register-invoice] AIMS refused the key of this server (AIMS_INVOICE_KEY)')
    fail(res, 502, 'AIMS did not accept this application. Ask IT to check its AIMS key'); return null
  }
  return r
}

/** Pass on AIMS's own answer and wording. */
async function pass(res, r) {
  if (!r) return
  let j = null
  try { j = await r.json() } catch { /* not JSON */ }
  if (!j || typeof j !== 'object') return fail(res, 502, `AIMS could not complete this (HTTP ${r.status})`)
  return res.status(r.status).json(j)
}

const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next)

router.get('/masters', wrap(async (req, res) => pass(res, await ask(res, 'masters'))))
router.get('/pos', wrap(async (req, res) => pass(res, await ask(res, 'pos', { params: { provider: String(req.query.provider || '') } }))))
router.get('/list', wrap(async (req, res) => pass(res, await ask(res, 'list', { params: {
  source: SOURCE, offset: Math.max(0, parseInt(req.query.offset, 10) || 0), limit: Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 100)), q: String(req.query.q || '').slice(0, 100),
} }))))

router.get('/file', wrap(async (req, res) => {
  const r = await ask(res, 'file', { params: { source: SOURCE, key: String(req.query.key || '') }, seconds: 60 })
  if (!r) return
  if (!r.ok) return pass(res, r)
  res.set({
    'Content-Type': r.headers.get('content-type') || 'application/octet-stream', 'Content-Disposition': 'inline',
    'Cache-Control': 'private, max-age=600', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'sandbox',
  })
  res.send(Buffer.from(await r.arrayBuffer()))
}))

router.post('/submit', maySubmit, express.raw({ type: 'multipart/form-data', limit: MAX_BODY }), wrap(async (req, res) => {
  let form
  try { form = await new Response(req.body, { headers: { 'Content-Type': req.headers['content-type'] } }).formData() }
  catch { return fail(res, 400, 'The invoice could not be read. Try again') }
  const files = form.getAll('files[]').filter(f => typeof f !== 'string')
  if (!files.length) return fail(res, 422, 'Attach the invoice')
  const empty = files.find(f => !f.size)
  if (empty) return fail(res, 422, `${empty.name} is empty. Attach the file again`)
  const body = new FormData()
  body.append('source', SOURCE)
  body.append('by', String(req.user.name || req.user.email || ''))
  body.append('id', String(form.get('id') || ''))
  body.append('data', String(form.get('data') || '{}'))
  for (const f of files) body.append('files', f, f.name)
  return pass(res, await ask(res, 'submit', { body, seconds: 120 }))
}))

router.post('/delete', mayDelete, wrap(async (req, res) => {
  const body = new FormData()
  body.append('source', SOURCE)
  body.append('no', String(req.body?.no || ''))
  body.append('by', String(req.user.name || req.user.email || ''))
  return pass(res, await ask(res, 'delete', { body, seconds: 60 }))
}))

// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => (err.status === 413 || err.type === 'entity.too.large'
  ? fail(res, 413, 'The files are too large together. Attach at most 5 files of 10 MB each') : next(err)))

export default router
