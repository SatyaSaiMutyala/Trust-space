/* Lodge (or correct) an electricity, water or other (repair) bill. Electricity and water: choose the connection, and its
   agreed rate, fixed charge, taxes and minimum fill in, with the opening reading from the last bill; the payable amount
   is worked out as you type. Other: the repair, its ticket, the contractor's invoice, proof of payment and photos. */
import { useMemo, useState } from 'react'
import { S, isOwner, role, prop, owner, scopeProps, closeDrawer, openDrawer, useStore, toast } from '../../store/store'
import { inr, perLabel, TODAY, CUR, addDays } from '../../domain/utils'
import { leaseOf, leaseOwners } from '../../domain/lease'
import { uploadFiles } from '../../services/files'
import { canChange } from '../../store/access'
import DrawerLayout from '../../components/app/DrawerLayout'
import { Btn, Banner } from '../../components/ui/Layout'
import { FormGrid, Cell, SectionTitle, FieldBox, TextInput, SelectInput } from '../../components/form/Fields'
import { connOf, utilityBill, repairBill, metered, flat, unitOf, REPAIR_CATS, saveBill } from './bills'

const blank = v => v === '' || v === null || v === undefined
const numOr = v => (blank(v) ? '' : +v)
const n0 = v => Number(v || 0).toLocaleString('en-IN')
const r2 = v => '₹' + Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })
const MODES = ['UPI', 'Bank transfer', 'Cheque', 'Cash']

/** The closing reading of the last bill on this connection before the month (or the connection's opening reading). */
function lastClose(cid, period, skip) {
  const last = S.invoices.filter(i => i.id !== skip && i.status !== 'Rejected' && i.reading?.connectionId === cid && i.period < period).sort((a, b) => b.period.localeCompare(a.period))[0]
  if (last && !blank(last.reading.close)) return last.reading.close
  const c = connOf(cid); return c && !blank(c.openReading) ? c.openReading : ''
}

