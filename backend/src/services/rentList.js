/*
 * Rent & maintenance list (Rent & invoices → Download rent list): for each month chosen, every rent and maintenance that
 * is due — advance leases (raised on the 1st) and arrears leases (raised on the month's last day) — one row per lease,
 * owner and type, the way the generator raises them (services/invoiceGenerator.js). Each row carries its invoice when it
 * is raised (number, status, AIMS SRN, payment); one not raised yet shows the figures it will have. Invoices raised by
 * hand for a month the schedule no longer expects are listed too, so the totals match the register.
 *
 * Excel: Summary (one row per month, property and vendor, with the full amount at the end), then an Advance sheet and an
 * Arrears sheet (one row per invoice: rent and maintenance apart), and a Rent & deposit sheet (one row per lease: starting
 * rent, current rent, maintenance, security deposit and advance rent).
 */
import ExcelJS from 'exceljs'
import { models } from '../models/index.js'
import { makeCtx, schedRow, terminationStopPeriod, invState, rentAt, escAmt, rentStartOf, depAdjusted, allLeaseOwners } from '../../../shared/calc/index.js'
import { figuresFor } from '../resources/derive.js'
import { maintSplit } from './aims.js'
import { releaseDate } from './invoiceGenerator.js'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const perLabel = p => `${MONTHS[+p.slice(5, 7) - 1]} ${p.slice(0, 4)}`
const perAdd = (p, n) => new Date(Date.UTC(+p.slice(0, 4), +p.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7)
const perEnd = p => new Date(Date.UTC(+p.slice(0, 4), +p.slice(5, 7), 0)).toISOString().slice(0, 10)
const todayIST = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)
export const TIMINGS = ['Advance', 'Arrears']
export const LIST_TYPES = ['Rent', 'Maintenance']

/** Months from..to, inclusive. */
export const monthsBetween = (from, to) => { const out = []; for (let p = from; p <= to && out.length < 37; p = perAdd(p, 1)) out.push(p); return out }

/** The rows for these months. timing: 'Advance' | 'Arrears' | undefined (both); types: Rent and/or Maintenance. */
export async function rentListRows({ periods, timing, types = LIST_TYPES }) {
  const today = todayIST()
  const [leases, owners, props, invoices] = await Promise.all([
    models.leases.find({ status: { $ne: 'Draft' } }).lean(), models.owners.find({}).lean(), models.properties.find({}).lean(),
    models.invoices.find({ period: { $in: periods }, type: { $in: types }, status: { $ne: 'Rejected' } }).lean(),
  ])
  const ownerById = Object.fromEntries(owners.map(o => [o._id, { ...o, id: o._id }])); const propById = Object.fromEntries(props.map(p => [p._id, p]))
  const leaseById = Object.fromEntries(leases.map(L => [L._id, L]))
  const ctx = makeCtx({ today, owners: Object.values(ownerById) })
  const timingOf = L => (L.payTiming === 'Arrears' ? 'Arrears' : 'Advance')
  const used = new Set(); const rows = []
  const invFor = (L, type, period, ownerId) => {
    const i = invoices.find(x => !used.has(x._id) && x.leaseId === L._id && x.type === type && x.period === period && (x.ownerId || L.ownerId) === ownerId)
    if (i) used.add(i._id)
    return i
  }
  const row = (L, type, period, ownerId, i, fig) => {
    const P = propById[L?.propertyId || i?.propertyId] || {}, O = ownerById[ownerId] || {}
    const v = i || fig
    return {
      period, month: perLabel(period), timing: L ? timingOf(L) : '—', release: L ? releaseDate(L, period) : '', property: P.name || '', code: P.code || '', city: P.city || '',
      lease: L?.ref || '', owner: O.name || ownerId || '', vendorCode: O.vendorCode || '', aimsService: L?.aims?.[`${ownerId}|${type}`]?.no || '', aimsVendor: L?.aims?.[`${ownerId}|${type}`]?.provider || '', pan: O.pan || '', gstin: O.gstin || '', type,
      base: +v.base || 0, gst: +v.gst || 0, tds: +v.tds || 0, net: +v.net || 0, number: i?.number || '', date: i?.date || '',
      status: i ? invState(i, today) : 'Not raised yet', srn: i?.aims?.srn || '', paidOn: i?.paidDate || '', utr: i?.utr || '', paid: i?.paidAmount ?? '',
    }
  }
  for (const L of leases) {
    if (timing && timingOf(L) !== timing) continue
    if (L.exit && L.exit.stage >= 5) continue
    const lease = { ...L, id: L._id }; const stop = terminationStopPeriod(lease)
    for (const period of periods) {
      if (period < L.start.slice(0, 7) || period > L.end.slice(0, 7) || (stop && period >= stop) || (L.exit?.effective && L.exit.effective < period + '-01')) continue
      const r = schedRow(lease, period, ctx); if (!r) continue
      const fixedMaint = L.maintType === 'Fixed monthly' && +L.maint > 0
      for (const type of types) {
        const rent = type === 'Rent'
        if (rent ? !r.ch : !fixedMaint) continue
        for (const s of rent ? r.split : maintSplit(L, r, ownerById)) {
          const base = rent ? s.rent - s.adj : s.maint
          if (!(base > 0) || !ownerById[s.ownerId]) continue
          const i = invFor(L, type, period, s.ownerId)
          const fig = i ? null : figuresFor(lease, ownerById[s.ownerId], { type, period, base, ownerId: s.ownerId, gst: s.role === 'coShare' ? 0 : rent ? s.gst : (s.mode === 'Forward' ? 1 : 0) }, today)
          rows.push(row(L, type, period, s.ownerId, i, fig))
        }
      }
    }
  }
  // raised by hand for a month the schedule does not expect (or a lease since changed): still in the list
  for (const i of invoices) {
    if (used.has(i._id)) continue
    const L = leaseById[i.leaseId]
    if (timing && (!L || timingOf(L) !== timing)) continue
    rows.push(row(L, i.type, i.period, i.ownerId || L?.ownerId, i, null))
  }
  return rows.sort((a, b) => a.period.localeCompare(b.period) || a.timing.localeCompare(b.timing) || a.property.localeCompare(b.property) || b.type.localeCompare(a.type) || a.owner.localeCompare(b.owner))
}

