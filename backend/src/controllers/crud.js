/*
 * Generic CRUD handlers built from a resource config (see resources/config.js).
 *
 *   GET    /api/<resource>?search=&page=&limit=&sort=&order=&from=&to=&<filters>   list (paginated)
 *   GET    /api/<resource>/:id                                                      one record
 *   POST   /api/<resource>                                                          create
 *   PUT    /api/<resource>/:id                                                      create or replace (the app's "save")
 *   PATCH  /api/<resource>/:id                                                      update some fields
 *   DELETE /api/<resource>/:id                                                      delete
 *
 * Every response carries a human-readable `message` meant to be shown to the user as-is.
 */
import { notify } from '../services/notify.js'
import { models, toApi } from '../models/index.js'
import { byPath, FIELD_LABELS } from '../resources/config.js'
import { CHECKS } from '../resources/checks.js'
import { DERIVE } from '../resources/derive.js'
import { takeBillsForRent, markBillsPaid } from '../services/billSettle.js'
import { buildListQuery, pageInfo } from '../utils/listQuery.js'
import { ApiError, badRequest, notFound, conflict } from '../utils/ApiError.js'
import { ok, created } from '../utils/respond.js'
import { cap, count, named, article } from '../utils/text.js'
import { newId } from '../utils/ids.js'
import { scopeFilter, matches } from '../auth/scope.js'
import { nextOwnerCode } from '../services/ownerCode.js'

const isBlank = v => v === undefined || v === null || (typeof v === 'string' && v.trim() === '')
const fieldLabel = (cfg, f) => (cfg.required || []).find(([k]) => k === f)?.[1] || cfg.labels?.[f] || FIELD_LABELS[f] || f

function bodyOf(cfg, req) {
  const b = req.body
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw badRequest(`Send the ${cfg.singular} as a JSON object.`)
  const { _id, id, ...rest } = b // eslint-disable-line no-unused-vars
  return rest
}

/** Fields only their own endpoint may set (cfg.serverOnly, e.g. an owner's Ledger Trace vendor code): a generic save
 *  keeps what is stored, so a stale screen or an owner editing their profile can never change or clear them. */
function keepServerOnly(cfg, body, existing) {
  for (const k of cfg.serverOnly || []) {
    delete body[k]
    if (existing && existing[k] !== undefined) body[k] = existing[k]
  }
  return body
}

/** Field checks: required (full records only), allowed values, numbers → { field: message } (empty = valid). Also used by the Excel import. */
export function fieldErrors(cfg, rec, { partial } = {}) {
  const errors = {}
  if (!partial) for (const [f, label] of cfg.required || []) if (isBlank(rec[f])) errors[f] = `${label} is required`
  for (const [f, allowed] of Object.entries(cfg.enums || {})) {
    if (!isBlank(rec[f]) && !allowed.includes(rec[f])) errors[f] = `${cap(fieldLabel(cfg, f))} must be one of: ${allowed.filter(Boolean).join(', ')}`
  }
  for (const f of cfg.numbers || []) if (!isBlank(rec[f]) && !errors[f] && Number.isNaN(Number(rec[f]))) errors[f] = `${cap(fieldLabel(cfg, f))} must be a number`
  return errors
}

/** Throws one readable 400 for the field errors of a record. */
function validate(cfg, rec, { partial } = {}) {
  const errors = fieldErrors(cfg, rec, { partial })
  const list = Object.values(errors)
  if (list.length === 1) throw badRequest(list[0] + '.', errors)
  if (list.length > 1) throw badRequest(`Please fix ${list.length} fields: ${list.join('; ')}.`, errors)
}

/** Rules from resources/checks.js (co-owners, deposit adjustments, opening balances, TDS…). Throws one readable 400. */
async function deepCheck(cfg, rec) {
  const fn = CHECKS[cfg.path]
  if (!fn) return
  const errors = await fn(rec, { models })
  const list = Object.values(errors)
  if (list.length === 1) throw badRequest(list[0] + '.', errors)
  if (list.length > 1) throw badRequest(`Please fix ${list.length} fields: ${list.join('; ')}.`, errors)
}

