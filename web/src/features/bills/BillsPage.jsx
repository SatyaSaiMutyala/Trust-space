/*
 * Money → Electricity bills / Water bills / Other bills. One page for the three (the route says which):
 *   Awaiting verification · All bills · By property (six months, one cell per bill) · Connections (or By category).
 * Electricity and water bills sit on a connection (rate, fixed charge, minimum and taxes agreed for it) and are checked
 * against it and their earlier bills; other bills are repairs the owner paid for that TrustLab reimburses.
 */
import { useState } from 'react'
import Box from '@mui/material/Box'
import TableHead from '@mui/material/TableHead'
import TableBody from '@mui/material/TableBody'
import TableRow from '@mui/material/TableRow'
import TableCell from '../invoices/TableCell'
import { S, UI, prop, owner, inScope, scopeProps, openDrawer, useStore } from '../../store/store'
import { openInv } from '../../store/actions'
import { inr, fmtD, perLabel, CUR, TODAY, addDays } from '../../domain/utils'
import { canChange } from '../../store/access'
import { PageHead, Btn, Kpis, Kpi, Empty, TableCard, ClickRow, Stack } from '../../components/ui/Layout'
import { StatusChip } from '../../components/ui/Status'
import TabBar from '../../components/ui/TabBar'
import { ROUTE_TYPE, connOf, isBill, figuresOf, failsOf, billState, STATE_K, lastMonths, unitLabel, metered, flat, REPAIR_CATS } from './bills'

const LEDE = {
  Electricity: 'Electricity bills lodged by owners, by property and connection. Check the readings, units and rate, then pass each bill for payment.',
  Water: 'Water board, borewell and tanker bills by property. Consumption is in kilolitres (KL), with the rate per KL and the minimum monthly charge.',
  Other: 'Bills the owner has paid to fix building issues that TrustLab bears. Check each against its repair ticket and documents, then approve it for reimbursement.',
}
const n0 = v => Number(v || 0).toLocaleString('en-IN')
const r2 = v => '₹' + Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })
const sum = (rows, f) => rows.reduce((a, x) => a + (f(x) || 0), 0)
const total = i => (isBill(i) ? figuresOf(i).total : +i.base || 0)
const Sub = ({ children }) => <div className="small muted">{children}</div>
const FailPill = ({ i }) => { const f = failsOf(i); return f ? <div style={{ marginTop: 4 }}><StatusChip k="bad" label={`${f} check${f > 1 ? 's' : ''} failed`} /></div> : null }
const State = ({ i }) => { const s = billState(i); return <><StatusChip k={STATE_K[s]} label={s} /><FailPill i={i} /></> }
const PropCell = ({ i, c }) => { const P = prop(i?.propertyId || c?.propertyId), O = owner(i?.ownerId || c?.ownerId); return <><b>{P?.name || '—'}</b><div className="code">{P?.code || ''}{O ? ` · ${O.name}${O.vendorCode ? ' · ' + O.vendorCode : ''}` : ''}</div></> }

