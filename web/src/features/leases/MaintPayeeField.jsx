/* Lease form → 5 · Other charges → "Maintenance paid to". Blank = each owner by their maintenance share; else the one
   person the whole maintenance is paid to: an owner of this lease, or a maintenance person (an owner record with
   party 'Maintenance' — e.g. the building's maintenance contact, as Ledger Trace pays them: no GST, a payment voucher).
   "Add a maintenance person" takes only what is needed to pay them and to find them in Ledger Trace. */
import { useEffect, useState } from 'react'
import Box from '@mui/material/Box'
import Autocomplete, { createFilterOptions } from '@mui/material/Autocomplete'
import TextField from '@mui/material/TextField'
import Dialog from '@mui/material/Dialog'
import DialogTitle from '@mui/material/DialogTitle'
import DialogContent from '@mui/material/DialogContent'
import DialogActions from '@mui/material/DialogActions'
import { S, save, toast, refreshRecord } from '../../store/store'
import { callApi } from '../../app/store'
import { Cell, SelectInput, TextInput } from '../../components/form/Fields'
import { Btn } from '../../components/ui/Layout'
import { leaseOwners } from '../../domain/lease'

const BLANK = { name: '', phone: '', pan: '', acctHolder: '', bankName: '', acctNo: '', ifsc: '', gstin: '', email: '', vendorCode: '' }
const label = o => `${o.name}${o.vendorCode ? ' · ' + o.vendorCode : ''}`
const filter = createFilterOptions({ limit: 60, stringify: v => `${v.code} ${v.name} ${v.gstin || ''}` })

