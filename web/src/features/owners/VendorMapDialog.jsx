/* Owners → Map Ledger Trace vendors: for each owner here, choose the supplier it is in Ledger Trace. The vendor code
   (VEN-0042, the Supplier Directory's code) is stored on the owner as vendorCode, and every rent invoice sent to
   Ledger Trace carries it, so the rent is filed under that supplier whatever the spelling of the names.
   Suggestions: same GSTIN, or the same name once titles, punctuation and word order are ignored. One vendor per owner. */
import { useEffect, useMemo, useState } from 'react'
import Box from '@mui/material/Box'
import Dialog from '@mui/material/Dialog'
import DialogTitle from '@mui/material/DialogTitle'
import DialogContent from '@mui/material/DialogContent'
import DialogActions from '@mui/material/DialogActions'
import Autocomplete, { createFilterOptions } from '@mui/material/Autocomplete'
import TextField from '@mui/material/TextField'
import { S, toast } from '../../store/store'
import { callApi } from '../../app/store'
import { refreshPortfolio } from '../../app/bootstrap'
import { Btn } from '../../components/ui/Layout'
import { StatusChip } from '../../components/ui/Status'
import { Bar } from '../../components/ui/Skeletons'

const TITLES = new Set(['mr', 'mrs', 'ms', 'smt', 'sri', 'shri', 'sree', 'dr', 'm', 's', 'and', 'the'])
const words = n => String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w && !TITLES.has(w))
const nameKey = n => words(n).sort().join(' ')

const filter = createFilterOptions({ limit: 60, stringify: v => `${v.code} ${v.name} ${v.gstin || ''}` })
const chip = on => ({ font: 'inherit', fontSize: 13, px: 1.4, py: 0.5, borderRadius: 99, cursor: 'pointer', border: '1.5px solid', borderColor: on ? 'var(--accent, #1d7a3e)' : 'var(--line)', bgcolor: on ? 'color-mix(in srgb, var(--accent, #1d7a3e) 12%, var(--surface))' : 'var(--surface)', fontWeight: on ? 600 : 400, color: 'inherit' })

