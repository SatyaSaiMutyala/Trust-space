/*
 * Lease termination (the property's Termination tab). Kept on the lease as `termination`, changed only here:
 *   PUT    /api/leases/:id/termination            save the case: reason, dates, lapse, amounts, cheques, checklists, documents
 *   POST   /api/leases/:id/termination/approve    { step } — the next approval in order (the CMD's only by an administrator)
 *   POST   /api/leases/:id/termination/close      every check done → closed: rent stops, the lease is locked
 *   DELETE /api/leases/:id/termination            withdraw an open case (kept in terminationHistory)
 * The figures come from shared/calc/termination.js, so the web and the server always agree. Changing the reason,
 * dates or amounts after approvals were given clears them: the approvers approved other figures.
 */
import { models, toApi } from '../models/index.js'
import { ok } from '../utils/respond.js'
import { ApiError, badRequest, notFound } from '../utils/ApiError.js'
import { scopeFilter, matches } from '../auth/scope.js'
import { notify } from '../services/notify.js'
import { terminationCalc, terminationGate, isLapse, TERM_APPROVALS, TERM_AMOUNTS, TERM_HANDOVER, TERM_NAMES, inr } from '../../../shared/calc/index.js'

const DATE = /^\d{4}-\d{2}-\d{2}$/
const STR = (v, n = 500) => String(v ?? '').trim().slice(0, n)
const D = v => { const s = STR(v, 10); if (s && !DATE.test(s)) throw badRequest(`“${s}” is not a date (YYYY-MM-DD).`); return s }
const NUM = v => { const n = +v; return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0 }
const ONE = (v, list, label) => { if (v === undefined || v === '') return undefined; if (!list.includes(v)) throw badRequest(`${label} must be one of: ${list.join(', ')}.`); return v }
// the inputs approvers sign off on: changing any of them after an approval clears the approvals
const DECIDING = ['ground', 'by', 'eff', 'hand', 'noticeDate', 'chargeLock', 'chargeNotice', 'settle', 'refundDays', 'amt', 'lapse']

async function loadLease(req) {
  if (!['admin', 'staff'].includes(req.user.role)) throw new ApiError(403, 'Only the facilities team can change a termination.', { code: 'forbidden' })
  const L = await models.leases.findById(req.params.id).lean()
  if (!L || !matches(L, await scopeFilter('leases', req.user))) throw notFound(`No lease found with id “${req.params.id}”.`)
  return L
}
const who = u => u.name || u.email || u.id
const entry = (u, text) => ({ at: new Date().toISOString(), by: who(u), text })

/** Clean the case from the request: known fields only, right types. */
function clean(b) {
  const T = {}
  if (b.ground !== undefined) T.ground = ONE(b.ground, ['mutual', 'owner', 'tdpl'], 'Ground')
  if (b.by !== undefined) T.by = ONE(b.by, ['TDPL', 'Owners', 'Jointly'], 'Raised by')
  for (const k of ['raised', 'noticeDate', 'eff', 'hand', 'sign']) if (b[k] !== undefined) T[k] = D(b[k])
  if (b.mode !== undefined) T.mode = STR(b.mode, 80)
  if (b.reason !== undefined) T.reason = STR(b.reason, 2000)
  for (const k of ['chargeLock', 'chargeNotice']) if (b[k] !== undefined) T[k] = !!b[k]
  if (b.settle !== undefined) T.settle = ONE(b.settle, ['cheque', 'adjust'], 'Deposit settlement')
  if (b.refundDays !== undefined) T.refundDays = Math.min(365, Math.round(NUM(b.refundDays)))
  if (b.lapse !== undefined) {
    const l = b.lapse || {}
    T.lapse = { what: STR(l.what, 200), clause: STR(l.clause, 40), noticed: D(l.noticed), defNotice: D(l.defNotice), cure: Math.min(365, Math.round(NUM(l.cure))), status: ONE(l.status, ['await', 'not', 'fixed'], 'Lapse outcome') || 'await', note: STR(l.note, 2000) }
  }
  if (b.amt !== undefined) T.amt = Object.fromEntries(TERM_AMOUNTS.map(k => [k, NUM((b.amt || {})[k])]))
  if (b.owners !== undefined) T.owners = Object.fromEntries(Object.entries(b.owners || {}).map(([id, o]) => [STR(id, 60), { chq: STR(o?.chq, 40), chqDate: D(o?.chqDate), ndc: !!o?.ndc }]))
  if (b.checklist !== undefined) T.checklist = TERM_HANDOVER.map((_, i) => !!(b.checklist || [])[i])
  if (b.gate !== undefined) T.gate = { agree: !!(b.gate || {}).agree, refund: !!(b.gate || {}).refund }
  if (b.docs !== undefined) T.docs = Object.fromEntries(Object.entries(b.docs || {}).filter(([, f]) => f && f.id).map(([k, f]) => [STR(k, 200), { id: STR(f.id, 60), name: STR(f.name, 200), type: STR(f.type, 80), url: STR(f.url, 300) }]))
  return T
}

/** The figures kept with the case, so lists and the phone can show them without the maths. */
const summary = (L, T) => { const r = terminationCalc(L, T); return { type: r.type, phase: r.phase, cut: r.cut, net: Math.round(r.net), pay: Math.round(r.pay), recv: Math.round(r.recv), refundDue: r.refundDue } }