const COLS = [
  ['Month', 'month', 10], ['Rent paid', 'timing', 10], ['Raised on', 'release', 12, 'date'], ['Property', 'property', 30], ['Code', 'code', 12], ['City', 'city', 14],
  ['Lease', 'lease', 18], ['Vendor name', 'owner', 26], ['Vendor code', 'vendorCode', 12], ['AIMS service', 'aimsService', 18], ['AIMS vendor', 'aimsVendor', 24], ['PAN', 'pan', 12], ['GSTIN', 'gstin', 17], ['Type', 'type', 12],
  ['Amount', 'base', 12, 'inr'], ['GST', 'gst', 11, 'inr'], ['TDS', 'tds', 11, 'inr'], ['Net payable', 'net', 13, 'inr'],
  ['Invoice no.', 'number', 16], ['Invoice date', 'date', 12, 'date'], ['Status', 'status', 14], ['AIMS SRN', 'srn', 17], ['Paid on', 'paidOn', 12, 'date'], ['UTR', 'utr', 20], ['Paid amount', 'paid', 13, 'inr'],
]
const HEAD = { font: { bold: true, color: { argb: 'FFFFFFFF' } }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } } }
const INR = '#,##,##0;[Red]-#,##,##0'
const asDate = s => (s ? new Date(s + 'T00:00:00Z') : '')

function listSheet(wb, name, rows) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
  ws.columns = COLS.map(([header, key, width, kind]) => ({ header, key, width, style: kind === 'inr' ? { numFmt: INR } : kind === 'date' ? { numFmt: 'dd mmm yyyy' } : {} }))
  ws.getRow(1).eachCell(c => Object.assign(c, HEAD))
  for (const r of rows) {
    const x = ws.addRow({ ...r, release: asDate(r.release), date: asDate(r.date), paidOn: asDate(r.paidOn), paid: r.paid === '' ? null : +r.paid })
    if (r.status === 'Not raised yet') x.font = { color: { argb: 'FF8A5A00' } }
  }
  if (rows.length) {
    const t = ws.addRow({ month: 'Total', base: sum(rows, 'base'), gst: sum(rows, 'gst'), tds: sum(rows, 'tds'), net: sum(rows, 'net') })
    t.font = { bold: true }
  } else ws.addRow({ month: 'Nothing due for these months.' })
  ws.autoFilter = { from: 'A1', to: { row: 1, column: COLS.length } }
}
const sum = (rows, k) => rows.reduce((a, r) => a + (+r[k] || 0), 0)

