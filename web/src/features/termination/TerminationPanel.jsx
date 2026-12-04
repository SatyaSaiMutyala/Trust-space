/* The property's Termination tab — ending a lease early or at its end, separate from Exit.
   Pick the ground; the condition (1–7) follows from the effective date against the lock-in and lease end. The money,
   the full and final settlement split by co-owner, the checks and the approvals follow from the condition.
   Figures are worked out live (shared/calc/termination.js) and saved with "Save"; approvals and closing go through
   the API, which checks the order and the open items again. Owners see it read-only. */
import { useEffect, useMemo, useState } from 'react'
import { owner, isOwner, APP } from '../../store/store'
import { levelOf } from '../../store/access'
import { TODAY, fmtD, inr } from '../../domain/utils'
import { fileUrl, uploadFiles } from '../../services/files'
import { Btn } from '../../components/ui/Layout'
import { ConfirmButton } from '../../components/ui/Status'
import {
  terminationCalc, terminationGate, isLapse, spanText, termDocs,
  TERM_NAMES, TERM_OF, TERM_LAPSES, TERM_HANDOVER, TERM_APPROVALS, TERM_AMOUNTS,
} from '@calc/termination.js'
import { lockInOf, noticeOf } from '@calc/lease.js'
import { saveTermination, approveTermination, closeTermination, withdrawTermination } from './actions'

const BLANK = { ground: 'mutual', by: 'TDPL', raised: '', noticeDate: '', mode: 'Registered post with acknowledgement', eff: '', hand: '', sign: '', reason: '', chargeLock: false, chargeNotice: false, settle: 'cheque', refundDays: 30, lapse: { what: '', clause: '', noticed: '', defNotice: '', cure: 30, status: 'await', note: '' }, amt: Object.fromEntries(TERM_AMOUNTS.map(k => [k, 0])), owners: {}, checklist: TERM_HANDOVER.map(() => false), gate: { agree: false, refund: false }, docs: {} }
const MODES = ['Registered post with acknowledgement', 'Hand delivery with signed receipt', 'Courier', 'Email']
const PHASE = { lock: 'During lock-in', after: 'After lock-in', done: 'Lease period completed' }
const EDIT_KEYS = ['ground', 'by', 'raised', 'noticeDate', 'mode', 'eff', 'hand', 'sign', 'reason', 'chargeLock', 'chargeNotice', 'settle', 'refundDays', 'lapse', 'amt', 'owners', 'checklist', 'gate', 'docs']
const pick = T => Object.fromEntries(EDIT_KEYS.map(k => [k, T[k]]))

function consequences(r, L, by) {
  const lk = `${spanText(r.lockLeft)}, ${inr(r.lockAmt)}`, sh = r.shortDays ? `${r.shortDays} days, ${inr(r.shortAmt)}` : 'none on these dates', n = noticeOf(L, by === 'Owners' ? 'Owner' : 'Lessee')
  const claim = 'TDPL can claim fit-out cost not yet recovered, relocation cost and rent abatement for the period the premises were affected.'
  return {
    1: ['Both sides agree to end the lease before the lock-in expires.', `Rent for the unexpired lock-in (${lk}) is waived by default. Record the waiver in the agreement.`, 'The notice period can be shortened or waived by consent.', 'The deposit is refunded in full, less agreed dues.'],
    2: ['The lock-in is over, so no lock-in rent applies.', `The ${n}-month notice period applies unless both sides waive it. Shortfall: ${sh}.`, 'The deposit is refunded in full, less agreed dues.'],
    3: ['The lease has run its full term and is not being renewed.', 'No lock-in rent and no notice compensation.', 'If TDPL stays beyond the lease end date, the extra days are charged at the daily rent.', 'The deposit is refunded in full, less agreed dues.'],
    4: ['The owners did not meet a responsibility under the lease and did not put it right within the cure period.', `TDPL pays no rent for the unexpired lock-in (${lk}).`, 'No notice-period rent once the cure period has ended.', claim, 'The deposit is refunded in full.'],
    5: ['TDPL did not meet a responsibility under the lease and did not put it right within the cure period.', `The owners can claim rent for the unexpired lock-in: ${lk}. Negotiate a reduction where possible.`, 'The owners may also claim restoration cost and other losses the lease allows.', 'The deposit is refunded after these deductions.'],
    6: ['The owners did not meet a responsibility under the lease and did not put it right within the cure period. The lock-in is over.', 'No lock-in rent and no notice-period rent.', claim, 'The deposit is refunded in full.'],
    7: ['TDPL did not meet a responsibility under the lease and did not put it right within the cure period. The lock-in is over.', 'No lock-in rent.', `The owners can claim rent in place of any notice shortfall (${sh}) and restoration cost.`, 'The deposit is refunded after these deductions.'],
  }[r.type]
}