export default function MaintPayeeField({ L }) {
  const [value, setValue] = useState(L.maintTo || '')
  const [pick, setPick] = useState(0) // bumped to re-draw the dropdown with a newly added person chosen
  const [open, setOpen] = useState(false) // the "New maintenance person" pop-up
  const [f, setF] = useState(BLANK)
  const [busy, setBusy] = useState(false)
  const set = k => e => setF({ ...f, [k]: e.target.value })
  // Ledger Trace vendors for the vendor-code dropdown (loaded when the panel opens; typed by hand if Ledger Trace is off)
  const [vendors, setVendors] = useState(null), [vErr, setVErr] = useState('')
  useEffect(() => {
    if (!open || vendors) return
    callApi('ledgertraceVendors').then(r => setVendors(r.data || []), e => { setVErr(e.message); setVendors([]) })
  }, [open, vendors])
  const usedBy = new Map(S.owners.filter(o => o.vendorCode).map(o => [o.vendorCode, o.name])) // one vendor per person

  // this lease's owners (current, from the saved lease), then maintenance persons not paid on another lease
  const onLease = L.id ? leaseOwners(L).map(o => S.owners.find(x => x.id === o.ownerId)).filter(Boolean) : []
  const elsewhere = new Set(S.leases.filter(x => x.id !== L.id && x.maintTo).map(x => x.maintTo))
  const persons = S.owners.filter(o => o.party === 'Maintenance' && (o.id === value || !elsewhere.has(o.id)))
  const current = value && !onLease.some(o => o.id === value) && !persons.some(o => o.id === value) ? S.owners.filter(o => o.id === value) : []
  const options = [
    ['', 'Each owner, by their maintenance share'],
    ...onLease.map(o => [o.id, `${label(o)} · owner`]),
    ...[...persons, ...current].map(o => [o.id, `${label(o)} · maintenance person`]),
  ]

  const add = async () => {
    const v = Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x.trim()]))
    const pan = v.pan.toUpperCase(), ifsc = v.ifsc.toUpperCase(), acct = v.acctNo.replace(/\s/g, ''), gstin = v.gstin.toUpperCase(), code = v.vendorCode.toUpperCase()
    const err = !v.name ? 'Enter the name (as per PAN)'
      : pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan) ? 'PAN should look like ABCDE1234F'
      : acct && !/^[0-9]{9,18}$/.test(acct) ? 'The bank account number should be 9–18 digits'
      : ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc) ? 'IFSC should look like HDFC0001234'
      : gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin) ? 'GSTIN should be 15 characters starting with the state code'
      : code && !/^(VEN|OWN)-\d{1,9}$/.test(code) ? 'Vendor code should look like VEN-0517' : ''
    if (err) { toast(err, 'warning'); return }
    setBusy(true)
    try {
      const rec = {
        name: v.name, kind: 'Individual', party: 'Maintenance', phone: v.phone, whatsapp: v.phone, email: v.email, pan, gstin,
        acctHolder: v.acctHolder || v.name, bankName: v.bankName, acctNo: acct, ifsc, acctType: 'Savings', bank: v.bankName,
        prefContact: 'Phone call', lang: 'English', addr: {}, noticeSame: true,
        invPrefix: v.name.split(/\s+/).filter(w => !/^(mr|mrs|ms|dr)\.?$/i.test(w)).map(w => w[0]).join('').slice(0, 3).toUpperCase() || 'MNT',
      }
      const saved = await save('owners', rec)
      if (!S.owners.some(o => o.id === saved.id)) return // refused by the API (toast shown)
      if (code) {
        try { const r = await callApi('ledgertraceVendorMap', { map: { [saved.id]: code } }); toast(r.message, 'success'); await refreshRecord('owners', saved.id) }
        catch (e) { toast(`${v.name} was added, but the vendor code was not set: ${e.message} Set it in Owners → Map Ledger Trace vendors.`, 'warning') }
      }
      setValue(saved.id); setPick(k => k + 1); setF(BLANK); setOpen(false)
    } finally { setBusy(false) }
  }

  return (
    <>
      {/* one full-width row: the dropdown, and the add button beside it at the same height. The dropdown is left to the
          browser (not held by React state), so picking a person always sticks; adding a person re-draws it with them chosen. */}
      <Cell full>
        <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start', flexDirection: { xs: 'column', sm: 'row' } }}>
          <SelectInput key={pick} grid={false} id="ls-mto" name="maintTo" label="Maintenance paid to" defaultValue={value} onChange={e => setValue(e.target.value)} options={options}
            hint="Blank = each owner gets their own maintenance share. Choose one person if the whole maintenance is paid to them." sx={{ flex: 1, width: '100%' }} />
          <Btn id="mp-open" onClick={() => setOpen(true)} sx={{ height: 40, flexShrink: 0, whiteSpace: 'nowrap', mt: { xs: 0, sm: 0 } }}>＋ Add maintenance person</Btn>
        </Box>
      </Cell>
      {/* a pop-up (portal): its events are kept from reaching the lease form around this field */}
      <Dialog open={open} onClose={() => (busy ? null : setOpen(false))} fullWidth maxWidth="md" aria-labelledby="mp-title"
        slotProps={{ paper: { sx: { borderRadius: '16px', bgcolor: 'var(--bg)' } } }}>
        <DialogTitle id="mp-title" sx={{ fontFamily: 'var(--f-display)', fontWeight: 700, pb: 0.5 }}>New maintenance person</DialogTitle>
        <DialogContent>
          <p className="small muted" style={{ margin: '0 0 14px' }}>Paid this lease’s maintenance only — a payment voucher each month, no GST (as in Ledger Trace). Only the name is needed now — bank and contact details can be added later in Owners.</p>
          <Box component="form" id="f-mp" onSubmit={e => { e.preventDefault(); e.stopPropagation(); add() }} onChange={e => e.stopPropagation()} onInput={e => e.stopPropagation()} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5, pt: 1 }}>
              <TextInput grid={false} id="mp-name" label="Name as per PAN *" value={f.name} onChange={set('name')} />
              <TextInput grid={false} id="mp-phone" label="Mobile" type="tel" value={f.phone} onChange={set('phone')} placeholder="+91 98480 11223" />
              <TextInput grid={false} id="mp-pan" label="PAN" value={f.pan} onChange={set('pan')} upper maxLength={10} placeholder="ABCDE1234F" hint="For TDS, if any" />
              <TextInput grid={false} id="mp-gst" label="GSTIN (optional)" value={f.gstin} onChange={set('gstin')} upper maxLength={15} />
              <TextInput grid={false} id="mp-hold" label="Account holder name" value={f.acctHolder} onChange={set('acctHolder')} placeholder="Same as the name if blank" />
              <TextInput grid={false} id="mp-bank" label="Bank name" value={f.bankName} onChange={set('bankName')} placeholder="e.g. ICICI Bank" />
              <TextInput grid={false} id="mp-acct" label="Account number" value={f.acctNo} onChange={set('acctNo')} inputMode="numeric" />
              <TextInput grid={false} id="mp-ifsc" label="IFSC" value={f.ifsc} onChange={set('ifsc')} upper maxLength={11} placeholder="ICIC0001234" />
              <TextInput grid={false} id="mp-email" label="Email (optional)" type="email" value={f.email} onChange={set('email')} />
              {vendors && !vErr ? (
                <Autocomplete id="mp-ven" size="small" options={vendors} filterOptions={filter} value={vendors.find(x => x.code === f.vendorCode) || null}
                  isOptionEqualToValue={(a, b) => a.code === b.code} getOptionLabel={x => `${x.code} · ${x.name}`}
                  getOptionDisabled={x => usedBy.has(x.code)}
                  onChange={(_, x) => setF({ ...f, vendorCode: x ? x.code : '' })}
                  renderOption={({ key, ...props }, x) => (
                    <li key={key} {...props}><Box sx={{ minWidth: 0 }}><span className="mono" style={{ fontWeight: 600 }}>{x.code}</span> {x.name}<div className="small muted">{[x.gstin && x.gstin !== '—' ? x.gstin : '', x.category, usedBy.has(x.code) ? `already used by ${usedBy.get(x.code)}` : ''].filter(Boolean).join(' · ')}</div></Box></li>
                  )}
                  renderInput={p => <TextField {...p} label="Vendor in Ledger Trace (optional)" placeholder="Search name or VEN code" helperText="Choose them if they are already a vendor there — maintenance syncs by this code. Blank: a new OWN code is given." />} />
              ) : (
                <TextInput grid={false} id="mp-ven" label="Vendor code in Ledger Trace (optional)" value={f.vendorCode} onChange={set('vendorCode')} upper placeholder={vendors ? 'VEN-0517' : 'Loading vendors…'} hint={vErr ? `Ledger Trace list not available (${vErr}) — type the code, e.g. VEN-0517.` : 'If they are already a vendor there — maintenance syncs by this code. Blank: a new OWN code is given.'} />
              )}
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Btn onClick={() => { setOpen(false); setF(BLANK) }} disabled={busy}>Cancel</Btn>
          <Btn primary type="submit" form="f-mp" disabled={busy}>{busy ? 'Adding…' : 'Add and choose'}</Btn>
        </DialogActions>
      </Dialog>
    </>
  )
}
