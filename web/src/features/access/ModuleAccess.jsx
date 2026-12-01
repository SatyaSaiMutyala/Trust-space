/* Module access for a TrustLab staff account: one row per module with No access / View only / Full, and quick
   "set all" buttons. Missing = Full, so existing accounts keep working as before. The API enforces it on the web
   and in the phone app alike (backend/src/auth/modules.js). */
import { Box, ToggleButton, ToggleButtonGroup } from '@mui/material'
import { NAV_TDPL } from '../../domain/constants'
import { ACCESS_LEVELS } from '../../store/access'

const TONE = { none: { bg: '#FDECEA', fg: '#B42318', bd: '#F4B9B2' }, view: { bg: '#FFF6E0', fg: '#8A5A00', bd: '#F2D492' }, full: { bg: '#E7F5EF', fg: '#126B4A', bd: '#A9DCC6' } }

export default function ModuleAccess({ perms, onChange, disabled }) {
  const at = k => perms[k] || 'full'
  const set = (k, v) => { if (v) onChange({ ...perms, [k]: v }) }
  const all = v => onChange(Object.fromEntries(NAV_TDPL.map(([k]) => [k, v])))
  const counts = ACCESS_LEVELS.map(([v, l]) => [l, NAV_TDPL.filter(([k]) => at(k) === v).length])
  return (
    <Box sx={{ mt: 3, border: '1px solid var(--line)', borderRadius: '14px', overflow: 'hidden' }}>
      <Box sx={{ px: 2, py: 1.5, display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap', bgcolor: 'var(--sunk, #F6F8F7)', borderBottom: '1px solid var(--line)' }}>
        <Box sx={{ flex: 1, minWidth: 180 }}>
          <Box sx={{ fontWeight: 600, fontSize: 15 }}>Module access</Box>
          <Box sx={{ fontSize: 12.5, color: 'var(--muted, #6B7785)' }}>{counts.map(([l, n]) => `${n} ${l.toLowerCase()}`).join(' · ')} · applies on the web and in the phone app</Box>
        </Box>
        {disabled ? null : (
          <Box sx={{ display: 'flex', gap: .75 }}>
            {ACCESS_LEVELS.map(([v, l]) => (
              <Box key={v} component="button" type="button" onClick={() => all(v)}
                sx={{ font: 'inherit', fontSize: 12, px: 1.25, py: .5, borderRadius: 99, cursor: 'pointer', border: `1px solid ${TONE[v].bd}`, bgcolor: TONE[v].bg, color: TONE[v].fg, '&:hover': { filter: 'brightness(.97)' } }}>
                All {l.toLowerCase()}
              </Box>
            ))}
          </Box>
        )}
      </Box>
      {NAV_TDPL.map(([k, label], i) => {
        const v = at(k)
        return (
          <Box key={k} sx={{ px: 2, py: 1.1, display: 'flex', alignItems: 'center', gap: 2, borderTop: i ? '1px solid var(--line-soft, #EEF1F0)' : 0 }}>
            <Box sx={{ flex: 1, fontSize: 14, color: v === 'none' ? 'var(--muted, #6B7785)' : 'inherit' }}>{label}</Box>
            <ToggleButtonGroup exclusive size="small" value={v} onChange={(e, nv) => set(k, nv)} disabled={disabled} aria-label={`Access to ${label}`}>
              {ACCESS_LEVELS.map(([lv, l]) => (
                <ToggleButton key={lv} value={lv} sx={{ textTransform: 'none', fontSize: 12.5, px: 1.4, py: .4, lineHeight: 1.4, '&.Mui-selected, &.Mui-selected:hover': { bgcolor: TONE[lv].bg, color: TONE[lv].fg, borderColor: TONE[lv].bd, fontWeight: 600 } }}>{l}</ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>
        )
      })}
      {disabled ? <Box sx={{ px: 2, py: 1.25, fontSize: 12.5, color: 'var(--muted, #6B7785)', borderTop: '1px solid var(--line)' }}>Only administrators can change module access.</Box> : null}
    </Box>
  )
}
