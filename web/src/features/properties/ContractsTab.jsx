/* Property → Contracts tab. The contracts filed under this property in Trust Legal (Real Estate & Facilities contracts
   with this property chosen), read live from Trust Legal each time — nothing is stored in TruSpace. Each card shows the
   key terms; "Details" opens everything entered when the contract was created, its signatories, files and history.
   Documents open from Trust Legal through the TruSpace API (backend routes/legal.js). */
import { useCallback, useEffect, useRef, useState } from 'react'
import Box from '@mui/material/Box'
import { callApi } from '../../app/store'
import { fileUrl } from '../../services/files'
import { fmtD, fmtDT } from '../../domain/utils'
import { Btn, Panel, Empty, Facts, FactGrid, Section, Stack } from '../../components/ui/Layout'
import { StatusChip } from '../../components/ui/Status'
import { Bar } from '../../components/ui/Skeletons'

const STATUS = { draft: ['Draft', 'idle'], review: ['In review', 'info'], pending: ['Awaiting signatures', 'warn'], signed: ['Signed', 'ok'], expired: ['Expired', 'bad'], rejected: ['Rejected', 'bad'] }
const STAGE = { draft: ['Draft', 'not sent for approval yet'], review: ['In review', 'with the legal reviewer or awaiting admin approval'], pending: ['Awaiting signatures', 'approved — out for eSign'], signed: ['Executed', 'signed by every party'], expired: ['Expired', 'past its validity'], rejected: ['Rejected', 'kept as a record; cannot be signed'] }
const SERIF = "'Playfair Display', Georgia, 'Times New Roman', serif"
const SIG = { pending: ['Not signed', 'idle'], otp_sent: ['OTP sent', 'info'], verified: ['Verified', 'info'], signed: ['Signed', 'ok'] }
const chip = (map, s) => { const [l, k] = map[s] || [s || '—', 'idle']; return <StatusChip label={l} k={k} /> }
const docUrl = (id, what = 'document', download) => fileUrl({ url: `/api/legal/contracts/${encodeURIComponent(id)}/${what}${download ? '?download=1' : ''}` })
const kb = n => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n ? `${Math.max(1, Math.round(n / 1024))} KB` : '')

export default function ContractsTab({ P }) {
  const [state, setState] = useState({ loading: true, on: true, list: [], error: '' })
  const [openId, setOpenId] = useState(null) // the contract shown as a full page (like Trust Legal's contract page)
  const load = useCallback(async () => {
    setState(s => ({ ...s, loading: true, error: '' }))
    try {
      const r = await callApi('legalContracts', P.id)
      setState({ loading: false, on: r.data?.on !== false, list: r.data?.contracts || [], error: '' })
    } catch (e) { setState({ loading: false, on: true, list: [], error: e.message }) }
  }, [P.id])
  useEffect(() => { load() }, [load])

  const head = (
    <Panel title="Contracts" sub={`From Trust Legal — Real Estate & Facilities contracts filed under ${P.name}${P.code ? ` (${P.code})` : ''}`}
      actions={<Btn sm onClick={load} disabled={state.loading}>{state.loading ? 'Loading…' : 'Refresh'}</Btn>} body={false} />
  )
  if (state.loading && !state.list.length) return <Stack>{head}<CardSkeleton /><CardSkeleton /></Stack>
  if (!state.on) return <Stack>{head}<Empty panel>Trust Legal is not connected. Set TRUSTLEGAL_URL and TRUSTLEGAL_API_KEY on the server.</Empty></Stack>
  if (state.error) return <Stack>{head}<Empty panel>{state.error} <Btn sm onClick={load}>Try again</Btn></Empty></Stack>
  if (!state.list.length) return <Stack>{head}<Empty panel>No contracts for this property yet. In Trust Legal, create a contract under Real Estate &amp; Facilities and choose {P.name} as the property.</Empty></Stack>
  const cur = openId && state.list.find(c => c.id === openId)
  if (cur) return <ContractPage c={cur} onBack={() => setOpenId(null)} />
  return <Stack>{head}{state.list.map(c => <ContractCard key={c.id} c={c} onOpen={() => setOpenId(c.id)} />)}</Stack>
}