export default function TerminationPanel({ L }) {
  const saved = L.termination
  const ro = isOwner() || !!saved?.closed || levelOf('exits') !== 'full' // terminations sit under Exits & terminations in module access
  const [T, setT] = useState(() => ({ ...BLANK, ...(saved ? pick(saved) : {}) }))
  const [busy, setBusy] = useState(false)
  // the last saved state (with defaults) — the draft is "dirty" when it differs; a save that arrives from elsewhere
  // (a colleague, the live refresh) replaces the draft only when nothing is being edited here
  const savedFull = JSON.stringify({ ...BLANK, ...(saved ? pick(saved) : {}) })
  const [base, setBase] = useState(savedFull)
  const dirty = JSON.stringify(pick(T)) !== base
  useEffect(() => {
    if (savedFull === base) return
    setT(x => (JSON.stringify(pick(x)) === base || JSON.stringify(pick(x)) === savedFull ? JSON.parse(savedFull) : x))
    setBase(savedFull)
  }, [savedFull]) // eslint-disable-line react-hooks/exhaustive-deps
  const r = useMemo(() => terminationCalc(L, T, TODAY), [L, T])
  const [lastType, setLastType] = useState(r.type)
  // a new condition starts from its defaults: lock-in rent charged for 5, notice rent charged for 7
  useEffect(() => { if (r.type !== lastType && !ro) { setLastType(r.type); setT(x => ({ ...x, chargeLock: r.type === 5, chargeNotice: r.type === 7 })) } }, [r.type]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k, v) => setT(x => ({ ...x, [k]: v }))
  const setIn = (k, sub, v) => setT(x => ({ ...x, [k]: { ...(x[k] || {}), [sub]: v } }))
  const setOwner = (id, sub, v) => setT(x => ({ ...x, owners: { ...x.owners, [id]: { ...(x.owners[id] || {}), [sub]: v } } }))
  const act = async fn => { setBusy(true); try { return await fn() } finally { setBusy(false) } }
  // after a save the server's copy (numbers as numbers, defaults filled in) becomes the draft, so nothing looks unsaved
  const save = () => act(async () => {
    const res = await saveTermination(L.id, pick(T))
    if (res?.termination) { const full = { ...BLANK, ...pick(res.termination) }; setT(full); setBase(JSON.stringify(full)) }
  })
  const pickType = t => {
    const [ph, gr] = TERM_OF[t]
    if (gr) set('ground', gr)
    if (ph !== r.phase && ph === 'done') setT(x => ({ ...x, eff: L.end, hand: L.end }))
  }

  const lapseT = isLapse(r.type), lapse = T.lapse || {}
  const withdrawn = lapseT && lapse.status === 'fixed'
  const appr = saved?.approvals || {}
  const gate = terminationGate(L, saved ? { ...saved } : T, r)
  const open = gate.filter(g => !g[1]).length
  const ownersRows = r.owners.map(o => ({ ...o, name: (owner(o.ownerId)?.name || o.ownerId) + (o.coShare ? ' (co-share)' : '') }))
  const byKey = T.by === 'Owners' ? 'Owner' : 'Lessee'
  const stages = [['Raised', !!saved?.status], ['Notice served', !!T.noticeDate]]
  if (lapseT) stages.push(['Cure period over', lapse.status === 'not'])
  const allAppr = TERM_APPROVALS.every(([k]) => appr[k])
  stages.push(['Approved', allAppr], ['Settlement issued', allAppr && gate.find(g => g[0].startsWith('Settlement'))?.[1]], ['Premises handed over', TERM_HANDOVER.every((_, i) => (T.checklist || [])[i])], ['Agreement and No Due Certificates', !!T.gate?.agree && ownersRows.every(o => T.owners[o.ownerId]?.ndc)], ['Closed', !!saved?.closed])
  let now = stages.findIndex(s => !s[1]); if (now < 0) now = stages.length
  const docs = termDocs(r.type)
  let sec = lapseT ? 3 : 2
  const n = () => `${sec++}. `
  const inp = (k, props = {}) => <input type="date" value={T[k] || ''} onChange={e => set(k, e.target.value)} disabled={ro} {...props} />

  return (
    <div className="tt">
      <style>{CSS}</style>
      {!saved?.status && !ro ? <div className="tt-note">No termination raised for this lease. Fill in the reason and dates, then <b>Save</b> to raise it. Rent invoices continue until it is closed.</div> : null}
      {saved?.closed ? <div className="tt-banner go">Lease terminated with effect from {fmtD(saved.eff)} under condition {r.type}. Rent schedule stopped after {fmtD(r.cut)}. This record is locked.</div>
        : withdrawn ? <div className="tt-banner blue">The lapse was rectified within the cure period. Withdraw the termination: the lease continues.</div> : null}

      <section className="tt-sum">
        <div className="tt-card"><span className="mute">Condition</span><b>Condition {r.type}</b><span className="s">{TERM_NAMES[r.type]}</span></div>
        <div className="tt-card"><span className="mute">Effective termination date</span><b>{T.eff ? fmtD(T.eff) : 'Not set'}</b><span className="mute s">{T.eff ? (r.termLeft.m || r.termLeft.d ? `${spanText(r.termLeft)} before the lease end` : 'at or after the lease end') : ''}</span></div>
        <div className="tt-card"><span className="mute">Full and final settlement</span><b>{inr(Math.abs(r.net))}</b><span className="mute s">{r.net >= 0 ? 'net receivable by TDPL' : 'net payable by TDPL'}{r.adj ? ', deposit adjusted' : ', before separate cheques'}</span></div>
        <div className="tt-card"><span className="mute">Deposit refund due by</span><b>{r.refundDue ? fmtD(r.refundDue) : 'Not set'}</b><span className="mute s">{inr(r.recv)} from the owners</span></div>
      </section>
      <section className="tt-card"><ol className="tt-steps">{stages.map((s, i) => <li key={s[0]} className={i < now ? 'done' : i === now ? 'now' : ''}>{i + 1}. {s[0]}</li>)}</ol></section>

      <section className="tt-two">
        <div className="tt-card tt-grid">
          <h2>1. Reason for termination</h2>
          <div className="tt-scroll"><table className="tt-matrix">
            <thead><tr><th style={{ width: '17%' }}>Ground</th><th>During lock-in</th><th>After lock-in</th><th>Lease period completed</th></tr></thead>
            <tbody>
              {[['Mutual agreement', 1, 2], ["Lapse in owners' responsibilities", 4, 6], ["Lapse in TDPL's responsibilities", 5, 7]].map(([g, a, b], row) => (
                <tr key={g}><th>{g}</th>
                  {[a, b].map(t => <td key={t}><button type="button" disabled={ro} aria-pressed={r.type === t} className={`${r.type === t ? 'sel' : ''} ${TERM_OF[t][0] !== r.phase ? 'off' : ''}`} onClick={() => pickType(t)}><i>{t}</i>{TERM_NAMES[t].replace('Premature termination ', 'Premature, ').replace('by mutual agreement', 'mutual agreement')}</button></td>)}
                  {row === 0 ? <td rowSpan={3}><button type="button" disabled={ro} aria-pressed={r.type === 3} className={`${r.type === 3 ? 'sel' : ''} ${r.phase !== 'done' ? 'off' : ''}`} onClick={() => pickType(3)}><i>3</i>Termination on completion of the lease period</button></td> : null}
                </tr>
              ))}
            </tbody>
          </table></div>
          <p className="mute s">The column comes from the effective date against the lock-in end and the lease end. You choose only the ground.</p>
          <div className="tt-fields">
            <label>Raised by<select value={T.by} onChange={e => set('by', e.target.value)} disabled={ro}><option>TDPL</option><option>Owners</option><option>Jointly</option></select></label>
            <label>Raised on{inp('raised')}</label>
            <label>Notice served on{inp('noticeDate')}</label>
            <label>Notice sent by<select value={T.mode} onChange={e => set('mode', e.target.value)} disabled={ro}>{MODES.map(m => <option key={m}>{m}</option>)}</select></label>
            <label>Effective termination date{inp('eff')}</label>
            <label>Handover date (keys returned){inp('hand')}</label>
            <label>Termination agreement signed on{inp('sign')}</label>
          </div>
          <label className="tt-wide">Reason in brief (goes into the agreement's first clause)<textarea rows={2} value={T.reason || ''} onChange={e => set('reason', e.target.value)} disabled={ro} /></label>
        </div>
        <div className="tt-card">
          <h2>Lease terms used</h2>
          <p className="mute s">From the Lease tab ({T.by === 'Owners' ? "the owners'" : "TDPL's"} lock-in and notice, as the side raising it).</p>
          <div className="tt-facts">
            <div>Lease start<span>{fmtD(L.start)}</span></div><div>Lock-in<span>{lockInOf(L, byKey)} months</span></div><div>Lease end<span>{fmtD(L.end)}</span></div>
            <div>Notice period<span>{noticeOf(L, byKey)} months</span></div><div>Monthly rent at the effective date<span>{inr(r.rent)}</span></div>
            <div>Deposit refund within<span><input type="number" min="0" value={T.refundDays ?? 30} onChange={e => set('refundDays', e.target.value)} disabled={ro} style={{ width: 70 }} /> days of handover</span></div>
          </div>
          <div className="tt-facts tt-calc">
            <div>Lock-in ends<span>{r.lockInEnd ? fmtD(r.lockInEnd) : 'No lock-in'}</span></div><div>Phase on effective date<span>{PHASE[r.phase]}</span></div>
            <div>Unexpired lock-in<span>{spanText(r.lockLeft)}</span></div><div>Unexpired lease term<span>{spanText(r.termLeft)}</span></div>
            <div>Notice period ends<span>{r.noticeEnd ? fmtD(r.noticeEnd) : 'Not set'}</span></div><div>Notice shortfall<span>{r.shortDays ? r.shortDays + ' days' : 'None'}</span></div>
            <div>Rent payable up to<span>{r.cut ? fmtD(r.cut) : 'Not set'}</span></div><div>Stay beyond effective date<span>{r.holdDays ? r.holdDays + ' days' : 'None'}</span></div>
          </div>
        </div>
      </section>

      {lapseT ? (
        <section className="tt-card tt-grid">
          <div className="tt-head"><h2>2. Lapse, default notice and cure period</h2><span className={`tt-pill ${lapse.status === 'fixed' ? 'go' : lapse.status === 'not' ? 'bad' : 'warn'}`}>{{ await: 'Awaiting rectification', not: 'Not rectified', fixed: 'Rectified' }[lapse.status || 'await']}</span></div>
          <div className="tt-fields">
            <label style={{ gridColumn: 'span 2' }}>Responsibility not met by {r.ground === 'owner' ? 'the owners' : 'TDPL'}<select value={lapse.what || ''} onChange={e => setIn('lapse', 'what', e.target.value)} disabled={ro}><option value="">Choose…</option>{TERM_LAPSES[r.ground === 'owner' ? 'owner' : 'tdpl'].map(x => <option key={x}>{x}</option>)}</select></label>
            <label>Lease clause<input value={lapse.clause || ''} onChange={e => setIn('lapse', 'clause', e.target.value)} placeholder="e.g. 9.2" disabled={ro} /></label>
            <label>Lapse first noticed on<input type="date" value={lapse.noticed || ''} onChange={e => setIn('lapse', 'noticed', e.target.value)} disabled={ro} /></label>
            <label>Default notice served on<input type="date" value={lapse.defNotice || ''} onChange={e => setIn('lapse', 'defNotice', e.target.value)} disabled={ro} /></label>
            <label>Cure period (days)<input type="number" min="0" value={lapse.cure ?? 30} onChange={e => setIn('lapse', 'cure', e.target.value)} disabled={ro} /></label>
            <label>Cure period ends<span className="out">{r.cureEnd ? fmtD(r.cureEnd) : 'Not set'}</span></label>
            <label>Outcome<select value={lapse.status || 'await'} onChange={e => setIn('lapse', 'status', e.target.value)} disabled={ro}><option value="await">Awaiting rectification</option><option value="not">Not rectified, proceed to terminate</option><option value="fixed">Rectified, withdraw termination</option></select></label>
          </div>
          <label className="tt-wide">What happened, with dates. Link the repair tickets and owner messages that prove it.<textarea rows={2} value={lapse.note || ''} onChange={e => setIn('lapse', 'note', e.target.value)} disabled={ro} /></label>
          <p className="mute s">{lapse.status === 'fixed' ? 'The lapse was put right within the cure period. Withdraw the termination; the lease continues.' : lapse.status === 'not' ? (r.cureEnd && T.eff && T.eff < r.cureEnd ? `The effective date is before the cure period ends. Move it to ${fmtD(r.cureEnd)} or later.` : 'The cure period has run without rectification. The case can go for approval.') : `The case cannot go for approval until the cure period ends${r.cureEnd ? ' on ' + fmtD(r.cureEnd) : ''} and the outcome is recorded.`}</p>
        </section>
      ) : null}

      <section className="tt-card tt-grid">
        <h2>{n()}What this condition means for money</h2>
        <ul className="tt-cons">{consequences(r, L, T.by).map(x => <li key={x}>{x}</li>)}</ul>
        {[1, 5].includes(r.type) ? <label className="tt-tog"><input type="checkbox" checked={!!T.chargeLock} onChange={e => set('chargeLock', e.target.checked)} disabled={ro} /><span>Owners are paid rent for the unexpired lock-in: <b>{inr(r.lockAmt)}</b>. Untick if they waive it.</span></label> : null}
        {[2, 7].includes(r.type) ? <label className="tt-tog"><input type="checkbox" checked={!!T.chargeNotice} onChange={e => set('chargeNotice', e.target.checked)} disabled={ro} /><span>Owners are paid rent in place of the notice shortfall: <b>{r.shortDays ? `${inr(r.shortAmt)} for ${r.shortDays} days` : 'no shortfall on these dates'}</b>. Untick if they waive it.</span></label> : null}
        <p className="mute s">These are starting defaults. The signed lease decides each point, and Corporate Affairs confirms it before approval.</p>
      </section>

      <section className="tt-card tt-grid">
        <div className="tt-head">
          <div><h2>{n()}Full and final settlement</h2><p className="mute s">Split by each co-owner's share. Nothing is claimable by either side after this.</p></div>
          <label style={{ minWidth: 260 }}>Deposit / advance is<select value={T.settle} onChange={e => set('settle', e.target.value)} disabled={ro}><option value="cheque">Refunded by the owners by cheque</option><option value="adjust">Adjusted against TDPL's dues</option></select></label>
        </div>
        <div className="tt-scroll"><table className="tt-st">
          <thead><tr><th>Head</th><th className="num">Total</th>{ownersRows.map(o => <th key={o.ownerId} className="num">{o.name} · {o.share}%</th>)}</tr></thead>
          <tbody>
            {r.rows.map((x, i) => {
              if (x[0] === 'g') return <tr key={i} className="grp"><td colSpan={2 + ownersRows.length}>{x[1]}</td></tr>
              const v = x[0] === 'i' ? (+T.amt?.[x[2]] || 0) * x[3] : x[2]
              return (
                <tr key={i} className={x[0] === 't' ? 'tot' : ''}><td>{x[1]}</td>
                  <td className="num">{x[0] === 'i' ? <input type="number" min="0" value={T.amt?.[x[2]] ?? 0} onChange={e => setIn('amt', x[2], e.target.value)} disabled={ro} aria-label={x[1]} /> : inr(v)}</td>
                  {ownersRows.map(o => <td key={o.ownerId} className="num">{inr(v * o.share / 100)}</td>)}
                </tr>
              )
            })}
            <tr className="net"><td>{r.net >= 0 ? 'Net receivable by TDPL' : 'Net payable by TDPL'}</td><td className="num">{inr(Math.abs(r.net))}</td>{ownersRows.map(o => <td key={o.ownerId} className="num">{inr(Math.abs(r.net) * o.share / 100)}</td>)}</tr>
          </tbody>
        </table></div>
        <p className="out">{r.adj ? (r.net >= 0 ? `After adjusting TDPL's dues against the deposit, the owners refund ${inr(r.net)} by ${r.refundDue ? fmtD(r.refundDue) : 'the due date'}.` : `After adjusting the deposit, TDPL pays ${inr(-r.net)} as full and final settlement.`) : `TDPL issues cheques totalling ${inr(r.pay)} as full and final settlement. The owners refund ${inr(r.recv)} by cheque by ${r.refundDue ? fmtD(r.refundDue) : 'the due date'}.`}</p>
        <div className="tt-scroll"><table className="tt-st">
          <thead><tr><th>Co-owner</th><th className="num">Share</th><th className="num">TDPL cheque</th><th>Cheque no.</th><th>Cheque date</th><th className="num">Refund due from owner</th><th>No Due Certificate</th></tr></thead>
          <tbody>{ownersRows.map(o => { const w = T.owners?.[o.ownerId] || {}; return (
            <tr key={o.ownerId}><td>{o.name}</td><td className="num">{o.share}%</td><td className="num">{inr(r.pay * o.share / 100)}</td>
              <td><input value={w.chq || ''} onChange={e => setOwner(o.ownerId, 'chq', e.target.value)} disabled={ro} style={{ textAlign: 'left' }} aria-label={`Cheque number, ${o.name}`} /></td>
              <td><input type="date" value={w.chqDate || ''} onChange={e => setOwner(o.ownerId, 'chqDate', e.target.value)} disabled={ro} style={{ width: 150, textAlign: 'left' }} aria-label={`Cheque date, ${o.name}`} /></td>
              <td className="num">{inr(r.recv * o.share / 100)}</td>
              <td><label className="tt-inline"><input type="checkbox" checked={!!w.ndc} onChange={e => setOwner(o.ownerId, 'ndc', e.target.checked)} disabled={ro} />Received</label></td></tr>
          ) })}</tbody>
        </table></div>
      </section>

      <section className="tt-two">
        <div className="tt-card tt-grid"><h2>{n()}Joint handover and site closure</h2><p className="mute s">The inspection itself runs in Take-over &amp; Handover. This list confirms it is complete.</p>
          <ul className="tt-list">{TERM_HANDOVER.map((x, i) => <li key={x}><label><input type="checkbox" checked={!!(T.checklist || [])[i]} onChange={e => set('checklist', TERM_HANDOVER.map((_, j) => (j === i ? e.target.checked : !!(T.checklist || [])[j])))} disabled={ro} /><span>{x}</span></label></li>)}</ul>
        </div>
        <div className="tt-card tt-grid"><h2>{n()}Documents</h2><p className="mute s">Attach each document. Owners see the notice, settlement statement and agreement in their portal.</p>
          <ul className="tt-list">{docs.map(d => { const f = T.docs?.[d]; return (
            <li key={d}><div className="tt-doc"><span>{d}</span><span className="tt-inline">
              {f ? <a href={fileUrl(f)} target="_blank" rel="noopener noreferrer">{f.name}</a> : null}
              {ro ? (f ? null : <span className="mute">Not attached</span>) : <label className="tt-up"><input type="file" onChange={async e => { const [up] = await uploadFiles(e.target.files, 1); e.target.value = ''; if (up) set('docs', { ...(T.docs || {}), [d]: up }) }} /><span>{f ? 'Replace' : 'Attach'}</span></label>}
            </span></div></li>
          ) })}</ul>
        </div>
      </section>

      <section className="tt-two">
        <div className="tt-card tt-grid"><h2>{n()}Approvals</h2>
          {dirty && !ro ? <p className="mute s">Save your changes before approving.</p> : null}
          <ul className="tt-list">{TERM_APPROVALS.map(([k, label], i) => { const a = appr[k], prev = i === 0 || appr[TERM_APPROVALS[i - 1][0]]; const can = !ro && !!saved?.status && prev && !dirty && (!lapseT || lapse.status === 'not') && (k !== 'cmd' || APP.user?.role === 'admin'); return (
            <li key={k}><div className="tt-doc"><span>{i + 1}. {label}{a ? <span className="mute s"> · {a.by}, {fmtD(a.at.slice(0, 10))}</span> : null}</span>
              <span className="tt-inline"><span className={`tt-pill ${a ? 'go' : 'warn'}`}>{a ? 'Approved' : prev ? 'Pending' : 'Waiting'}</span>{a || ro ? null : <Btn sm disabled={!can || busy} onClick={() => act(() => approveTermination(L.id, k))}>Approve</Btn>}</span></div></li>
          ) })}</ul>
          {!ro && TERM_APPROVALS.some(([k]) => appr[k]) ? <p className="mute s">Changing the reason, dates or amounts clears the approvals.</p> : null}
        </div>
        <div className="tt-card tt-grid"><h2>{n()}Close the termination</h2>
          <ul className="tt-list">{gate.map(([label, done]) => {
            // two of the checks are confirmed by hand here; the rest follow from the record
            const k = label.startsWith('Termination agreement signed') ? 'agree' : label.startsWith('Deposit refunded') ? 'refund' : null
            return <li key={label}>{k ? <label><input type="checkbox" checked={!!T.gate?.[k]} onChange={e => setIn('gate', k, e.target.checked)} disabled={ro} /><span>{label}</span></label>
              : <><span className={`tt-pill ${done ? 'go' : 'warn'}`}>{done ? 'Done' : 'Open'}</span><span>{label}</span></>}</li>
          })}</ul>
          <p className="mute s">On closing: no rent invoices after the rent cut-off date, the property moves to Terminated, the owners' portal becomes read-only for it, and the record is locked.</p>
          {ro ? null : (
            <div className="tt-actions">
              <Btn primary disabled={busy || !dirty} onClick={save}>{busy ? 'Saving…' : saved?.status ? 'Save changes' : 'Save and raise'}</Btn>
              <Btn disabled={busy || dirty || open > 0 || withdrawn || !saved?.status} onClick={() => act(() => closeTermination(L.id))}>Close termination</Btn>
              {saved?.status ? <ConfirmButton label="Withdraw" confirmLabel="Click again to withdraw" onConfirm={() => act(() => withdrawTermination(L.id))} /> : null}
              <span className="mute s">{dirty ? 'Unsaved changes.' : open ? `${open} item${open > 1 ? 's' : ''} still open` : saved?.status ? 'All items done. Ready to close.' : ''}</span>
            </div>
          )}
        </div>
      </section>

      {(saved?.log || []).length ? (
        <section className="tt-card"><h2>Activity</h2>
          <ul className="tt-list">{saved.log.slice().reverse().map((l, i) => <li key={i}><span className="mute s" style={{ minWidth: 150 }}>{fmtD(l.at.slice(0, 10))} · {l.by}</span><span>{l.text}</span></li>)}</ul>
        </section>
      ) : null}
    </div>
  )
}

const CSS = `
.tt{--go:#1d7a3e;--goBg:#e4f3e8;--warn:#a35f00;--warnBg:#fdf1dc;--bad:#b83227;--badBg:#fbe6e3;--blue:#1f5fbf;--blueBg:#e6eefb;--green:#0f4a3c;display:flex;flex-direction:column;gap:16px}
.tt h2{font-size:17px;margin:0}
.tt .mute{color:var(--muted,#5d6b65)}.tt .s{font-size:13px;margin:0}
.tt .num{font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}
.tt .out{font-weight:600;margin:0}
.tt-card{background:var(--surface,#fff);border:1px solid var(--line);border-radius:10px;padding:16px 18px;min-width:0}
.tt-grid{display:grid;gap:12px}
.tt-two{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr))}
.tt-note{border:1px dashed var(--line);border-radius:8px;padding:10px 14px;background:var(--surface,#fff)}
.tt-banner{border-radius:8px;padding:10px 14px;font-weight:500}
.tt-banner.go{background:var(--goBg);color:var(--go)}.tt-banner.blue{background:var(--blueBg);color:var(--blue)}
.tt-sum{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}
.tt-sum .tt-card{display:flex;flex-direction:column;gap:4px;padding:14px 16px}
.tt-sum b{font-size:20px}
.tt-steps{display:flex;flex-wrap:wrap;gap:6px;list-style:none;margin:0;padding:0}
.tt-steps li{flex:1 1 120px;border-top:4px solid var(--line);padding-top:7px;font-size:13px;color:var(--muted,#5d6b65)}
.tt-steps li.done{border-color:var(--go);color:inherit}.tt-steps li.now{border-color:var(--warn);color:inherit;font-weight:600}
.tt-scroll{overflow-x:auto}
.tt-matrix{width:100%;min-width:520px;border-collapse:separate;border-spacing:6px;table-layout:fixed}
.tt-matrix th{font-size:11.5px;letter-spacing:.06em;color:var(--muted,#5d6b65);text-align:left;padding:2px 4px;text-transform:uppercase;font-weight:500}
.tt-matrix td{padding:0;height:1px}
.tt-matrix button{width:100%;height:100%;min-height:62px;text-align:left;border:1.5px solid var(--line);border-radius:8px;background:var(--surface,#fff);padding:8px 10px;display:flex;gap:9px;align-items:flex-start;color:inherit;font:inherit;font-size:13.5px;line-height:1.3;cursor:pointer}
.tt-matrix button i{font-weight:700;font-style:normal;background:#e7ece7;border-radius:6px;min-width:26px;text-align:center;padding:2px 0}
.tt-matrix button.off{color:var(--muted,#5d6b65);background:#f7f9f7;border-style:dashed}
.tt-matrix button.sel{border-color:var(--green);background:var(--goBg);font-weight:600}.tt-matrix button.sel i{background:var(--green);color:#fff}
.tt-matrix button:disabled{cursor:default}
.tt label{display:flex;flex-direction:column;gap:4px;font-size:12.5px;color:var(--muted,#5d6b65);font-weight:500}
.tt input,.tt select,.tt textarea{font:inherit;font-size:14px;color:var(--ink,#16241f);border:1px solid var(--line);border-radius:7px;padding:7px 9px;background:var(--surface,#fff);min-width:0;width:100%}
.tt input[type=checkbox]{width:17px;height:17px;flex:none;accent-color:var(--go)}
.tt input:disabled,.tt select:disabled,.tt textarea:disabled{background:#f4f6f4;color:var(--ink,#16241f)}
.tt-fields{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(170px,1fr))}
.tt-wide{grid-column:1/-1}
.tt-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px 16px;margin-top:12px}
.tt-facts div{display:flex;flex-direction:column;font-size:12.5px;color:var(--muted,#5d6b65)}
.tt-facts span{font-weight:600;color:var(--ink,#16241f);font-size:14.5px;display:flex;align-items:center;gap:6px}
.tt-calc{padding-top:12px;border-top:1px dashed var(--line)}
.tt-head{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:end}
.tt-pill{display:inline-flex;align-items:center;gap:6px;border:1.5px solid currentColor;border-radius:99px;padding:1px 10px;font-weight:600;font-size:12.5px;white-space:nowrap}
.tt-pill::before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}
.tt-pill.go{color:var(--go);background:var(--goBg)}.tt-pill.warn{color:var(--warn);background:var(--warnBg)}.tt-pill.bad{color:var(--bad);background:var(--badBg)}
.tt-cons{margin:0;padding-left:20px;display:grid;gap:5px}
.tt-tog{flex-direction:row!important;gap:9px!important;align-items:flex-start;background:#f7f9f7;border:1px solid var(--line);border-radius:8px;padding:9px 12px;color:inherit!important;font-size:14px!important}
.tt-st{width:100%;border-collapse:collapse;min-width:760px}
.tt-st th,.tt-st td{padding:7px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:middle}
.tt-st thead th{font-size:11.5px;letter-spacing:.05em;text-transform:uppercase;color:var(--muted,#5d6b65);border-bottom:2px solid var(--line);font-weight:500}
.tt-st th.num,.tt-st td.num{text-align:right}
.tt-st input{width:130px;text-align:right;padding:5px 8px}
.tt-st tr.grp td{background:#eef2ee;font-weight:600;font-size:13px}
.tt-st tr.tot td{font-weight:700;border-top:2px solid var(--ink,#16241f);border-bottom:none}
.tt-st tr.net td{font-weight:700;background:var(--goBg);font-size:15px}
.tt-list{display:grid;gap:2px;margin:0;padding:0;list-style:none}
.tt-list li{display:flex;gap:10px;align-items:flex-start;padding:7px 0;border-bottom:1px solid var(--line);font-size:14px}
.tt-list li:last-child{border-bottom:none}
.tt-list label{flex-direction:row;gap:10px;align-items:flex-start;flex:1;color:inherit;font-size:14px;font-weight:400;cursor:pointer}
.tt-doc{display:flex;justify-content:space-between;gap:12px;flex:1;flex-wrap:wrap;align-items:center}
.tt-inline{display:inline-flex!important;flex-direction:row!important;gap:8px;align-items:center}
.tt-up{border:1px solid var(--line);border-radius:7px;padding:3px 10px;font-size:13px;background:var(--surface,#fff);cursor:pointer;white-space:nowrap;flex-direction:row!important;color:inherit!important}
.tt-up input{position:absolute;opacity:0;width:1px;height:1px}
.tt-actions{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
`
