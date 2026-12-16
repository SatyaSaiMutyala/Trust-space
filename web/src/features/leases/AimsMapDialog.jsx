/* Leases → Map AIMS services: for each lease, owner and type (rent, maintenance) choose the AIMS service (Overheads →
   Services) its monthly invoice is booked against. The invoice then arrives in AIMS as a service receipt (SRN) under that
   service's vendor, branch and expense head. One service for each row; nothing is sent while a row has none.
   Suggestions: the same vendor (GSTIN, or the name without titles and word order) with a rent or maintenance head, when
   only one service fits. A row with no service in AIMS can have one created from here. */
import { useEffect, useMemo, useState } from 'react'
import Box from '@mui/material/Box'
import Dialog from '@mui/material/Dialog'
import DialogTitle from '@mui/material/DialogTitle'
import DialogContent from '@mui/material/DialogContent'
import DialogActions from '@mui/material/DialogActions'
import Autocomplete, { createFilterOptions } from '@mui/material/Autocomplete'
import TextField from '@mui/material/TextField'
import { toast } from '../../store/store'
import { callApi } from '../../app/store'
import { inr } from '../../domain/utils'
import { Btn } from '../../components/ui/Layout'
import { StatusChip } from '../../components/ui/Status'
import { Bar } from '../../components/ui/Skeletons'

const TITLES = new Set(['mr', 'mrs', 'ms', 'smt', 'sri', 'shri', 'sree', 'dr', 'm', 's', 'and', 'the'])
const nameKey = n => String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w && !TITLES.has(w)).sort().join(' ')
const idOf = r => `${r.leaseId}|${r.ownerId}|${r.type}`
const ofType = (head, type) => (type === 'Maintenance' ? /maint/i.test(head) : /rent/i.test(head) && !/maint/i.test(head))

const svcFilter = createFilterOptions({ limit: 60, stringify: s => `${s.no} ${s.provider} ${s.item} ${s.head} ${s.branch}` })
const venFilter = createFilterOptions({ limit: 60, stringify: v => `${v.name} ${v.code} ${v.gstin}` })
const chip = on => ({ font: 'inherit', fontSize: 13, px: 1.4, py: 0.5, borderRadius: 99, cursor: 'pointer', border: '1.5px solid', borderColor: on ? 'var(--accent, #1d7a3e)' : 'var(--line)', bgcolor: on ? 'color-mix(in srgb, var(--accent, #1d7a3e) 12%, var(--surface))' : 'var(--surface)', fontWeight: on ? 600 : 400, color: 'inherit' })
const link = { font: 'inherit', fontWeight: 600, color: 'var(--accent, #1d7a3e)', bgcolor: 'transparent', border: 0, p: 0, cursor: 'pointer' }
const GRID = { display: 'grid', gridTemplateColumns: 'minmax(220px, 1fr) minmax(300px, 1.4fr) 110px', gap: 2, alignItems: 'center', px: 3, py: 1.25, borderBottom: '1px solid var(--line)', '@media (max-width:760px)': { gridTemplateColumns: '1fr' } }

