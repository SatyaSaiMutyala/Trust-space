/* The app's tab strip (same look as MyDiary V2's TabBar): a raised white bar with the tabs in it; the chosen tab is
   filled teal → deep green with a gold rule under its label, the rest sit back in grey. Optional icon and count per tab.
   tabs = [{ key, label, icon?, count?, hot? }] — hot = the count is something to act on (amber). On a phone the bar
   spans the width and the tabs wrap, so none is hidden off-screen. */
import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'

const TEAL = '#0F766E', DEEP = '#20605B', GOLD = '#F4C430', TEAL_DARK = '#0B5F58', AMBER = '#B4700B'

export default function TabBar({ tabs, value, onChange, ariaLabel, sx }) {
  return (
    <Box sx={{ display: 'flex', maxWidth: '100%', ...sx }}>
      <Box role="tablist" aria-label={ariaLabel}
        sx={{
          display: { xs: 'flex', sm: 'inline-flex' }, flexWrap: { xs: 'wrap', sm: 'nowrap' }, width: { xs: '100%', sm: 'auto' }, maxWidth: '100%',
          alignItems: 'center', gap: '2px', p: '4px', bgcolor: 'var(--surface)', border: '1px solid var(--line)', borderRadius: '10px',
          boxShadow: '0 1px 2px rgba(16,21,28,.05), 0 6px 18px rgba(16,21,28,.07)',
          overflowX: { xs: 'visible', sm: 'auto' }, scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' },
        }}>
        {tabs.map(t => {
          const on = t.key === value
          return (
            <ButtonBase key={t.key} role="tab" aria-selected={on} onClick={() => onChange(t.key)}
              sx={{
                minHeight: 34, px: { xs: '10px', sm: '14px' }, borderRadius: '8px', display: 'flex', alignItems: 'center', gap: '7px', flexShrink: 0,
                fontFamily: 'inherit', fontSize: 13.5, fontWeight: on ? 600 : 500, position: 'relative',
                color: on ? '#fff' : 'var(--muted)', background: on ? `linear-gradient(135deg, ${TEAL}, ${DEEP})` : 'transparent',
                boxShadow: on ? '0 1px 2px rgba(16,21,28,.18), 0 3px 10px rgba(15,118,110,.22)' : 'none',
                transition: 'color .15s ease, background .15s ease, box-shadow .15s ease',
                '&::after': on ? { content: '""', position: 'absolute', left: 10, right: 10, bottom: 4, height: 2, borderRadius: 2, bgcolor: GOLD } : {},
                '&:hover': on ? {} : { color: TEAL_DARK, bgcolor: 'rgba(15,118,110,0.06)' },
                '&.Mui-focusVisible': { boxShadow: '0 0 0 2px rgba(15,118,110,.45)' },
              }}>
              {t.icon ? <Box component="span" sx={{ display: 'inline-flex', opacity: on ? 1 : 0.8, mb: on ? '2px' : 0, '& svg': { fontSize: 17 } }}>{t.icon}</Box> : null}
              <Box component="span" sx={{ whiteSpace: 'nowrap', mb: on ? '2px' : 0 }}>{t.label}</Box>
              {t.count !== undefined && t.count !== null ? (
                <Box component="span" sx={{
                  fontFamily: 'var(--f-mono)', fontSize: 10.5, fontWeight: 700, px: '6px', minWidth: 18, height: 18, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: '20px',
                  bgcolor: t.hot && t.count ? AMBER : on ? 'rgba(255,255,255,.24)' : 'color-mix(in srgb, #0F766E 12%, var(--surface))',
                  color: t.hot && t.count ? '#fff' : on ? '#fff' : TEAL_DARK,
                }}>{t.count}</Box>
              ) : null}
            </ButtonBase>
          )
        })}
      </Box>
    </Box>
  )
}