/** Server-computed fields (resources/derive.js) — e.g. invoice GST/TDS/net from the lease, whatever the client sent. */
async function derive(cfg, rec, existing) {
  const fn = DERIVE[cfg.path]
  return fn ? fn(rec, existing, { models }) : rec
}

/** Linked records (propertyId, leaseId…) must exist. */
async function checkRefs(cfg, rec) {
  for (const [f, path] of Object.entries(cfg.refs || {})) {
    if (isBlank(rec[f])) continue
    if (!(await models[path].exists({ _id: rec[f] }))) throw badRequest(`${cap(byPath[path].singular)} “${rec[f]}” does not exist, so this ${cfg.singular} can’t be linked to it.`, { [f]: 'Not found' })
  }
}

/** Unique field groups (site code, lease ref, invoice number per owner…). */
async function checkUnique(cfg, rec, id) {
  for (const group of cfg.unique || []) {
    if (group.some(f => isBlank(rec[f]))) continue
    const clash = await models[cfg.path].findOne({ ...Object.fromEntries(group.map(f => [f, rec[f]])), _id: { $ne: id } }).lean()
    if (clash) {
      const main = group[group.length - 1]
      throw conflict(`${cap(fieldLabel(cfg, main))} “${rec[main]}” is already used by ${named(cfg.singular, cfg.label(clash))}${group.length > 1 ? ' for the same ' + group.slice(0, -1).map(f => fieldLabel(cfg, f).replace(/Id$/, '')).join(', ') : ''}.`)
    }
  }
}

/** One rent and one maintenance invoice for a lease, owner and month (a rejected or deleted one does not count).
 *  existing = the record being changed: saving it again with the same month, owner, lease and type is always fine. */
export async function oneInvoiceAMonth(rec, id, existing) {
  if (!['Rent', 'Maintenance'].includes(rec.type) || rec.status === 'Rejected' || !rec.leaseId || !rec.period) return
  if (existing && existing.status !== 'Rejected' && ['leaseId', 'ownerId', 'type', 'period'].every(k => (existing[k] || '') === (rec[k] || ''))) return
  const main = (await models.leases.findById(rec.leaseId, { ownerId: 1 }).lean())?.ownerId
  const same = await models.invoices.find({ _id: { $ne: id }, leaseId: rec.leaseId, type: rec.type, period: rec.period, status: { $ne: 'Rejected' } }, { number: 1, ownerId: 1 }).lean()
  const clash = same.find(i => (i.ownerId || main) === (rec.ownerId || main))
  if (clash) throw new ApiError(409, `${rec.type} for this month is already invoiced (${clash.number}). It can’t be raised twice.`, { code: 'already_invoiced' })
}

const stamp = (rec, existing) => {
  const now = new Date().toISOString()
  return { ...rec, createdAt: existing?.createdAt || rec.createdAt || now, updatedAt: now }
}