/** Rent & deposit: one row per lease — starting rent, rent today, maintenance, security deposit and advance rent. */
async function depositSheet(wb, timing) {
  const today = todayIST()
  const [leases, owners, props] = await Promise.all([models.leases.find({ status: { $ne: 'Draft' } }).lean(), models.owners.find({}).lean(), models.properties.find({}).lean()])
  const ownerById = Object.fromEntries(owners.map(o => [o._id, o])); const propById = Object.fromEntries(props.map(p => [p._id, p]))
  const ws = wb.addWorksheet('Rent & deposit', { views: [{ state: 'frozen', ySplit: 3 }] })
  ws.getCell('A1').value = `Rent & security deposit · as on ${perLabel(today.slice(0, 7))} ${+today.slice(8)}${timing ? ` · ${timing.toLowerCase()} leases` : ''}`
  ws.getCell('A1').font = { bold: true, size: 13 }
  const C = [['Property', 30], ['Code', 12], ['City', 14], ['Lease', 18], ['Vendor name', 30], ['Vendor code', 14], ['Rent paid', 10], ['Start', 12], ['End', 12], ['Status', 12],
    ['Starting rent', 13], ['Current rent', 13], ['Escalation', 20], ['Maintenance', 13], ['Security deposit', 15], ['Deposit adjusted', 15], ['Deposit held', 14], ['Advance rent', 13]]
  ws.getRow(3).values = C.map(c => c[0]); ws.getRow(3).eachCell(c => Object.assign(c, HEAD))
  ws.columns = C.map(([, width]) => ({ width }))
  const money = [11, 12, 14, 15, 16, 17, 18], dates = [8, 9]
  const list = leases.filter(L => !timing || (L.payTiming === 'Arrears' ? 'Arrears' : 'Advance') === timing)
    .map(L => ({ L: { ...L, id: L._id }, P: propById[L.propertyId] || {} }))
    .sort((a, b) => (a.P.name || '').localeCompare(b.P.name || '') || (a.L.start || '').localeCompare(b.L.start || ''))
  const tot = Array(C.length + 1).fill(0)
  for (const { L, P } of list) {
    const os = allLeaseOwners(L).map(o => ownerById[o.ownerId]).filter(Boolean)
    const end = L.exit?.effective && L.exit.effective < L.end ? L.exit.effective : L.end
    const ended = (L.exit && L.exit.stage >= 5) || (end && end < today)
    const rs = L.start ? rentStartOf(L) : ''
    const at = !rs ? '' : today < rs ? rs : end && today > end ? end : today
    const startRent = rs ? Math.round(rentAt(L, rs)) : 0, curRent = at ? Math.round(rentAt(L, at)) : 0
    const maint = L.maintType === 'Fixed monthly' ? Math.round(L.maintEsc && at ? escAmt(L, L.maint, at) : +L.maint || 0) : 0
    const dep = +L.deposit || 0, adj = depAdjusted(L)
    const esc = +L.escPct ? `${+L.escPct}%` : +L.escAdd ? `₹${(+L.escAdd).toLocaleString('en-IN')}` : ''
    const vals = [P.name || '', P.code || '', P.city || '', L.ref || '', os.map(o => o.name).join(', '), os.map(o => o.vendorCode).filter(Boolean).join(', '),
      L.payTiming === 'Arrears' ? 'Arrears' : 'Advance', asDate(L.start), asDate(end), ended ? 'Ended' : today < (L.start || '') ? 'Not started' : 'Running',
      startRent, curRent, esc ? `${esc} every ${+L.escEvery || 12} months` : 'None', maint, dep, adj, dep - adj, +L.advanceRent || 0]
    const row = ws.addRow(vals)
    for (const c of money) { row.getCell(c).numFmt = INR; if (!ended) tot[c] += +vals[c - 1] || 0 }
    for (const c of dates) row.getCell(c).numFmt = 'dd mmm yyyy'
    if (ended) row.font = { color: { argb: 'FF888888' } }
  }
  if (!list.length) ws.addRow(['No leases.'])
  const running = list.filter(({ L }) => !((L.exit && L.exit.stage >= 5) || ((L.exit?.effective && L.exit.effective < L.end ? L.exit.effective : L.end) < today))).length
  const t = ws.addRow(['Total (running leases)', '', '', `${running} lease${running === 1 ? '' : 's'}`, '', '', '', '', '', '', ...money.map(c => tot[c]).slice(0, 2), '', ...money.slice(2).map(c => tot[c])])
  t.font = { bold: true }; for (const c of money) t.getCell(c).numFmt = INR
  t.eachCell(c => { c.border = { top: { style: 'thin' }, bottom: { style: 'double' } } })
  ws.autoFilter = { from: 'A3', to: { row: 3, column: C.length } }
}