export default function BillsPage() {
  useStore()
  const type = ROUTE_TYPE[UI.route] || 'Electricity'
  const [view, setView] = useState({ route: UI.route, tab: 'queue' })
  const tab = view.route === UI.route ? view.tab : 'queue'
  const setTab = t => setView({ route: UI.route, tab: t })
  const edit = canChange('invoices')
  const list = S.invoices.filter(i => i.type === type && inScope(i))
  const queue = list.filter(i => i.status === 'Submitted')
  const conns = S.connections.filter(c => c.kind === type && inScope(c))
  const other = type === 'Other'
  const title = other ? 'Other bills' : `${type} bills`

  const tabs = [
    { key: 'queue', label: 'Awaiting verification', count: queue.length, hot: queue.length > 0 },
    { key: 'all', label: 'All bills', count: list.length },
    { key: 'grid', label: 'By property' },
    { key: 'conn', label: other ? 'By category' : 'Connections', count: other ? undefined : conns.length },
  ]
  return (
    <Stack>
      <PageHead title={title} sub={LEDE[type]}
        actions={<>{!other && edit ? <Btn onClick={() => openDrawer({ kind: 'connection', ctype: type })}>Add connection</Btn> : null}{edit ? <Btn primary onClick={() => openDrawer({ kind: 'bill', type })}>Lodge bill</Btn> : null}</>} />
      {other ? <OtherKpis list={list} queue={queue} /> : <UtilityKpis type={type} list={list} queue={queue} conns={conns} />}
      <TabBar tabs={tabs} value={tab} onChange={setTab} ariaLabel={title} />
      {tab === 'grid' ? (other ? <OtherGrid list={list} /> : <UtilityGrid list={list} conns={conns} type={type} />)
        : tab === 'conn' ? (other ? <Categories list={list} /> : <Connections conns={conns} type={type} edit={edit} />)
          : (() => { const rows = tab === 'queue' ? queue : list.slice().sort((a, b) => b.period.localeCompare(a.period) || (b.date || '').localeCompare(a.date || ''))
            if (!rows.length) return <Empty panel>{tab === 'queue' ? 'Nothing is waiting for verification. New bills from owners appear here.' : 'No bills yet.'}</Empty>
            return other ? <OtherTable rows={rows} /> : <UtilityTable rows={rows} type={type} />
          })()}
    </Stack>
  )
}

/* ---------- electricity and water ---------- */
function UtilityKpis({ type, list, queue, conns }) {
  const cur = list.filter(i => i.period === CUR)
  const missing = conns.filter(c => c.active !== false && !cur.some(i => i.reading?.connectionId === c.id)).length
  const unit = unitLabel(type)
  const withUnits = cur.filter(i => isBill(i) && !flat(connOf(i.reading.connectionId)))
  const U = sum(withUnits, i => figuresOf(i).units), UT = sum(withUnits, i => figuresOf(i).cur)
  const open = list.filter(i => !['Paid', 'Rejected'].includes(i.status))
  const due7 = open.filter(i => i.dueDate && i.dueDate <= addDays(TODAY, 7)), od = open.filter(i => i.dueDate && i.dueDate < TODAY)
  const minN = cur.filter(i => isBill(i) && figuresOf(i).minApplied).length
  return (
    <Kpis>
      <Kpi label={`Billed ${perLabel(CUR)}`} value={inr(sum(cur, total))} sub={`${cur.length} bill${cur.length === 1 ? '' : 's'} · ${missing} not received`} />
      <Kpi label="Units consumed" value={`${n0(U)} ${unit}`} sub={perLabel(CUR)} />
      <Kpi label={`Average cost per ${unit}`} value={U ? r2(UT / U) : '–'} sub={`incl. fixed and taxes · ${minN} at minimum`} />
      <Kpi label="Awaiting verification" value={queue.length} sub={`${inr(sum(queue, total))} · ${queue.filter(failsOf).length} with failed checks`} />
      <Kpi label="Due within 7 days" value={inr(sum(due7, total))} sub={`${due7.length} bills · ${od.length} overdue`} alert={od.length > 0} />
    </Kpis>
  )
}