export function crudController(cfg) {
  const Model = models[cfg.path]
  const nameOf = rec => named(cfg.singular, cfg.label(rec))
  const missing = id => notFound(`No ${cfg.singular} found with id “${id}”. It may have been deleted.`)
  /** Owners and franchise partners may only touch their own premises and linked records. */
  const outOfScope = () => new ApiError(403, `You can only add or change ${cfg.plural} for your own premises.`, { code: 'forbidden' })
  const inScope = (rec, scope) => !scope || matches(rec, scope)
  const ROLE_WORDS = { admin: 'administrators', staff: 'TrustLab staff', owner: 'property owners', franchisee: 'franchise partners' }
  /** Some records are read-only for some roles (e.g. owners can see their Form 16A but not change TDS records). */
  /** Running numbers the server hands out: a phone only sees its own records, so its guess of the next one can be taken.
      Counts trashed records too, so a number is never reused. */
  const SERIAL = { tickets: ['no', 'TKT', 4], sites: ['code', 'SITE', 3] }
  const nextSerial = async () => {
    const [field, prefix, pad] = SERIAL[cfg.path]
    const all = await Model.find({}, { [field]: 1 }).setOptions({ withDeleted: true }).lean()
    const max = all.reduce((m, r) => Math.max(m, parseInt(String(r[field] || '').split('-')[1], 10) || 0), 0)
    return `${prefix}-${String(max + 1).padStart(pad, '0')}`
  }
  /** An invoice that is in Ledger Trace is approved and paid there: its status, amounts and payment can't change here. */
  const LT_LOCKED = ['status', 'base', 'gst', 'rcm', 'tds', 'total', 'net', 'period', 'type', 'ownerId', 'propertyId', 'leaseId', 'number', 'paidDate', 'utr', 'paidAmount', 'tdsDeducted']
  const ltGuard = (existing, body) => {
    if (cfg.path !== 'invoices' || !(existing?.lt?.ref || existing?.aims?.srn)) return
    const touched = body === null ? ['delete'] : LT_LOCKED.filter(k => body[k] !== undefined && JSON.stringify(body[k]) !== JSON.stringify(existing[k]))
    if (touched.length && existing.aims?.srn) throw new ApiError(409, `This invoice is in AIMS as ${existing.aims.srn}. It is approved and paid from there; the status here follows it.`, { code: 'in_aims' })
    if (touched.length) throw new ApiError(409, `This invoice is in Ledger Trace as ${existing.lt.ref}. Its approval and payment happen there; the status here follows Ledger Trace.`, { code: 'in_ledgertrace' })
  }
  /** A lease's termination changes only through the Termination tab, and a closed one locks the lease. */
  const termGuard = (existing, body) => {
    if (cfg.path !== 'leases' || !existing) return
    if (existing.termination?.closed) throw new ApiError(409, `Lease ${existing.ref} is terminated and locked.`, { code: 'locked' })
    if (body && body.termination !== undefined && JSON.stringify(body.termination) !== JSON.stringify(existing.termination)) throw new ApiError(409, 'Change the termination from the property’s Termination tab.', { code: 'use_termination' })
  }
  /** Owners and their electricity, water and repair bills: changed only while waiting for checks or returned to them,
   *  always going back to Submitted, and never with an approved amount of their own. */
  const ownerBillGuard = (user, existing, body) => {
    if (cfg.path !== 'invoices' || user.role !== 'owner' || !body || !['Electricity', 'Water', 'Other'].includes(body.type || existing?.type)) return
    if (existing && !['Submitted', 'Returned'].includes(existing.status)) throw new ApiError(403, `This bill has already been ${String(existing.status).toLowerCase()}, so it can’t be changed. Message the facilities team if something is wrong.`, { code: 'forbidden' })
    body.status = 'Submitted'
    if (body.repair) body.repair = { ...body.repair, approved: existing?.repair?.approved ?? null, settle: existing?.repair?.settle || '' }
  }
  /** Owners: nothing new or changed for a property whose lease termination is closed — their portal is read-only there. */
  const ownerClosedGuard = async (user, rec) => {
    if (user.role !== 'owner' || !rec?.propertyId || cfg.path === 'owners') return
    if (await models.leases.exists({ propertyId: rec.propertyId, 'termination.closed': true })) throw new ApiError(403, 'This lease is terminated, so nothing more can be raised or changed for this property.', { code: 'terminated' })
  }
  const canWrite = user => {
    if (cfg.writeRoles && !cfg.writeRoles.includes(user.role)) throw new ApiError(403, `${cap(ROLE_WORDS[user.role] || 'You')} can view ${cfg.plural} but can’t change them.`, { code: 'forbidden' })
  }
  const view = (rec, user) => (cfg.view ? cfg.view(rec, user) : rec)
  const scopeFor = (user, write) => scopeFilter(cfg.path, user, { write })

  return {
    async list(req, res) {
      const q = buildListQuery(cfg, req.query)
      const scope = await scopeFilter(cfg.path, req.user)
      if (scope) q.filter = { $and: [...(q.filter.$and || []), scope] }
      const [items, total] = await Promise.all([
        Model.find(q.filter).sort(q.sort).skip(q.skip).limit(q.limit).lean(),
        Model.countDocuments(q.filter),
      ])
      const p = pageInfo(total, q.page, q.limit)
      const filtered = Object.keys(req.query).some(k => !['page', 'limit', 'sort', 'order', 'search'].includes(k))
      let message
      if (!total) message = q.search ? `No ${cfg.plural} match “${q.search}”.` : `No ${cfg.plural} found${filtered ? ' for these filters' : ''}.`
      else if (q.page > p.totalPages) message = `Page ${q.page} is past the end — there ${total === 1 ? 'is' : 'are'} ${count(total, cfg.singular, cfg.plural)} on ${count(p.totalPages, 'page', 'pages')}.`
      else message = `${cap(count(total, cfg.singular, cfg.plural))} found${q.search ? ` for “${q.search}”` : ''}${p.totalPages > 1 ? ` · showing ${q.skip + 1}–${q.skip + items.length}` : ''}.`
      return ok(res, message, items.map(r => view(toApi(r), req.user)), p)
    },

    async get(req, res) {
      const rec = await Model.findById(req.params.id).lean()
      if (!rec || !inScope(rec, await scopeFilter(cfg.path, req.user))) throw missing(req.params.id)
      return ok(res, `${nameOf(rec)} loaded.`, view(toApi(rec), req.user))
    },

    async create(req, res) {
      canWrite(req.user)
      const body = keepServerOnly(cfg, bodyOf(cfg, req), null)
      const id = isBlank(req.body.id) ? newId() : String(req.body.id)
      if (await Model.exists({ _id: id })) throw conflict(`${cap(article(cfg.singular))} with id “${id}” already exists.`)
      if (!inScope({ _id: id, ...body }, await scopeFor(req.user, true))) throw outOfScope()
      // ticket numbers come from the server: a phone only sees its own tickets, so its guess of the next number can be taken
      if (cfg.path === 'owners') body.vendorCode = await nextOwnerCode() // a new owner's Ledger Trace vendor code (OWN-0001)
      if (SERIAL[cfg.path]) { const f = SERIAL[cfg.path][0]; if (isBlank(body[f]) || await Model.exists({ [f]: body[f] }).setOptions({ withDeleted: true })) body[f] = await nextSerial() }
      await ownerClosedGuard(req.user, body)
      ownerBillGuard(req.user, null, body)
      validate(cfg, body); await checkRefs(cfg, body); await deepCheck(cfg, body); await checkUnique(cfg, body, id)
      if (cfg.path === 'invoices') await oneInvoiceAMonth(body, id, null)
      const rec = stamp(await derive(cfg, body, null))
      const carried = cfg.path === 'invoices' ? await takeBillsForRent(rec, null) : []
      await Model.create({ _id: id, ...rec })
      await markBillsPaid(carried, rec, req.user.name || req.user.email)
      notify.afterSave(cfg.path, null, { id, ...rec }, req.user)
      return created(res, `${nameOf(rec)} created.`, { id, ...rec })
    },

    async replace(req, res) {
      canWrite(req.user)
      const id = req.params.id
      const body = bodyOf(cfg, req)
      const existing = await Model.findById(id).lean()
      keepServerOnly(cfg, body, existing)
      if (!existing && cfg.path === 'owners' && !await Model.exists({ _id: id }).setOptions({ withDeleted: true })) body.vendorCode = await nextOwnerCode()
      // a stale screen saving a record that was deleted meanwhile must not bring it back as a new one
      if (!existing && await Model.exists({ _id: id }).setOptions({ withDeleted: true })) throw new ApiError(409, `This ${cfg.singular} was deleted. Refresh the page; restore it from Trash if it is still needed.`, { code: 'deleted' })
      if (existing && !inScope(existing, await scopeFor(req.user))) throw missing(id)
      const scope = await scopeFor(req.user, true)
      if (existing && !inScope(existing, scope)) throw outOfScope()
      if (!inScope({ _id: id, ...body }, scope)) throw outOfScope()
      ltGuard(existing, body)
      termGuard(existing, body)
      if (existing) await ownerClosedGuard(req.user, existing)
      ownerBillGuard(req.user, existing, body)
      validate(cfg, body); await checkRefs(cfg, body); await deepCheck(cfg, body); await checkUnique(cfg, body, id)
      if (cfg.path === 'invoices') await oneInvoiceAMonth(body, id, existing)
      const rec = stamp(await derive(cfg, body, existing), existing)
      const carried = cfg.path === 'invoices' ? await takeBillsForRent(rec, existing) : []
      if (existing) {
        await Model.replaceOne({ _id: id }, rec)
        await markBillsPaid(carried, rec, req.user.name || req.user.email)
        notify.afterSave(cfg.path, toApi(existing), { id, ...rec }, req.user)
        return ok(res, `${nameOf(rec)} updated.`, { id, ...rec })
      }
      await Model.create({ _id: id, ...rec })
      await markBillsPaid(carried, rec, req.user.name || req.user.email)
      notify.afterSave(cfg.path, null, { id, ...rec }, req.user)
      return created(res, `${nameOf(rec)} created.`, { id, ...rec })
    },

    async patch(req, res) {
      canWrite(req.user)
      const id = req.params.id
      const body = bodyOf(cfg, req)
      if (!Object.keys(body).length) throw badRequest(`Nothing to update — send the ${cfg.singular} fields to change.`)
      const existing = await Model.findById(id).lean()
      if (!existing || !inScope(existing, await scopeFor(req.user))) throw missing(id)
      keepServerOnly(cfg, body, existing)
      const scope = await scopeFor(req.user, true)
      if (!inScope(existing, scope)) throw outOfScope()
      ltGuard(existing, body)
      termGuard(existing, body)
      if (existing) await ownerClosedGuard(req.user, existing)
      const { _id, ...current } = existing // eslint-disable-line no-unused-vars
      const merged = { ...current, ...body }
      ownerBillGuard(req.user, existing, merged)
      if (!inScope({ _id: id, ...merged }, scope)) throw outOfScope()
      validate(cfg, body, { partial: true }); validate(cfg, merged); await checkRefs(cfg, body); await deepCheck(cfg, merged); await checkUnique(cfg, merged, id)
      if (cfg.path === 'invoices') await oneInvoiceAMonth(merged, id, existing)
      const rec = stamp(await derive(cfg, merged, existing), existing)
      const carried = cfg.path === 'invoices' ? await takeBillsForRent(rec, existing) : []
      await Model.replaceOne({ _id: id }, rec)
      await markBillsPaid(carried, rec, req.user.name || req.user.email)
      notify.afterSave(cfg.path, toApi(existing), { id, ...rec }, req.user)
      return ok(res, `${nameOf(rec)} updated.`, { id, ...rec })
    },

    async remove(req, res) {
      canWrite(req.user)
      const id = req.params.id
      const rec = await Model.findById(id).lean()
      if (!rec || !inScope(rec, await scopeFor(req.user))) throw missing(id)
      if (!inScope(rec, await scopeFor(req.user, true))) throw outOfScope()
      ltGuard(rec, null)
      termGuard(rec, null)
      await ownerClosedGuard(req.user, rec)
      // an owner may withdraw their own invoice only while it is still unchecked
      if (cfg.path === 'invoices' && req.user.role === 'owner' && !['Submitted', 'Returned'].includes(rec.status)) throw new ApiError(403, `This invoice has already been ${String(rec.status).toLowerCase()}, so it can’t be withdrawn. Message the facilities team if something is wrong.`, { code: 'forbidden' })
      const blockers = []
      for (const [path, field] of cfg.dependents || []) {
        const n = await models[path].countDocuments({ $or: [].concat(field).map(f => ({ [f]: id })) })
        if (n) blockers.push(count(n, byPath[path].singular, byPath[path].plural))
      }
      if (blockers.length) throw new ApiError(409, `${nameOf(rec)} can’t be deleted because it still has ${blockers.join(' and ')}. Delete or move those first.`, { code: 'has_dependents' })
      // Soft delete: the record goes to Trash (restore or delete permanently from there).
      await Model.updateOne({ _id: id }, { $set: { deletedAt: new Date().toISOString(), deletedBy: req.user.name || req.user.email || req.user.id } })
      notify.afterDelete(cfg.path, { id, ...rec })
      return ok(res, `${nameOf(rec)} moved to Trash.`, { id })
    },
  }
}
