/* Module access for TrustLab staff (set per person by an administrator in Portal access → Edit): 'none' hides the
   module, 'view' shows it read-only, 'full' allows changes. Administrators, owners and partners: always full here
   (owners and partners have their own fixed portals). The API enforces the same rules (backend/src/auth/modules.js). */
import { APP, toast, setDrawerGate } from './store'

export const ACCESS_LEVELS = [['none', 'No access'], ['view', 'View only'], ['full', 'Full']]

export function levelOf(mod) {
  const u = APP.user
  if (!u || u.role !== 'staff') return 'full'
  const v = u.perms && u.perms[mod]
  return v === 'none' || v === 'view' ? v : 'full'
}
export const canSee = mod => levelOf(mod) !== 'none'
export const canChange = mod => levelOf(mod) === 'full'

/* Drawers that create or change a record, and the module each belongs to. View drawers open for everyone who can see. */
const EDIT_DRAWER = {
  property: 'properties', lease: 'leases', owner: 'owners', invoice: 'invoices', ticket: 'tickets', exitStart: 'exits',
  skipInsp: 'inspections', req: 'sites', partner: 'sites', depAdj: 'leases', ownerChange: 'leases', opening: 'opening',
  obPay: 'opening', tdsChallan: 'tds', tdsReturn: 'tds', tdsCert: 'tds', extend: 'leases', user: 'access', rentGenerate: 'invoices', ltMatch: 'invoices', bill: 'invoices', connection: 'invoices',
}
const LABEL = { properties: 'Properties', leases: 'Leases & contracts', owners: 'Owners', invoices: 'Rent & invoices', tickets: 'Repairs & tickets', exits: 'Exits & terminations', inspections: 'Take-over & handover', sites: 'Site scouting', opening: 'Opening balances', tds: 'TDS', access: 'Portal access' }

/** False (with a message) when the drawer would change a module this person may only view. */
export function drawerAllowed(d) {
  const mod = d.kind === 'import' ? (d.sheet || 'properties') : EDIT_DRAWER[d.kind]
  if (!mod || canChange(mod)) return true
  toast(levelOf(mod) === 'view' ? `You have view-only access to ${LABEL[mod] || mod}, so you can’t change it.` : `You don’t have access to ${LABEL[mod] || mod}.`, 'warning')
  return false
}

setDrawerGate(drawerAllowed)