function ContractCard({ c, onOpen }) {
  return (
    <Panel
      title={<Box component="button" type="button" onClick={onOpen} sx={{ all: 'unset', cursor: 'pointer', display: 'block', '&:hover h2': { color: 'var(--accent)' } }}><h2 style={{ margin: 0, fontFamily: SERIF }}>{c.title}</h2><div className="small muted"><span className="mono">{c.reference_no || `#${c.id}`}</span>{c.type ? ` · ${c.type}` : ''}{c.source === 'scan' ? ' · scanned copy' : ''}</div></Box>}
      actions={<Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
        {chip(STATUS, c.status)}
        <Btn sm primary onClick={onOpen}>Open contract</Btn>
      </Box>}>
      <FactGrid min={170} items={[
        ['Counterparty', c.party || '—', c.role],
        ['Category', c.category?.name || '—', c.category?.code],
        ['Effective from', c.effective_date ? fmtD(c.effective_date) : '—'],
        ['Valid until', c.expiry_date ? fmtD(c.expiry_date) : '—'],
        ['Signatures', c.signatories_total ? `${c.signed} of ${c.signatories_total}` : '—'],
        ['Value', c.value || '—'],
      ]} />
    </Panel>
  )
}

/* An opened contract: the title bar across the top (back, status, open / download), then a split view — every detail
   on the left, the contract PDF on the right. Both panes fill the screen and scroll on their own, so the document stays
   in view while the details are read. On a phone the document comes first, then the details. Read-only. */
function ContractPage({ c, onBack }) {
  const [d, setD] = useState(null), [err, setErr] = useState('')
  const top = useRef(null)
  const [pdfReady, setPdfReady] = useState(false) // the document's shimmer page stays until the PDF has loaded
  useEffect(() => { let live = true; callApi('legalContract', c.id).then(r => live && setD(r.data), e => live && setErr(e.message)); return () => { live = false } }, [c.id])
  useEffect(() => { top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }) }, [c.id])
  const x = d || c
  const [stage, stageNote] = STAGE[x.status] || [STATUS[x.status]?.[0] || x.status, '']
  const pane = { border: '1px solid var(--line)', borderRadius: 'var(--r)', minHeight: 0, height: { md: 'calc(100vh - 150px)' }, minWidth: 0 }
  return (
    <Stack gap={1.5}>
      <Box ref={top} sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap', scrollMarginTop: 80 }}>
        <Box component="button" type="button" onClick={onBack} aria-label="All contracts" title="All contracts"
          sx={{ height: 34, px: 1.25, flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 0.75, borderRadius: '8px', border: '1px solid var(--line)', bgcolor: 'var(--surface)', cursor: 'pointer', font: 'inherit', fontSize: 13, color: 'var(--muted)', '&:hover': { color: 'var(--accent)', borderColor: 'var(--accent)' } }}>← All contracts</Box>
        <Box sx={{ flex: 1, minWidth: 220 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexWrap: 'wrap' }}>
            <Box component="h2" sx={{ m: 0, fontFamily: SERIF, fontWeight: 600, fontSize: { xs: 20, sm: 24 }, lineHeight: 1.2 }}>{x.title}</Box>
            {chip(STATUS, x.status)}
          </Box>
          <div className="small muted" style={{ marginTop: 2 }}><span className="mono">{x.reference_no || `#${x.id}`}</span>{[x.type, x.party, x.signatories_total ? `${x.signed}/${x.signatories_total} signed` : ''].filter(Boolean).map(t => ` · ${t}`).join('')}</div>
        </Box>
        {x.has_document ? (
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            <Btn component="a" href={docUrl(x.id)} target="_blank" rel="noopener">Open in new tab</Btn>
            <Btn primary component="a" href={docUrl(x.id, 'document', true)}>Download PDF</Btn>
          </Box>
        ) : null}
      </Box>

      <Box sx={{ display: 'grid', gap: 2, alignItems: 'stretch', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(340px, 5fr) minmax(0, 7fr)' } }}>
        {/* left: the details, scrolling inside their own pane */}
        <Box sx={{ ...pane, order: { xs: 2, md: 1 }, overflowY: { md: 'auto' }, bgcolor: 'var(--bg)', p: 1.5, overscrollBehavior: 'contain',
          scrollbarWidth: 'thin', '&::-webkit-scrollbar': { width: 8 }, '&::-webkit-scrollbar-thumb': { bgcolor: 'var(--line)', borderRadius: 8 } }}>
          <Stack gap={1.5}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, px: 1.75, py: 1.25, border: '1px solid var(--line)', borderRadius: 'var(--r)', bgcolor: 'color-mix(in srgb, var(--accent) 6%, var(--surface))' }}>
              <Box sx={{ width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center', border: '2px solid var(--accent)', color: 'var(--accent)', fontSize: 14, flexShrink: 0 }}>◎</Box>
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow" style={{ fontSize: 10.5, letterSpacing: '.12em' }}>Current stage</div>
                <b>{stage}</b>{stageNote ? <div className="small muted">{stageNote}</div> : null}
              </div>
            </Box>
            {err ? <div className="small" style={{ color: 'var(--bad)' }}>{err}</div> : !d ? <DetailsSkeleton /> : <Details d={d} />}
          </Stack>
        </Box>
        {/* right: the contract document, always in view */}
        <Box sx={{ ...pane, order: { xs: 1, md: 2 }, overflow: 'hidden', bgcolor: '#F4F1EA', display: 'flex', flexDirection: 'column', position: 'relative' }}>
          {x.has_document ? (
            <>
              <Box component="iframe" title={`${x.title} — contract`} src={docUrl(x.id) + '#view=FitH&navpanes=0'} onLoad={() => setPdfReady(true)}
                sx={{ display: 'block', width: '100%', flex: 1, height: { xs: '70vh', md: 'auto' }, border: 0, opacity: pdfReady ? 1 : 0, transition: 'opacity .25s ease' }} />
              {pdfReady ? null : <PdfSkeleton />}
            </>
          ) : <Box sx={{ m: 'auto', p: 4, textAlign: 'center' }} className="muted">This contract has no document yet.</Box>}
        </Box>
      </Box>
    </Stack>
  )
}

/* ── Shimmer placeholders, in the same shape as what they stand in for ── */

/* A contract card: serif title + reference line, status chip and "Open contract", then the six key-fact tiles. */
function CardSkeleton() {
  return (
    <Panel role="status" aria-label="Loading"
      title={<Box sx={{ display: 'grid', gap: 0.9, py: 0.25 }}><Bar w={280} h={22} /><Bar w={210} h={11} /></Box>}
      actions={<Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}><Bar w={84} h={24} r={12} /><Bar w={118} h={32} r={8} /></Box>}>
      <div className="fgrid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))' }}>
        {['60%', '75%', '50%', '55%', '40%', '45%'].map((w, i) => (
          <div className="fg" key={i}><Bar w="45%" h={10} /><Bar w={w} h={15} sx={{ mt: 0.9 }} /><Bar w="30%" h={10} sx={{ mt: 0.9, visibility: i < 2 ? 'visible' : 'hidden' }} /></div>
        ))}
      </div>
    </Panel>
  )
}

