/* Vendor codes made here for new owners: OWN-0001, OWN-0002 … (owners mapped to a supplier already in Ledger Trace
   keep Ledger Trace's VEN-0042 instead; see routes/ledgertrace.js). The code goes with every rent invoice sent to
   Ledger Trace, which files the rent under the supplier holding it and creates that supplier, with this code, the
   first time. Trashed owners count, so a code is never given out twice. */
import { models } from '../models/index.js'

export const OWNER_CODE = /^OWN-(\d+)$/

/** The next free code, or `n` of them in a row (the Excel import). */
export async function nextOwnerCodes(n = 1) {
  const rows = await models.owners.find({ vendorCode: { $regex: '^OWN-' } }, { vendorCode: 1 }).setOptions({ withDeleted: true }).lean()
  const max = rows.reduce((m, r) => Math.max(m, +(OWNER_CODE.exec(r.vendorCode) || [])[1] || 0), 0)
  return Array.from({ length: n }, (_, i) => `OWN-${String(max + 1 + i).padStart(4, '0')}`)
}
export const nextOwnerCode = async () => (await nextOwnerCodes(1))[0]
