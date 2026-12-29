/*
 * Rent & invoices / Invoices & payments (prototype viewInvoices). The register is a server-side list:
 * search (number, description, UTR), type, status (incl. Overdue / All open), property, invoice-date range and
 * pagination via GET /api/invoices (useServerList).
 */
import { S, isOwner, isFranchisee, scopeProps, useStore, openDrawer, toast } from '../../store/store'
import { newInvoice } from '../../store/actions'
import { leaseState } from '../../domain/lease'
import { INV_TYPES } from '../../domain/constants'
import { PageHead, Panel, Btn } from '../../components/ui/Layout'
import { Legend } from '../../components/ui/Status'
import { SampleBanner } from '../../components/app/Banners'
import { useServerList } from '../../components/list/useServerList'
import { ListToolbar, ListFilter, Pager } from '../../components/list/ListControls'
import RentRoll from '../shared/RentRoll'
import LedgerKpis from '../ledgers/LedgerKpis'
import InvoiceTable from './InvoiceTable'
import { meIsCoShare } from '../../domain/lease'
import ComboFilter from './ComboFilter'
import { exportCsv } from './actions'
import { useState } from 'react'
import { useAimsConfigQuery, useLedgertraceConfigQuery } from '../../app/api'
import { callApi } from '../../app/store'
import { refreshPortfolio } from '../../app/bootstrap'
import { canChange } from '../../store/access'

const NONE = { status: '', overdue: '', open: '' }
const STATUS = [
  ...['Submitted', 'Returned', 'Verified', 'Approved'].map(s => [s, s, { ...NONE, status: s }]),
  ['overdue', 'Overdue', { ...NONE, overdue: 'true' }],
  ['open', 'All open', { ...NONE, open: 'true' }],
  ...['Paid', 'Rejected'].map(s => [s, s, { ...NONE, status: s }]),
]

export default function InvoicesPage() {
  useStore()
  const L = useServerList('invoices', 'invoices', { defaults: { limit: 10 } })
  const o = isOwner()
  const staff = !o && !isFranchisee()
  const aimsOn = !!useAimsConfigQuery(undefined, { skip: !staff }).data?.data?.on
  const ltOn = !!useLedgertraceConfigQuery(undefined, { skip: !staff }).data?.data?.on
  const [checking, setChecking] = useState(false)
  const checkAims = async () => {
    setChecking(true)
    try { const r = await callApi('aimsRefresh'); toast(r.message, r.data?.changed ? 'success' : 'info'); if (r.data?.changed) await refreshPortfolio({ force: true }) } catch (e) { toast(e.message, 'error') } finally { setChecking(false) }
  }
  return (
    <>
      <PageHead
        title={o ? 'Invoices & payments' : 'Rent & invoices'}
        sub={o ? (meIsCoShare() ? 'Your share of the rent is generated as a payment each month, with TDS on your PAN. Track approval and payment here.' : 'Raise rent, electricity and maintenance invoices to TrustLab, or upload your own. Track verification and payment here.') : 'Owner invoices move from Submitted → Verified by Accounts Payable → Approved by CMD → Paid. TDS and RCM are calculated from each lease.'}
        actions={<>
          <Btn onClick={exportCsv}>Download statement (CSV)</Btn>
          {o ? (meIsCoShare() ? null : <><Btn onClick={() => openDrawer({ kind: 'bill', type: 'Electricity', pick: true })} title="Electricity, water or repair bills you paid for the premises">Lodge bill</Btn><Btn onClick={() => newInvoice({ mode: 'upload' })}>Upload invoice</Btn><Btn primary onClick={() => newInvoice()}>Generate invoice</Btn></>) : <>{aimsOn && canChange('invoices') ? <Btn disabled={checking} onClick={checkAims} title="Invoices in AIMS are checked every hour on their own. Press to check now.">{checking ? 'Checking…' : 'Check AIMS status'}</Btn> : null}{ltOn && canChange('invoices') ? <Btn onClick={() => openDrawer({ kind: 'ltMatch' })} title="Rent and maintenance paid in Ledger Trace but still unpaid here: find them and mark them paid in bulk.">Match with Ledger Trace</Btn> : null}<Btn onClick={() => openDrawer({ kind: 'rentList' })} title="Excel list of the rent and maintenance due in the months you choose: advance and arrears leases, raised or not yet.">Download rent list</Btn><Btn onClick={() => openDrawer({ kind: 'rentGenerate' })} title="Rent and maintenance are generated on their own: on the 1st for leases paid in advance, on the last day of the month for leases paid in arrears. Use this for a missed month, several months, or chosen owners.">Generate rent & maintenance</Btn><Btn primary onClick={() => newInvoice()}>Record owner invoice</Btn></>}
        </>}
      />
      <SampleBanner />
      {o ? <LedgerKpis pid={null} /> : (
        <Panel title="Rent roll" actions={<Legend />}>
          <RentRoll leases={S.leases.filter(l => !['Draft', 'Terminated'].includes(leaseState(l)))} />
        </Panel>
      )}
      <ListToolbar list={L} searchPlaceholder="Search number, description or UTR" dateLabel="Invoice date">
        <ListFilter list={L} name="type" label="Type" allLabel="All types" options={INV_TYPES} width={150} />
        <ComboFilter list={L} label="Status" allLabel="All statuses" options={STATUS} width={150} />
        <ListFilter list={L} name="propertyId" label="Property" allLabel="All properties" width={220} options={scopeProps().map(p => [p.id, p.code ? `${p.name} (${p.code})` : p.name])} />
      </ListToolbar>
      <InvoiceTable list={L} compact={false} />
      <Pager list={L} />
    </>
  )
}