function UtilityTable({ rows, type }) {
  return (
    <TableCard>
      <TableHead><TableRow>
        <TableCell>Property / connection</TableCell><TableCell>Month</TableCell><TableCell className="num">Previous → present</TableCell><TableCell className="num">Units</TableCell>
        <TableCell className="num">Rate / unit</TableCell><TableCell className="num">Fixed</TableCell><TableCell className="num">Minimum</TableCell><TableCell className="num">Payable</TableCell>
        <TableCell className="num">Cost / unit</TableCell><TableCell>Status</TableCell>
      </TableRow></TableHead>
      <TableBody>
        {rows.map(i => {
          const R = i.reading || {}, c = connOf(R.connectionId), x = isBill(i) ? figuresOf(i) : null, u = unitLabel(type, c)
          return (
            <ClickRow key={i.id} onClick={() => openInv(i.id)}>
              <TableCell sx={{ minWidth: 200 }}><PropCell i={i} /><Sub>{c ? `${c.provider || c.basis} · ${c.no}` : 'No connection'}</Sub></TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{perLabel(i.period)}<Sub>{i.number}</Sub>{i.dueDate ? <Sub>due {fmtD(i.dueDate)}</Sub> : null}</TableCell>
              <TableCell className="num">{x && metered(c) ? `${n0(R.open)} → ${n0(R.close)}` : <span className="small muted">{c?.basis || '—'}</span>}</TableCell>
              <TableCell className="num">{x && !flat(c) ? `${n0(x.units)} ${u}` : '–'}</TableCell>
              <TableCell className="num">{x ? r2(R.rate) : '–'}{flat(c) ? <Sub>per month</Sub> : null}</TableCell>
              <TableCell className="num">{x && x.fixed ? inr(x.fixed) : '–'}</TableCell>
              <TableCell className="num">{x && x.min ? inr(x.min) : '–'}{x?.minApplied ? <div><StatusChip k="info" label="Minimum applied" /></div> : null}</TableCell>
              <TableCell className="num"><b>{inr(total(i))}</b></TableCell>
              <TableCell className="num">{x?.perUnit ? r2(x.perUnit) : '–'}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}><State i={i} /></TableCell>
            </ClickRow>
          )
        })}
      </TableBody>
    </TableCard>
  )
}