/** The workbook. */
export async function rentListWorkbook({ periods, timing, types }) {
  const rows = await rentListRows({ periods, timing, types })
  const wb = new ExcelJS.Workbook(); wb.creator = 'TruSpace'; wb.created = new Date()
  // Summary: one row per month, property and vendor — rent and maintenance side by side — and the full amount at the end
  const ws = wb.addWorksheet('Summary', { views: [{ state: 'frozen', ySplit: 3 }] })
  ws.getCell('A1').value = `Rent & maintenance · ${perLabel(periods[0])}${periods.length > 1 ? ` – ${perLabel(periods.at(-1))}` : ''}${timing ? ` · ${timing.toLowerCase()} leases` : ''}`
  ws.getCell('A1').font = { bold: true, size: 13 }
  const SUM = [['Month', 10], ['Rent paid', 10], ['Raised on', 12], ['Property', 30], ['Code', 12], ['City', 14], ['Lease', 18], ['Vendor name', 26], ['Vendor code', 12], ['AIMS vendor', 24], ['PAN', 12], ['GSTIN', 17],
    ['Rent', 12], ['Maintenance', 13], ['GST', 11], ['TDS', 11], ['Net payable', 13], ['Invoices', 22], ['Status', 16]]
  ws.getRow(3).values = SUM.map(c => c[0]); ws.getRow(3).eachCell(c => Object.assign(c, HEAD))
  ws.columns = SUM.map(([, width]) => ({ width }))
  const money = [13, 14, 15, 16, 17]
  const groups = new Map()
  for (const x of rows) { const k = [x.period, x.timing, x.lease, x.property, x.owner].join('|'); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x) }
  for (const g of groups.values()) {
    const x = g[0], st = [...new Set(g.map(y => y.status))]
    const row = ws.addRow([x.month, x.timing, asDate(x.release), x.property, x.code, x.city, x.lease, x.owner, x.vendorCode, [...new Set(g.map(y => y.aimsVendor).filter(Boolean))].join(', '), x.pan, x.gstin,
      sum(g.filter(y => y.type === 'Rent'), 'base'), sum(g.filter(y => y.type === 'Maintenance'), 'base'), sum(g, 'gst'), sum(g, 'tds'), sum(g, 'net'), g.map(y => y.number).filter(Boolean).join(', '), st.join(' / ')])
    row.getCell(3).numFmt = 'dd mmm yyyy'; for (const c of money) row.getCell(c).numFmt = INR
    if (st.length === 1 && st[0] === 'Not raised yet') row.font = { color: { argb: 'FF8A5A00' } }
  }
  if (!rows.length) ws.addRow(['Nothing due for these months.'])
  const t = ws.addRow(['Total', '', '', `${groups.size} line${groups.size === 1 ? '' : 's'}`, '', '', '', '', '', '', '', '', sum(rows.filter(y => y.type === 'Rent'), 'base'), sum(rows.filter(y => y.type === 'Maintenance'), 'base'), sum(rows, 'gst'), sum(rows, 'tds'), sum(rows, 'net')])
  t.font = { bold: true }; for (const c of money) t.getCell(c).numFmt = INR
  t.eachCell(c => { c.border = { top: { style: 'thin' }, bottom: { style: 'double' } } })
  ws.autoFilter = { from: 'A3', to: { row: 3, column: SUM.length } }
  for (const tm of TIMINGS) if (!timing || timing === tm) listSheet(wb, tm, rows.filter(r => r.timing === tm))
  const other = rows.filter(r => !TIMINGS.includes(r.timing))
  if (other.length) listSheet(wb, 'Lease not found', other)
  await depositSheet(wb, timing)
  return { buf: Buffer.from(await wb.xlsx.writeBuffer()), rows }
}

export { perEnd }