/** A service AIMS does not have yet: vendor, head and branch are AIMS's own; the amount, GST and TDS come from the lease. */
function NewService({ r, data, onDone, onClose }) {
  const [vendor, setVendor] = useState(() => {
    const same = data.vendors.filter(v => (r.gstin && v.gstin === r.gstin) || nameKey(v.name) === nameKey(r.owner))
    return same.length === 1 ? same[0] : null
  })
  const [head, setHead] = useState(() => { const h = data.heads.filter(x => ofType(x, r.type)); return h.length === 1 ? h[0] : null })
  const [branch, setBranch] = useState(() => data.branches.find(b => r.city && b.toLowerCase() === r.city.toLowerCase()) || null)
  const [busy, setBusy] = useState(false)
  const create = async () => {
    setBusy(true)
    try { const x = await callApi('aimsService', { leaseId: r.leaseId, ownerId: r.ownerId, type: r.type, provider: vendor.name, head, branch }); toast(x.message, 'success'); await onDone() } catch (e) { toast(e.message, 'error'); setBusy(false) }
  }
  return (
    <Box sx={{ gridColumn: '1 / -1', p: 2, border: '1px solid var(--line)', borderRadius: '12px', bgcolor: 'var(--surface)', display: 'grid', gap: 1.5 }}>
      <div><b>New AIMS service</b> <span className="small muted">{r.type} for {r.owner}, {r.property} · {inr(r.amount)} a month · {r.payTiming.toLowerCase()}. GST and TDS are taken from the lease.</span></div>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 1.5 }}>
        <Autocomplete size="small" options={data.vendors} value={vendor} filterOptions={venFilter} isOptionEqualToValue={(a, b) => a.name === b.name} getOptionLabel={v => v.name} onChange={(_, v) => setVendor(v)}
          renderOption={({ key, ...p }, v) => <li key={key} {...p}><Box>{v.name}<div className="small muted">{[v.code, v.gstin].filter(Boolean).join(' · ')}</div></Box></li>}
          renderInput={p => <TextField {...p} label="AIMS vendor" helperText={vendor ? ' ' : 'Not listed? Add and approve the vendor in AIMS first.'} />} />
        <Autocomplete size="small" options={data.heads} value={head} onChange={(_, v) => setHead(v)} renderInput={p => <TextField {...p} label="Expense head" />} />
        <Autocomplete size="small" options={data.branches} value={branch} onChange={(_, v) => setBranch(v)} renderInput={p => <TextField {...p} label="Branch" />} />
      </Box>
      <Box sx={{ display: 'flex', gap: 1 }}><Btn sm primary disabled={busy || !vendor || !head || !branch} onClick={create}>{busy ? 'Creating…' : 'Create in AIMS'}</Btn><Btn sm ghost disabled={busy} onClick={onClose}>Cancel</Btn></Box>
    </Box>
  )
}

