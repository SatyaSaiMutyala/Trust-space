/* Rent & invoices → Match with Ledger Trace: rent and maintenance paid in Ledger Trace but still unpaid here. Ledger
   Trace is read for each unpaid invoice (one month before to two after its own month, because the two often file the
   same rent under different months); each is paired with its paid document there, and the ticked ones are marked paid
   with Ledger Trace's date, UTR, amount and TDS (backend services/ltMatch.js). Ledger Trace itself is never changed. */
import { useMemo, useState } from 'react'
import Box from '@mui/material/Box'
import { closeDrawer, toast } from '../../store/store'
import { callApi } from '../../app/store'
import { refreshPortfolio } from '../../app/bootstrap'
import { TODAY, perAdd, perLabel, inr, fmtD } from '../../domain/utils'
import DrawerLayout from '../../components/app/DrawerLayout'
import { Btn, Panel } from '../../components/ui/Layout'
import { StatusChip } from '../../components/ui/Status'

const lastMonth = perAdd(TODAY.slice(0, 7), -1)
const fyStart = p => { const y = +p.slice(0, 4), m = +p.slice(5, 7); return `${m >= 4 ? y : y - 1}-04` }
const chip = on => ({ font: 'inherit', fontSize: 13, px: 1.4, py: 0.6, borderRadius: 99, cursor: 'pointer', border: '1.5px solid', borderColor: on ? 'var(--accent, #1d7a3e)' : 'var(--line)', bgcolor: on ? 'color-mix(in srgb, var(--accent, #1d7a3e) 12%, var(--surface))' : 'var(--surface)', fontWeight: on ? 600 : 400, color: 'inherit' })
const monthInput = { font: 'inherit', padding: '6px 8px', border: '1px solid var(--line)', borderRadius: 7, background: 'var(--surface)' }
const NW = { whiteSpace: 'nowrap', paddingRight: 16 }
/** Ledger Trace's billing period as written there; a bare 2026-11 is shown as Nov 2026. */
const ltMonth = m => (m.months?.length ? m.months.map(perLabel).join(', ') : /^\d{4}-\d{2}$/.test(m.period || '') ? perLabel(m.period) : m.period || fmtD(m.invDate))

/** Why a pair needs a look: the month or the amount Ledger Trace has differs from ours. */
function why(r, m) {
  const out = []
  if (m.gap) out.push(`Ledger Trace files it under ${ltMonth(m)}`)
  if (m.amount !== 'net') out.push(m.amount ? `amount agrees on the ${m.amount === 'total' ? 'invoice total' : 'base'} (Ledger Trace net ${inr(m.net)}, here ${inr(r.net)})` : `amount differs: Ledger Trace ${inr(m.net)}, here ${inr(r.net)}`)
  return out.join(' · ')
}

function Rows({ rows, pick, setPick, used }) {
  const all = rows.length && rows.every(r => pick[r.id])
  const toggleAll = () => setPick(p => { const n = { ...p }; rows.forEach(r => { if (all) delete n[r.id]; else if (r.match) n[r.id] = n[r.id] || r.match.key }); return n })
  return (
    <table className="tbl" style={{ width: '100%' }}>
      <thead><tr>
        <th style={{ width: 28 }}><input type="checkbox" checked={!!all} onChange={toggleAll} aria-label="Tick all" /></th>
        <th style={{ textAlign: 'left' }}>Invoice here</th><th style={{ textAlign: 'right', paddingRight: 16 }}>Net</th><th style={{ textAlign: 'left' }}>Paid in Ledger Trace</th>
      </tr></thead>
      <tbody>{rows.map(r => {
        const key = pick[r.id] || r.match?.key
        const m = r.options.find(o => o.key === key) || r.match
        const clash = pick[r.id] && used[pick[r.id]] > 1
        return (
          <tr key={r.id}>
            <td><input type="checkbox" checked={!!pick[r.id]} onChange={e => setPick(p => { const n = { ...p }; if (e.target.checked) n[r.id] = key; else delete n[r.id]; return n })} aria-label={`Mark ${r.number} paid`} /></td>
            <td>
              <b>{r.property || r.propertyCode}</b> <span className="small muted">· {r.type} · {perLabel(r.period)}</span>
              <div className="small muted"><span className="mono">{r.number}</span> · {r.owner}{r.srn ? <> · AIMS <span className="mono">{r.srn}</span></> : null}</div>
            </td>
            <td className="num" style={NW}>{inr(r.net)}</td>
            <td>
              {r.options.length > 1 ? (
                <select value={key} onChange={e => setPick(p => ({ ...p, [r.id]: e.target.value }))} style={{ ...monthInput, padding: '3px 6px', maxWidth: '100%' }} aria-label={`Ledger Trace document for ${r.number}`}>
                  {r.options.map(o => <option key={o.key} value={o.key}>{o.ref} · {ltMonth(o)} · {inr(o.paidAmount)}{o.hand ? ' · hand entry' : ''}</option>)}
                </select>
              ) : <span className="mono">{m.ref}</span>}
              <div className="small muted">Supplier Ledger: {m.ledger}{m.hand ? ' · entered by hand' : ''}</div>
              <div className="small">Paid {fmtD(m.paidOn)} · {inr(m.paidAmount)}{m.utr ? <> · UTR <span className="mono">{m.utr}</span></> : null}{m.tds ? ` · TDS ${inr(m.tds)}` : ''}</div>
              {m.category && !m.hand ? <div className="small muted">{m.category}{m.period ? ` · ${m.period}` : ''}</div> : m.hand && m.category ? <div className="small muted">{m.category}</div> : null}
              {why(r, m) ? <div className="small" style={{ color: 'var(--warn, #8a5a00)' }}>{why(r, m)}</div> : null}
              {clash ? <div className="small" style={{ color: 'var(--bad)' }}>This entry is ticked for another invoice too.</div> : null}
            </td>
          </tr>
        )
      })}</tbody>
    </table>
  )
}

