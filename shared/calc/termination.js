/* Lease termination — the seven conditions, the dates that decide between them, and the full and final settlement.
   One implementation for the web (live figures while typing) and the API (the figures it checks and stores).

   The condition comes from two things:
     • the ground the user picks — mutual agreement, a lapse in the owners' responsibilities, or a lapse in TDPL's;
     • the phase the effective date falls in — during lock-in, after lock-in, or on/after the lease end (worked out).
          during lock-in   after lock-in   lease period completed
     mutual      1               2                  3
     owners      4               6                  3
     TDPL        5               7                  3

   Money follows the condition (see terminationCalc): lock-in rent (1 waived by default, 5 charged), rent in place of a
   notice shortfall (2 waived by default, 7 charged), restoration and claims, and the deposit refunded or adjusted.
   Rent stops at the earlier of the handover and the effective date; the final part-month is paid in the settlement,
   so once a termination is closed no rent invoice is raised for that month or any later one. */
import { addDays, addMonths, daysFrom, fmtD } from './util.js'
import { rentAt, leaseOwners, lockEndOf, noticeOf, depHeld } from './lease.js'

export const TERM_NAMES = {
  1: 'Premature termination during lock-in, by mutual agreement',
  2: 'Premature termination after lock-in, by mutual agreement',
  3: 'Termination on completion of the lease period',
  4: "Premature termination during lock-in, lapse in owners' responsibilities",
  5: "Premature termination during lock-in, lapse in TDPL's responsibilities",
  6: "Premature termination after lock-in, lapse in owners' responsibilities",
  7: "Premature termination after lock-in, lapse in TDPL's responsibilities",
}
export const TERM_GROUNDS = [['mutual', 'Mutual agreement'], ['owner', "Lapse in owners' responsibilities"], ['tdpl', "Lapse in TDPL's responsibilities"]]
const TYPE = { lock: { mutual: 1, owner: 4, tdpl: 5 }, after: { mutual: 2, owner: 6, tdpl: 7 } }
export const TERM_OF = { 1: ['lock', 'mutual'], 2: ['after', 'mutual'], 3: ['done', null], 4: ['lock', 'owner'], 5: ['lock', 'tdpl'], 6: ['after', 'owner'], 7: ['after', 'tdpl'] }
export const isLapse = t => [4, 5, 6, 7].includes(t)

export const TERM_LAPSES = {
  owner: ['Structural or major repairs not carried out', 'Water or electricity supply to the premises not maintained', 'Peaceful possession disturbed', "Title, mortgage or legal dispute affecting TDPL's use", 'Property tax or statutory dues unpaid', 'Building approvals or occupancy certificate not provided', 'Lift, common areas or building maintenance not provided', 'Other'],
  tdpl: ['Rent unpaid beyond the period the lease allows', 'Premises used for a purpose not permitted', "Alterations made without the owners' consent", 'Sub-letting or parting with possession without consent', 'Damage to the premises not made good', 'Statutory requirement for the business not met', 'Other'],
}
export const TERM_HANDOVER = [
  'Joint handover inspection completed with all co-owners or their authorised signatory',
  'Checklist photos taken for every room and fixture',
  "Owner's confirmation video recorded",
  "TDPL employee's confirmation video recorded",
  'Final electricity and water meter readings recorded with photos',
  'Keys, access cards and all building attachments returned against a receipt',
  'TDPL signage, name boards and equipment removed, and assets moved in TAMS',
  'Utility connections closed or transferred to the owners',
  'Site registrations surrendered or address amended (GST place of business, clinical establishment registration, biomedical waste authorisation, NABL where applicable)',
  'Open repair tickets closed or cancelled',
]
/** Approvals, in order. The last one is the CMD's and only an administrator may give it. */
export const TERM_APPROVALS = [
  ['incharge', 'Premises in-charge (raises the case)'],
  ['bhOps', 'Business Head – Operations'],
  ['bhCom', 'Business Head – Commercials'],
  ['corp', 'Corporate Affairs (checks the ground and the agreement)'],
  ['ap', 'Accounts Payable (checks the settlement figures)'],
  ['cmd', 'CMD (final approval)'],
]
/** Amount heads typed in (the others are worked out). */
export const TERM_AMOUNTS = ['rentPaidAhead', 'arrears', 'elec', 'water', 'maint', 'gas', 'other', 'restore', 'ownerClaim', 'tds', 'advUnadj', 'tdplClaim']