export default function AimsMapDialog({ onClose }) {
  const [data, setData] = useState(null) // { rows, services, vendors, heads, branches }
  const [err, setErr] = useState('')
  const [pick, setPick] = useState({}) // row → service number ('' = none), only for rows changed here
  const [adding, setAdding] = useState('')
  const [q, setQ] = useState('')
  const [show, setShow] = useState('all')
  const [busy, setBusy] = useState(false)

  const load = () => callApi('aimsLinks').then(r => setData(r.data), e => setErr(e.message))
  useEffect(() => { load() }, []) // mounted only while open, so every opening starts fresh
  const retry = () => { setErr(''); setData(null); load() }

  const rows = useMemo(() => data?.rows || [], [data])
  const byNo = useMemo(() => new Map((data?.services || []).map(s => [s.no, s])), [data])
  const noOf = r => (idOf(r) in pick ? pick[idOf(r)] : r.service)
  const users = useMemo(() => {
    const m = new Map()
    for (const r of rows) { const no = idOf(r) in pick ? pick[idOf(r)] : r.service; if (no) m.set(no, [...(m.get(no) || []), r]) }
    return m
  }, [rows, pick])
  const clash = r => { const no = noOf(r); return no ? users.get(no).filter(x => x !== r) : [] }

  // a suggestion only when one free service fits: same vendor, right kind of head (and the same branch, if several)
  const suggest = useMemo(() => {
    const out = {}; const seen = new Map()
    if (!data) return out
    const gst = new Map(data.vendors.filter(v => v.gstin).map(v => [v.name, v.gstin]))
    for (const r of rows) {
      if (r.service) continue
      let fit = data.services.filter(s => ofType(s.head, r.type) && !rows.some(x => x.service === s.no) && (nameKey(s.provider) === nameKey(r.owner) || (r.gstin && gst.get(s.provider) === r.gstin)))
      if (fit.length > 1) fit = fit.filter(s => r.city && s.branch.toLowerCase() === r.city.toLowerCase())
      if (fit.length === 1) { out[idOf(r)] = fit[0]; seen.set(fit[0].no, (seen.get(fit[0].no) || 0) + 1) }
    }
    for (const k of Object.keys(out)) if (seen.get(out[k].no) > 1) delete out[k] // fits two rows: the user decides
    return out
  }, [data, rows])

  const changed = rows.filter(r => idOf(r) in pick && pick[idOf(r)] !== r.service)
  const clashes = rows.filter(r => clash(r).length)
  const waiting = rows.filter(r => !noOf(r) && suggest[idOf(r)] && !users.has(suggest[idOf(r)].no))
  const mapped = rows.filter(r => noOf(r)).length
  const count = { all: rows.length, open: rows.length - mapped, mapped }
  const shown = rows.filter(r => {
    const s = byNo.get(noOf(r))
    if (show === 'open' && noOf(r)) return false
    if (show === 'mapped' && !noOf(r)) return false
    return !q || `${r.property} ${r.city} ${r.owner} ${r.leaseRef} ${r.type} ${noOf(r)} ${s?.provider || ''}`.toLowerCase().includes(q.toLowerCase())
  })
  const set = (r, no) => setPick(p => ({ ...p, [idOf(r)]: no }))

  const save = async () => {
    setBusy(true)
    try {
      const x = await callApi('aimsLinksSave', { rows: changed.map(r => ({ leaseId: r.leaseId, ownerId: r.ownerId, type: r.type, service: pick[idOf(r)] })) })
      toast(x.message, 'success'); onClose()
    } catch (e) { toast(e.message, 'error'); setBusy(false) }
  }

  return (
    <Dialog open onClose={() => (busy ? null : onClose())} fullWidth maxWidth="lg" aria-labelledby="am-title"
      slotProps={{ paper: { sx: { borderRadius: '16px', height: 'min(860px, calc(100% - 48px))', bgcolor: 'var(--bg)' } } }}>
      <DialogTitle id="am-title" sx={{ fontFamily: 'var(--f-display)', fontWeight: 700, pb: 0.25 }}>Map AIMS services</DialogTitle>
      <Box sx={{ px: 3, pb: 1.5, color: 'var(--muted)', fontSize: 13.5 }}>Choose the AIMS service for each owner’s rent and maintenance. Every month their invoice is booked in AIMS as a service receipt (SRN) under it. An invoice without a service is not sent.</Box>
      <Box sx={{ px: 3, pb: 1.5, display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', borderBottom: '1px solid var(--line)' }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search property, owner, lease or service" aria-label="Search" style={{ flex: '1 1 240px', minWidth: 200, font: 'inherit', padding: '7px 10px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)' }} />
        {[['all', 'All'], ['open', 'Not mapped'], ['mapped', 'Mapped']].map(([k, l]) => <Box key={k} component="button" type="button" aria-pressed={show === k} sx={chip(show === k)} onClick={() => setShow(k)}>{l}{data ? ` (${count[k]})` : ''}</Box>)}
        {waiting.length ? <Btn sm onClick={() => setPick(p => ({ ...p, ...Object.fromEntries(waiting.map(r => [idOf(r), suggest[idOf(r)].no])) }))}>Use {waiting.length} suggestion{waiting.length === 1 ? '' : 's'}</Btn> : null}
      </Box>
      <DialogContent sx={{ p: 0 }}>
        {err ? (
          <Box sx={{ p: 4, textAlign: 'center' }}><p style={{ margin: '0 0 12px' }}>{err}</p><Btn onClick={retry}>Try again</Btn></Box>
        ) : !data ? (
          <Box role="status" aria-label="Loading the services from AIMS">
            {[60, 75, 50, 68, 55, 72].map((w, i) => (
              <Box key={i} sx={GRID}>
                <Box sx={{ display: 'grid', gap: 0.75 }}><Bar w={`${w}%`} h={14} /><Bar w="45%" h={10} /></Box>
                <Box sx={{ height: 40, border: '1px solid var(--line)', borderRadius: '8px', display: 'flex', alignItems: 'center', px: 1.5 }}><Bar w={`${w - 10}%`} h={12} /></Box>
                <Bar w={84} h={24} r={12} />
              </Box>
            ))}
          </Box>
        ) : !shown.length ? (
          <p className="muted" style={{ padding: 24, margin: 0, textAlign: 'center' }}>{q ? `Nothing matches “${q}”.` : 'Nothing here.'}</p>
        ) : shown.map(r => {
          const k = idOf(r), no = noOf(r), s = no ? byNo.get(no) : null, others = clash(r), sug = !no ? suggest[k] : null
          const isChanged = changed.includes(r), gone = no && !s
          return (
            <Box key={k} sx={{ ...GRID, bgcolor: isChanged ? 'color-mix(in srgb, var(--accent, #1d7a3e) 5%, transparent)' : 'transparent' }}>
              <Box sx={{ minWidth: 0 }}>
                <b>{r.property}</b> <StatusChip label={r.type} k={r.type === 'Rent' ? 'info' : 'idle'} />
                <div>{r.owner}</div>
                <div className="small muted"><span className="mono">{r.leaseRef}</span> · {inr(r.amount)} a month</div>
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Autocomplete size="small" options={data.services} value={s || null} filterOptions={svcFilter} isOptionEqualToValue={(a, b) => a.no === b.no}
                  getOptionLabel={x => `${x.no} · ${x.provider}`} onChange={(_, x) => set(r, x ? x.no : '')}
                  renderOption={({ key, ...p }, x) => <li key={key} {...p}><Box sx={{ minWidth: 0 }}><span className="mono" style={{ fontWeight: 600 }}>{x.no}</span> {x.provider}<div className="small muted">{[x.item, x.head, x.branch, x.amount ? inr(x.amount) : '', (users.get(x.no) || []).some(y => y !== r) ? 'already chosen' : ''].filter(Boolean).join(' · ')}</div></Box></li>}
                  renderInput={p => <TextField {...p} placeholder={gone ? `${no} is no longer active in AIMS` : 'Choose the AIMS service'} error={!!others.length || !!gone} />} />
                {s ? <div className="small muted" style={{ marginTop: 4 }}>{[s.item, s.head, s.branch].filter(Boolean).join(' · ')}</div> : null}
                {s && nameKey(s.provider) !== nameKey(r.owner) ? <div className="small" style={{ color: 'var(--warn-ink, #8a5a00)', marginTop: 4 }}>The AIMS vendor is {s.provider}, not {r.owner}. Check that it is the same person.</div> : null}
                {others.length ? <div className="small" style={{ color: 'var(--bad)', marginTop: 4 }}>Also chosen for {others.map(x => `${x.owner} (${x.property}, ${x.type.toLowerCase()})`).join(', ')}. Each needs its own.</div> : null}
                {!no ? (
                  <Box className="small" sx={{ mt: 0.5, display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                    {sug ? <><span className="muted">Suggested: <span className="mono">{sug.no}</span> {sug.provider}</span><Box component="button" type="button" sx={link} onClick={() => set(r, sug.no)}>Use</Box></> : null}
                    {!r.service && adding !== k ? <Box component="button" type="button" sx={link} onClick={() => setAdding(k)}>Create new service</Box> : null}
                  </Box>
                ) : null}
              </Box>
              <Box>{isChanged ? <StatusChip label={no ? 'Changed' : 'Will be removed'} k="warn" /> : no ? <StatusChip label="Mapped" k="ok" /> : <StatusChip label="Not mapped" k="idle" />}</Box>
              {adding === k && !no ? <NewService r={r} data={data} onClose={() => setAdding('')} onDone={async () => { await load(); setAdding('') }} /> : null}
            </Box>
          )
        })}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5, gap: 1, borderTop: '1px solid var(--line)' }}>
        <span className="small muted" style={{ marginRight: 'auto' }}>{clashes.length ? <span style={{ color: 'var(--bad)' }}>One service is chosen twice. Fix it to save.</span> : changed.length ? `${changed.length} change${changed.length === 1 ? '' : 's'} to save` : data ? `${mapped} of ${rows.length} mapped` : ''}</span>
        <Btn onClick={onClose} disabled={busy}>Cancel</Btn>
        <Btn primary onClick={save} disabled={busy || !changed.length || !!clashes.length}>{busy ? 'Saving…' : `Save${changed.length ? ` ${changed.length}` : ''}`}</Btn>
      </DialogActions>
    </Dialog>
  )
}
