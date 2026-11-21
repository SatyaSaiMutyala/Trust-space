/*
 * Sign-in page, built from the TruSentinel (GateBook) sign-in — Trust-GateBook/web/src/pages/LoginPage.jsx: same
 * gradient and orbs, the 920px two-half card, the brand half with the Trustlab mark (public/pace-logo.png, the same file
 * GateBook ships as trustlab-logo.png), the glass form half with SECURE badge, floating-label fields, the gold-tipped
 * Sign In and the outlined Clear. TruSpace adds what its auth has and GateBook's does not: remember me, forgot password
 * and the new-password step, kept in the same style. Outcomes are announced in the snackbar with the API's `message`.
 */
import { useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import IconButton from '@mui/material/IconButton'
import InputAdornment from '@mui/material/InputAdornment'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import LockOutlinedIcon from '@mui/icons-material/LockOutlined'
import PersonOutlineIcon from '@mui/icons-material/PersonOutlined'
import ShieldOutlinedIcon from '@mui/icons-material/ShieldOutlined'
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined'
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined'
import ArrowBackIcon from '@mui/icons-material/ArrowBack'
import CheckIcon from '@mui/icons-material/Check'
import { signIn, forgotPassword, resetPassword, passwordProblem } from '../../services/auth'
import { toast } from '../../store/store'

const TEAL = '#0D9488'
const UI_FONT = '"Segoe UI", system-ui, -apple-system, sans-serif'
const DISPLAY_FONT = '"IBM Plex Sans", system-ui, -apple-system, "Segoe UI", sans-serif'

/** Login field (AIMS): 2px light-grey border, 12px corners, icon on the left that turns teal on focus. */
const fieldSx = {
  '& .MuiInputLabel-root': { fontFamily: UI_FONT, fontSize: 12, fontWeight: 600, letterSpacing: '0.5px', color: '#374151', '&.Mui-focused': { color: '#374151' } },
  '& .MuiOutlinedInput-root': {
    minHeight: 46, fontFamily: UI_FONT, fontSize: 14, borderRadius: '12px', bgcolor: 'rgba(255,255,255,.8)',
    '& .MuiOutlinedInput-notchedOutline': { borderWidth: 2, borderColor: '#E5E7EB' },
    '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: '#D1D5DB' },
    '&.Mui-focused': { boxShadow: '0 0 0 4px rgba(13,148,136,.1)' },
    '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: TEAL, borderWidth: 2 },
    '& .MuiInputAdornment-positionStart .MuiSvgIcon-root': { color: '#9CA3AF', transition: 'color .15s ease' },
    '&.Mui-focused .MuiInputAdornment-positionStart .MuiSvgIcon-root': { color: TEAL },
  },
  '& .MuiFormHelperText-root': { fontFamily: UI_FONT, mx: .5 },
}
const primarySx = {
  flex: 2, minHeight: 48, borderRadius: '12px', color: '#fff', fontFamily: UI_FONT, fontSize: 15, fontWeight: 700, textTransform: 'none',
  background: 'linear-gradient(135deg, #0d9488, #14b8a6 50%, #f0c75e)', backgroundSize: '200% 100%', backgroundPosition: '0% 0%',
  transition: 'background-position .35s ease, transform .15s ease, box-shadow .15s ease',
  '&:hover': { backgroundPosition: '100% 0%', transform: 'translateY(-1px)', boxShadow: '0 8px 25px rgba(13,148,136,.3)' },
  '&.Mui-disabled': { color: '#fff', opacity: 0.7 },
}
const clearSx = { flex: 1, minHeight: 48, borderRadius: '12px', border: '2px solid #e5e7eb', color: '#6b7280', bgcolor: 'transparent', fontFamily: UI_FONT, fontSize: 14, fontWeight: 600, textTransform: 'none', '&:hover': { borderColor: '#d1d5db', bgcolor: 'rgba(255,255,255,.6)' } }
const linkSx = { all: 'unset', cursor: 'pointer', fontFamily: UI_FONT, fontSize: 12.5, color: '#6b7280', '&:hover': { color: TEAL, textDecoration: 'underline' } }

/** Soft floating glow behind the card. */
function Orb({ sx }) { return <Box aria-hidden sx={{ position: 'absolute', borderRadius: '50%', pointerEvents: 'none', ...sx }} /> }

function PasswordRules({ value }) {
  const rules = [['At least 8 characters', value.length >= 8], ['A letter', /[A-Za-z]/.test(value)], ['A number', /\d/.test(value)]]
  return (
    <Stack direction="row" spacing={1.75} useFlexGap sx={{ flexWrap: 'wrap', fontFamily: UI_FONT, fontSize: 12 }}>
      {rules.map(([t, okay]) => <Box key={t} sx={{ display: 'flex', alignItems: 'center', gap: .5, color: okay ? TEAL : '#9ca3af' }}>{okay ? <CheckIcon sx={{ fontSize: 14 }} /> : <span style={{ width: 14, textAlign: 'center' }}>•</span>}{t}</Box>)}
    </Stack>
  )
}

export default function LoginPage() {
  const resetFromUrl = new URLSearchParams(location.search).get('reset')
  const [mode, setMode] = useState(resetFromUrl ? 'reset' : 'signin') // signin | forgot | reset
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [password2, setPassword2] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [resetToken, setResetToken] = useState(resetFromUrl || '')

  const go = m => { setMode(m); setError(null); setPassword(''); setPassword2(''); setShowPw(false) }
  const clear = () => { setLogin(''); setPassword(''); setPassword2(''); setError(null) }
  const run = async fn => { setBusy(true); setError(null); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }

  const onSignIn = e => { e.preventDefault(); if (!login.trim() || !password) { setError('Enter your email and password.'); return } run(async () => { const r = await signIn({ login, password, remember: true }); toast(r.message, 'success') }) }
  const onForgot = e => { e.preventDefault(); if (!login.trim()) { setError('Enter the email or mobile number of your account.'); return } run(async () => { const r = await forgotPassword(login); toast(r.message, 'success'); if (r.data?.devResetToken) setResetToken(r.data.devResetToken) }) }
  const onReset = e => {
    e.preventDefault()
    run(async () => {
      if (password !== password2) { setError('The two passwords do not match.'); return }
      const p = passwordProblem(password); if (p) { setError(p); return }
      const r = await resetPassword(resetToken, password)
      if (resetFromUrl) history.replaceState(null, '', location.pathname)
      setMode('signin'); setPassword(''); setPassword2(''); toast(r.message, 'success')
    })
  }

  const title = { signin: ['Sign', 'In'], forgot: ['Reset', 'password'], reset: ['New', 'password'] }[mode]
  const sub = { signin: 'Use the email and password your admin gave you.', forgot: 'Enter the email or mobile number of your account and we will send you a reset link.', reset: 'Use at least 8 characters with a letter and a number.' }[mode]
  const eye = (
    <InputAdornment position="end">
      <IconButton size="small" edge="end" onClick={() => setShowPw(v => !v)} aria-label={showPw ? 'Hide password' : 'Show password'} sx={{ color: '#9CA3AF', '&:hover': { color: TEAL, bgcolor: 'transparent' } }}>
        {showPw ? <VisibilityOffOutlinedIcon fontSize="small" /> : <VisibilityOutlinedIcon fontSize="small" />}
      </IconButton>
    </InputAdornment>
  )
  const userAdornment = <InputAdornment position="start"><PersonOutlineIcon fontSize="small" /></InputAdornment>
  const lockAdornment = <InputAdornment position="start"><LockOutlinedIcon fontSize="small" /></InputAdornment>
  const buttons = label => (
    <Stack direction="row" spacing={1.25} sx={{ pt: 0.5 }}>
      <Button type="submit" disabled={busy} sx={primarySx}>{busy ? 'Please wait…' : label}</Button>
      <Button type="button" onClick={clear} disabled={busy} sx={clearSx}>Clear</Button>
    </Stack>
  )
  const alert = error ? <Box role="alert" sx={{ px: 1.75, py: 1.25, borderRadius: '12px', bgcolor: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', fontFamily: UI_FONT, fontSize: 13 }}>{error}</Box> : null

  return (
    <Box sx={{
      position: 'relative', overflow: 'hidden', minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 2, fontFamily: UI_FONT,
      background: 'linear-gradient(135deg, #0f766e 0%, #0d9488 25%, #14b8a6 50%, #a7f3d0 75%, #f0fdf4 100%)',
      '@keyframes gbFloat': { '0%, 100%': { transform: 'translate(0, 0)' }, '50%': { transform: 'translate(-20px, 24px)' } },
      '&::before': { content: '""', position: 'absolute', inset: 0, backgroundImage: 'linear-gradient(rgba(255,255,255,.03) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.03) 1px, transparent 1px)', backgroundSize: '60px 60px', pointerEvents: 'none' },
    }}>
      <Orb sx={{ width: 600, height: 600, top: -200, right: -160, background: 'radial-gradient(circle, rgba(240,199,94,.15) 0%, transparent 70%)', animation: 'gbFloat 8s ease-in-out infinite' }} />
      <Orb sx={{ width: 500, height: 500, bottom: -180, left: -140, background: 'radial-gradient(circle, rgba(13,148,136,.25) 0%, transparent 70%)', animation: 'gbFloat 10s ease-in-out infinite reverse' }} />

      <Box sx={{ position: 'relative', width: '100%', maxWidth: 920, minHeight: { md: 540 }, display: 'flex', flexDirection: { xs: 'column', md: 'row' }, borderRadius: '20px', overflow: 'hidden', boxShadow: '0 25px 60px rgba(0,0,0,.15)' }}>
        {/* Brand half */}
        <Stack sx={{ flex: 1, alignItems: 'center', justifyContent: 'center', textAlign: 'center', color: '#fff', px: { xs: 3, md: 5 }, py: { xs: 4, md: 6 }, background: 'linear-gradient(160deg, #0f766e, #0d9488 40%, #115e59)' }}>
          <Box component="img" src="/pace-logo.png" alt="" aria-hidden="true" sx={{ maxWidth: 320, width: '85%', height: 'auto', mb: '18px', filter: 'drop-shadow(0 4px 15px rgba(0,0,0,.2))' }} />
          <Typography component="h1" sx={{ fontFamily: DISPLAY_FONT, fontWeight: 800, fontSize: { xs: 30, md: 38 }, letterSpacing: '0.03em', lineHeight: 1, textShadow: '0 2px 4px rgba(0,0,0,.15), 0 4px 12px rgba(0,0,0,.12), 0 0 30px rgba(255,255,255,.12)' }}>TruSpace</Typography>
          <Typography sx={{ fontFamily: UI_FONT, fontSize: 11, letterSpacing: '3px', textTransform: 'uppercase', color: '#F0C75E', mt: 1.25 }}>Facilities &amp; Leases</Typography>
        </Stack>

        {/* Form half */}
        <Box component="form" onSubmit={mode === 'signin' ? onSignIn : mode === 'forgot' ? onForgot : onReset} noValidate
          sx={{ position: 'relative', flex: 1, bgcolor: 'rgba(255,255,255,.88)', backdropFilter: 'blur(20px)', px: { xs: 3, md: 5.25 }, py: { xs: 4, md: 6 }, display: 'flex', flexDirection: 'column', justifyContent: 'center',
            '&::before': { content: '""', position: 'absolute', top: 0, left: 0, right: 0, height: 4, background: 'linear-gradient(90deg, #0d9488, #14b8a6, #f0c75e, #fbbf24)' } }}>
          <Stack direction="row" spacing={0.75} sx={{ display: 'inline-flex', alignSelf: 'flex-start', alignItems: 'center', px: 1.5, py: 0.5, mb: 2, borderRadius: '20px', background: 'linear-gradient(135deg, #ecfdf5, #d1fae5)', border: '1px solid #a7f3d0', color: TEAL, fontSize: 11, fontWeight: 700, letterSpacing: '1px' }}>
            <ShieldOutlinedIcon sx={{ fontSize: 14 }} /><span>SECURE</span>
          </Stack>
          {mode !== 'signin' ? <Box component="button" type="button" onClick={() => go('signin')} sx={{ ...linkSx, display: 'inline-flex', alignItems: 'center', gap: .5, alignSelf: 'flex-start', mb: 1 }}><ArrowBackIcon sx={{ fontSize: 15 }} /> Back to sign in</Box> : null}
          <Typography component="h2" sx={{ fontFamily: UI_FONT, fontSize: 28, fontWeight: 800, color: '#1a1a1a', lineHeight: 1.2 }}>{title[0]} <Box component="span" sx={{ color: TEAL }}>{title[1]}</Box></Typography>
          <Typography sx={{ fontFamily: UI_FONT, fontSize: 13, color: '#6b7280', mt: 0.5, mb: 3.5 }}>{sub}</Typography>

          {mode === 'signin' ? (
            <Stack spacing={2.25}>
              <TextField label="Email" autoComplete="username" autoFocus value={login} onChange={e => setLogin(e.target.value)} sx={fieldSx} slotProps={{ input: { startAdornment: userAdornment }, htmlInput: { inputMode: 'email' } }} />
              <TextField label="Password" type={showPw ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} sx={fieldSx} slotProps={{ input: { startAdornment: lockAdornment, endAdornment: eye } }} />
              {alert}
              {buttons('Sign In')}
            </Stack>
          ) : null}

          {mode === 'forgot' ? (
            <Stack spacing={2.25}>
              <TextField label="Email" autoComplete="username" autoFocus value={login} onChange={e => setLogin(e.target.value)} sx={fieldSx} slotProps={{ input: { startAdornment: userAdornment } }} />
              {alert}
              {buttons('Send reset link')}
              {resetToken ? <Typography sx={{ fontFamily: UI_FONT, fontSize: 12, color: '#6b7280', textAlign: 'center' }}>Development: email is not connected yet — <Box component="button" type="button" onClick={() => { setMode('reset'); setError(null) }} sx={{ ...linkSx, color: TEAL, fontWeight: 600 }}>open the reset link</Box></Typography> : null}
            </Stack>
          ) : null}

          {mode === 'reset' ? (
            <Stack spacing={2.25}>
              <TextField label="New password" type={showPw ? 'text' : 'password'} autoComplete="new-password" autoFocus value={password} onChange={e => setPassword(e.target.value)} sx={fieldSx} slotProps={{ input: { startAdornment: lockAdornment, endAdornment: eye } }} />
              <PasswordRules value={password} />
              <TextField label="Confirm new password" type={showPw ? 'text' : 'password'} autoComplete="new-password" value={password2} onChange={e => setPassword2(e.target.value)} sx={fieldSx}
                error={!!password2 && password2 !== password} helperText={password2 && password2 !== password ? 'Passwords do not match' : ' '} slotProps={{ input: { startAdornment: lockAdornment } }} />
              {alert}
              {buttons('Change password')}
            </Stack>
          ) : null}

          <Stack direction="row" spacing={0.75} sx={{ mt: 3.5, alignItems: 'center', color: '#9ca3af', fontFamily: UI_FONT, fontSize: 11 }}>
            <LockOutlinedIcon sx={{ fontSize: 13 }} /><span>Authorized access only · TruSpace</span>
            <Box sx={{ flex: 1 }} />
            {mode === 'signin' ? <Box component="button" type="button" onClick={() => go('forgot')} sx={{ ...linkSx, fontSize: 11, color: '#9ca3af' }}>Forgot password?</Box> : null}
          </Stack>
        </Box>
      </Box>
    </Box>
  )
}