export function termDocs(type) {
  const d = [type === 3 ? 'Intimation of non-renewal' : 'Termination notice or mutual termination letter', "Owners' acknowledgement or reply"]
  if (isLapse(type)) d.push('Default notice giving the cure period', 'Evidence of the lapse (photos, tickets, messages)')
  d.push(`Termination agreement, template T${type}, signed by all co-owners`, 'Full and final settlement statement', 'Joint handover inspection report with photos and both videos', 'Receipt for keys and building attachments', 'Final meter reading photos', 'No Due Certificate from each co-owner', 'Proof of deposit refund or adjustment', 'Deed of cancellation registered, if the lease was registered')
  return d
}

const N = v => (+v || 0)
/** Whole months and days from the day after a up to b inclusive. */
export function termSpan(a, b) {
  if (!a || !b || b <= a) return { m: 0, d: 0 }
  const s = addDays(a, 1), e = addDays(b, 1)
  let m = 0
  while (addMonths(s, m + 1) <= e) m++
  return { m, d: daysFrom(addMonths(s, m), e) }
}
export const spanText = x => (x.m || x.d ? `${x.m} months ${x.d} days` : 'None')
const daysInMonth = s => new Date(+s.slice(0, 4), +s.slice(5, 7), 0).getDate()

/**
 * Everything the termination works out, for lease L and its termination record T (L.termination when omitted).
 * Returns { type, phase, lockInEnd, lockLeft, lockAmt, termLeft, noticeEnd, shortDays, shortAmt, holdDays, cut, rent,
 *           rows, A (payable by TDPL), B (receivable by TDPL), net (B − A), pay, recv, owners: [{ ownerId, share }],
 *           cureEnd, refundDue }.
 */
