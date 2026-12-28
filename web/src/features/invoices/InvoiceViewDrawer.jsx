/* Invoice document, workflow and payment (prototype DRAWERS.invoiceView + invDoc + invStep / invReject / SUBMIT.reject / SUBMIT.pay). */
import { useEffect, useRef, useState } from 'react'
import Box from '@mui/material/Box'
import { S, APP, prop, owner, partner, tenantOf, isOwner, remove, closeDrawer, openDrawer, useStore } from '../../store/store'
import { newInvoice, depAdjOpen } from '../../store/actions'
import { inr, fmtD, perLabel, perRange, TODAY } from '../../domain/utils'
import { invState, maskAcct } from '../../domain/lease'
import { useLeaseDeposit } from '../leases/useLeaseDeposit'
import DrawerLayout from '../../components/app/DrawerLayout'
import { Btn, Banner, Panel, Cols } from '../../components/ui/Layout'
import { StatusChip, Timeline, ConfirmButton } from '../../components/ui/Status'
import { PhotoStrip } from '../../components/ui/Media'
import { FormGrid, Cell, TextInput } from '../../components/form/Fields'
import { invStep, dlInvoice, rejectInvoice, payInvoice, checkLedgerTrace, sendToAims, checkAims, reopenInvoice } from './actions'
import { useAimsConfigQuery } from '../../app/api'
import { isBill, failsOf, verifyBill, waitingBills, ADJUST } from '../bills/bills'
import { UtilityPanel, RepairPanel, ReturnForm } from '../bills/BillPanel'