export default function BillFormDrawer({ d }) {
  useStore()
  const old = d.id ? S.invoices.find(i => i.id === d.id) : null
  const type = old?.type || d.type || 'Electricity'
  const other = type === 'Other'
  const o = isOwner()
  const props = scopeProps().filter(p => leaseOf(p.id))
  const [busy, setBusy] = useState(false)
  const [f, setF] = useState(() => {
    const pid = old?.propertyId || d.prop || props[0]?.id || ''
    const R = old?.reading || {}, X = old?.repair || {}
    const conns = S.connections.filter(c => c.kind === type && c.propertyId === pid && c.active !== false)
    const cid = R.connectionId || conns[0]?.id || ''
    const c = connOf(cid), period = old?.period || CUR
    return {
      propertyId: pid, ownerId: old?.ownerId || '', period, connectionId: cid,
      billNo: R.billNo || '', date: old?.date || TODAY, dueDate: old?.dueDate || addDays(TODAY, 14),
      open: old ? R.open ?? '' : (cid ? lastClose(cid, period) : ''), close: R.close ?? '', units: R.units ?? '',
      rate: R.rate ?? c?.rate ?? '', fixed: R.fixed ?? c?.fixed ?? '', taxPct: R.taxPct ?? c?.taxPct ?? '', min: R.min ?? c?.min ?? '', arrears: R.arrears ?? 0,
      category: X.category || REPAIR_CATS[0], work: X.work || '', ticketId: X.ticketId || '', contractor: X.contractor || '', rBillNo: X.billNo || '', billDate: X.billDate || TODAY,
      paidOn: X.paidOn || TODAY, mode: X.mode || 'UPI', amount: X.amount ?? '', gstPct: X.gstPct ?? 18, note: old?.note || '',
    }
  })
  const set = k => e => setF(v => ({ ...v, [k]: e.target.value }))
  const L = leaseOf(f.propertyId)
  const lOwners = L ? leaseOwners(L, f.period).filter(x => x.role !== 'coShare').map(x => x.ownerId) : []
  const conns = S.connections.filter(c => c.kind === type && c.propertyId === f.propertyId && (c.active !== false || c.id === f.connectionId))
  const c = connOf(f.connectionId)
  const oid = o ? role().ownerId : (f.ownerId && lOwners.includes(f.ownerId) ? f.ownerId : c?.ownerId && lOwners.includes(c.ownerId) ? c.ownerId : lOwners[0] || L?.ownerId)
  const tickets = S.tickets.filter(t => t.propertyId === f.propertyId).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))

  /** A new connection or month: take its agreed charges and the opening reading from the last bill. */
  const pickConn = (cid, period = f.period, pid = f.propertyId) => {
    const k = connOf(cid)
    setF(v => ({ ...v, propertyId: pid, period, connectionId: cid, open: cid ? lastClose(cid, period, old?.id) : '', close: '', units: '', rate: k?.rate ?? '', fixed: k?.fixed ?? '', taxPct: k?.taxPct ?? '', min: k?.min ?? '' }))
  }
  const onProp = e => {
    const pid = e.target.value
    if (other) return setF(v => ({ ...v, propertyId: pid, ownerId: '', ticketId: '' }))
    const first = S.connections.find(k => k.kind === type && k.propertyId === pid && k.active !== false)
    setF(v => ({ ...v, ownerId: '' })); pickConn(first?.id || '', f.period, pid)
  }

  const reading = { connectionId: f.connectionId, billNo: f.billNo.trim(), open: metered(c) ? numOr(f.open) : '', close: metered(c) ? numOr(f.close) : '', units: metered(c) ? '' : flat(c) ? 1 : numOr(f.units), rate: numOr(f.rate), fixed: numOr(f.fixed) || 0, taxPct: numOr(f.taxPct) || 0, min: numOr(f.min) || 0, arrears: numOr(f.arrears) || 0 }
  const repair = { category: f.category, work: f.work.trim(), ticketId: f.ticketId, contractor: f.contractor.trim(), billNo: f.rBillNo.trim(), billDate: f.billDate, paidOn: f.paidOn, mode: f.mode, amount: numOr(f.amount) || 0, gstPct: numOr(f.gstPct) || 0, approved: old?.repair?.approved ?? null, settle: old?.repair?.settle || '' }
  const x = useMemo(() => (other ? repairBill(repair) : utilityBill(reading, c)), [JSON.stringify(other ? repair : reading), c]) // eslint-disable-line react-hooks/exhaustive-deps
  const unit = flat(c) ? 'month' : unitOf(type)

  const onSubmit = async e => {
    e.preventDefault(); if (busy) return
    const fd = new FormData(e.currentTarget)
    if (!L) return toast('This property has no lease, so a bill can’t be lodged for it.', 'warning')
    if (!other) {
      if (!c) return toast(`Choose the ${type.toLowerCase()} connection${canChange('invoices') && !o ? ', or add one first' : ''}.`, 'warning')
      if (metered(c) && (blank(f.close) || +f.close < +f.open)) return toast('Enter the present reading (not below the previous one).', 'warning')
      if (!metered(c) && !flat(c) && !(+f.units > 0)) return toast(`Enter the ${unitOf(type)} billed.`, 'warning')
    } else if (!repair.work || !(repair.amount > 0)) return toast('Describe the work done and enter the bill amount.', 'warning')
    setBusy(true)
    try {
      const tag = t => fs => fs.map(v => ({ ...v, tag: t }))
      const files = other
        ? [...tag('invoice')(await uploadFiles(fd.getAll('inv').filter(v => v.size))), ...tag('proof')(await uploadFiles(fd.getAll('proof').filter(v => v.size))), ...tag('photo')(await uploadFiles(fd.getAll('photos').filter(v => v.size), 10))]
        : tag('bill')(await uploadFiles(fd.getAll('files').filter(v => v.size)))
      const period = other ? (f.billDate || TODAY).slice(0, 7) : f.period
      const desc = other ? `${repair.category}: ${repair.work}` : `${type} ${perLabel(period)} · ${[c.provider, c.no].filter(Boolean).join(' ')}${metered(c) ? ` · ${n0(reading.open)}–${n0(reading.close)} ${unit}` : ''}`
      const rec = {
        propertyId: f.propertyId, leaseId: L.id, ownerId: oid, type, period, date: other ? f.billDate || TODAY : f.date || TODAY,
        dueDate: other ? addDays(TODAY, 15) : f.dueDate || addDays(TODAY, 14), base: x.total, desc, note: f.note,
        ...(other ? { repair } : { reading }),
      }
      await saveBill(rec, { old, files })
    } finally { setBusy(false) }
  }

  const title = old ? `Correct bill ${old.number}` : other ? 'Lodge repair bill' : `Lodge ${type.toLowerCase()} bill`
  return (
    <DrawerLayout title={title} sub={other ? 'For a bill the owner paid to fix a building issue that TrustLab bears.' : 'Readings, rate and charges as printed on the bill. The payable amount is worked out from them.'}
      footer={props.length ? <><Btn onClick={closeDrawer}>Cancel</Btn><Btn primary type="submit" form="f-bill" disabled={busy}>{busy ? 'Saving…' : old?.status === 'Returned' ? 'Send again for verification' : old ? 'Save changes' : 'Lodge for verification'}</Btn></> : null}>
      {old?.status === 'Returned' && old.reason ? <Banner tone="info"><span><b>Returned:</b> {old.reason}</span></Banner> : null}
      {!props.length ? <div className="empty">No property with a lease is available.</div> : (
        <form id="f-bill" onSubmit={onSubmit}>
          <FormGrid>
            {d.pick && !old ? <SelectInput id="bl-type" label="Bill for" full value={type} onChange={e => openDrawer({ kind: 'bill', type: e.target.value, pick: true, prop: f.propertyId })} options={[['Electricity', 'Electricity'], ['Water', 'Water'], ['Other', 'Repair paid by me (other bill)']]} /> : null}
            <SelectInput id="bl-prop" label="Property" value={f.propertyId} onChange={onProp} options={props.map(p => [p.id, `${p.name} (${p.code})`])} full={o || lOwners.length < 2} />
            {!o && lOwners.length > 1 ? <SelectInput id="bl-own" label="Reimburse to (owner)" value={oid} onChange={set('ownerId')} options={lOwners.map(id => [id, owner(id)?.name || id])} /> : null}
            {other ? <>
              <SelectInput id="bl-cat" label="Category of repair" value={f.category} onChange={set('category')} options={REPAIR_CATS} />
              <SelectInput id="bl-tkt" label="Repair ticket" value={f.ticketId} onChange={set('ticketId')} placeholder="No ticket" options={tickets.map(t => [t.id, `${t.no} · ${t.title}`])} hint={tickets.length ? '' : 'No repair ticket is logged for this property.'} />
              <TextInput id="bl-work" label="Work done" full value={f.work} onChange={set('work')} required placeholder="What was fixed and where" />
              <TextInput id="bl-ctr" label="Contractor" value={f.contractor} onChange={set('contractor')} />
              <TextInput id="bl-rno" label="Contractor invoice number" value={f.rBillNo} onChange={set('rBillNo')} required />
              <TextInput id="bl-rdt" label="Invoice date" type="date" value={f.billDate} onChange={set('billDate')} required />
              <TextInput id="bl-paid" label="Paid by owner on" type="date" value={f.paidOn} onChange={set('paidOn')} />
              <SelectInput id="bl-mode" label="Payment mode" value={f.mode} onChange={set('mode')} options={MODES} />
              <TextInput id="bl-amt" label="Bill amount before GST (₹)" type="number" value={f.amount} onChange={set('amount')} required min="0" step="any" />
              <TextInput id="bl-gst" label="GST on the bill (%)" type="number" value={f.gstPct} onChange={set('gstPct')} min="0" step="any" />
              <SectionTitle>Documents</SectionTitle>
              <FieldBox id="bl-inv" label="Contractor invoice"><input type="file" id="bl-inv" name="inv" accept="application/pdf,image/*" /></FieldBox>
              <FieldBox id="bl-proof" label="Proof of payment"><input type="file" id="bl-proof" name="proof" accept="application/pdf,image/*" /></FieldBox>
              <FieldBox id="bl-ph" label="Photos of the work" full><input type="file" id="bl-ph" name="photos" accept="image/*" multiple /></FieldBox>
            </> : <>
              <SelectInput id="bl-conn" label="Connection" value={f.connectionId} onChange={e => pickConn(e.target.value)} placeholder={conns.length ? undefined : 'No connection at this property'} options={conns.map(k => [k.id, `${k.provider || k.basis} · ${k.no}`])} full
                hint={!conns.length ? (canChange('invoices') && !o ? <span>Add this property’s {type.toLowerCase()} connection first. <Btn sm onClick={() => openDrawer({ kind: 'connection', ctype: type, prop: f.propertyId })}>Add connection</Btn></span> : 'Ask the facilities team to add this property’s connection.') : c ? `${c.basis}${c.basis === 'Shared meter' && c.sharePct ? ` · ${c.sharePct}% share` : ''} · agreed ${r2(c.rate)} per ${unit}${c.min ? ` · minimum ${inr(c.min)}` : ''}` : ''} />
              <TextInput id="bl-per" label="Billing month" type="month" value={f.period} onChange={e => pickConn(f.connectionId, e.target.value)} required />
              <TextInput id="bl-no" label="Bill number" value={f.billNo} onChange={set('billNo')} required placeholder="As printed on the bill" />
              <TextInput id="bl-date" label="Bill date" type="date" value={f.date} onChange={set('date')} required />
              <TextInput id="bl-due" label="Due date" type="date" value={f.dueDate} onChange={set('dueDate')} required />
              {metered(c) ? <>
                <TextInput id="bl-open" label={`Previous reading (${unitOf(type)})`} type="number" value={f.open} onChange={set('open')} min="0" step="any" />
                <TextInput id="bl-close" label={`Present reading (${unitOf(type)})`} type="number" value={f.close} onChange={set('close')} min="0" step="any" required hint={`${n0(x.units)} ${unitOf(type)} consumed`} />
              </> : !flat(c) && c ? <TextInput id="bl-units" label={`${unitOf(type)} billed${c.basis === 'Tanker' ? ' (loads × KL per load)' : c.basis === 'Shared meter' ? ' (TrustLab’s share)' : ''}`} type="number" value={f.units} onChange={set('units')} min="0" step="any" required /> : null}
              <TextInput id="bl-rate" label={`Rate per ${unit} (₹)`} type="number" value={f.rate} onChange={set('rate')} min="0" step="any" required />
              <TextInput id="bl-fixed" label="Fixed charges (₹)" type="number" value={f.fixed} onChange={set('fixed')} min="0" step="any" />
              <TextInput id="bl-tax" label="Taxes, duty and cess (%)" type="number" value={f.taxPct} onChange={set('taxPct')} min="0" step="any" />
              <TextInput id="bl-min" label="Minimum amount payable (₹)" type="number" value={f.min} onChange={set('min')} min="0" step="any" />
              <TextInput id="bl-arr" label="Arrears / adjustments (₹)" type="number" value={f.arrears} onChange={set('arrears')} step="any" />
              <FieldBox id="bl-files" label="Bill copy (PDF or photo)" full><input type="file" id="bl-files" name="files" multiple accept="application/pdf,image/*" /></FieldBox>
            </>}
            <TextInput id="bl-note" label="Note" full multiline minRows={2} value={f.note} onChange={set('note')} />
            <Cell full>
              {other ? (
                <div className="calc">
                  <div><span>Bill amount</span><span className="mono">{inr(x.amount)}</span></div>
                  <div><span>GST {+f.gstPct || 0}%</span><span className="mono">{inr(x.gst)}</span></div>
                  <div className="big"><span>Claimed from TrustLab</span><span className="mono">{inr(x.claim)}</span></div>
                </div>
              ) : (
                <div className="calc">
                  <div><span>{flat(c) ? 'Monthly charge' : `Consumption · ${n0(x.units)} ${unitOf(type)} × ${r2(f.rate)}`}</span><span className="mono">{inr(x.cons)}</span></div>
                  <div><span>Fixed charges</span><span className="mono">{inr(x.fixed)}</span></div>
                  <div><span>Taxes, duty and cess {+f.taxPct || 0}%</span><span className="mono">{inr(x.tax)}</span></div>
                  <div><span>Bill amount</span><span className="mono">{inr(x.sub)}</span></div>
                  <div><span>{x.minApplied ? `Below the minimum of ${inr(x.min)}: the minimum is payable` : x.min ? `Minimum of ${inr(x.min)} is covered` : 'No minimum charge'}</span><span className="mono">{inr(x.cur)}</span></div>
                  {x.arrears ? <div><span>Arrears / adjustments</span><span className="mono">{inr(x.arrears)}</span></div> : null}
                  <div className="big"><span>Payable</span><span className="mono">{inr(x.total)}</span></div>
                  {x.perUnit ? <div className="small muted"><span>All-in cost per {unitOf(type)}</span><span className="mono">{r2(x.perUnit)}</span></div> : null}
                </div>
              )}
            </Cell>
            {prop(f.propertyId) && !L ? <Cell full><Banner>This property has no lease.</Banner></Cell> : null}
          </FormGrid>
        </form>
      )}
    </DrawerLayout>
  )
}
