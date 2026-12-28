/* Add or edit an electricity or water connection: provider, account number, basis of billing and the agreed rate, fixed
   charge, minimum and taxes every bill on it is checked against. */
import { useState } from 'react'
import { S, scopeProps, prop, owner, save, remove, closeDrawer, useStore } from '../../store/store'
import { leaseOf, leaseOwners } from '../../domain/lease'
import DrawerLayout from '../../components/app/DrawerLayout'
import { Btn, Banner } from '../../components/ui/Layout'
import { ConfirmButton } from '../../components/ui/Status'
import { FormGrid, SectionTitle, TextInput, SelectInput, CheckField } from '../../components/form/Fields'
import { CONN_BASIS, CONN_PAID_AS, unitOf, metered, flat } from './bills'

const num = v => (v === '' || v === null || v === undefined ? '' : +v)

export default function ConnectionDrawer({ d }) {
  useStore()
  const old = d.id ? S.connections.find(c => c.id === d.id) : null
  const props = scopeProps()
  const [f, setF] = useState(() => ({
    kind: old?.kind || d.ctype || 'Electricity', propertyId: old?.propertyId || d.prop || props[0]?.id || '', provider: old?.provider || '', no: old?.no || '',
    basis: old?.basis || 'Board meter', rate: old?.rate ?? '', fixed: old?.fixed ?? '', min: old?.min ?? '', taxPct: old?.taxPct ?? '', sharePct: old?.sharePct ?? '',
    paidAs: old?.paidAs || 'Board bill, reimbursed to owner', ownerId: old?.ownerId || '', openReading: old?.openReading ?? '', active: old ? old.active !== false : true, note: old?.note || '',
  }))
  const [busy, setBusy] = useState(false)
  const set = k => e => setF(v => ({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))
  const L = leaseOf(f.propertyId)
  const owners = L ? leaseOwners(L).map(o => o.ownerId) : (prop(f.propertyId)?.ownerId ? [prop(f.propertyId).ownerId] : [])
  const c = { basis: f.basis }
  const unit = flat(c) ? 'month' : unitOf(f.kind)

  const onSubmit = async e => {
    e.preventDefault(); if (busy) return
    setBusy(true)
    try {
      const rec = { ...(old || {}), ...f, unit: unitOf(f.kind), rate: num(f.rate), fixed: num(f.fixed) || 0, min: num(f.min) || 0, taxPct: num(f.taxPct) || 0, sharePct: f.basis === 'Shared meter' ? num(f.sharePct) : '', openReading: metered(c) ? num(f.openReading) : '' }
      await save('connections', rec)
      if (S.connections.some(x => x.id === rec.id)) closeDrawer()
    } finally { setBusy(false) }
  }
  return (
    <DrawerLayout title={old ? `Edit connection ${old.no}` : `Add ${f.kind.toLowerCase()} connection`} sub={old ? prop(old.propertyId)?.name : 'Every bill lodged on it is checked against these figures.'}
      footer={<><Btn onClick={closeDrawer}>Cancel</Btn>{old ? <ConfirmButton onConfirm={() => { closeDrawer(); remove('connections', old.id) }} /> : null}<Btn primary type="submit" form="f-conn" disabled={busy}>{old ? 'Save changes' : 'Add connection'}</Btn></>}>
      {!props.length ? <Banner>No property is available.</Banner> : (
        <form id="f-conn" onSubmit={onSubmit}>
          <FormGrid>
            <SelectInput id="cn-kind" label="Connection for" value={f.kind} onChange={set('kind')} options={['Electricity', 'Water']} disabled={!!old} />
            <SelectInput id="cn-prop" label="Property" value={f.propertyId} onChange={set('propertyId')} options={props.map(p => [p.id, `${p.name} (${p.code})`])} />
            <TextInput id="cn-prov" label="Provider" value={f.provider} onChange={set('provider')} placeholder={f.kind === 'Water' ? 'e.g. HMWSSB · Commercial' : 'e.g. TGSPDCL · LT-II Commercial'} />
            <TextInput id="cn-no" label="Connection / account number" value={f.no} onChange={set('no')} required placeholder={f.kind === 'Water' ? 'CAN / RR number' : 'USC / service number'} />
            <SelectInput id="cn-basis" label="Basis of billing" value={f.basis} onChange={set('basis')} options={CONN_BASIS} />
            {f.basis === 'Shared meter' ? <TextInput id="cn-share" label="TrustLab’s share (%)" type="number" value={f.sharePct} onChange={set('sharePct')} min="0" max="100" step="any" /> : null}
            {metered(c) ? <TextInput id="cn-open" label={`Opening reading (${unitOf(f.kind)})`} type="number" value={f.openReading} onChange={set('openReading')} min="0" step="any" hint="From the take-over checklist; the first bill is checked against it." /> : null}
            <SectionTitle>Agreed charges</SectionTitle>
            <TextInput id="cn-rate" label={`Rate per ${unit} (₹)`} type="number" value={f.rate} onChange={set('rate')} required min="0" step="any" />
            <TextInput id="cn-fixed" label="Fixed charges / month (₹)" type="number" value={f.fixed} onChange={set('fixed')} min="0" step="any" />
            <TextInput id="cn-min" label="Minimum amount / month (₹)" type="number" value={f.min} onChange={set('min')} min="0" step="any" hint="When a bill comes to less, the minimum is payable." />
            <TextInput id="cn-tax" label="Taxes, duty and cess (%)" type="number" value={f.taxPct} onChange={set('taxPct')} min="0" step="any" />
            <SelectInput id="cn-paid" label="Paid as" value={f.paidAs} onChange={set('paidAs')} options={CONN_PAID_AS.filter(Boolean)} />
            <SelectInput id="cn-own" label="Reimbursed to" value={f.ownerId} onChange={set('ownerId')} placeholder="The lease owner" options={owners.map(id => [id, owner(id)?.name || id])} />
            <TextInput id="cn-note" label="Note" full multiline minRows={2} value={f.note} onChange={set('note')} />
            <CheckField id="cn-act" label="Connection in use (untick when closed or transferred)" checked={f.active} onChange={set('active')} />
          </FormGrid>
        </form>
      )}
    </DrawerLayout>
  )
}
