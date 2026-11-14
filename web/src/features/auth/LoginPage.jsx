/*
 * Sign-in page, laid out like the PACE sign-in: one centred card on a teal gradient — a dark brand panel on the left
 * (logo, product name), the form on the right — with three steps: sign in, forgot password, set a new password.
 * Outcomes are announced in the snackbar with the API's `message`; the inline notice only shows checks made before calling the API.
 */
import { useState } from 'react'
import Box from '@mui/material/Box'
import TextField from '@mui/material/TextField'
import InputAdornment from '@mui/material/InputAdornment'
import IconButton from '@mui/material/IconButton'
import Checkbox from '@mui/material/Checkbox'
import FormControlLabel from '@mui/material/FormControlLabel'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import { signIn, forgotPassword, resetPassword, passwordProblem } from '../../services/auth'
import { toast } from '../../store/store'
import BrandMark from '../../components/app/BrandMark'

const svg = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }
const Icon = {
  user: <svg width="18" height="18" viewBox="0 0 24 24" style={svg}><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg>,
  lock: <svg width="18" height="18" viewBox="0 0 24 24" style={svg}><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>,
  eye: <svg width="18" height="18" viewBox="0 0 24 24" style={svg}><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>,
  eyeOff: <svg width="18" height="18" viewBox="0 0 24 24" style={svg}><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.9 8.4 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2" /></svg>,
  back: <svg width="16" height="16" viewBox="0 0 24 24" style={svg}><path d="M15 18l-6-6 6-6" /></svg>,
  shield: <svg width="12" height="12" viewBox="0 0 24 24" style={{ ...svg, strokeWidth: 2.2 }}><path d="M12 3l7 3v5c0 5-3.4 8.4-7 10-3.6-1.6-7-5-7-10V6l7-3z" /></svg>,
  padlock: <svg width="11" height="11" viewBox="0 0 24 24" style={{ ...svg, strokeWidth: 2.2 }}><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>,
  ok: <svg width="14" height="14" viewBox="0 0 24 24" style={{ ...svg, strokeWidth: 2.6 }}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>,
}

/* PACE palette: deep teal panel, mint-to-teal page, gold accent. */
const TEAL = '#2f8f80', TEAL_DARK = '#1f6a5f', INK_TEAL = '#174c45', GOLD = '#e8c23a'
const YEAR = new Date().getFullYear()

/** Left half of the card: the mark, large and centred, the product name and its caption. */
function BrandPanel() {
  return (
    <Box sx={{
      position: 'relative', overflow: 'hidden', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, px: 4, py: 6,
      background: `radial-gradient(120% 90% at 30% 20%, ${TEAL} 0%, ${TEAL_DARK} 55%, ${INK_TEAL} 100%)`,
      '&::before': { content: '""', position: 'absolute', inset: 0, opacity: .08, backgroundImage: 'linear-gradient(rgb(255 255 255 / .6) 1px, transparent 1px), linear-gradient(90deg, rgb(255 255 255 / .6) 1px, transparent 1px)', backgroundSize: '44px 44px' },
      '@media (max-width:899px)': { display: 'none' },
    }}>
      <Box sx={{ position: 'relative', zIndex: 1, display: 'grid', placeItems: 'center', '&::after': { content: '""', position: 'absolute', bottom: -18, width: 150, height: 26, borderRadius: '50%', background: 'radial-gradient(ellipse, rgb(0 0 0 / .35), transparent 70%)' } }}>
        <BrandMark size={200} sx={{ filter: 'drop-shadow(0 18px 28px rgb(0 0 0 / .35))' }} />
      </Box>
      <Box sx={{ position: 'relative', zIndex: 1, textAlign: 'center', mt: 2 }}>
        <Box sx={{ font: '700 30px var(--f-display)', letterSpacing: '.12em', lineHeight: 1 }}>TRUSPACE</Box>
        <Box sx={{ mt: 1.25, fontSize: 12.5, letterSpacing: '.28em', color: GOLD, fontWeight: 600 }}>FACILITIES &amp; LEASES</Box>
      </Box>
      <Box sx={{ position: 'relative', zIndex: 1, display: 'flex', gap: .75, mt: 1 }} aria-hidden="true">
        {[GOLD, 'rgb(255 255 255 / .45)', 'rgb(255 255 255 / .45)', 'rgb(255 255 255 / .45)'].map((c, i) => <Box key={i} sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: c }} />)}
      </Box>
    </Box>
  )
}

