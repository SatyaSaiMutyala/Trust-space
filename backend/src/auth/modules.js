/*
 * Module access for TrustLab staff accounts. An administrator sets, per person and per web module, one of
 *   none — the module is hidden and its own data is refused
 *   view — the person can open and read it, but every change is refused
 *   full — read and change (the default, so existing accounts keep working as before)
 * Administrators always have full access. Owners and franchise partners keep their own fixed portals (auth/scope.js).
 *
 * The check runs in requireAuth for every API call, from the URL and the method: GET needs view, anything else full.
 * The phone app goes through the same check (its combined screens map to their module below).
 * Properties, owners, leases, invoices and partners stay readable even with "none", because every other page shows
 * their names (an invoice row names its property and owner); "none" still hides the module and refuses its changes.
 */
import { ApiError } from '../utils/ApiError.js'

export const MODULES = [
  ['overview', 'Overview'], ['sites', 'Site scouting'], ['properties', 'Properties'], ['leases', 'Leases & contracts'],
  ['inspections', 'Take-over & handover'], ['invoices', 'Rent & invoices'], ['ledgers', 'Owner ledgers'], ['opening', 'Opening balances'],
  ['register', 'Register invoice'],
  ['tds', 'TDS'], ['tickets', 'Repairs & tickets'], ['messages', 'Owner messages'], ['exits', 'Exits & terminations'],
  ['owners', 'Owners'], ['access', 'Portal access'], ['trash', 'Trash'],
]
export const LEVELS = ['none', 'view', 'full']
const LABEL = Object.fromEntries(MODULES)
const RANK = { none: 0, view: 1, full: 2 }

/** The person's level on a module. */
export function levelOf(user, mod) {
  if (!user || user.role !== 'staff') return 'full'
  const v = user.perms && user.perms[mod]
  return LEVELS.includes(v) ? v : 'full'
}

/** Clean a perms object from a request: known modules and levels only. Throws on anything else. */
export function cleanPerms(p) {
  if (p === null) return {}
  if (typeof p !== 'object' || Array.isArray(p)) throw new ApiError(400, 'Module access must be a list of modules and levels.', { code: 'validation' })
  const out = {}
  for (const [k, v] of Object.entries(p)) {
    if (!LABEL[k]) throw new ApiError(400, `Unknown module “${k}”.`, { code: 'validation' })
    if (!LEVELS.includes(v)) throw new ApiError(400, `Access for ${LABEL[k]} must be No access, View only or Full.`, { code: 'validation' })
    out[k] = v
  }
  return out
}

// collections every page reads for names: readable even with "none"
const SHARED_READ = new Set(['properties', 'owners', 'leases', 'invoices', 'partners'])
const RESOURCE = { properties: 'properties', leases: 'leases', owners: 'owners', invoices: 'invoices', connections: 'invoices', tickets: 'tickets', messages: 'messages', inspections: 'inspections', sites: 'sites', reqs: 'sites', partners: 'sites', tds: 'tds', people: 'access' }

/** Which module a request belongs to, or null when it is not a module (sign-in, files, health, the phone's combined screens). */
export function moduleOf(req) {
  const path = (req.originalUrl || '').split('?')[0].replace(/^\/api/, '')
  const seg = path.split('/').filter(Boolean)
  const read = req.method === 'GET' || req.method === 'HEAD'
  const [a, b, c] = seg
  if (!a) return null
  if (['auth', 'health', 'provisioning', 'assets'].includes(a)) return null
  if (a === 'users') return 'access'
  if (a === 'ledgertrace') return b === 'vendors' ? 'owners' : 'invoices' // the vendor mapping is part of the owners
  if (a === 'aims') return ['links', 'service'].includes(b) ? 'leases' : 'invoices' // the service mapping is part of the leases
  if (a === 'trash') return 'trash'
  if (a === 'register-invoice') return 'register'
  if (a === 'ledgers') return 'ledgers'
  if (a === 'legal') return 'leases' // a property's contracts from Trust Legal (Leases & contracts)
  if (a === 'rent-roll' || a === 'rent-status') return 'invoices'
  if (a === 'deposits') return 'leases'
  if (a === 'import') { const sheet = String(req.query?.sheet || req.body?.sheet || ''); return ['owners', 'properties', 'leases'].includes(sheet) ? sheet : 'properties' }
  if (a === 'mobile') {
    if (read) return { overview: 'overview', inspections: 'inspections', threads: 'messages', sites: 'sites', 'invoice-defaults': 'invoices' }[b] || null // the phone's combined screens
    if (b === 'inspections') return 'inspections'
    if (b === 'threads') return 'messages'
    if (b === 'deposit-requests') return 'leases'
    return null
  }
  if (a === 'leases' && c === 'termination') return 'exits'
  if (a === 'leases' && !read && !c) {
    // one record, many screens: exits and opening balances are saved on the lease
    const keys = Object.keys(req.body || {})
    if (keys.includes('exit')) return 'exits'
    if (keys.some(k => k === 'opening' || k.startsWith('ob'))) return 'opening'
  }
  return RESOURCE[a] || null
}

/** Throws 403 when the signed-in staff member's access to the request's module is too low. */
export function assertModule(req) {
  const user = req.user
  if (!user || user.role !== 'staff') return
  const mod = moduleOf(req)
  if (!mod) return
  const read = req.method === 'GET' || req.method === 'HEAD'
  const level = levelOf(user, mod)
  if (read) {
    if (level !== 'none') return
    const a = (req.originalUrl || '').split('?')[0].replace(/^\/api/, '').split('/').filter(Boolean)[0]
    if (SHARED_READ.has(a)) return
    throw new ApiError(403, `You don’t have access to ${LABEL[mod]}. Ask an administrator if you need it.`, { code: 'no_access', module: mod })
  }
  if (RANK[level] < RANK.full) throw new ApiError(403, level === 'view' ? `You have view-only access to ${LABEL[mod]}, so you can’t change it.` : `You don’t have access to ${LABEL[mod]}. Ask an administrator if you need it.`, { code: level === 'view' ? 'view_only' : 'no_access', module: mod })
}