export default function LtMatchDrawer() {
  const [from, setFrom] = useState(fyStart(lastMonth))
  const [upto, setUpto] = useState(lastMonth)
  const [types, setTypes] = useState(['Rent', 'Maintenance'])
  const [withAims, setWithAims] = useState(false)
  const [busy, setBusy] = useState('')
  const [data, setData] = useState(null)
  const [pick, setPick] = useState({}) // invoice id → Ledger Trace ref
  const err = !upto ? 'Choose the month to check up to.' : from && from > upto ? '“From” must be on or before “Up to”.' : !types.length ? 'Choose rent, maintenance or both.' : ''

  const find = async (quiet = false) => {
    setBusy('find')
    try {
      const r = await callApi('ltMatch', { from, upto, types, aims: withAims })
      setData(r.data); setPick(Object.fromEntries(r.data.rows.filter(x => x.match?.sure).map(x => [x.id, x.match.key])))
      if (!quiet) toast(r.message, 'info')
    } catch (e) { toast(e.message, 'error') } finally { setBusy('') }
  }
  const rows = data?.rows || []
  const sure = rows.filter(r => r.match?.sure), check = rows.filter(r => r.match && !r.match.sure), none = rows.filter(r => !r.match)
  const used = useMemo(() => Object.values(pick).reduce((a, ref) => ({ ...a, [ref]: (a[ref] || 0) + 1 }), {}), [pick])
  const clash = Object.values(used).some(n => n > 1)
  const n = Object.keys(pick).length

  const apply = async () => {
    setBusy('apply')
    try {
      const r = await callApi('ltMatchApply', Object.entries(pick).map(([id, key]) => ({ id, key })))
      toast(r.message, r.data.failed ? 'warning' : 'success')
      await refreshPortfolio({ force: true })
      await find(true)
      if (r.data.failed) setData(d => (d ? { ...d, failed: r.data.rows.filter(x => !x.ok) } : d))
    } catch (e) { toast(e.message, 'error') } finally { setBusy('') }
  }

  return (
    <DrawerLayout title="Match with Ledger Trace" sub="Rent and maintenance already paid in Ledger Trace but still unpaid here. Tick the ones that are right and mark them paid with Ledger Trace’s date, UTR and TDS. Nothing is changed in Ledger Trace."
      footer={<><Btn onClick={closeDrawer}>Close</Btn>{data ? <Btn primary disabled={!n || clash || !!busy} onClick={apply}>{busy === 'apply' ? 'Marking paid…' : `Mark ${n} as paid`}</Btn> : null}</>}>
      <Panel title={<h3>Which invoices</h3>} sub="Unpaid rent and maintenance here, in these months">
        <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
          <label className="small">From <input type="month" value={from} onChange={e => setFrom(e.target.value)} style={monthInput} aria-label="From month" /></label>
          <label className="small">Up to <input type="month" value={upto} onChange={e => setUpto(e.target.value)} style={monthInput} aria-label="Up to month" /></label>
          {['Rent', 'Maintenance'].map(t => <Box key={t} component="button" type="button" aria-pressed={types.includes(t)} sx={chip(types.includes(t))} onClick={() => setTypes(types.includes(t) ? types.filter(x => x !== t) : [...types, t])}>{t}</Box>)}
          <Box component="button" type="button" aria-pressed={withAims} sx={chip(withAims)} onClick={() => setWithAims(!withAims)} title="Invoices sent to AIMS normally get their paid status from AIMS. Include them when AIMS has not reported them paid.">Also invoices in AIMS</Box>
          <Btn primary={!data} disabled={!!err || !!busy} onClick={() => find()}>{busy === 'find' ? 'Looking in Ledger Trace…' : data ? 'Look again' : 'Find in Ledger Trace'}</Btn>
        </Box>
        {err ? <p className="small" style={{ color: 'var(--bad)', margin: '10px 0 0' }}>{err}</p> : null}
        <p className="small muted" style={{ margin: '10px 0 0' }}>Payments are read from Ledger Trace’s Supplier Ledger — bills, payments, and journals or sheet figures entered by hand. Each owner’s ledgers are found by name, so several ledgers for one owner are all looked at. Each invoice is looked for from one month before to two months after its own month, as the two often file the same rent under different months, and matched on the amount first, then the month.</p>
      </Panel>

      {data ? (
        <>
          {data.counts.total !== undefined ? (
            <Panel title={<h3>What is looked at</h3>}>
              <p className="small" style={{ margin: 0 }}>
                {types.join(' and ')} invoices here: <b>{data.counts.total}</b> · paid <b>{data.counts.paid}</b>{data.counts.rejected ? <> · rejected {data.counts.rejected}</> : null} · unpaid <b>{data.counts.unpaid}</b>
              </p>
              <ul className="small" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                <li><b>{data.counts.inRange}</b> unpaid in {perLabel(from || upto)}{from && from !== upto ? ` – ${perLabel(upto)}` : ''}{data.counts.viaAims ? <> — of them <b>{data.counts.viaAims}</b> in AIMS{data.counts.aims ? ' (included)' : ' (left out: tick “Also invoices in AIMS” to include them)'}</> : null}</li>
                {data.counts.later ? <li><b>{data.counts.later}</b> unpaid after {perLabel(upto)} — move “Up to” to include them</li> : null}
                {data.counts.earlier ? <li><b>{data.counts.earlier}</b> unpaid before {perLabel(from)} — move “From” to include them</li> : null}
              </ul>
            </Panel>
          ) : null}
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            <StatusChip label={`${sure.length} match`} k="ok" />
            <StatusChip label={`${check.length} to check`} k="warn" />
            <StatusChip label={`${none.length} not found`} k="idle" />
          </Box>
          {data.failed?.length ? (
            <Panel title={<h3>Not done</h3>}>
              <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{data.failed.map(f => <li key={f.id}>{f.message}</li>)}</ul>
            </Panel>
          ) : null}
          {sure.length ? <Panel title={<h3>Match</h3>} sub="Same amount, same month in Ledger Trace — ticked"><Rows rows={sure} pick={pick} setPick={setPick} used={used} /></Panel> : null}
          {check.length ? <Panel title={<h3>Check these</h3>} sub="Ledger Trace has a payment, but its month or amount differs, or it was entered by hand — tick the ones that are right"><Rows rows={check} pick={pick} setPick={setPick} used={used} /></Panel> : null}
          {none.length ? (
            <Panel title={<h3>Not found in Ledger Trace</h3>} sub="Left unpaid here">
              <table className="tbl" style={{ width: '100%' }}>
                <thead><tr><th style={{ textAlign: 'left' }}>Invoice here</th><th style={{ textAlign: 'right', paddingRight: 16 }}>Net</th><th style={{ textAlign: 'left' }}>Why</th></tr></thead>
                <tbody>{none.map(r => (
                  <tr key={r.id}>
                    <td><b>{r.property || r.propertyCode}</b> <span className="small muted">· {r.type} · {perLabel(r.period)}</span><div className="small muted"><span className="mono">{r.number}</span> · {r.owner}{r.srn ? <> · AIMS <span className="mono">{r.srn}</span></> : null}</div></td>
                    <td className="num" style={NW}>{inr(r.net)}</td>
                    <td className="small">{r.note}</td>
                  </tr>
                ))}</tbody>
              </table>
            </Panel>
          ) : null}
          {!rows.length ? <p className="small muted" style={{ margin: 0 }}>No unpaid {types.join(' or ').toLowerCase()} invoices in {perLabel(from || upto)}{from && from !== upto ? ` – ${perLabel(upto)}` : ''}.</p> : null}
        </>
      ) : null}
    </DrawerLayout>
  )
}
