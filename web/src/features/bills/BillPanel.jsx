/* The bill part of the invoice drawer for electricity, water and repair bills: readings and charges (or the repair and its
   documents), the checks against the connection and earlier bills, and the units of the last bills. */
import { useState } from 'react'
import Box from '@mui/material/Box'
import { S } from '../../store/store'
import { openTicket } from '../../store/actions'
import { inr, fmtD, perLabel } from '../../domain/utils'
import { Panel, Btn, ActLink } from '../../components/ui/Layout'
import { StatusChip } from '../../components/ui/Status'
import { TextInput, SelectInput } from '../../components/form/Fields'
import { connOf, figuresOf, checksOf, metered, flat, unitLabel, billUnits, SETTLE, returnBill } from './bills'

const n0 = v => Number(v || 0).toLocaleString('en-IN')
const r2 = v => '₹' + Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })
const Row = ({ l, v, strong, tone }) => <tr style={tone ? { color: tone } : undefined}><td style={{ padding: '6px 0', borderBottom: '1px dashed var(--line)', fontWeight: strong ? 600 : 400 }}>{l}</td><td className="num" style={{ padding: '6px 0', borderBottom: '1px dashed var(--line)', textAlign: 'right', fontWeight: strong ? 600 : 400, fontSize: strong ? 16 : undefined }}>{v}</td></tr>
const Tiles = ({ items }) => (
  <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${items.length},minmax(0,1fr))`, border: '1px solid var(--line)', borderRadius: '10px', overflow: 'hidden' }}>
    {items.map(([l, v], k) => <Box key={l} sx={{ p: 1.5, borderRight: k < items.length - 1 ? '1px solid var(--line)' : 0, bgcolor: k === items.length - 1 ? 'color-mix(in srgb,var(--ok) 10%,transparent)' : undefined }}><div className="eyebrow">{l}</div><div className="mono" style={{ fontSize: 18 }}>{v}</div></Box>)}
  </Box>
)
export function Checks({ i }) {
  const ck = checksOf(i)
  const C = { ok: ['var(--ok)', '✓'], bad: ['var(--bad)', '!'], warn: ['var(--warn)', '!'] }
  return (
    <Panel title={<h3>Checks</h3>}>
      {ck.map(([k, t], n) => <Box key={n} sx={{ display: 'flex', gap: 1.25, py: .75, alignItems: 'flex-start', fontSize: 13.5 }}><Box component="i" sx={{ fontStyle: 'normal', width: 20, height: 20, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 12, flex: 'none', color: '#fff', bgcolor: C[k][0] }}>{C[k][1]}</Box><span>{t}</span></Box>)}
    </Panel>
  )
}

function History({ i, c }) {
  const hist = S.invoices.filter(x => x.reading?.connectionId === i.reading.connectionId && x.status !== 'Rejected' && x.period <= i.period).sort((a, b) => a.period.localeCompare(b.period)).slice(-6)
  if (hist.length < 2 || flat(c)) return null
  const u = x => billUnits(x.reading, c), mx = Math.max(...hist.map(u), 1)
  return (
    <Panel title={<h3>Units, last {hist.length} bills ({unitLabel(i.type, c)})</h3>}>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-end', height: 96, borderBottom: '1px solid var(--line)', mt: 3 }}>
        {hist.map(x => <Box key={x.id} sx={{ flex: 1, position: 'relative', minHeight: 3, borderRadius: '4px 4px 0 0', height: `${Math.round(u(x) / mx * 100)}%`, bgcolor: x.id === i.id ? 'var(--accent)' : 'color-mix(in srgb,var(--accent) 35%,transparent)' }}><Box component="span" sx={{ position: 'absolute', top: -17, left: 0, right: 0, textAlign: 'center', fontSize: 11, fontFamily: 'var(--f-mono)', color: 'var(--muted)' }}>{n0(u(x))}</Box></Box>)}
      </Box>
      <Box sx={{ display: 'flex', gap: 1 }}>{hist.map(x => <Box key={x.id} component="span" sx={{ flex: 1, textAlign: 'center', fontSize: 11, fontFamily: 'var(--f-mono)', color: 'var(--muted)', pt: .5 }}>{perLabel(x.period)}</Box>)}</Box>
    </Panel>
  )
}

export function UtilityPanel({ i }) {
  const R = i.reading, c = connOf(R.connectionId), x = figuresOf(i), u = unitLabel(i.type, c)
  return (
    <>
      <Panel title={<h3>{c ? `${c.provider || c.basis} · ${c.no}` : 'Connection removed'}</h3>} sub={`${perLabel(i.period)} · bill ${R.billNo || '—'} dated ${fmtD(i.date)} · due ${fmtD(i.dueDate)}${c?.paidAs ? ' · ' + c.paidAs : ''}`}>
        {metered(c) ? <Tiles items={[['Previous', n0(R.open)], ['Present', n0(R.close)], ['Units consumed', `${n0(x.units)} ${u}`]]} />
          : <Tiles items={[['Basis', c?.basis || '—'], [flat(c) ? 'Charge' : 'Units', flat(c) ? 'Flat' : `${n0(x.units)} ${u}`]]} />}
        <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 12, fontSize: 13.5 }}><tbody>
          <Row l={flat(c) ? 'Monthly charge' : `Consumption · ${n0(x.units)} ${u} × ${r2(R.rate)}`} v={inr(x.cons)} />
          <Row l="Fixed charges" v={inr(x.fixed)} />
          <Row l={`Taxes, duty and cess · ${+R.taxPct || 0}%`} v={inr(x.tax)} />
          <Row l="Bill amount" v={inr(x.sub)} />
          <Row l={<>Minimum amount payable {x.minApplied ? <StatusChip k="info" label="applied, the bill is below the minimum" /> : null}</>} v={x.min ? inr(x.min) : '–'} />
          <Row l="Arrears / adjustments" v={inr(x.arrears)} />
          <Row l={`Payable by ${fmtD(i.dueDate)}`} v={inr(x.total)} strong />
          <Row l="All-in cost per unit" v={x.perUnit ? `${r2(x.perUnit)} / ${u}` : '–'} />
        </tbody></table>
      </Panel>
      <Checks i={i} />
      <History i={i} c={c} />
    </>
  )
}

/** Repair bill: the work, its ticket and documents, the amounts; staff verifying it set the approved amount here. */
export function RepairPanel({ i, approve }) {
  const X = i.repair, x = figuresOf(i), t = X.ticketId && S.tickets.find(k => k.id === X.ticketId)
  const f = i.files || [], ph = f.filter(v => v.tag === 'photo').length
  return (
    <>
      <Panel title={<h3>{X.category || 'Repair'}</h3>} sub={X.work}>
        <Box sx={{ display: 'flex', gap: .75, flexWrap: 'wrap', mb: 1.5 }}>
          {X.ticketId ? <StatusChip k="info" label={<ActLink onClick={() => openTicket(X.ticketId)}>Ticket {t?.no || X.ticketId}</ActLink>} /> : <StatusChip k="bad" label="No repair ticket" />}
          <StatusChip k={f.some(v => v.tag === 'invoice') ? 'ok' : 'bad'} label="Invoice" /><StatusChip k={f.some(v => v.tag === 'proof') ? 'ok' : 'bad'} label="Payment proof" /><StatusChip k={ph ? 'ok' : 'warn'} label={`${ph || 'No'} photo${ph === 1 ? '' : 's'}`} />
        </Box>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5 }}><tbody>
          <Row l="Contractor" v={X.contractor || '—'} />
          <Row l="Invoice" v={`${X.billNo || '—'}${X.billDate ? ' · ' + fmtD(X.billDate) : ''}`} />
          <Row l="Paid by owner" v={`${X.paidOn ? fmtD(X.paidOn) : '—'}${X.mode ? ' · ' + X.mode : ''}`} />
          <Row l="Bill amount before GST" v={inr(x.amount)} />
          <Row l={`GST · ${+X.gstPct || 0}%`} v={inr(x.gst)} />
          <Row l="Claimed by owner" v={inr(x.claim)} />
          {approve ? null : <Row l="Approved by TrustLab" v={x.approved != null ? inr(x.approved) : '–'} strong />}
          {approve ? null : <Row l="Settlement" v={X.settle || '—'} />}
        </tbody></table>
        {approve ? (
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 1.5, mt: 1.5 }}>
            <TextInput grid={false} id="rp-appr" label="Approved by TrustLab (₹)" type="number" defaultValue={x.approved ?? x.claim} min="0" step="any" />
            <SelectInput grid={false} id="rp-settle" label="Settlement" defaultValue={X.settle || SETTLE[0]} options={SETTLE} />
          </Box>
        ) : null}
      </Panel>
      <Checks i={i} />
    </>
  )
}

/** Send back to the owner with a reason (they correct it and send it again). */
export function ReturnForm({ id, onDone }) {
  const [busy, setBusy] = useState(false)
  return (
    <Panel id="retForm">
      <form style={{ display: 'grid', gap: 8 }} onSubmit={async e => { e.preventDefault(); setBusy(true); try { await returnBill(id, new FormData(e.currentTarget).get('reason')); onDone() } finally { setBusy(false) } }}>
        <label htmlFor="rt-r" className="eyebrow">What the owner should correct</label>
        <TextInput grid={false} multiline id="rt-r" name="reason" required placeholder="e.g. Opening reading does not match last month; attach the bill copy" />
        <div><Btn danger type="submit" disabled={busy}>Return to owner</Btn></div>
      </form>
    </Panel>
  )
}

