/*
 * Sign-in page, built from the PACE sign-in (Pace/trust-people resources/views/auth/login.blade.php): same gradient,
 * card, left brand panel with the PACE mark (public/pace-logo.png), glass form panel, badge, inputs and buttons.
 * Three steps: sign in, forgot password, set a new password. Outcomes are announced in the snackbar with the API's
 * `message`; the inline notice only shows checks made before calling the API.
 */
import { useState } from 'react'
import Box from '@mui/material/Box'
import { signIn, forgotPassword, resetPassword, passwordProblem } from '../../services/auth'
import { toast } from '../../store/store'

const svg = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }
const Icon = {
  user: <svg width="15" height="15" viewBox="0 0 24 24" style={svg}><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg>,
  lock: <svg width="15" height="15" viewBox="0 0 24 24" style={svg}><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>,
  eye: <svg width="16" height="16" viewBox="0 0 24 24" style={svg}><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>,
  eyeOff: <svg width="16" height="16" viewBox="0 0 24 24" style={svg}><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.9 8.4 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2" /></svg>,
  back: <svg width="14" height="14" viewBox="0 0 24 24" style={svg}><path d="M15 18l-6-6 6-6" /></svg>,
  shield: <svg width="10" height="10" viewBox="0 0 24 24" style={{ ...svg, fill: 'currentColor', strokeWidth: 0 }}><path d="M12 2l8 3v6c0 5.5-3.8 9.6-8 11-4.2-1.4-8-5.5-8-11V5l8-3z" /></svg>,
  padlock: <svg width="10" height="10" viewBox="0 0 24 24" style={{ ...svg, fill: 'currentColor', strokeWidth: 0 }}><path d="M17 9V7a5 5 0 0 0-10 0v2H5v13h14V9h-2zm-8-2a3 3 0 0 1 6 0v2H9V7z" /></svg>,
  ok: <svg width="13" height="13" viewBox="0 0 24 24" style={{ ...svg, strokeWidth: 2.6 }}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>,
  warn: <svg width="14" height="14" viewBox="0 0 24 24" style={svg}><circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" /></svg>,
}

/* PACE palette */
const T = '#0d9488', T_DEEP = '#0f766e', T_DARK = '#115e59', T_LIGHT = '#14b8a6', GOLD = '#f0c75e'
const YEAR = new Date().getFullYear()

const KEYFRAMES = `
@keyframes sp-float{0%,100%{transform:translate(0,0) scale(1)}50%{transform:translate(30px,-30px) scale(1.05)}}
@keyframes sp-drift{0%{transform:translateY(0) rotate(0deg);opacity:0}10%{opacity:.4}90%{opacity:.4}100%{transform:translateY(-100vh) rotate(720deg);opacity:0}}
@keyframes sp-dot-pulse{0%,100%{transform:scale(1);opacity:.4}50%{transform:scale(1.5);opacity:1}}
@media (prefers-reduced-motion:reduce){.sp-anim{animation:none!important}}`
const PARTICLES = [
  { w: 6, bg: GOLD, top: '20%', left: '15%', dur: '12s', delay: '0s' }, { w: 4, bg: '#fff', top: '60%', left: '80%', dur: '15s', delay: '-3s' },
  { w: 8, bg: T_LIGHT, top: '80%', left: '25%', dur: '18s', delay: '-6s' }, { w: 5, bg: GOLD, top: '10%', left: '70%', dur: '14s', delay: '-2s' },
  { w: 3, bg: '#fff', top: '45%', left: '50%', dur: '16s', delay: '-8s' }, { w: 7, bg: T, top: '70%', left: '60%', dur: '20s', delay: '-4s' },
]