/** The invoice as a printable document (prototype invDoc). */
export function InvDoc({ i, P, O, L }) {
  const grey = { fontSize: 12, color: '#555' }
  return (
    <div className="invdoc">
      <div className="split">
        <div>
          <div style={{ fontSize: 11, letterSpacing: '.08em', textTransform: 'uppercase', color: '#666' }}>{i.voucher ? 'Rent payment voucher · co-share, not on the agreement' : i.gst ? 'Tax invoice' : 'Invoice'}{i.source === 'Uploaded' && !i.voucher ? ' · uploaded copy on file' : ''}</div>
          <h2>{O?.name || ''}</h2><div>{O?.address || ''}</div><div>PAN {O?.pan || '—'}{O?.gstin ? ' · GSTIN ' + O.gstin : ''}</div>
        </div>
        <div style={{ textAlign: 'right' }}><div><b>No.</b> <span className="mono">{i.number}</span></div><div><b>Date</b> {fmtD(i.date)}</div><div><b>Due</b> {fmtD(i.dueDate)}</div><div><b>Period</b> {perRange(i.period, L)}</div></div>
      </div>
      <div><b>Bill to</b><br />{P && P.managedBy === 'franchise'
        ? <>{tenantOf(P)}<br />{partner(P.partnerId)?.city || ''} · TrustLab franchise partner</>
        : <>TrustLab Diagnostics Private Limited<br />#31, Street No. 5, Prakash Nagar, Begumpet, Hyderabad – 500016<br />CIN U85100TG2020PTC143059</>}</div>
      <div><b>Premises</b> {P?.name || ''} ({P?.code || ''}), {P?.address || ''}, {P?.city || ''}{L ? ` · Lease ${L.ref}` : ''}</div>
      <div style={{ overflowX: 'auto' }}><Box component="table" sx={{ '& th': { fontSize: 11, textTransform: 'uppercase', letterSpacing: '.07em', fontWeight: 600, whiteSpace: 'nowrap' }, '& td': { fontSize: 13.5 } }}><thead><tr><th>Description</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead><tbody>
        <tr><td>{i.desc || `${i.type} for ${perLabel(i.period)}`}{i.type === 'Rent' ? ' · SAC 997212' : ''}</td><td className="num">{inr(i.base)}</td></tr>
        {i.gst ? <tr><td>{P?.state === 'Telangana' && (O?.gstin || '').startsWith('36') ? 'CGST 9% + SGST 9%' : 'IGST 18%'}</td><td className="num">{inr(i.gst)}</td></tr> : null}
        <tr className="tot"><td>{i.voucher ? 'Amount' : 'Invoice total'}</td><td className="num">{inr(i.total)}</td></tr>
        {i.tds ? <tr><td>Less: TDS {i.base ? Math.round(i.tds / i.base * 1000) / 10 : 10}% to be deducted by TrustLab</td><td className="num">−{inr(i.tds)}</td></tr> : null}
        <tr className="tot"><td>Net payable</td><td className="num">{inr(i.net)}</td></tr>
      </tbody></Box></div>
      {i.rcm ? <div style={grey}>GST on this supply is payable by the recipient under reverse charge (owner not registered under GST).</div> : null}
      <div style={grey}>Payment to: {O?.acctHolder || O?.name || ''} · {[O?.bankName, O?.bankBranch].filter(Boolean).join(', ') || O?.bank || 'bank as per lease'}{O?.acctNo ? ' · A/c ' + maskAcct(O.acctNo) + ' · IFSC ' + (O.ifsc || '') : ''}</div>
    </div>
  )
}

function RejectForm({ id, onDone }) {
  const [busy, setBusy] = useState(false); const ref = useRef(null)
  useEffect(() => { ref.current?.focus() }, [])
  return (
    <Panel id="rejForm">
      <form style={{ display: 'grid', gap: 8 }} onSubmit={async e => { e.preventDefault(); setBusy(true); try { await rejectInvoice(id, new FormData(e.currentTarget)); onDone() } finally { setBusy(false) } }}>
        <label htmlFor="rj-r" className="eyebrow">Reason the owner will see</label>
        <TextInput grid={false} multiline id="rj-r" name="reason" required placeholder="e.g. Rent amount differs from lease escalation; GSTIN missing" htmlInput={{ ref }} />
        <div><Btn danger type="submit" disabled={busy}>Reject invoice</Btn></div>
      </form>
    </Panel>
  )
}

function PayForm({ i, L }) {
  const { dep } = useLeaseDeposit(L?.id)
  const [busy, setBusy] = useState(false)
  const bills = i.type === 'Rent' ? waitingBills(i.leaseId, i.ownerId) : []
  const extra = bills.reduce((a, b) => a + (+b.net || 0), 0)
  return (
    <Panel title={<h3>Record payment</h3>}>
      <form onSubmit={async e => { e.preventDefault(); setBusy(true); try { await payInvoice(i.id, new FormData(e.currentTarget), bills.map(b => b.id)) } finally { setBusy(false) } }}>
        {bills.length ? <Banner tone="info" sx={{ mb: 2 }}><span><b>Repair bills to pay with this rent:</b> {bills.map(b => `${b.number} ${inr(b.net)}`).join(', ')}. The amount below includes them ({inr(i.net)} rent + {inr(extra)}); they are marked paid with this rent. Enter only the rent to pay them separately.</span></Banner> : null}
        <FormGrid>
          <TextInput id="py-d" name="paidDate" label="Paid on" type="date" defaultValue={TODAY} required />
          <TextInput id="py-u" name="utr" label="UTR / reference" defaultValue="" required />
          <TextInput id="py-a" name="paidAmount" label="Amount transferred (₹)" type="number" defaultValue={i.net + extra} required />
          <TextInput id="py-t" name="tdsDeducted" label="TDS deducted (₹)" type="number" defaultValue={i.tds} />
          <Cell full><div className="actions"><Btn primary type="submit" disabled={busy}>Mark paid</Btn>{i.type === 'Rent' && L && +L.deposit && (dep?.owners.find(o => o.ownerId === i.ownerId)?.held || 0) > 0 ? <Btn onClick={() => depAdjOpen(L.id, [{ period: i.period, ownerId: i.ownerId }])}>Settle from security deposit instead</Btn> : null}</div></Cell>
        </FormGrid>
      </form>
    </Panel>
  )
}

/* Long footer labels may wrap on phones instead of overflowing the half-width button. */
const WRAP = { whiteSpace: { xs: 'normal', md: 'nowrap' } }

const money = v => (v || v === 0 ? inr(v) : '—')
const diff = (a, b) => Math.abs((+a || 0) - (+b || 0)) > 1

/** What Ledger Trace holds for this invoice (copied at the last sync). */
function LtDoc({ d, i }) {
  const row = (l, v, here) => <tr><td className="muted">{l}</td><td style={{ textAlign: 'right' }}>{v}</td>{here !== undefined ? <td style={{ textAlign: 'right' }} className={here ? 'small' : 'small muted'}>{here || ''}</td> : <td />}</tr>
  return (
    <Panel title={<h3>Ledger Trace {d.ref}</h3>} sub={`${d.vendor || ''}${d.category ? ' · ' + d.category : ''} · ${d.stageLabel}${d.supplierRef ? ' · invoice no. ' + d.supplierRef : ''}`} sx={{ mb: 2 }}>
      <Cols n={2}>
        <table className="tbl" style={{ width: '100%' }}>
          <thead><tr><th /><th style={{ textAlign: 'right' }}>Ledger Trace</th><th style={{ textAlign: 'right' }}>Here</th></tr></thead>
          <tbody>
            {row('Period', d.period || '—', perLabel(i.period))}
            {row('Invoice date', fmtD(d.invDate), fmtD(i.date))}
            {row('Base', money(d.base), diff(d.base, i.base) ? inr(i.base) : 'same')}
            {row(`GST${d.gstRate ? ` ${d.gstRate}%` : ''}`, money(d.gst), diff(d.gst, i.gst) ? inr(i.gst || 0) : 'same')}
            {row('TDS', money(d.tds), diff(d.tds, i.tds) ? inr(i.tds || 0) : 'same')}
            {row('Net payable', <b>{money(d.net)}</b>, diff(d.net, i.net) ? <span style={{ color: 'var(--bad)' }}>{inr(i.net)}</span> : 'same')}
            {row('Paid', money(d.paidAmount))}
            {d.balance ? row('Balance', money(d.balance)) : null}
          </tbody>
        </table>
        <div>
          <div className="small muted" style={{ marginBottom: 6 }}>Payments</div>
          {(d.payments || []).length ? (
            <table className="tbl" style={{ width: '100%' }}>
              <thead><tr><th>Date</th><th style={{ textAlign: 'right' }}>Amount</th><th>Mode</th><th>UTR / ref.</th></tr></thead>
              <tbody>{d.payments.map((p, k) => <tr key={k}><td style={{ whiteSpace: 'nowrap' }}>{fmtD(p.date)}</td><td style={{ textAlign: 'right' }}>{inr(p.amount)}</td><td>{p.mode}{p.bank ? ` · ${p.bank}` : ''}</td><td className="mono small">{p.utr || p.chq || '—'}</td></tr>)}</tbody>
            </table>
          ) : <span className="muted small">No payment yet.</span>}
        </div>
      </Cols>
    </Panel>
  )
}

export default function InvoiceViewDrawer({ d }) {
  useStore()
  const [rej, setRej] = useState(false)
  const [ret, setRet] = useState(false)
  const [sending, setSending] = useState(false)
  const aimsCfg = useAimsConfigQuery(undefined, { skip: isOwner() }).data?.data
  const i = S.invoices.find(x => x.id === d.id)
  if (!i) return <DrawerLayout title="Invoice"><div className="empty">This invoice was removed.</div></DrawerLayout>
  const P = prop(i.propertyId), O = owner(i.ownerId), L = S.leases.find(l => l.id === i.leaseId); const st = invState(i); const o = isOwner()
  const acts = []
  // In Ledger Trace: approval and payment happen there; the status here follows it.
  const inLT = !!i.lt?.ref
  // In AIMS (a service receipt there), which sends it on to Ledger Trace: the same, through AIMS
  const inAims = !!i.aims?.srn, locked = inLT || inAims
  const viaAims = !o && !!aimsCfg?.on && ['Rent', 'Maintenance'].includes(i.type) && i.period >= aimsCfg.from // from this month on nothing goes straight to Ledger Trace
  // Edit: TrustLab any time (amounts are recalculated from the lease); the owner only while it is still Submitted.
  const edit = () => openDrawer({ kind: 'invoice', id: i.id, prop: i.propertyId, lease: i.leaseId, type: i.type, period: i.period, mode: i.source === 'Uploaded' ? 'upload' : 'generate', owner: i.ownerId, number: i.number, base: i.base, gst: !!i.gst, date: i.date, desc: i.reading ? (i.desc || '').replace(/ · \d.*kWh.*$/, '') : i.desc, reading: i.reading })
  const bill = isBill(i)
  const editBill = () => openDrawer({ kind: 'bill', id: i.id })
  if (!locked && (!o || ['Submitted', 'Returned'].includes(i.status))) acts.push(<Btn key="e" primary={o && i.status === 'Returned'} onClick={bill ? editBill : edit}>{bill && i.status === 'Returned' ? 'Correct and send again' : 'Edit'}</Btn>)
  const aimsRun = async fn => { setSending(true); try { await fn(i.id) } finally { setSending(false) } }
  // Admin: its document was deleted in AIMS / Ledger Trace — unlock it (both are asked first), correct it, send it again
  if (locked && APP.user?.role === 'admin' && i.status !== 'Paid') acts.push(<ConfirmButton key="reopen" danger={false} sx={WRAP} disabled={sending} label={sending ? 'Checking…' : 'Edit & send again'} confirmLabel={inAims ? 'Deleted in AIMS and Ledger Trace? Click again' : `Unlink from ${i.lt?.ref || 'Ledger Trace'} and edit? Click again`} onConfirm={async () => { setSending(true); try { if (await reopenInvoice(i.id)) edit() } finally { setSending(false) } }} />)
  const again = i.aims?.error || i.aims?.reopenedAt
  if (viaAims && !locked && !['Paid', 'Rejected'].includes(i.status)) acts.push(<Btn primary key="aims" sx={WRAP} disabled={sending} onClick={() => aimsRun(sendToAims)}>{sending ? 'Sending…' : again ? 'Send again to AIMS' : 'Send to AIMS'}</Btn>)
  // an earlier month is never sent on its own (it may be in Ledger Trace by hand already): by hand only, and confirmed
  else if (!o && !!aimsCfg?.on && !locked && ['Rent', 'Maintenance'].includes(i.type) && !['Paid', 'Rejected'].includes(i.status)) acts.push(<ConfirmButton key="aimsold" danger={false} sx={WRAP} disabled={sending} label={sending ? 'Sending…' : again ? 'Send again to AIMS' : 'Send to AIMS'} confirmLabel="Not in Ledger Trace yet? Click again to send" onConfirm={() => aimsRun(sendToAims)} />)
  if (!o && inAims && aimsCfg?.on && i.status !== 'Paid') acts.push(<Btn primary key="aimsc" sx={WRAP} disabled={sending} onClick={() => aimsRun(checkAims)}>{sending ? 'Checking…' : 'Check status'}</Btn>)
  // linked to a Ledger Trace document by hand before: its status is not pushed here, so it is asked for
  if (!o && inLT && !inAims && i.lt.synced && i.status !== 'Paid') acts.push(<Btn primary key="ltc" sx={WRAP} disabled={sending} onClick={() => aimsRun(id => checkLedgerTrace(id, i.lt.ref))}>{sending ? 'Checking…' : 'Check status'}</Btn>)
  if (!o && !locked) {
    const fails = bill ? failsOf(i) : 0
    const verify = () => (bill ? verifyBill(i.id, i.type === 'Other' ? { approved: document.getElementById('rp-appr')?.value, settle: document.getElementById('rp-settle')?.value } : {}) : invStep(i.id, 'Verified'))
    if (i.status === 'Submitted') acts.push(<Btn primary key="v" sx={WRAP} onClick={verify}>{bill ? (fails ? 'Verify with exception' : 'Verify bill') : 'Verify (Accounts Payable)'}</Btn>)
    if (i.status === 'Verified') acts.push(<Btn primary key="a" sx={WRAP} onClick={() => invStep(i.id, 'Approved')}>Approve for payment (CMD)</Btn>)
    if (['Electricity', 'Water', 'Other'].includes(i.type) && ['Submitted', 'Verified'].includes(i.status)) acts.push(<Btn key="ret" onClick={() => { setRet(true); setRej(false) }}>Return to owner</Btn>)
    if (['Submitted', 'Verified'].includes(i.status)) acts.push(<Btn danger key="r" onClick={() => { setRej(true); setRet(false) }}>Reject</Btn>)
  } else if (i.status === 'Rejected' && !i.voucher) acts.push(<Btn primary key="c" sx={WRAP} onClick={() => newInvoice({ prop: i.propertyId, type: i.type, period: i.period })}>Raise corrected invoice</Btn>)
  return (
    <DrawerLayout
      title={`${i.voucher ? 'Rent payment' : i.type} · ${i.number}`}
      sub={<>{P?.name || ''} · {perRange(i.period, L)}{!o && O ? <> · {O.name}{O.vendorCode ? <> · Vendor code <span className="mono">{O.vendorCode}</span></> : ' · no vendor code'}</> : null} · <StatusChip label={st} /></>}
      footer={<>
        <Btn onClick={() => dlInvoice(i.id)}>{i.voucher ? 'Download voucher' : 'Download invoice'}</Btn>
        {acts}
        {!locked && (!o || ['Submitted', 'Returned'].includes(i.status)) ? <ConfirmButton onConfirm={() => { closeDrawer(); remove('invoices', i.id) }} /> : null}
      </>}>
      {inAims && !o ? <Box sx={{ mb: 2, p: 1.5, borderRadius: '12px', border: '1px solid #A9DCC6', bgcolor: '#E7F5EF', color: '#126B4A', fontSize: 13.5 }}><b>In AIMS as {i.aims.srn}</b>{i.aims.ltRef ? ` · Ledger Trace ${i.aims.ltRef}` : ''}{i.aims.label ? ` · ${i.aims.label}` : ''}. {i.aims.note ? `${i.aims.note}. ` : ''}Approval and payment happen there; this invoice updates on its own.</Box>
        : !o && !locked && i.aims?.error ? <Box sx={{ mb: 2, p: 1.5, borderRadius: '12px', border: '1px solid #F4B9B2', bgcolor: '#FDECEA', color: '#B42318', fontSize: 13.5 }}><b>Not sent to AIMS.</b> {i.aims.error} Then use “Send again to AIMS”.</Box> : null}
      {!o && !locked && i.aims?.reopenedAt ? <Banner tone="info" sx={{ mb: 2 }}><span><b>Open for correction</b> (was {i.aims.was}). Edit it, then use “Send again to AIMS”.</span></Banner> : null}
      {inLT && i.lt.synced ? <Box sx={{ mb: 2, p: 1.5, borderRadius: '12px', border: '1px solid #A9DCC6', bgcolor: '#E7F5EF', color: '#126B4A', fontSize: 13.5 }}><b>Synced with Ledger Trace {i.lt.ref}</b>{i.lt.label ? ` · ${i.lt.label}` : ''} · {fmtD(i.lt.syncedAt)}. {i.status !== 'Paid' && !o ? 'Press “Check status” for its latest state.' : ''}</Box>
        : inLT ? <Box sx={{ mb: 2, p: 1.5, borderRadius: '12px', border: '1px solid #A9DCC6', bgcolor: '#E7F5EF', color: '#126B4A', fontSize: 13.5 }}><b>In Ledger Trace as {i.lt.ref}</b>{i.lt.label ? ` · ${i.lt.label}` : ''}. Approval and payment happen there; this invoice updates on its own.</Box>
        : null}
      {i.lt?.doc ? <LtDoc d={i.lt.doc} i={i} /> : null}
      {i.type === 'Other' && i.repair?.settle === ADJUST && i.status === 'Approved' ? <Banner tone="info" sx={{ mb: 0 }}><span><b>To be paid with the next rent.</b> When this owner’s rent for {L?.ref || 'the lease'} is marked paid here with this amount added, this bill is marked paid too. Rent paid through AIMS doesn’t carry it: then record its payment here.</span></Banner> : null}
      {i.withRent ? <Banner tone="info" sx={{ mb: 0 }}><span><b>Paid with rent {i.withRent}.</b></span></Banner> : null}
      {(i.withBills || []).length ? <Banner tone="info" sx={{ mb: 0 }}><span><b>This payment also paid</b> {i.withBills.map(b => `${b.number} (${inr(b.amount)})`).join(', ')}.</span></Banner> : null}
      {i.status === 'Returned' ? <Banner tone="info" sx={{ mb: 0 }}><span><b>Returned to the owner{i.reason ? ':' : ''}</b> {i.reason || ''}</span></Banner> : null}
      {bill ? (i.type === 'Other' ? <RepairPanel i={i} approve={!o && !locked && i.status === 'Submitted'} /> : <UtilityPanel i={i} />) : null}
      <InvDoc i={i} P={P} O={O} L={L} />
      <Cols n={2}>
        <Panel title={<h3>Workflow</h3>}>
          <Timeline entries={i.log || []} />
          {i.reason ? <p style={{ color: 'var(--bad)' }}>Rejected: {i.reason}</p> : null}
        </Panel>
        <Panel title={<h3>Attachments</h3>}>
          {(i.files || []).length ? <PhotoStrip files={i.files} /> : <span className="muted small">None</span>}
        </Panel>
      </Cols>
      {!o && !locked && i.status === 'Approved' ? <PayForm i={i} L={L} /> : null}
      {rej && ['Submitted', 'Verified'].includes(i.status) ? <RejectForm id={i.id} onDone={() => setRej(false)} /> : null}
      {ret && ['Submitted', 'Verified'].includes(i.status) ? <ReturnForm id={i.id} onDone={() => setRet(false)} /> : null}
    </DrawerLayout>
  )
}