/** Six months, one row per connection (or property when a bill has none): each cell a bill, coloured by its state. */
const CELL = { ok: ['#6a9b74', '#fff'], info: ['color-mix(in srgb,var(--info) 14%,transparent)', 'var(--info)'], warn: ['color-mix(in srgb,var(--warn) 16%,transparent)', 'var(--warn)'], bad: ['color-mix(in srgb,var(--bad) 14%,transparent)', 'var(--bad)'] }
function GridCell({ i, sub }) {
  const k = STATE_K[billState(i)] || 'info', [bg, fg] = CELL[k]
  return <Box role="button" tabIndex={0} onClick={() => openInv(i.id)} onKeyDown={e => { if (e.key === 'Enter') openInv(i.id) }}
    sx={{ borderRadius: '6px', px: 1, py: .75, mb: .5, minWidth: 100, textAlign: 'right', fontFamily: 'var(--f-mono)', fontSize: 12, cursor: 'pointer', bgcolor: bg, color: fg }}><b style={{ display: 'block', fontWeight: 500 }}>{inr(total(i))}</b><span style={{ opacity: .85 }}>{sub}</span></Box>
}
const Missing = () => <Box sx={{ borderRadius: '6px', px: 1, py: .75, border: '1px dashed var(--line)', color: 'var(--muted)', fontSize: 12, textAlign: 'center' }}>not received</Box>
function GridLegend() {
  return <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', fontSize: 12.5, color: 'var(--muted)', px: .5 }}>
    {[['ok', 'Paid'], ['info', 'Verified / to pay'], ['warn', 'Awaiting verification'], ['bad', 'Overdue / returned']].map(([k, l]) => <span key={k}><Box component="i" sx={{ display: 'inline-block', width: 16, height: 10, borderRadius: '3px', bgcolor: CELL[k][0], mr: .75 }} />{l}</span>)}
  </Box>
}
function UtilityGrid({ list, conns, type }) {
  const ms = lastMonths(6)
  const rows = conns.map(c => ({ key: c.id, c, bills: list.filter(i => i.reading?.connectionId === c.id) }))
  const loose = list.filter(i => !i.reading?.connectionId || !conns.some(c => c.id === i.reading.connectionId))
  for (const pid of [...new Set(loose.map(i => i.propertyId))]) rows.push({ key: 'p' + pid, pid, bills: loose.filter(i => i.propertyId === pid) })
  if (!rows.length) return <Empty panel>No connections or bills yet. Add each property’s {type.toLowerCase()} connection first.</Empty>
  return (
    <Stack gap={1}>
      <GridLegend />
      <TableCard cards={false}>
        <TableHead><TableRow><TableCell>Property / connection</TableCell>{ms.map(m => <TableCell key={m} className="num">{perLabel(m)}</TableCell>)}<TableCell className="num">6-month total</TableCell></TableRow></TableHead>
        <TableBody>
          {rows.map(r => {
            let tot = 0
            return (
              <TableRow key={r.key}>
                <TableCell sx={{ minWidth: 200 }}>{r.c ? <><PropCell c={r.c} /><Sub>{r.c.provider || r.c.basis} · {r.c.no}</Sub></> : <><b>{prop(r.pid)?.name}</b><Sub>Bills without a connection</Sub></>}</TableCell>
                {ms.map(m => {
                  const bs = r.bills.filter(i => i.period === m); bs.forEach(i => { tot += total(i) })
                  return <TableCell key={m}>{bs.length ? bs.map(i => <GridCell key={i.id} i={i} sub={isBill(i) && !flat(r.c) ? `${n0(figuresOf(i).units)} ${unitLabel(type, r.c)}${figuresOf(i).minApplied ? ' · min' : ''}` : 'bill'} />) : r.c && r.c.active !== false && m <= CUR ? <Missing /> : null}</TableCell>
                })}
                <TableCell className="num"><b>{inr(tot)}</b></TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </TableCard>
    </Stack>
  )
}

function Connections({ conns, type, edit }) {
  if (!conns.length) return <Empty panel>No {type.toLowerCase()} connections yet. {edit ? 'Use “Add connection” to set each property’s provider, account number, rate, fixed charge and minimum.' : ''}</Empty>
  return (
    <Stack gap={1}>
      <TableCard>
        <TableHead><TableRow>
          <TableCell>Property</TableCell><TableCell>Provider / connection</TableCell><TableCell>Basis of billing</TableCell><TableCell>Unit</TableCell><TableCell className="num">Agreed rate</TableCell>
          <TableCell className="num">Fixed / month</TableCell><TableCell className="num">Minimum / month</TableCell><TableCell className="num">Taxes</TableCell><TableCell>Paid as</TableCell><TableCell className="num">Last reading</TableCell>
        </TableRow></TableHead>
        <TableBody>
          {conns.map(c => {
            const last = S.invoices.filter(i => i.reading?.connectionId === c.id && i.status !== 'Rejected').sort((a, b) => b.period.localeCompare(a.period))[0]
            return (
              <ClickRow key={c.id} onClick={() => edit && openDrawer({ kind: 'connection', id: c.id })}>
                <TableCell><PropCell c={c} />{c.active === false ? <StatusChip k="idle" label="Closed" /> : null}</TableCell>
                <TableCell>{c.provider || '—'}<div className="code">{c.no}</div></TableCell>
                <TableCell>{c.basis}{c.basis === 'Shared meter' && c.sharePct ? ` · ${c.sharePct}% share` : ''}</TableCell>
                <TableCell>{flat(c) ? 'month' : unitLabel(type, c)}</TableCell>
                <TableCell className="num">{r2(c.rate)}</TableCell>
                <TableCell className="num">{c.fixed ? inr(c.fixed) : '–'}</TableCell>
                <TableCell className="num">{c.min ? inr(c.min) : '–'}</TableCell>
                <TableCell className="num">{+c.taxPct || 0}%</TableCell>
                <TableCell className="small">{c.paidAs || '—'}</TableCell>
                <TableCell className="num">{metered(c) && last?.reading ? <>{n0(last.reading.close)}<Sub>{perLabel(last.period)}</Sub></> : metered(c) && c.openReading != null && c.openReading !== '' ? <>{n0(c.openReading)}<Sub>opening</Sub></> : '–'}</TableCell>
              </ClickRow>
            )
          })}
        </TableBody>
      </TableCard>
      <div className="small muted" style={{ padding: '0 4px' }}>The rate, fixed charge and minimum come from the lease or the provider’s tariff. Every bill is checked against them.</div>
    </Stack>
  )
}

/* ---------- other (repair) bills ---------- */
function OtherKpis({ list, queue }) {
  const cur = list.filter(i => i.period === CUR)
  const ap = list.filter(i => ['Verified', 'Approved'].includes(i.status)), paid = list.filter(i => i.status === 'Paid')
  const noTicket = list.filter(i => !['Paid', 'Rejected'].includes(i.status) && !i.repair?.ticketId)
  return (
    <Kpis>
      <Kpi label={`Claimed ${perLabel(CUR)}`} value={inr(sum(cur, i => figuresOf(i).claim))} sub={`${cur.length} bills from ${new Set(cur.map(i => i.propertyId)).size} properties`} />
      <Kpi label="Awaiting verification" value={queue.length} sub={`${inr(sum(queue, total))} · ${queue.filter(failsOf).length} with failed checks`} />
      <Kpi label="Approved, not yet reimbursed" value={inr(sum(ap, total))} sub={`${ap.length} bills`} />
      <Kpi label="Reimbursed" value={inr(sum(paid, i => +i.paidAmount || total(i)))} sub={`${paid.length} bills`} />
      <Kpi label="Without a repair ticket" value={noTicket.length} sub="open bills with no ticket logged" alert={noTicket.length > 0} />
    </Kpis>
  )
}
const Docs = ({ i }) => {
  const f = i.files || [], has = t => f.some(x => x.tag === t), ph = f.filter(x => x.tag === 'photo').length
  return <Box sx={{ display: 'flex', gap: .5, flexWrap: 'wrap' }}><StatusChip k={has('invoice') || (f.length && !f.some(x => x.tag)) ? 'ok' : 'bad'} label="Invoice" /><StatusChip k={has('proof') ? 'ok' : 'bad'} label="Payment proof" /><StatusChip k={ph ? 'ok' : 'warn'} label={`${ph || 'No'} photo${ph === 1 ? '' : 's'}`} /></Box>
}
function OtherTable({ rows }) {
  return (
    <TableCard>
      <TableHead><TableRow>
        <TableCell>Property / owner</TableCell><TableCell>Work done</TableCell><TableCell>Repair ticket</TableCell><TableCell>Contractor / invoice</TableCell><TableCell>Paid by owner</TableCell>
        <TableCell>Documents</TableCell><TableCell className="num">Bill amount</TableCell><TableCell className="num">GST</TableCell><TableCell className="num">Claimed</TableCell><TableCell className="num">Approved</TableCell><TableCell>Status</TableCell>
      </TableRow></TableHead>
      <TableBody>
        {rows.map(i => {
          const X = i.repair || {}, x = figuresOf(i), t = X.ticketId && S.tickets.find(k => k.id === X.ticketId)
          return (
            <ClickRow key={i.id} onClick={() => openInv(i.id)}>
              <TableCell sx={{ minWidth: 180 }}><PropCell i={i} /></TableCell>
              <TableCell sx={{ minWidth: 200, maxWidth: 280 }}><b>{X.category || 'Other'}</b><div className="small">{X.work || i.desc || ''}</div></TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{X.ticketId ? <span className="mono">{t?.no || X.ticketId}</span> : <StatusChip k="bad" label="No ticket" />}</TableCell>
              <TableCell>{X.contractor || '—'}<Sub>{X.billNo || ''}{X.billDate ? ' · ' + fmtD(X.billDate) : ''}</Sub></TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{X.paidOn ? fmtD(X.paidOn) : '—'}<Sub>{X.mode || ''}</Sub></TableCell>
              <TableCell sx={{ minWidth: 150 }}><Docs i={i} /></TableCell>
              <TableCell className="num">{inr(x.amount)}</TableCell>
              <TableCell className="num">{x.gst ? inr(x.gst) : '–'}</TableCell>
              <TableCell className="num"><b>{inr(x.claim)}</b></TableCell>
              <TableCell className="num">{x.approved != null ? inr(x.approved) : '–'}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}><State i={i} /></TableCell>
            </ClickRow>
          )
        })}
      </TableBody>
    </TableCard>
  )
}
function OtherGrid({ list }) {
  const ms = lastMonths(6)
  const props = scopeProps().filter(p => list.some(i => i.propertyId === p.id))
  if (!props.length) return <Empty panel>No repair bills yet.</Empty>
  return (
    <Stack gap={1}>
      <GridLegend />
      <TableCard cards={false}>
        <TableHead><TableRow><TableCell>Property</TableCell>{ms.map(m => <TableCell key={m} className="num">{perLabel(m)}</TableCell>)}<TableCell className="num">6-month total</TableCell></TableRow></TableHead>
        <TableBody>
          {props.map(p => {
            let tot = 0
            return (
              <TableRow key={p.id}>
                <TableCell sx={{ minWidth: 180 }}><b>{p.name}</b><div className="code">{p.code}</div></TableCell>
                {ms.map(m => { const bs = list.filter(i => i.propertyId === p.id && i.period === m); bs.forEach(i => { tot += total(i) }); return <TableCell key={m}>{bs.length ? bs.map(i => <GridCell key={i.id} i={i} sub={i.repair?.category || 'Other'} />) : <div className="small muted" style={{ textAlign: 'right' }}>–</div>}</TableCell> })}
                <TableCell className="num"><b>{inr(tot)}</b></TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </TableCard>
    </Stack>
  )
}
function Categories({ list }) {
  const live = list.filter(i => i.status !== 'Rejected'); const all = sum(live, total) || 1
  const cats = [...REPAIR_CATS, ...new Set(live.map(i => i.repair?.category || 'Other repair').filter(c => !REPAIR_CATS.includes(c)))]
  const rows = cats.map(c => { const bs = live.filter(i => (i.repair?.category || 'Other repair') === c); const t = sum(bs, total), pd = sum(bs.filter(i => i.status === 'Paid'), total); return { c, bs, t, pd } }).filter(r => r.bs.length)
  if (!rows.length) return <Empty panel>No repair bills yet.</Empty>
  return (
    <TableCard>
      <TableHead><TableRow><TableCell>Category of repair</TableCell><TableCell className="num">Bills</TableCell><TableCell className="num">Claimed</TableCell><TableCell className="num">Reimbursed</TableCell><TableCell className="num">Still open</TableCell><TableCell sx={{ width: '30%' }}>Share of total</TableCell></TableRow></TableHead>
      <TableBody>
        {rows.map(r => (
          <TableRow key={r.c}>
            <TableCell><b>{r.c}</b></TableCell><TableCell className="num">{r.bs.length}</TableCell><TableCell className="num">{inr(sum(r.bs, i => figuresOf(i).claim))}</TableCell>
            <TableCell className="num">{inr(r.pd)}</TableCell><TableCell className="num">{inr(r.t - r.pd)}</TableCell>
            <TableCell><Box sx={{ display: 'flex', gap: 1.25, alignItems: 'center' }}><Box sx={{ flex: 1, height: 10, bgcolor: 'var(--sunk)', borderRadius: '6px' }}><Box sx={{ width: `${Math.round(r.t / all * 100)}%`, height: 10, bgcolor: 'var(--accent)', borderRadius: '6px' }} /></Box><span className="mono">{Math.round(r.t / all * 100)}%</span></Box></TableCell>
          </TableRow>
        ))}
      </TableBody>
    </TableCard>
  )
}