const fieldSx = {
  '& .MuiOutlinedInput-root': { borderRadius: '12px', bgcolor: '#eef2fb', minHeight: 52, fontSize: 15, '& fieldset': { borderColor: 'transparent' }, '&:hover fieldset': { borderColor: 'rgb(47 143 128 / .4)' }, '&.Mui-focused fieldset': { borderColor: TEAL, borderWidth: 1.5 }, '&.Mui-focused': { bgcolor: '#fff' } },
  '& .MuiInputAdornment-root': { color: '#9aa3b2' },
}
const labelSx = { display: 'block', fontSize: 13.5, fontWeight: 600, color: '#2b3340', mb: .75 }
const linkSx = { all: 'unset', cursor: 'pointer', color: '#7d8798', fontSize: 13, '&:hover': { color: TEAL, textDecoration: 'underline' } }

function Notice({ kind, children }) {
  if (!children) return null
  const c = kind === 'ok' ? 'var(--ok)' : 'var(--bad)'
  return <Box role={kind === 'ok' ? 'status' : 'alert'} sx={{ border: `1px solid color-mix(in srgb,${c} 40%,var(--line))`, bgcolor: `color-mix(in srgb,${c} 8%,#fff)`, color: '#1b2430', borderLeft: `4px solid ${c}`, borderRadius: '10px', px: 1.75, py: 1.25, fontSize: 13.5 }}>{children}</Box>
}

function PasswordRules({ value }) {
  const rules = [['At least 8 characters', value.length >= 8], ['A letter', /[A-Za-z]/.test(value)], ['A number', /\d/.test(value)]]
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: '6px 14px', fontSize: 12.5 }}>
      {rules.map(([t, okay]) => <Box key={t} sx={{ display: 'flex', alignItems: 'center', gap: .5, color: okay ? TEAL : '#8a93a3' }}>{okay ? Icon.ok : <span style={{ width: 14, textAlign: 'center' }}>•</span>}{t}</Box>)}
    </Box>
  )
}

