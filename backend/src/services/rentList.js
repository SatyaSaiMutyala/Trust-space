/*
 * Rent & maintenance list (Rent & invoices → Download rent list): for each month chosen, every rent and maintenance that
 * is due — advance leases (raised on the 1st) and arrears leases (raised on the month's last day) — one row per lease,
 * owner and type, the way the generator raises them (services/invoiceGenerator.js). Each row carries its invoice when it
 * is raised (number, status, AIMS SRN, payment); one not raised yet shows the figures it will have. Invoices raised by
 * hand for a month the schedule no longer expects are listed too, so the totals match the register.
 *
 * Excel: Summary (month × advance/arrears × rent/maintenance), then an Advance sheet and an Arrears sheet.
 */
import ExcelJS from 'exceljs'
import { models } from '../models/index.js'
import { makeCtx, schedRow, terminationStopPeriod, invState } from '../../../shared/calc/index.js'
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
      lease: L?.ref || '', owner: O.name || ownerId || '', pan: O.pan || '', gstin: O.gstin || '', type,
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
  ['Lease', 'lease', 18], ['Owner', 'owner', 26], ['PAN', 'pan', 12], ['GSTIN', 'gstin', 17], ['Type', 'type', 12],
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

/** The workbook. */
export async function rentListWorkbook({ periods, timing, types }) {
  const rows = await rentListRows({ periods, timing, types })
  const wb = new ExcelJS.Workbook(); wb.creator = 'TruSpace'; wb.created = new Date()
  const ws = wb.addWorksheet('Summary', { views: [{ state: 'frozen', ySplit: 3 }] })
  ws.getCell('A1').value = `Rent & maintenance · ${perLabel(periods[0])}${periods.length > 1 ? ` – ${perLabel(periods.at(-1))}` : ''}${timing ? ` · ${timing.toLowerCase()} leases` : ''}`
  ws.getCell('A1').font = { bold: true, size: 13 }
  ws.getRow(3).values = ['Month', 'Rent paid', 'Type', 'Count', 'Amount', 'GST', 'TDS', 'Net payable', 'Raised', 'Not raised yet', 'Paid']
  ws.getRow(3).eachCell(c => Object.assign(c, HEAD))
  ws.columns = [12, 11, 13, 8, 14, 12, 12, 14, 9, 14, 8].map(width => ({ width }))
  for (const p of periods) for (const tm of TIMINGS) for (const ty of types) {
    const g = rows.filter(r => r.period === p && r.timing === tm && r.type === ty)
    if (!g.length) continue
    const x = ws.addRow([perLabel(p), tm, ty, g.length, sum(g, 'base'), sum(g, 'gst'), sum(g, 'tds'), sum(g, 'net'), g.filter(r => r.number).length, g.filter(r => !r.number).length, g.filter(r => r.status === 'Paid').length])
    for (const c of [5, 6, 7, 8]) x.getCell(c).numFmt = INR
  }
  const t = ws.addRow(['Total', '', '', rows.length, sum(rows, 'base'), sum(rows, 'gst'), sum(rows, 'tds'), sum(rows, 'net'), rows.filter(r => r.number).length, rows.filter(r => !r.number).length, rows.filter(r => r.status === 'Paid').length])
  t.font = { bold: true }; for (const c of [5, 6, 7, 8]) t.getCell(c).numFmt = INR
  for (const tm of TIMINGS) if (!timing || timing === tm) listSheet(wb, tm, rows.filter(r => r.timing === tm))
  const other = rows.filter(r => !TIMINGS.includes(r.timing))
  if (other.length) listSheet(wb, 'Lease not found', other)
  return { buf: Buffer.from(await wb.xlsx.writeBuffer()), rows }
}

export { perEnd }