/** Left panel: the mark, name, tag line, one-line description and the pulsing dots — as on PACE. */
function BrandPanel() {
  return (
    <Box sx={{
      flex: 1, position: 'relative', overflow: 'hidden', color: '#fff', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', textAlign: 'center', p: '50px 40px',
      background: `linear-gradient(160deg, ${T_DEEP} 0%, ${T} 40%, ${T_DARK} 100%)`, borderRadius: { xs: '20px 20px 0 0', md: '20px 0 0 20px' },
      '&::before': { content: '""', position: 'absolute', width: 300, height: 300, top: -50, right: -50, borderRadius: '50%', background: 'radial-gradient(circle, rgba(240,199,94,.12) 0%, transparent 70%)' },
      '&::after': { content: '""', position: 'absolute', width: 200, height: 200, bottom: -30, left: -30, borderRadius: '50%', background: 'radial-gradient(circle, rgba(20,184,166,.15) 0%, transparent 70%)' },
    }}>
      <Box sx={{ position: 'relative', zIndex: 2, display: 'grid', justifyItems: 'center' }}>
        <Box component="img" src="/pace-logo.png" alt="" aria-hidden="true" sx={{ maxWidth: 320, width: '85%', height: 'auto', mb: '18px', filter: 'drop-shadow(0 4px 15px rgba(0,0,0,.2))' }} />
        <Box sx={{ fontSize: 26, fontWeight: 800, letterSpacing: '1.5px', textShadow: '0 2px 10px rgba(0,0,0,.25)', mb: '6px', fontFamily: 'var(--f-body)' }}>TRUSPACE</Box>
        <Box sx={{ fontSize: 11, letterSpacing: '3px', textTransform: 'uppercase', color: GOLD, mb: '14px' }}>Facilities &amp; Leases</Box>
        <Box component="p" sx={{ fontSize: 12.5, opacity: .6, lineHeight: 1.6, maxWidth: 260, m: 0 }}>Premises, leases and owner payments — rent, escalations, TDS, inspections and messages in one auditable platform.</Box>
        <Box sx={{ display: 'flex', gap: '6px', mt: '28px', justifyContent: 'center' }} aria-hidden="true">
          {[0, .3, .6, .9].map((d, i) => <Box key={i} className="sp-anim" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: i === 0 ? GOLD : 'rgba(255,255,255,.25)', animation: 'sp-dot-pulse 2s ease-in-out infinite', animationDelay: `${d}s` }} />)}
        </Box>
      </Box>
    </Box>
  )
}