/** A labelled field, label above the box (PACE style). */
function Field({ id, label, children }) {
  return <div><Box component="label" htmlFor={id} sx={labelSx}>{label}</Box>{children}</div>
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

  const title = { signin: <>Sign <Box component="span" sx={{ color: TEAL }}>In</Box></>, forgot: <>Reset <Box component="span" sx={{ color: TEAL }}>password</Box></>, reset: <>New <Box component="span" sx={{ color: TEAL }}>password</Box></> }[mode]
  const sub = {
    signin: 'Welcome back. Sign in with your assigned credentials.',
    forgot: 'Enter the email or mobile number of your account and we will send you a reset link.',
    reset: 'Use at least 8 characters with a letter and a number.',
  }[mode]
  const passwordAdornment = (
    <InputAdornment position="end">
      <IconButton onClick={() => setShow(s => !s)} edge="end" aria-label={show ? 'Hide password' : 'Show password'} sx={{ color: '#9aa3b2' }}>{show ? Icon.eyeOff : Icon.eye}</IconButton>
    </InputAdornment>
  )
  const primary = label => (
    <Button type="submit" variant="contained" disabled={busy} fullWidth
      sx={{ minHeight: 54, borderRadius: '12px', fontSize: 16, fontWeight: 700, textTransform: 'none', bgcolor: TEAL, color: '#fff', boxShadow: '0 10px 22px rgb(47 143 128 / .35)', '&:hover': { bgcolor: TEAL_DARK }, '&.Mui-disabled': { bgcolor: TEAL, color: '#fff', opacity: .7 } }}>
      {busy ? <CircularProgress size={22} sx={{ color: 'inherit' }} /> : label}
    </Button>
  )
  const secondary = (
    <Button type="button" variant="outlined" onClick={clear} disabled={busy}
      sx={{ minHeight: 54, borderRadius: '12px', fontSize: 16, fontWeight: 600, textTransform: 'none', color: '#3a4453', borderColor: '#dde2ea', bgcolor: '#fff', px: 4, '&:hover': { borderColor: TEAL, color: TEAL, bgcolor: '#fff' } }}>
      Clear
    </Button>
  )
  const actions = label => <Box sx={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 1.5, mt: .5 }}>{primary(label)}{secondary}</Box>

  return (
    <Box sx={{
      minHeight: '100dvh', display: 'grid', placeItems: 'center', p: { xs: 2, sm: 4 }, position: 'relative',
      background: 'linear-gradient(135deg, #2a8d80 0%, #4fae9d 40%, #a8dccb 78%, #d7efe5 100%)',
      '&::before': { content: '""', position: 'absolute', inset: 0, opacity: .12, backgroundImage: 'linear-gradient(rgb(255 255 255 / .7) 1px, transparent 1px), linear-gradient(90deg, rgb(255 255 255 / .7) 1px, transparent 1px)', backgroundSize: '40px 40px', pointerEvents: 'none' },
    }}>
      <Box sx={{ width: '100%', maxWidth: 1130, position: 'relative' }}>
        <Box sx={{
          display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, borderRadius: '20px', overflow: 'hidden', bgcolor: '#f8fbfa',
          boxShadow: '0 30px 70px rgb(13 60 52 / .35), 0 2px 6px rgb(0 0 0 / .08)', minHeight: { md: 690 },
        }}>
          <BrandPanel />

          {/* Right half: the form */}
          <Box sx={{ position: 'relative', display: 'flex', flexDirection: 'column', px: { xs: 3, sm: 6 }, py: { xs: 4, sm: 6 },
            '&::before': { content: '""', position: 'absolute', top: 0, left: 0, right: 0, height: 4, background: `linear-gradient(90deg, ${TEAL} 0%, #3fa090 60%, ${GOLD} 100%)` } }}>
            <Box sx={{ display: 'flex', justifyContent: { xs: 'space-between', md: 'flex-end' }, alignItems: 'center', mb: { xs: 3, md: 6 } }}>
              {/* Phone/tablet header (the brand panel is hidden below 900px) */}
              <Box sx={{ display: { xs: 'flex', md: 'none' }, alignItems: 'center', gap: 1.25 }}>
                <BrandMark size={34} />
                <Box sx={{ font: '700 16px var(--f-display)', letterSpacing: '.08em', color: INK_TEAL }}>TRUSPACE</Box>
              </Box>
              <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: .75, px: 1.5, py: .5, borderRadius: 999, bgcolor: '#e6f4ef', color: TEAL, border: '1px solid #cfe8df', fontSize: 11.5, fontWeight: 700, letterSpacing: '.12em' }}>{Icon.shield} SECURE</Box>
            </Box>

            <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              {mode !== 'signin' ? (
                <Box component="button" type="button" onClick={() => go('signin')} sx={{ all: 'unset', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: .5, color: '#7d8798', fontSize: 13, mb: 2, '&:hover': { color: TEAL } }}>{Icon.back} Back to sign in</Box>
              ) : null}
              <Box component="h1" sx={{ font: '700 2.3rem var(--f-display)', color: '#1b2430', letterSpacing: '-.01em', mb: 1 }}>{title}</Box>
              <Box sx={{ color: '#6b7585', fontSize: 15, lineHeight: 1.55, mb: 3.5 }}>{sub}</Box>

              <Box sx={{ display: 'grid', gap: 2.5 }}>
                <Notice kind={msg?.kind}>{msg?.text}</Notice>

                {mode === 'signin' ? (
                  <Box component="form" onSubmit={onSignIn} noValidate sx={{ display: 'grid', gap: 2.5 }}>
                    <Field id="li-user" label="Username">
                      <TextField id="li-user" value={login} onChange={e => setLogin(e.target.value)} autoComplete="username" autoFocus fullWidth placeholder="Email or mobile number" sx={fieldSx}
                        slotProps={{ input: { startAdornment: <InputAdornment position="start">{Icon.user}</InputAdornment> }, htmlInput: { inputMode: 'email' } }} />
                    </Field>
                    <Field id="li-pass" label="Password">
                      <TextField id="li-pass" type={show ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" fullWidth sx={fieldSx}
                        slotProps={{ input: { startAdornment: <InputAdornment position="start">{Icon.lock}</InputAdornment>, endAdornment: passwordAdornment } }} />
                    </Field>
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mt: -1 }}>
                      <FormControlLabel control={<Checkbox checked={remember} onChange={e => setRemember(e.target.checked)} size="small" sx={{ color: '#b8c0cc', '&.Mui-checked': { color: TEAL } }} />} label="Remember me" sx={{ m: 0, '& .MuiFormControlLabel-label': { fontSize: 14, color: '#2b3340' } }} />
                      <Box component="button" type="button" onClick={() => go('forgot')} sx={linkSx}>Need help? Forgot password</Box>
                    </Box>
                    {actions('Sign In')}
                  </Box>
                ) : null}

                {mode === 'forgot' ? (
                  <Box component="form" onSubmit={onForgot} noValidate sx={{ display: 'grid', gap: 2.5 }}>
                    <Field id="li-user2" label="Username">
                      <TextField id="li-user2" value={login} onChange={e => setLogin(e.target.value)} autoComplete="username" autoFocus fullWidth placeholder="Email or mobile number" sx={fieldSx}
                        slotProps={{ input: { startAdornment: <InputAdornment position="start">{Icon.user}</InputAdornment> } }} />
                    </Field>
                    {actions('Send reset link')}
                    {resetToken ? (
                      <Box sx={{ fontSize: 13, color: '#6b7585', textAlign: 'center' }}>
                        Development: email is not connected yet —{' '}
                        <Box component="button" type="button" onClick={() => { setMode('reset'); setMsg(null) }} sx={{ all: 'unset', cursor: 'pointer', color: TEAL, fontWeight: 600 }}>open the reset link</Box>
                      </Box>
                    ) : null}
                  </Box>
                ) : null}

                {mode === 'reset' ? (
                  <Box component="form" onSubmit={onReset} noValidate sx={{ display: 'grid', gap: 2.5 }}>
                    <Field id="li-new" label="New password">
                      <TextField id="li-new" type={show ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" autoFocus fullWidth sx={fieldSx}
                        slotProps={{ input: { startAdornment: <InputAdornment position="start">{Icon.lock}</InputAdornment>, endAdornment: passwordAdornment } }} />
                    </Field>
                    <PasswordRules value={password} />
                    <Field id="li-new2" label="Confirm new password">
                      <TextField id="li-new2" type={show ? 'text' : 'password'} value={password2} onChange={e => setPassword2(e.target.value)} autoComplete="new-password" fullWidth sx={fieldSx}
                        error={!!password2 && password2 !== password} helperText={password2 && password2 !== password ? 'Passwords do not match' : ' '}
                        slotProps={{ input: { startAdornment: <InputAdornment position="start">{Icon.lock}</InputAdornment> } }} />
                    </Field>
                    {actions('Change password')}
                  </Box>
                ) : null}
              </Box>

            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: .75, fontSize: 12.5, color: '#8a93a3', mt: 4 }}>{Icon.padlock} 256-bit SSL encrypted · Authorized access only</Box>
          </Box>
        </Box>

        <Box sx={{ textAlign: 'center', fontSize: 12.5, color: 'rgb(255 255 255 / .85)', mt: 2.5, textShadow: '0 1px 2px rgb(0 0 0 / .15)' }}>
          Need access? Contact the Facilities desk · 040 2776 5656 · admin@mytrustlab.com · © {YEAR} TrustLab Diagnostics Pvt. Ltd.
        </Box>
      </Box>
    </Box>
  )
}
