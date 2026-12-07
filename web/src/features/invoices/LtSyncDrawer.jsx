/* Rent & invoices → Sync from Ledger Trace: every rent (or maintenance) invoice of a month (owners with a vendor code) takes its
   document in Ledger Trace — status, payment, UTR — found by the owner's vendor code and the month. Read-only in
   Ledger Trace. Invoices where several documents match are listed: open one and choose. */
import { useState } from 'react'
import Box from '@mui/material/Box'
import { S, owner, closeDrawer, toast, refreshRecord } from '../../store/store'
import { callApi } from '../../app/store'
import { TODAY, perAdd, perLabel } from '../../domain/utils'
import { openInv } from '../../store/actions'
import DrawerLayout from '../../components/app/DrawerLayout'
import { Btn, Panel } from '../../components/ui/Layout'
import { StatusChip } from '../../components/ui/Status'

export default function LtSyncDrawer() {
  const [period, setPeriod] = useState(perAdd(TODAY.slice(0, 7), -1))
  const [type, setType] = useState('Rent')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const ok = /^\d{4}-\d{2}$/.test(period)
  const invs = ok ? S.invoices.filter(i => i.period === period && i.type === type && i.status !== 'Rejected') : []
  const coded = invs.filter(i => owner(i.ownerId)?.vendorCode)

  const run = async () => {
    setBusy(true); setResult(null)
    try {
      const r = await callApi('ledgertraceSyncMonth', { period, type })
      toast(r.message, r.data?.synced ? 'success' : 'info')
      setResult({ message: r.message, ...r.data })
      // the full refresh is skipped while a drawer is open — fetch each synced invoice again instead
      await Promise.all((r.data?.rows || []).map(x => refreshRecord('invoices', x.id)))
    } catch (e) { toast(e.message, 'error') } finally { setBusy(false) }
  }

  return (
    <DrawerLayout title="Sync from Ledger Trace" sub="For months handled in Ledger Trace by hand: each rent or maintenance invoice of the month takes its Ledger Trace document — status, payment and UTR — found by the owner’s vendor code. Nothing is changed in Ledger Trace."
      footer={<><Btn onClick={closeDrawer}>{result ? 'Done' : 'Cancel'}</Btn><Btn primary disabled={!ok || busy || !coded.length} onClick={run}>{busy ? 'Syncing…' : `Sync ${coded.length} ${type.toLowerCase()} invoice${coded.length === 1 ? '' : 's'} of ${ok ? perLabel(period) : '…'}`}</Btn></>}>
      <Panel title={<h3>Month</h3>} sub={ok ? `${invs.length} ${type.toLowerCase()} invoice${invs.length === 1 ? '' : 's'} here · ${coded.length} with a vendor code` : 'Choose a month'}>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
          <select value={type} onChange={e => { setType(e.target.value); setResult(null) }} aria-label="Invoices to sync" style={{ font: 'inherit', padding: '6px 9px', border: '1px solid var(--line)', borderRadius: 7, background: 'var(--surface)' }}>
            <option value="Rent">Rent</option><option value="Maintenance">Maintenance</option>
          </select>
          <input type="month" value={period} onChange={e => { setPeriod(e.target.value); setResult(null) }} aria-label="Month to sync" style={{ font: 'inherit', padding: '6px 9px', border: '1px solid var(--line)', borderRadius: 7 }} />
          {invs.length > coded.length ? <span className="small muted">{invs.length - coded.length} without a vendor code are skipped — map them in Owners → Map Ledger Trace vendors.</span> : null}
        </Box>
        {ok && !invs.length ? <p className="small muted" style={{ margin: '10px 0 0' }}>No {type.toLowerCase()} invoices for {perLabel(period)} here yet. Generate them first (Generate rent & maintenance → {type} → that month → the owners).</p> : null}
      </Panel>
      {result ? (
        <Panel title={<h3>Result</h3>} sub={result.message} sx={{ mt: 2 }}>
          {result.rows.length ? (
            <table className="tbl" style={{ width: '100%' }}>
              <thead><tr><th>Invoice</th><th>Owner</th><th>Outcome</th><th /></tr></thead>
              <tbody>{result.rows.map(r => {
                const inv = S.invoices.find(x => x.id === r.id)
                return (
                  <tr key={r.id}>
                    <td className="mono">{r.number}</td>
                    <td>{owner(inv?.ownerId)?.name || ''}</td>
                    <td className="small">{r.ok ? <StatusChip label="Synced" k="ok" /> : r.choose ? <StatusChip label="Choose" k="warn" /> : <StatusChip label="Not synced" k="bad" />} {r.message}</td>
                    <td>{r.choose ? <Btn sm onClick={() => openInv(r.id)}>Open</Btn> : null}</td>
                  </tr>
                )
              })}</tbody>
            </table>
          ) : <p className="small muted" style={{ margin: 0 }}>Nothing to sync.</p>}
        </Panel>
      ) : null}
    </DrawerLayout>
  )
}