async function store(req, L, T, text) {
  const next = { ...T, summary: summary(L, T), updatedAt: new Date().toISOString(), log: [...(T.log || []), entry(req.user, text)] }
  await models.leases.updateOne({ _id: L._id }, { $set: { termination: next, updatedAt: next.updatedAt } })
  const fresh = await models.leases.findById(L._id).lean()
  notify.afterSave('leases', toApi(L), toApi(fresh), req.user) // live refresh for the web and the phones
  return fresh
}

export async function saveTermination(req, res) {
  const L = await loadLease(req)
  const prev = L.termination || {}
  if (prev.closed) throw new ApiError(409, 'This termination is closed and locked.', { code: 'locked' })
  const changes = clean(req.body || {})
  let T = { ...prev, ...changes, status: 'Open', raised: changes.raised || prev.raised || new Date().toISOString().slice(0, 10), raisedBy: prev.raisedBy || who(req.user) }
  const touched = DECIDING.filter(k => changes[k] !== undefined && JSON.stringify(changes[k]) !== JSON.stringify(prev[k]))
  const hadApprovals = Object.keys(prev.approvals || {}).length > 0
  let text = prev.status ? 'Termination updated' : `Termination raised · ${TERM_NAMES[terminationCalc(L, T).type]}`
  if (hadApprovals && touched.length) { T.approvals = {}; text += ' · approvals cleared because the figures or dates changed' }
  if (isLapse(terminationCalc(L, T).type) && (T.lapse || {}).status === 'fixed') text += ' · lapse rectified, termination withdrawn'
  const fresh = await store(req, L, T, text)
  return ok(res, `Termination for ${L.ref} saved.${hadApprovals && touched.length ? ' Approvals were cleared because the figures or dates changed.' : ''}`, toApi(fresh))
}

export async function approveTermination(req, res) {
  const L = await loadLease(req)
  const T = L.termination || {}
  if (!T.status) throw badRequest('Raise the termination first.')
  if (T.closed) throw new ApiError(409, 'This termination is closed and locked.', { code: 'locked' })
  const step = String(req.body?.step || '')
  const i = TERM_APPROVALS.findIndex(([k]) => k === step)
  if (i < 0) throw badRequest(`Unknown approval step “${step}”.`)
  const appr = T.approvals || {}
  if (appr[step]) throw badRequest(`${TERM_APPROVALS[i][1]} has already approved.`)
  if (i > 0 && !appr[TERM_APPROVALS[i - 1][0]]) throw badRequest(`Waiting for ${TERM_APPROVALS[i - 1][1]} first.`)
  const r = terminationCalc(L, T)
  if (!T.eff || !T.noticeDate) throw badRequest('Record the effective termination date and the notice date before approval.')
  if (isLapse(r.type) && (T.lapse || {}).status !== 'not') throw badRequest('A lapse case goes for approval only once the cure period is over and the lapse was not rectified.')
  if (step === 'cmd' && req.user.role !== 'admin') throw new ApiError(403, 'Only an administrator can give the CMD approval.', { code: 'forbidden' })
  const next = { ...T, approvals: { ...appr, [step]: { by: who(req.user), at: new Date().toISOString() } } }
  const fresh = await store(req, L, next, `Approved: ${TERM_APPROVALS[i][1]}`)
  return ok(res, `${TERM_APPROVALS[i][1]} approved.`, toApi(fresh))
}

export async function closeTermination(req, res) {
  const L = await loadLease(req)
  const T = L.termination || {}
  if (!T.status) throw badRequest('There is no termination to close.')
  if (T.closed) throw new ApiError(409, 'This termination is already closed.', { code: 'locked' })
  const r = terminationCalc(L, T)
  if (isLapse(r.type) && (T.lapse || {}).status === 'fixed') throw badRequest('The lapse was rectified: withdraw the termination instead of closing it.')
  const open = terminationGate(L, T, r).filter(g => !g[1]).map(g => g[0])
  if (open.length) throw badRequest(`Still open: ${open.join('; ')}.`, { open })
  const at = new Date().toISOString()
  const next = { ...T, status: 'Closed', closed: true, closedAt: at, closedBy: who(req.user) }
  const fresh = await store(req, L, next, `Termination closed · ${TERM_NAMES[r.type]} · effective ${T.eff} · rent stopped after ${r.cut} · settlement ${r.net >= 0 ? 'receivable' : 'payable'} ${inr(Math.abs(r.net))}`)
  if (L.propertyId) await models.properties.updateOne({ _id: L.propertyId }, { $set: { status: 'Terminated', updatedAt: at } })
  return ok(res, `Lease ${L.ref} terminated with effect from ${T.eff}. Rent stops after ${r.cut}; the lease is now locked.`, toApi(fresh))
}

export async function withdrawTermination(req, res) {
  const L = await loadLease(req)
  const T = L.termination
  if (!T || !T.status) throw notFound('There is no termination to withdraw.')
  if (T.closed) throw new ApiError(409, 'A closed termination cannot be withdrawn.', { code: 'locked' })
  const at = new Date().toISOString()
  const past = { ...T, status: 'Withdrawn', withdrawnAt: at, withdrawnBy: who(req.user), log: [...(T.log || []), entry(req.user, 'Termination withdrawn')] }
  await models.leases.updateOne({ _id: L._id }, { $unset: { termination: 1 }, $push: { terminationHistory: past }, $set: { updatedAt: at } })
  const fresh = await models.leases.findById(L._id).lean()
  notify.afterSave('leases', toApi(L), toApi(fresh), req.user)
  return ok(res, `Termination for ${L.ref} withdrawn. The lease continues.`, toApi(fresh))
}
