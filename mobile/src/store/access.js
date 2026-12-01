/* Module access for TrustLab staff, set per person by an administrator on the web (Portal access → Edit):
   'none' hides the module, 'view' shows it without the change buttons, 'full' allows everything. Administrators,
   owners and partners are always full here. The server enforces the same rules (backend/src/auth/modules.js). */
import { useAppSelector } from './hooks';

export const levelFor = (user, mod) => {
  if (!user || user.role !== 'staff') return 'full';
  const v = user.perms && user.perms[mod];
  return v === 'none' || v === 'view' ? v : 'full';
};

/** { level(mod), canSee(mod), canChange(mod) } for the signed-in person. */
export function useAccess() {
  const user = useAppSelector(st => st.auth.user);
  return {
    level: mod => levelFor(user, mod),
    canSee: mod => levelFor(user, mod) !== 'none',
    canChange: mod => levelFor(user, mod) === 'full',
  };
}

/** Which module each "More" section belongs to. */
export const SECTION_MODULE = { RentRoll: 'invoices', Properties: 'properties', SiteScouting: 'sites', Leases: 'leases', Exits: 'exits', Owners: 'owners', Invoices: 'invoices', OwnerLedgers: 'ledgers', Tds: 'tds', Deposits: 'leases' };