/* Form pieces, styled like .sp-input-wrap / .sp-btn-signin / .sp-btn-clear */
const inputSx = { width: '100%', boxSizing: 'border-box', p: '12px 42px 12px 40px', border: '2px solid #e5e7eb', borderRadius: '12px', fontSize: 14, bgcolor: 'rgba(255,255,255,.8)', color: '#1f2937', outline: 'none', font: 'inherit', transition: 'all .3s ease', '&:focus': { borderColor: T, boxShadow: '0 0 0 4px rgba(13,148,136,.1)', bgcolor: '#fff' }, '&:focus ~ .sp-icon': { color: T } }
function Input({ id, label, icon, right, ...props }) {
  return (
    <Box sx={{ mb: '18px' }}>
      <Box component="label" htmlFor={id} sx={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#374151', mb: '6px', letterSpacing: '.5px' }}>{label}</Box>
      <Box sx={{ position: 'relative' }}>
        <Box component="input" id={id} {...props} sx={inputSx} />
        <Box className="sp-icon" sx={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af', display: 'flex', pointerEvents: 'none', transition: 'color .2s' }}>{icon}</Box>
        {right ? <Box sx={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', display: 'flex' }}>{right}</Box> : null}
      </Box>
    </Box>
  )
}
const btnBase = { all: 'unset', boxSizing: 'border-box', textAlign: 'center', cursor: 'pointer', p: '13px 0', borderRadius: '12px', fontSize: 14, fontWeight: 700, transition: 'all .3s ease', fontFamily: 'var(--f-body)', '&:disabled': { cursor: 'default', opacity: .7 } }
const signInSx = { ...btnBase, flex: 2, color: '#fff', background: `linear-gradient(135deg, ${T} 0%, ${T_LIGHT} 50%, ${T} 100%)`, backgroundSize: '200% auto', boxShadow: '0 4px 15px rgba(13,148,136,.25)', '&:hover:not(:disabled)': { backgroundPosition: 'right center', boxShadow: '0 8px 25px rgba(13,148,136,.3)', transform: 'translateY(-1px)' }, '&:active': { transform: 'translateY(0)' } }
const clearSx = { ...btnBase, flex: 1, border: '2px solid #e5e7eb', bgcolor: 'transparent', color: '#6b7280', fontWeight: 600, '&:hover:not(:disabled)': { borderColor: '#d1d5db', bgcolor: '#f9fafb', color: '#374151' } }
const linkSx = { all: 'unset', cursor: 'pointer', fontSize: 12, color: '#9ca3af', '&:hover': { color: T, textDecoration: 'underline' } }

function PasswordRules({ value }) {
  const rules = [['At least 8 characters', value.length >= 8], ['A letter', /[A-Za-z]/.test(value)], ['A number', /\d/.test(value)]]
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: '6px 14px', fontSize: 12, mt: '-8px', mb: '18px' }}>
      {rules.map(([t, okay]) => <Box key={t} sx={{ display: 'flex', alignItems: 'center', gap: .5, color: okay ? T : '#9ca3af' }}>{okay ? Icon.ok : <span style={{ width: 13, textAlign: 'center' }}>•</span>}{t}</Box>)}
    </Box>
  )
}

export default function LoginPage() {
  const resetFromUrl = new URLSearchParams(location.search).get('reset')
  const [mode, setMode] = useState(resetFromUrl ? 'reset' : 'signin') // signin | forgot | reset
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [password2, setPassword2] = useState('')
  const [show, setShow] = useState(false)
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null) // { kind: 'ok' | 'bad', text }
  const [resetToken, setResetToken] = useState(resetFromUrl || '')

  const go = m => { setMode(m); setMsg(null); setPassword(''); setPassword2(''); setShow(false) }
  const clear = () => { setLogin(''); setPassword(''); setPassword2(''); setMsg(null); setShow(false) }
  const run = async fn => { setBusy(true); setMsg(null); try { await fn() } catch (e) { toast(e.message, 'error') } finally { setBusy(false) } }

  const onSignIn = e => { e.preventDefault(); run(async () => { const r = await signIn({ login, password, remember }); toast(r.message, 'success') }) }
  const onForgot = e => { e.preventDefault(); run(async () => { const r = await forgotPassword(login); toast(r.message, 'success'); if (r.data?.devResetToken) setResetToken(r.data.devResetToken) }) }
  const onReset = e => {
    e.preventDefault()
    run(async () => {
      if (password !== password2) { setMsg({ kind: 'bad', text: 'The two passwords do not match.' }); return }
      const p = passwordProblem(password); if (p) { setMsg({ kind: 'bad', text: p }); return }
      const r = await resetPassword(resetToken, password)
      if (resetFromUrl) history.replaceState(null, '', location.pathname)
      setMode('signin'); setPassword(''); setPassword2(''); toast(r.message, 'success')
    })
  }

  const title = { signin: ['Sign ', 'In'], forgot: ['Reset ', 'password'], reset: ['New ', 'password'] }[mode]
  const sub = {
    signin: 'Welcome back. Sign in with your assigned credentials.',
    forgot: 'Enter the email or mobile number of your account and we will send you a reset link.',
    reset: 'Use at least 8 characters with a letter and a number.',
  }[mode]
  const eye = <Box component="button" type="button" onClick={() => setShow(s => !s)} aria-label={show ? 'Hide password' : 'Show password'} sx={{ all: 'unset', cursor: 'pointer', color: '#9ca3af', display: 'flex', p: '4px', '&:hover': { color: T } }}>{show ? Icon.eyeOff : Icon.eye}</Box>
  const buttons = label => (
    <Box sx={{ display: 'flex', gap: '10px', mt: '6px' }}>
      <Box component="button" type="submit" disabled={busy} sx={signInSx}>{busy ? 'Please wait…' : label}</Box>
      <Box component="button" type="button" onClick={clear} disabled={busy} sx={clearSx}>Clear</Box>
    </Box>
  )

  return (
    <Box sx={{
      minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative', overflow: 'hidden', fontFamily: 'var(--f-body)', p: { xs: 2, sm: 3 },
      background: `linear-gradient(135deg, ${T_DEEP} 0%, ${T} 25%, ${T_LIGHT} 50%, #a7f3d0 75%, #f0fdf4 100%)`,
      '&::before': { content: '""', position: 'absolute', width: 600, height: 600, top: -150, right: -150, borderRadius: '50%', background: 'radial-gradient(circle, rgba(240,199,94,.15) 0%, transparent 70%)', animation: 'sp-float 8s ease-in-out infinite' },
      '&::after': { content: '""', position: 'absolute', width: 500, height: 500, bottom: -100, left: -100, borderRadius: '50%', background: 'radial-gradient(circle, rgba(13,148,136,.12) 0%, transparent 70%)', animation: 'sp-float 10s ease-in-out infinite reverse' },
    }}>
      <style>{KEYFRAMES}</style>
      <Box aria-hidden="true" sx={{ position: 'absolute', inset: 0, backgroundImage: 'linear-gradient(rgba(255,255,255,.03) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.03) 1px, transparent 1px)', backgroundSize: '60px 60px', zIndex: 0 }} />
      {PARTICLES.map((p, i) => <Box key={i} className="sp-anim" aria-hidden="true" sx={{ position: 'absolute', width: p.w, height: p.w, borderRadius: '50%', bgcolor: p.bg, top: p.top, left: p.left, opacity: .3, animation: `sp-drift ${p.dur} linear infinite`, animationDelay: p.delay }} />)}

      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, width: 920, maxWidth: '95vw', minHeight: { md: 540 }, position: 'relative', zIndex: 2, boxShadow: '0 25px 60px rgba(0,0,0,.15)', borderRadius: '20px' }}>
        <BrandPanel />

        {/* Right panel — glass */}
        <Box sx={{
          flex: 1, position: 'relative', display: 'flex', flexDirection: 'column', justifyContent: 'center', p: { xs: '36px 24px', sm: '48px 42px' },
          bgcolor: 'rgba(255,255,255,.92)', backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)', borderRadius: { xs: '0 0 20px 20px', md: '0 20px 20px 0' }, border: '1px solid rgba(255,255,255,.5)', borderLeft: { md: 'none' },
          '&::before': { content: '""', position: 'absolute', top: 0, left: 0, right: 0, height: 4, background: `linear-gradient(90deg, ${T}, ${T_LIGHT}, ${GOLD}, #fbbf24)`, borderRadius: { xs: '0', md: '0 20px 0 0' } },
        }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', mb: '18px' }}>
            <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'linear-gradient(135deg, #ecfdf5, #d1fae5)', color: T, fontSize: 11, fontWeight: 700, p: '5px 14px', borderRadius: '20px', border: '1px solid #a7f3d0', letterSpacing: '1px' }}>{Icon.shield} SECURE</Box>
          </Box>

          {mode !== 'signin' ? <Box component="button" type="button" onClick={() => go('signin')} sx={{ ...linkSx, display: 'inline-flex', alignItems: 'center', gap: .5, mb: '10px' }}>{Icon.back} Back to sign in</Box> : null}
          <Box sx={{ fontSize: 28, fontWeight: 800, color: '#1a1a1a', mb: '4px', lineHeight: 1.2 }}>{title[0]}<Box component="span" sx={{ color: T }}>{title[1]}</Box></Box>
          <Box sx={{ fontSize: 13, color: '#6b7280', mb: '24px' }}>{sub}</Box>

          {msg ? <Box role="alert" sx={{ bgcolor: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', fontSize: 12.5, p: '10px 14px', borderRadius: '10px', mb: '18px', display: 'flex', alignItems: 'center', gap: 1 }}>{Icon.warn}{msg.text}</Box> : null}

          {mode === 'signin' ? (
            <form onSubmit={onSignIn} noValidate>
              <Input id="li-user" label="Username" icon={Icon.user} type="text" value={login} onChange={e => setLogin(e.target.value)} autoComplete="username" inputMode="email" placeholder="Email or mobile number" autoFocus />
              <Input id="li-pass" label="Password" icon={Icon.lock} type={show ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" placeholder="Enter your password" right={eye} />
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: '22px' }}>
                <Box component="label" sx={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: 12.5, color: '#4b5563', cursor: 'pointer' }}><Box component="input" type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} sx={{ width: 'auto', accentColor: T, m: 0 }} /> Remember me</Box>
                <Box component="button" type="button" onClick={() => go('forgot')} sx={linkSx}>Need help? Forgot password</Box>
              </Box>
              {buttons('Sign In')}
            </form>
          ) : null}

          {mode === 'forgot' ? (
            <form onSubmit={onForgot} noValidate>
              <Input id="li-user2" label="Username" icon={Icon.user} type="text" value={login} onChange={e => setLogin(e.target.value)} autoComplete="username" placeholder="Email or mobile number" autoFocus />
              {buttons('Send reset link')}
              {resetToken ? <Box sx={{ fontSize: 12, color: '#6b7280', textAlign: 'center', mt: '16px' }}>Development: email is not connected yet — <Box component="button" type="button" onClick={() => { setMode('reset'); setMsg(null) }} sx={{ all: 'unset', cursor: 'pointer', color: T, fontWeight: 600 }}>open the reset link</Box></Box> : null}
            </form>
          ) : null}

          {mode === 'reset' ? (
            <form onSubmit={onReset} noValidate>
              <Input id="li-new" label="New password" icon={Icon.lock} type={show ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" autoFocus right={eye} />
              <PasswordRules value={password} />
              <Input id="li-new2" label="Confirm new password" icon={Icon.lock} type={show ? 'text' : 'password'} value={password2} onChange={e => setPassword2(e.target.value)} autoComplete="new-password" />
              {password2 && password2 !== password ? <Box sx={{ fontSize: 12, color: '#b91c1c', mt: '-10px', mb: '14px' }}>Passwords do not match</Box> : null}
              {buttons('Change password')}
            </form>
          ) : null}

          <Box sx={{ textAlign: 'center', mt: '22px', fontSize: 11, color: '#9ca3af', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', '& svg': { color: T } }}>{Icon.padlock} 256-bit SSL encrypted · Authorized access only</Box>
        </Box>
      </Box>

      <Box sx={{ position: 'absolute', bottom: 12, left: 0, right: 0, textAlign: 'center', fontSize: 11.5, color: 'rgba(255,255,255,.85)', textShadow: '0 1px 2px rgba(0,0,0,.2)', zIndex: 2, px: 2 }}>
        Need access? Contact the Facilities desk · 040 2776 5656 · admin@mytrustlab.com · © {YEAR} TrustLab Diagnostics Pvt. Ltd.
      </Box>
    </Box>
  )
}