export default function VendorMapDialog({ onClose }) {
  const [vendors, setVendors] = useState(null)
  const [err, setErr] = useState('')
  const [pick, setPick] = useState({}) // ownerId → code ('' = none), only for owners changed here
  const [q, setQ] = useState('')
  const [show, setShow] = useState('all')
  const [busy, setBusy] = useState(false)

  const fetchVendors = () => callApi('ledgertraceVendors').then(r => setVendors(r.data || []), e => setErr(e.message))
  useEffect(() => { fetchVendors() }, []) // mounted only while open (OwnersPage), so every opening starts fresh
  const retry = () => { setErr(''); setVendors(null); fetchVendors() }

  const owners = useMemo(() => [...S.owners].sort((a, b) => a.name.localeCompare(b.name)), [])
  const byCode = useMemo(() => new Map((vendors || []).map(v => [v.code, v])), [vendors])
  const codeOf = o => (o.id in pick ? pick[o.id] : o.vendorCode || '')
  // a new owner's own code (OWN-0001) that Ledger Trace does not hold yet: made there with the first rent invoice
  const fresh = o => { const c = codeOf(o); return /^OWN-/.test(c) && !byCode.has(c) }

  // a suggestion for every owner not mapped yet: the same GSTIN first, then the same name
  const suggest = useMemo(() => {
    if (!vendors) return {}
    const byGst = new Map(), byName = new Map()
    for (const v of vendors) { if (v.gstin) byGst.set(v.gstin.toUpperCase(), v); const k = nameKey(v.name); if (k) byName.set(k, byName.has(k) ? null : v) }
    const out = {}
    for (const o of owners) {
      if (o.vendorCode && !(/^OWN-/.test(o.vendorCode) && !byCode.has(o.vendorCode))) continue // mapped already
      const g = o.gstin && byGst.get(o.gstin.toUpperCase())
      const n = byName.get(nameKey(o.name))
      if (g) out[o.id] = { v: g, why: 'same GSTIN' }
      else if (n) out[o.id] = { v: n, why: 'same name' }
    }
    return out
  }, [vendors, owners, byCode])

  // one vendor per owner: who else has this code
  const users = useMemo(() => {
    const m = new Map()
    for (const o of owners) { const c = o.id in pick ? pick[o.id] : o.vendorCode || ''; if (c) m.set(c, [...(m.get(c) || []), o]) }
    return m
  }, [owners, pick])
  const clash = o => { const c = codeOf(o); return c ? (users.get(c) || []).filter(x => x.id !== o.id) : [] }

  const changed = owners.filter(o => o.id in pick && pick[o.id] !== (o.vendorCode || ''))
  const clashes = owners.filter(o => clash(o).length)
  const open_ = owners.filter(o => !codeOf(o))
  const waiting = owners.filter(o => (!codeOf(o) || fresh(o)) && suggest[o.id] && !(users.get(suggest[o.id].v.code) || []).length)
  const count = { all: owners.length, open: open_.length, mapped: owners.length - open_.length, changed: changed.length }
  const shown = owners.filter(o => {
    if (show === 'open' && codeOf(o)) return false
    if (show === 'mapped' && !codeOf(o)) return false
    if (show === 'changed' && !changed.includes(o)) return false
    if (!q) return true
    const c = codeOf(o), v = byCode.get(c)
    return `${o.name} ${o.pan || ''} ${o.gstin || ''} ${c} ${v?.name || o.vendorName || ''}`.toLowerCase().includes(q.toLowerCase())
  })

  const set = (o, code) => setPick(p => ({ ...p, [o.id]: code }))
  const useSuggestions = () => setPick(p => ({ ...p, ...Object.fromEntries(waiting.map(o => [o.id, suggest[o.id].v.code])) }))

  const save = async () => {
    setBusy(true)
    try {
      const r = await callApi('ledgertraceVendorMap', { map: Object.fromEntries(changed.map(o => [o.id, pick[o.id]])) })
      toast(r.message, 'success')
      onClose()
      await refreshPortfolio({ force: true })
    } catch (e) { toast(e.message, 'error') } finally { setBusy(false) }
  }

  return (
    <Dialog open onClose={() => (busy ? null : onClose())} fullWidth maxWidth="lg" aria-labelledby="vm-title"
      slotProps={{ paper: { sx: { borderRadius: '16px', height: 'min(860px, calc(100% - 48px))', bgcolor: 'var(--bg)' } } }}>
      <DialogTitle id="vm-title" sx={{ fontFamily: 'var(--f-display)', fontWeight: 700, pb: 0.25 }}>Map Ledger Trace vendors</DialogTitle>
      <Box sx={{ px: 3, pb: 1.5, color: 'var(--muted)', fontSize: 13.5 }}>Choose the Ledger Trace vendor for each owner. The vendor code is saved on the owner, and their rent is filed under that vendor in Ledger Trace. New owners get their own code (OWN-0001), and Ledger Trace creates them with it on their first rent invoice.</Box>
      <Box sx={{ px: 3, pb: 1.5, display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', borderBottom: '1px solid var(--line)' }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search owner, PAN, GSTIN or vendor" aria-label="Search owners" style={{ flex: '1 1 240px', minWidth: 200, font: 'inherit', padding: '7px 10px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)' }} />
        {[['all', 'All'], ['open', 'Not mapped'], ['mapped', 'Mapped'], ['changed', 'Changed']].map(([k, l]) => (
          <Box key={k} component="button" type="button" aria-pressed={show === k} sx={chip(show === k)} onClick={() => setShow(k)}>{l} ({count[k]})</Box>
        ))}
        {waiting.length ? <Btn sm onClick={useSuggestions}>Use {waiting.length} suggestion{waiting.length === 1 ? '' : 's'}</Btn> : null}
      </Box>
      <DialogContent sx={{ p: 0 }}>
        {err ? (
          <Box sx={{ p: 4, textAlign: 'center' }}><p style={{ margin: '0 0 12px' }}>{err}</p><Btn onClick={retry}>Try again</Btn></Box>
        ) : !vendors ? (
          <Box role="status" aria-label="Loading the vendors from Ledger Trace">
            {Array.from({ length: 6 }, (_, i) => (
              <Box key={i} sx={{ display: 'grid', gridTemplateColumns: 'minmax(200px, 1fr) minmax(280px, 1.4fr) 120px', gap: 2, alignItems: 'center', px: 3, py: 1.25, borderBottom: '1px solid var(--line)', '@media (max-width:760px)': { gridTemplateColumns: '1fr' } }}>
                <Box sx={{ display: 'grid', gap: 0.75 }}><Bar w={['60%', '75%', '50%', '68%', '55%', '72%'][i]} h={14} /><Bar w="45%" h={10} /></Box>
                <Box sx={{ height: 40, border: '1px solid var(--line)', borderRadius: '8px', display: 'flex', alignItems: 'center', px: 1.5 }}><Bar w={['55%', '40%', '62%', '48%', '58%', '44%'][i]} h={12} /></Box>
                <Bar w={84} h={24} r={12} />
              </Box>
            ))}
          </Box>
        ) : !shown.length ? (
          <p className="muted" style={{ padding: 24, margin: 0, textAlign: 'center' }}>{q ? `No owner matches “${q}”.` : 'No owners here.'}</p>
        ) : shown.map(o => {
          const c = codeOf(o), v = c ? byCode.get(c) : null, isNew = fresh(o), s = !c || isNew ? suggest[o.id] : null, others = clash(o)
          const gone = c && !v && !isNew // stored code no longer in Ledger Trace
          const isChanged = changed.includes(o)
          return (
            <Box key={o.id} sx={{ display: 'grid', gridTemplateColumns: 'minmax(200px, 1fr) minmax(280px, 1.4fr) 120px', gap: 2, alignItems: 'center', px: 3, py: 1.25, borderBottom: '1px solid var(--line)', bgcolor: isChanged ? 'color-mix(in srgb, var(--accent, #1d7a3e) 5%, transparent)' : 'transparent', '@media (max-width:760px)': { gridTemplateColumns: '1fr' } }}>
              <Box sx={{ minWidth: 0 }}>
                <b>{o.name}</b>{o.party === 'Co-share' ? <> <StatusChip label="Co-share" k="info" /></> : null}
                <div className="small muted mono">{o.pan || 'No PAN'}{o.gstin ? ` · ${o.gstin}` : ''}</div>
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Autocomplete size="small" options={vendors} value={v || null} filterOptions={filter}
                  isOptionEqualToValue={(a, b) => a.code === b.code}
                  getOptionLabel={x => `${x.code} · ${x.name}`}
                  onChange={(_, x) => set(o, x ? x.code : '')}
                  renderOption={({ key, ...props }, x) => (
                    <li key={key} {...props}><Box sx={{ minWidth: 0 }}><span className="mono" style={{ fontWeight: 600 }}>{x.code}</span> {x.name}<div className="small muted">{[x.gstin, x.category, (users.get(x.code) || []).filter(y => y.id !== o.id).map(y => `mapped to ${y.name}`)[0]].filter(Boolean).join(' · ')}</div></Box></li>
                  )}
                  renderInput={p => <TextField {...p} placeholder={gone ? `${c} is no longer in Ledger Trace` : isNew ? `${c} · new vendor` : 'Choose the Ledger Trace vendor'} error={!!others.length || gone} />} />
                {others.length ? <div className="small" style={{ color: 'var(--bad)', marginTop: 4 }}>Also chosen for {others.map(x => x.name).join(', ')} — one vendor per owner.</div> : null}
                {isNew ? <div className="small muted" style={{ marginTop: 4 }}>New owner: {c} is created in Ledger Trace with the first rent invoice. If they are already a vendor there, choose it instead.</div> : null}
                {gone ? <div className="small" style={{ color: 'var(--bad)', marginTop: 4 }}>{c}{o.vendorName ? ` (${o.vendorName})` : ''} was deleted or merged in Ledger Trace. Choose again.</div> : null}
                {s ? (
                  <Box className="small" sx={{ mt: 0.5, display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className="muted">Suggested ({s.why}): <span className="mono">{s.v.code}</span> {s.v.name}</span>
                    <Box component="button" type="button" onClick={() => set(o, s.v.code)} sx={{ font: 'inherit', fontWeight: 600, color: 'var(--accent, #1d7a3e)', bgcolor: 'transparent', border: 0, p: 0, cursor: 'pointer' }}>Use</Box>
                  </Box>
                ) : null}
              </Box>
              <Box>{isChanged ? <StatusChip label={c ? 'Changed' : 'Will be removed'} k="warn" /> : isNew ? <StatusChip label="New vendor" k="info" /> : c ? <StatusChip label="Mapped" k="ok" /> : <StatusChip label="Not mapped" k="idle" />}</Box>
            </Box>
          )
        })}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5, gap: 1, borderTop: '1px solid var(--line)' }}>
        <span className="small muted" style={{ marginRight: 'auto' }}>{clashes.length ? <span style={{ color: 'var(--bad)' }}>One vendor is chosen for two owners — fix it to save.</span> : changed.length ? `${changed.length} change${changed.length === 1 ? '' : 's'} to save` : `${count.mapped} of ${count.all} owners mapped`}</span>
        <Btn onClick={onClose} disabled={busy}>Cancel</Btn>
        <Btn primary onClick={save} disabled={busy || !changed.length || !!clashes.length}>{busy ? 'Saving…' : `Save${changed.length ? ` ${changed.length}` : ''}`}</Btn>
      </DialogActions>
    </Dialog>
  )
}