/* The left pane while the details load: section cards with a header strip and two-column label / value facts. */
function DetailsSkeleton() {
  return (
    <Stack gap={2}>
      {[10, 4, 2, 2, 1].map((n, s) => (
        <Section key={s} title={<Bar w={s ? 90 : 70} h={11} sx={{ my: 0.25 }} />}>
          <div className="facts" role="status" aria-label="Loading">
            {Array.from({ length: n }, (_, i) => (
              <div className="fact" key={i}><div className="l"><Bar w="45%" h={10} /></div><div className="v"><Bar w={['80%', '65%', '90%', '55%', '70%'][(i + s) % 5]} h={15} sx={{ mt: 0.75 }} /></div></div>
            ))}
          </div>
        </Section>
      ))}
    </Stack>
  )
}

/* The right pane while the PDF loads: the viewer's dark toolbar and a white page with the deed's heading and text lines. */
function PdfSkeleton() {
  const line = (w, k) => <Bar key={k} w={w} h={8} r={3} />
  return (
    <Box role="status" aria-label="Loading the contract" sx={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', bgcolor: '#F4F1EA' }}>
      <Box sx={{ height: 56, flexShrink: 0, bgcolor: '#3C3C3C', display: 'flex', alignItems: 'center', gap: 2, px: 2 }}>
        {[60, 90, 26, 26, 26].map((w, i) => <Box key={i} sx={{ width: w, height: 14, borderRadius: '4px', bgcolor: 'rgba(255,255,255,.14)' }} />)}
        <Box sx={{ flex: 1 }} />
        {[22, 22, 22].map((w, i) => <Box key={i} sx={{ width: w, height: 14, borderRadius: '4px', bgcolor: 'rgba(255,255,255,.14)' }} />)}
      </Box>
      <Box sx={{ flex: 1, overflow: 'hidden', p: { xs: 1.5, md: 2 } }}>
        <Box sx={{ bgcolor: '#fff', mx: 'auto', maxWidth: 820, minHeight: '100%', boxShadow: '0 1px 4px rgba(0,0,0,.12)', px: { xs: 3, md: 5 }, py: 4, display: 'grid', gap: 1.4, alignContent: 'start' }}>
          <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}><Bar w={150} h={9} r={3} /></Box>
          <Box sx={{ borderTop: '1px solid #e7e2d6', mb: 1 }} />
          <Box sx={{ display: 'flex', justifyContent: 'center' }}><Bar w={220} h={16} r={4} /></Box>
          <Box sx={{ borderTop: '2px solid #2b2b2b', opacity: .15, mb: 2 }} />
          {['100%', '96%', '98%', '72%'].map(line)}
          <Box sx={{ height: 8 }} />
          <Bar w={180} h={11} r={3} />
          {['100%', '94%', '97%', '99%', '60%'].map(line)}
          <Box sx={{ height: 8 }} />
          <Bar w={150} h={11} r={3} />
          {['98%', '100%', '92%', '85%'].map(line)}
        </Box>
      </Box>
    </Box>
  )
}

