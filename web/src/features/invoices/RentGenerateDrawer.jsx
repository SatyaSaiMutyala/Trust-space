/* Generate rent & maintenance (Rent & invoices → Generate rent & maintenance). Nothing is created until "Generate" at
   the bottom is pressed. Choose what to raise (rent, maintenance — a separate invoice, for leases with fixed monthly
   maintenance — or both), the months (any earlier month too) with the invoice date for each (blank = the release day: the 1st for advance leases, the last day of the month for
   arrears leases; any date, earlier ones too), and every owner or chosen ones. The server skips anything already invoiced, draft leases, rent-free months
   and closed terminations, and says why. When invoices are raised the drawer closes (the toast says what was raised);
   when nothing is raised it stays open with the reasons. */
import { useMemo, useState } from 'react'
import Box from '@mui/material/Box'
import { S, prop, closeDrawer, toast } from '../../store/store'
import { callApi } from '../../app/store'
import { refreshPortfolio } from '../../app/bootstrap'
import { TODAY, perAdd, perLabel, perRange, fy, inr, fmtD } from '../../domain/utils'
import { leasesOfOwner, leaseState, ownerShare, billable } from '../../domain/lease'
import DrawerLayout from '../../components/app/DrawerLayout'
import { Btn, Panel } from '../../components/ui/Layout'
import { useAimsConfigQuery } from '../../app/api'

const thisMonth = TODAY.slice(0, 7)
/** This owner's own monthly maintenance on the lease (their share of the fixed monthly amount, as set per owner on the
 *  lease) — 0 when the lease has none or their share is 0 (e.g. co-owners where only one is paid maintenance). */
const maintOf = (L, oid) => !(L.maintType === 'Fixed monthly' && +L.maint > 0) ? 0 : L.maintTo ? (L.maintTo === oid ? +L.maint : 0) : Math.round(+L.maint * ownerShare(L, oid, 'maint', thisMonth))
const fyStart = p => { const y = +p.slice(0, 4), m = +p.slice(5, 7); return `${m >= 4 ? y : y - 1}-04` }

const chip = on => ({ font: 'inherit', fontSize: 13, px: 1.4, py: 0.6, borderRadius: 99, cursor: 'pointer', border: '1.5px solid', borderColor: on ? 'var(--accent, #1d7a3e)' : 'var(--line)', bgcolor: on ? 'color-mix(in srgb, var(--accent, #1d7a3e) 12%, var(--surface))' : 'var(--surface)', fontWeight: on ? 600 : 400, color: 'inherit', '&:disabled': { opacity: 0.55, cursor: 'not-allowed' } })