export function terminationCalc(L, T, today) {
  T = T || (L && L.termination) || {}
  const eff = T.eff || '', hand = T.hand || eff
  const byKey = T.by === 'Owners' ? 'Owner' : 'Lessee'
  const lockEnd = lockEndOf(L, byKey) ? addDays(lockEndOf(L, byKey), -1) : null // last day of the lock-in
  const phase = !eff || !L.end ? 'after' : eff >= L.end ? 'done' : lockEnd && eff <= lockEnd ? 'lock' : 'after'
  const ground = T.ground || 'mutual'
  const type = phase === 'done' ? 3 : TYPE[phase][ground] || TYPE[phase].mutual
  const rent = eff ? rentAt(L, eff < L.start ? L.start : eff) : rentAt(L, today || L.start), perDay = rent / 30
  const lockLeft = phase === 'lock' ? termSpan(eff, lockEnd) : { m: 0, d: 0 }
  const lockAmt = rent * lockLeft.m + perDay * lockLeft.d
  const termLeft = termSpan(eff, L.end)
  const noticeEnd = T.noticeDate ? addMonths(T.noticeDate, noticeOf(L, byKey)) : null
  const shortDays = noticeEnd && eff ? Math.max(0, daysFrom(eff, noticeEnd)) : 0, shortAmt = perDay * shortDays
  const holdDays = eff && hand && hand > eff ? daysFrom(eff, hand) : 0
  const cut = hand && eff && hand < eff ? hand : eff // rent runs to the earlier of handover and the effective date
  const a = T.amt || {}
  const rows = [['g', 'Payable by TDPL to the owners']]
  if (cut) { const dim = daysInMonth(cut), dd = +cut.slice(8, 10); rows.push(['c', `Rent for the final month, up to ${fmtD(cut)} (${dd} of ${dim} days)`, Math.round(rent * dd / dim)]) }
  rows.push(['i', 'Less: rent already paid beyond the cut-off date', 'rentPaidAhead', -1], ['i', 'Rent arrears from earlier months', 'arrears', 1],
    ['i', 'Electricity, up to the final meter reading', 'elec', 1], ['i', 'Water', 'water', 1], ['i', 'Building maintenance', 'maint', 1], ['i', 'Gas', 'gas', 1], ['i', 'Other charges', 'other', 1])
  if (holdDays) rows.push(['c', `Stay beyond the effective date (${holdDays} days at the daily rent)`, Math.round(perDay * holdDays)])
  if ([1, 5].includes(type) && T.chargeLock) rows.push(['c', `Rent for the unexpired lock-in (${spanText(lockLeft)})`, Math.round(lockAmt)])
  if ([2, 7].includes(type) && T.chargeNotice && shortDays) rows.push(['c', `Rent in place of the notice shortfall (${shortDays} days)`, Math.round(shortAmt)])
  rows.push(['i', 'Restoration or damage cost agreed at the joint inspection', 'restore', 1])
  if ([5, 7].includes(type)) rows.push(['i', "Owners' other claims accepted by TDPL", 'ownerClaim', 1])
  rows.push(['i', 'Less: TDS deducted', 'tds', -1])
  let A = 0
  rows.forEach(r => { if (r[0] === 'c') A += r[2]; if (r[0] === 'i') A += N(a[r[2]]) * r[3] })
  const deposit = Math.max(0, depHeld(L))
  rows.push(['t', 'Total payable by TDPL', A], ['g', 'Receivable by TDPL from the owners'], ['c', 'Security deposit / advance held by the owners', deposit], ['i', 'Advance rent not yet adjusted', 'advUnadj', 1])
  let B = deposit + N(a.advUnadj)
  if ([4, 6].includes(type)) { rows.push(['i', "TDPL's claims accepted by the owners (fit-out not yet recovered, relocation, rent abatement)", 'tdplClaim', 1]); B += N(a.tdplClaim) }
  rows.push(['t', 'Total receivable by TDPL', B])
  const adj = T.settle === 'adjust'
  const pay = adj ? Math.max(0, A - B) : A, recv = adj ? Math.max(0, B - A) : B
  const lapse = T.lapse || {}
  const cureEnd = lapse.defNotice ? addDays(lapse.defNotice, N(lapse.cure)) : null
  // everyone paid rent on the lease, co-shares included, so the columns add up to the total
  const owners = leaseOwners(L, (cut || today || L.start).slice(0, 7)).filter(o => N(o.rent) > 0).map(o => ({ ownerId: o.ownerId, share: N(o.rent), coShare: o.role === 'coShare' }))
  return { type, phase, ground, lockInEnd: lockEnd, lockLeft, lockAmt, termLeft, noticeEnd, shortDays, shortAmt, holdDays, cut, rent, perDay, rows, A, B, net: B - A, adj, pay, recv, owners, cureEnd, refundDue: hand ? addDays(hand, N(T.refundDays ?? 30)) : null }
}

/** The checks that must all pass before a termination can be closed: [[label, done]]. */
export function terminationGate(L, T, r) {
  T = T || L.termination || {}; r = r || terminationCalc(L, T)
  const appr = T.approvals || {}, owners = T.owners || {}
  const items = [['Reason, dates and notice recorded', !!(T.eff && T.noticeDate)]]
  if (isLapse(r.type)) items.push(['Cure period over and lapse not rectified', (T.lapse || {}).status === 'not'])
  items.push(
    ['All approvals given, CMD last', TERM_APPROVALS.every(([k]) => appr[k])],
    ['Settlement cheque details entered for every co-owner', r.pay === 0 || r.owners.every(o => (owners[o.ownerId] || {}).chq)],
    ['Joint handover and site closure list complete', TERM_HANDOVER.every((_, i) => (T.checklist || [])[i])],
    ['Termination agreement signed by all co-owners', !!(T.gate || {}).agree],
    ['No Due Certificate received from every co-owner', r.owners.every(o => (owners[o.ownerId] || {}).ndc)],
    ['Deposit refunded or adjusted in full', !!(T.gate || {}).refund],
  )
  return items
}

/** The first rent month that is not invoiced once the termination is closed (its part-month is in the settlement). */
export const terminationStopPeriod = L => (L && L.termination && L.termination.closed ? (terminationCalc(L).cut || L.termination.eff || '').slice(0, 7) : '')