function Details({ d }) {
  return (
    <Stack gap={2}>
      <Section title="Contract">
        <Facts items={[
          ['Reference', <span key="r" className="mono">{d.reference_no || `#${d.id}`}</span>],
          ['Title', d.title], ['Category', d.category ? `${d.category.code} · ${d.category.name}` : null], ['Type', d.type],
          d.subtype ? ['Sub-type / variant', d.subtype] : null,
          ['Counterparty', d.party], ['Role', d.role], ['Status', chip(STATUS, d.status)],
          ['Effective from', d.effective_date ? fmtD(d.effective_date) : null], ['Valid until', d.expiry_date ? fmtD(d.expiry_date) : null],
          d.value ? ['Value', d.value] : null,
          ['Property', d.property ? `${d.property.name}${d.property.code ? ` — ${d.property.code}` : ''}` : null],
          d.parent ? ['Linked parent', `${d.parent.reference_no || ''} ${d.parent.title}`.trim()] : null,
          ['Admin approval', d.admin_verified ? `Approved${d.admin_verified_at ? ` · ${fmtDT(d.admin_verified_at)}` : ''}` : 'Not yet'],
          d.admin_notes ? ['Admin notes', d.admin_notes] : null,
          ['Created', d.created_at ? fmtDT(d.created_at) : null], ['Last changed', d.updated_at ? fmtDT(d.updated_at) : null],
        ]} />
      </Section>

      {(d.sections || []).map(s => (
        <Section key={s.key} title={s.title}><Facts items={s.fields.map(f => [f.label, f.value])} /></Section>
      ))}

      <Section title="Documents">
        {d.has_document || d.files?.length ? (
          <Box sx={{ display: 'grid', gap: 1 }}>
            {d.has_document ? <DocRow name={d.status === 'signed' && d.source !== 'scan' ? 'Executed contract (PDF)' : 'Contract document (PDF)'} view={docUrl(d.id)} down={docUrl(d.id, 'document', true)} /> : null}
            {(d.files || []).map(f => <DocRow key={f.id} name={f.name} sub={kb(f.size)} view={docUrl(d.id, `files/${encodeURIComponent(f.id)}`)} down={docUrl(d.id, `files/${encodeURIComponent(f.id)}`, true)} />)}
          </Box>
        ) : <span className="muted small">No documents.</span>}
      </Section>

      {d.signatories?.length ? (
        <Section title="Signatories">
          <Box sx={{ display: 'grid', gap: 1 }}>
            {d.signatories.map((s, i) => (
              <Box key={i} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1.5, flexWrap: 'wrap', alignItems: 'center', py: 0.75, borderBottom: '1px solid var(--line)', '&:last-child': { borderBottom: 0 } }}>
                <div><b>{s.name}</b> <span className="small muted">· {s.role}</span><div className="small muted">{[s.email, s.phone].filter(Boolean).join(' · ')}</div></div>
                <div style={{ textAlign: 'right' }}>{chip(SIG, s.status)}{s.signed_at ? <div className="small muted">{fmtDT(s.signed_at)}</div> : null}</div>
              </Box>
            ))}
          </Box>
        </Section>
      ) : null}

      {d.reviews?.length ? (
        <Section title="Legal review">
          <Facts items={d.reviews.map(r => [`Round ${r.version || ''}`.trim(), `${r.reviewer || ''} · ${r.decision ? (r.decision === 'approved' ? 'Approved' : 'Changes requested') : r.status}${r.at ? ` · ${fmtDT(r.at)}` : ''}`])} />
        </Section>
      ) : null}

      {d.history?.length ? (
        <Section title="History">
          <Box sx={{ display: 'grid', gap: 0.5, maxHeight: 260, overflowY: 'auto' }}>
            {d.history.map((h, i) => <div key={i} className="small"><span className="muted">{h.at ? fmtDT(h.at) : ''}</span> · {h.activity}{h.by ? <span className="muted"> — {h.by}</span> : null}</div>)}
          </Box>
        </Section>
      ) : null}
    </Stack>
  )
}

function DocRow({ name, sub, view, down }) {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, flexWrap: 'wrap', p: 1, border: '1px solid var(--line)', borderRadius: '8px' }}>
      <div style={{ minWidth: 0 }}><b style={{ wordBreak: 'break-word' }}>{name}</b>{sub ? <span className="small muted"> · {sub}</span> : null}</div>
      <Box sx={{ display: 'flex', gap: 1 }}>
        <Btn sm component="a" href={view} target="_blank" rel="noopener">Open</Btn>
        <Btn sm ghost component="a" href={down}>Download</Btn>
      </Box>
    </Box>
  )
}