export default function RentGenerateDrawer() {
  // months: the last 12 and next month, newest first; anything earlier can be added with the month picker
  const offered = useMemo(() => Array.from({ length: 13 }, (_, i) => perAdd(thisMonth, 1 - i)), [])
  const [picks, setMonths] = useState([thisMonth])
  const [types, setTypes] = useState(['Rent', 'Maintenance'])
  const [extra, setExtra] = useState('')
  const [dates, setDates] = useState({}) // month → one invoice date for every lease; blank = each lease's release day
  const [everyone, setEveryone] = useState(true)
  const [chosen, setChosen] = useState([])
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const aims = useAimsConfigQuery().data?.data

  // what there is to raise in each month, and what is raised already: a month with nothing left cannot be chosen again
  const all = useMemo(() => billable([...new Set([...offered, ...picks])]), [offered, picks])
  const ofMonth = p => all.filter(r => r.period === p && types.includes(r.type))
  const monthDone = p => { const r = ofMonth(p); return r.length > 0 && r.every(x => x.inv) }
  const months = picks.filter(p => !monthDone(p))
  const inMonths = months.flatMap(ofMonth)
  const ownerDone = id => { const r = inMonths.filter(x => x.ownerId === id); return r.length > 0 && r.every(x => x.inv) }

  // owners with a lease that is not a draft (co-owners and co-shares included); maintenance only → only owners with a
  // share of fixed monthly maintenance on such a lease (the only maintenance that is generated)
  const maintOnly = types.length === 1 && types[0] === 'Maintenance'
  const owners = useMemo(() => S.owners.map(o => {
    const mine = leasesOfOwner(o.id); const ls = [...mine, ...S.leases.filter(L => L.maintTo === o.id && !mine.includes(L))] // incl. leases whose maintenance is paid to them
      .filter(L => L.status !== 'Draft' && (maintOf(L, o.id) > 0 || (!maintOnly && mine.includes(L))))
    return { id: o.id, name: o.name, vendor: o.vendorCode || '', party: o.party, pan: o.pan || '', places: ls.map(L => `${prop(L.propertyId)?.name || L.propertyId} (${leaseState(L)})${maintOnly ? ` · maintenance ${inr(maintOf(L, o.id))}/month${maintOf(L, o.id) < +L.maint ? ` (their share of ${inr(+L.maint)})` : ''}` : ''}`).join(', '), n: ls.length }
  }).filter(o => o.n).sort((a, b) => a.name.localeCompare(b.name)), [maintOnly])
  const picked = chosen.filter(id => owners.some(o => o.id === id) && !ownerDone(id)) // owners hidden by the filter, or invoiced already, are not sent
  const shown = owners.filter(o => !q || `${o.name} ${o.vendor} ${o.pan} ${o.places}`.toLowerCase().includes(q.toLowerCase()))
  const dateOf = p => dates[p] || ''

  const toggle = (list, set, v) => set(list.includes(v) ? list.filter(x => x !== v) : [...list, v])
  const quick = {
    'This month': [thisMonth],
    'Last 3 months': [0, 1, 2].map(i => perAdd(thisMonth, -i)),
    'This financial year': Array.from({ length: 12 }, (_, i) => perAdd(fyStart(thisMonth), i)).filter(p => p <= thisMonth),
  }
  const mine = inMonths.filter(r => everyone || picked.includes(r.ownerId))
  const left = mine.filter(r => !r.inv).length, raised = mine.length - left
  const ready = !result?.created?.length && (!mine.length || left > 0) && months.length > 0 && types.length > 0 && (everyone || picked.length > 0)

  const run = async () => {
    setBusy(true); setResult(null)
    try {
      const sorted = [...months].sort()
      const custom = Object.fromEntries(sorted.filter(p => dates[p]).map(p => [p, dates[p]]))
      const body = { periods: sorted, types, ...(Object.keys(custom).length ? { dates: custom } : {}), ...(everyone ? {} : { ownerIds: picked }) }
      const r = await callApi('invoicesGenerate', body)
      toast(r.message, r.data?.created?.length ? 'success' : 'info')
      // some did not reach AIMS: stay open and show which, and why
      if (r.data?.created?.some(c => /^not sent/.test(c.aims || ''))) { setResult({ message: r.message, ...r.data }); return }
      // invoices raised → close and show them; nothing raised → stay open with the reasons
      if (r.data?.created?.length) { await done(); return }
      setResult({ message: r.message, ...r.data })
    } catch (e) { toast(e.message, 'error') } finally { setBusy(false) }
  }
  const done = async () => { closeDrawer(); await refreshPortfolio({ force: true }) }

  const created = result?.created || []
  const skipped = (result?.skipped || []).filter(s => s.reason !== 'Already invoiced')
  const already = (result?.skipped || []).length - skipped.length

  return (
    <DrawerLayout title="Generate rent & maintenance" sub="Choose what to raise, the months, the invoice dates and the owners, then press Generate. Nothing is created before that, and anything already invoiced is skipped."
      footer={<>
        <Btn onClick={done}>{result ? 'Done' : 'Cancel'}</Btn>
        <Btn primary disabled={!ready || busy} onClick={run}>{busy ? 'Generating…' : `Generate ${types.length === 1 ? types[0].toLowerCase() + ' · ' : ''}${months.length > 1 ? `${months.length} months` : months[0] ? perLabel(months[0]) : ''}${everyone ? ' · all owners' : ` · ${picked.length} owner${picked.length === 1 ? '' : 's'}`}`}</Btn>
      </>}>
      <Panel title={<h3>1. What to raise</h3>} sub={types.length ? types.join(' and ') + ' — a separate invoice each' : 'Choose at least one'}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          {['Rent', 'Maintenance'].map(t => <Box key={t} component="button" type="button" aria-pressed={types.includes(t)} sx={chip(types.includes(t))} onClick={() => toggle(types, setTypes, t)}>{t}</Box>)}
        </Box>
        <p className="small muted" style={{ margin: '10px 0 0' }}>Maintenance is raised only for leases with “Fixed monthly” maintenance, for each owner’s share; TDS only where the lease ticks TDS on maintenance.{aims?.on ? ` From ${perLabel(aims.from)}, rent and maintenance go to AIMS as service receipts, and their status comes back here.` : ''}</p>
      </Panel>

      <Panel title={<h3>2. Months</h3>} sub={months.length ? [...months].sort().map(perLabel).join(', ') : 'Choose at least one month'}>
        {raised ? <p className="small muted" style={{ margin: '0 0 10px' }}>{left ? `${left} still to raise. ${raised} already raised and will not be raised again.` : 'All raised already.'}</p> : null}
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mb: 1.5 }}>
          {Object.entries(quick).map(([label, list]) => <Box key={label} component="button" type="button" sx={chip(false)} onClick={() => setMonths(list)}>{label}</Box>)}
          <Box component="button" type="button" sx={chip(false)} onClick={() => setMonths([])}>Clear</Box>
        </Box>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          {offered.map(p => <Box key={p} component="button" type="button" aria-pressed={months.includes(p)} sx={chip(months.includes(p))} disabled={monthDone(p)} title={monthDone(p) ? 'Already invoiced' : undefined} onClick={() => toggle(months, setMonths, p)}>{perLabel(p)}{monthDone(p) ? ' ✓ invoiced' : p > thisMonth ? ' (next)' : ''}</Box>)}
          {picks.filter(p => !offered.includes(p)).map(p => <Box key={p} component="button" type="button" aria-pressed={!monthDone(p)} sx={chip(!monthDone(p))} onClick={() => toggle(picks, setMonths, p)}>{perLabel(p)}{monthDone(p) ? ' ✓ invoiced' : ''} ✕</Box>)}
        </Box>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mt: 1.5, flexWrap: 'wrap' }}>
          <span className="small muted">Any other month:</span>
          <input type="month" value={extra} onChange={e => setExtra(e.target.value)} style={{ font: 'inherit', padding: '5px 8px', border: '1px solid var(--line)', borderRadius: 7 }} aria-label="Any other month" />
          <Btn sm disabled={!extra || picks.includes(extra)} onClick={() => { setMonths([...months, extra]); setExtra('') }}>Add</Btn>
          <span className="small muted">FY {fy(thisMonth + '-01')} runs from {perLabel(fyStart(thisMonth))}.</span>
        </Box>
      </Panel>

      <Panel title={<h3>3. Invoice date</h3>} sub="The date printed on each invoice. Leave blank for the usual day: the 1st for leases paid in advance, the last day of the month for leases paid in arrears. Or set one date for all; earlier ones work too." sx={{ mt: 2 }}>
        {months.length ? (
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 1.25 }}>
            {[...months].sort().map(p => (
              <Box key={p} component="label" sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.25, py: 0.75, border: '1px solid var(--line)', borderRadius: '10px', bgcolor: 'var(--surface)' }}>
                <b style={{ minWidth: 70 }}>{perLabel(p)}</b>
                <input type="date" value={dateOf(p)} onChange={e => setDates({ ...dates, [p]: e.target.value })} aria-label={`Invoice date for ${perLabel(p)}`} style={{ flex: 1, font: 'inherit', padding: '4px 6px', border: '1px solid var(--line)', borderRadius: 7 }} />
              </Box>
            ))}
          </Box>
        ) : <p className="small muted" style={{ margin: 0 }}>Choose a month first.</p>}
      </Panel>

      <Panel title={<h3>4. Owners</h3>} sub={everyone ? `Every owner with a running lease${maintOnly ? ' and fixed monthly maintenance' : ''} (${owners.length})` : `${picked.length} of ${owners.length} chosen${maintOnly ? ' · only owners with fixed monthly maintenance are listed' : ''}`} sx={{ mt: 2 }}>
        <Box sx={{ display: 'flex', gap: 1, mb: 1.5, flexWrap: 'wrap' }}>
          <Box component="button" type="button" aria-pressed={everyone} sx={chip(everyone)} onClick={() => setEveryone(true)}>All owners</Box>
          <Box component="button" type="button" aria-pressed={!everyone} sx={chip(!everyone)} onClick={() => setEveryone(false)}>Choose owners</Box>
        </Box>
        {everyone ? <p className="small muted" style={{ margin: 0 }}>One invoice per owner for each of their running leases, for each month chosen. Co-shares get a payment voucher.</p> : (
          <>
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 1, flexWrap: 'wrap' }}>
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search owner, vendor code, PAN or property" aria-label="Search owners" style={{ flex: 1, minWidth: 200, font: 'inherit', padding: '7px 10px', border: '1px solid var(--line)', borderRadius: 7 }} />
              <Btn sm onClick={() => setChosen([...new Set([...chosen, ...shown.filter(o => !ownerDone(o.id)).map(o => o.id)])])}>Select shown</Btn>
              <Btn sm onClick={() => setChosen([])} disabled={!picked.length}>Clear</Btn>
            </Box>
            <Box sx={{ border: '1px solid var(--line)', borderRadius: '10px', maxHeight: 320, overflowY: 'auto' }}>
              {shown.map((o, i) => (
                <Box component="label" key={o.id} sx={{ display: 'flex', gap: 1.25, alignItems: 'flex-start', px: 1.5, py: 1, borderTop: i ? '1px solid var(--line)' : 0, cursor: 'pointer', '&:hover': { bgcolor: 'color-mix(in srgb, var(--line) 30%, transparent)' } }}>
                  <input type="checkbox" checked={picked.includes(o.id)} disabled={ownerDone(o.id)} onChange={() => toggle(chosen, setChosen, o.id)} style={{ marginTop: 3, width: 16, height: 16 }} />
                  <span style={{ flex: 1, minWidth: 0 }}><b>{o.name}</b> <span className="muted small mono">{o.vendor || 'No vendor code'}</span>{o.party === 'Co-share' ? <span className="small muted"> · co-share</span> : null}{ownerDone(o.id) ? <span className="small" style={{ color: 'var(--accent, #1d7a3e)', fontWeight: 600 }}> · ✓ already invoiced</span> : null}<br /><span className="small muted">{o.places}</span></span>
                </Box>
              ))}
              {!shown.length ? <p className="small muted" style={{ margin: 12 }}>{q ? `No owner matches “${q}”.` : maintOnly ? 'No owner has fixed monthly maintenance. Set it on the lease (Maintenance → Fixed monthly, with the amount).' : 'No owners with a running lease.'}</p> : null}
            </Box>
          </>
        )}
      </Panel>

      {result ? (
        <Panel title={<h3>Result</h3>} sub={result.message} sx={{ mt: 2 }}>
          {created.length ? (
            <table className="tbl" style={{ width: '100%' }}>
              <thead><tr><th>Period</th><th>Type</th><th>Invoice</th><th>Date</th><th>Lease</th><th>Owner</th><th>Vendor code</th><th style={{ textAlign: 'right' }}>Net</th>{created.some(c => c.aims) ? <th>AIMS</th> : null}</tr></thead>
              <tbody>{created.map(c => <tr key={c.id}><td style={{ whiteSpace: 'nowrap' }}>{perRange(c.period || result.period)}</td><td>{c.type || 'Rent'}</td><td className="mono">{c.number}</td><td style={{ whiteSpace: 'nowrap' }}>{fmtD(c.date)}</td><td>{c.leaseRef}</td><td>{c.owner}</td><td className="mono small">{c.vendorCode || '—'}</td><td style={{ textAlign: 'right' }}>{inr(c.net)}</td>{created.some(x => x.aims) ? <td className="small">{c.aims || '—'}</td> : null}</tr>)}</tbody>
            </table>
          ) : <p className="small muted" style={{ margin: 0 }}>No new invoices.</p>}
          {skipped.length ? (
            <>
              <h4 style={{ margin: '14px 0 6px' }}>Not generated</h4>
              <table className="tbl" style={{ width: '100%' }}>
                <thead><tr><th>Month</th><th>Type</th><th>Lease</th><th>Owner</th><th>Why</th></tr></thead>
                <tbody>{skipped.map((s, i) => <tr key={i}><td>{perLabel(s.period || result.period)}</td><td>{s.type || '—'}</td><td>{s.leaseRef}</td><td>{s.owner || '—'}</td><td>{s.reason}</td></tr>)}</tbody>
              </table>
            </>
          ) : null}
          {already ? <p className="small muted" style={{ margin: '10px 0 0' }}>{already} already invoiced before, left as they were.</p> : null}
        </Panel>
      ) : null}
    </DrawerLayout>
  )
}
