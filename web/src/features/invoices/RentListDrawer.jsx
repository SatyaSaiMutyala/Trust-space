/* Rent & invoices → Download rent list: an Excel list of the rent and maintenance due in the months chosen — one month
   or a range — for advance leases (raised on the 1st), arrears leases (raised on the month's last day) or both, with
   each one's invoice, status, AIMS SRN and payment, or "Not raised yet" (backend services/rentList.js). */
import { useState } from 'react'
import Box from '@mui/material/Box'
import { closeDrawer, toast } from '../../store/store'
import { callApi } from '../../app/store'
import { TODAY, perAdd, perLabel } from '../../domain/utils'
import DrawerLayout from '../../components/app/DrawerLayout'
import { Btn, Panel } from '../../components/ui/Layout'

const thisMonth = TODAY.slice(0, 7)
const fyStart = p => { const y = +p.slice(0, 4), m = +p.slice(5, 7); return `${m >= 4 ? y : y - 1}-04` }
const chip = on => ({ font: 'inherit', fontSize: 13, px: 1.4, py: 0.6, borderRadius: 99, cursor: 'pointer', border: '1.5px solid', borderColor: on ? 'var(--accent, #1d7a3e)' : 'var(--line)', bgcolor: on ? 'color-mix(in srgb, var(--accent, #1d7a3e) 12%, var(--surface))' : 'var(--surface)', fontWeight: on ? 600 : 400, color: 'inherit' })
const monthInput = { font: 'inherit', padding: '6px 8px', border: '1px solid var(--line)', borderRadius: 7, background: 'var(--surface)' }
const span = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7)) + 1

export default function RentListDrawer() {
  const [from, setFrom] = useState(thisMonth)
  const [to, setTo] = useState(thisMonth)
  const [timing, setTiming] = useState('') // '' = both
  const [types, setTypes] = useState(['Rent', 'Maintenance'])
  const [busy, setBusy] = useState(false)
  const quick = {
    'This month': [thisMonth, thisMonth],
    'Next month': [perAdd(thisMonth, 1), perAdd(thisMonth, 1)],
    'Last 3 months': [perAdd(thisMonth, -2), thisMonth],
    'This financial year': [fyStart(thisMonth), perAdd(fyStart(thisMonth), 11)],
  }
  const n = from && to && to >= from ? span(from, to) : 0
  const err = !from || !to ? 'Choose both months.' : to < from ? '“To” must be the same month as “From” or later.' : n > 36 ? 'Choose at most 36 months.' : !types.length ? 'Choose rent, maintenance or both.' : ''
  const label = `${perLabel(from)}${n > 1 ? ` – ${perLabel(to)}` : ''}`

  const download = async () => {
    setBusy(true)
    try {
      const blob = await callApi('rentList', { from, to, ...(timing ? { timing } : {}), types: types.join(',') })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a'); a.href = url; a.download = `truspace-rent-list-${from}${to !== from ? '-to-' + to : ''}${timing ? '-' + timing.toLowerCase() : ''}.xlsx`
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
      toast(`Rent list for ${label} downloaded.`, 'success'); closeDrawer()
    } catch (e) { toast(e.message, 'error') } finally { setBusy(false) }
  }

  return (
    <DrawerLayout title="Download rent list" sub="An Excel list of the rent and maintenance due in the months you choose: who, how much, raised or not, and paid or not."
      footer={<><Btn onClick={closeDrawer}>Cancel</Btn><Btn primary disabled={!!err || busy} onClick={download}>{busy ? 'Preparing…' : `Download · ${label}`}</Btn></>}>
      <Panel title={<h3>1. Months</h3>} sub={n ? `${label} · ${n} month${n === 1 ? '' : 's'}` : 'Choose the months'}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mb: 1.5 }}>
          {Object.entries(quick).map(([k, [a, b]]) => <Box key={k} component="button" type="button" aria-pressed={from === a && to === b} sx={chip(from === a && to === b)} onClick={() => { setFrom(a); setTo(b) }}>{k}</Box>)}
        </Box>
        <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
          <label className="small">From <input type="month" value={from} onChange={e => setFrom(e.target.value)} style={monthInput} aria-label="From month" /></label>
          <label className="small">To <input type="month" value={to} onChange={e => setTo(e.target.value)} style={monthInput} aria-label="To month" /></label>
        </Box>
        {err ? <p className="small" style={{ color: 'var(--bad)', margin: '10px 0 0' }}>{err}</p> : null}
      </Panel>

      <Panel title={<h3>2. Leases</h3>} sub={timing === 'Advance' ? 'Advance leases only (raised on the 1st)' : timing === 'Arrears' ? 'Arrears leases only (raised on the last day of the month)' : 'Advance and arrears, on separate sheets'} sx={{ mt: 2 }}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          {[['', 'Both'], ['Advance', 'Advance'], ['Arrears', 'Arrears']].map(([v, l]) => <Box key={l} component="button" type="button" aria-pressed={timing === v} sx={chip(timing === v)} onClick={() => setTiming(v)}>{l}</Box>)}
        </Box>
      </Panel>

      <Panel title={<h3>3. What</h3>} sub={types.length ? types.join(' and ') : 'Choose at least one'} sx={{ mt: 2 }}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          {['Rent', 'Maintenance'].map(t => <Box key={t} component="button" type="button" aria-pressed={types.includes(t)} sx={chip(types.includes(t))} onClick={() => setTypes(types.includes(t) ? types.filter(x => x !== t) : [...types, t])}>{t}</Box>)}
        </Box>
      </Panel>

      <p className="small muted" style={{ margin: '16px 2px 0' }}>The file has a Summary sheet (each month’s totals for advance and arrears, rent and maintenance) and a sheet each for advance and arrears leases: property, lease, owner, amount, GST, TDS, net payable, invoice number, status, AIMS SRN and payment. Anything not raised yet is listed as “Not raised yet”, with the amount it will have.</p>
    </DrawerLayout>
  )
}
