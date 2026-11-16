/*
 * Operations-console shell. Desktop (>900px): the GateBook/AIMS rail — dark green gradient, 258px, pinned open or
 * collapsed to 66px of icon tiles that expands over the page while hovered; the pin is remembered on this browser.
 * Grouped modules with coloured icon tiles and count pills; the signed-in person and Sign out at the bottom.
 * Tablets (≤900px): a top bar with scrolling nav. Phones (≤760px): a bottom tab bar + "More" sheet.
 */
import { useState } from 'react'
import Box from '@mui/material/Box'
import Drawer from '@mui/material/Drawer'
import IconButton from '@mui/material/IconButton'
import Dialog from '@mui/material/Dialog'
import DialogTitle from '@mui/material/DialogTitle'
import DialogContent from '@mui/material/DialogContent'
import DialogActions from '@mui/material/DialogActions'
import Button from '@mui/material/Button'
import ButtonBase from '@mui/material/ButtonBase'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import Divider from '@mui/material/Divider'
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown'
import NotificationsNoneOutlinedIcon from '@mui/icons-material/NotificationsNoneOutlined'
import MuiBadge from '@mui/material/Badge'
import useMediaQuery from '@mui/material/useMediaQuery'
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined'
import LogoutOutlinedIcon from '@mui/icons-material/LogoutOutlined'
import DashboardOutlinedIcon from '@mui/icons-material/DashboardOutlined'
import TravelExploreOutlinedIcon from '@mui/icons-material/TravelExploreOutlined'
import ApartmentOutlinedIcon from '@mui/icons-material/ApartmentOutlined'
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined'
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined'
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined'
import AccountBalanceOutlinedIcon from '@mui/icons-material/AccountBalanceOutlined'
import PlaylistAddCheckOutlinedIcon from '@mui/icons-material/PlaylistAddCheckOutlined'
import PercentOutlinedIcon from '@mui/icons-material/PercentOutlined'
import BuildOutlinedIcon from '@mui/icons-material/BuildOutlined'
import ChatBubbleOutlineOutlinedIcon from '@mui/icons-material/ChatBubbleOutlineOutlined'
import MeetingRoomOutlinedIcon from '@mui/icons-material/MeetingRoomOutlined'
import PeopleAltOutlinedIcon from '@mui/icons-material/PeopleAltOutlined'
import AdminPanelSettingsOutlinedIcon from '@mui/icons-material/AdminPanelSettingsOutlined'
import DeleteOutlineOutlinedIcon from '@mui/icons-material/DeleteOutlineOutlined'
import HomeWorkOutlinedIcon from '@mui/icons-material/HomeWorkOutlined'
import PersonOutlineOutlinedIcon from '@mui/icons-material/PersonOutlineOutlined'
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined'
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined'
import { UI, APP, emit, role, isOwner, frFull, go, toast, useStore } from '../../store/store'
import { navItems, navCounts, normalizeRoute } from '../../store/nav'
import { Badge } from '../ui/Status'
import { signOut } from '../../services/auth'
import BrandMark from './BrandMark'

const ROLE_LABEL = { admin: 'Administrator', staff: 'TrustLab staff', owner: 'Property owner', franchisee: 'Franchise partner' }
const initialsOf = n => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('')

/* ---------- GateBook rail look (AIMS palette) ---------- */
const RAIL_WIDTH = 258, RAIL_COLLAPSED = 66, RAIL_HEAD = 66
const RAIL_BG = 'radial-gradient(125% 46% at 0% 100%, rgba(45,166,143,.24) 0%, rgba(45,166,143,0) 64%), linear-gradient(172deg, #0A2620 0%, #0E3529 28%, #134A38 66%, #1A6249 100%)'
const RAIL_INK = '#E2EDE8', RAIL_MUTED = '#8FB0A5', GOLD = '#FFC81F', MONO = 'var(--f-mono)'
const PIN_KEY = 'ts.rail.pinned'
/** Remembered pin; without one, the menu starts open on wide screens and as icons below 1200 px. */
function readPinned() {
  const wide = typeof window === 'undefined' || window.innerWidth >= 1200
  try { const v = localStorage.getItem(PIN_KEY); return v === null ? wide : v === '1' } catch { return wide }
}

/** Icon, tile colour and group of every module (keys from store/nav → NAV_* in domain/constants). */
const MOD = {
  overview: [DashboardOutlinedIcon, '#7FB3FF', 'Portfolio'], sites: [TravelExploreOutlinedIcon, '#FF8C1A', 'Portfolio'], properties: [ApartmentOutlinedIcon, '#12C48B', 'Portfolio'],
  leases: [DescriptionOutlinedIcon, '#2288EE', 'Portfolio'], 'o-home': [HomeWorkOutlinedIcon, '#12C48B', 'Portfolio'], 'o-me': [PersonOutlineOutlinedIcon, '#4FD1A5', 'Portfolio'], 'o-docs': [FolderOpenOutlinedIcon, '#2288EE', 'Portfolio'],
  invoices: [ReceiptLongOutlinedIcon, '#FFC400', 'Money'], ledgers: [AccountBalanceOutlinedIcon, '#5FD3F3', 'Money'], opening: [PlaylistAddCheckOutlinedIcon, '#976BFF', 'Money'], tds: [PercentOutlinedIcon, '#F5A300', 'Money'],
  inspections: [FactCheckOutlinedIcon, '#33CC55', 'Operations'], tickets: [BuildOutlinedIcon, '#FF5D5D', 'Operations'], messages: [ChatBubbleOutlineOutlinedIcon, '#FF7FB6', 'Operations'], exits: [MeetingRoomOutlinedIcon, '#FF9E4A', 'Operations'],
  owners: [PeopleAltOutlinedIcon, '#0EA5A5', 'People & admin'], access: [AdminPanelSettingsOutlinedIcon, '#93A8B8', 'People & admin'], trash: [DeleteOutlineOutlinedIcon, '#93A8B8', 'People & admin'],
}
const GROUP_ORDER = ['Portfolio', 'Money', 'Operations', 'People & admin']
const BADGE_TONE = { messages: 'warn', tickets: 'warn', inspections: 'warn', exits: 'ok', invoices: 'ok', sites: 'ok' }
/** The role's modules, grouped in GROUP_ORDER (items keep their own order inside a group). */
function railGroups() {
  const items = navItems(); const out = []
  for (const g of GROUP_ORDER) { const rows = items.filter(([k]) => (MOD[k]?.[2] || 'Portfolio') === g); if (rows.length) out.push([g, rows]) }
  return out
}

/** Logo on a white rounded tile: the mark's colours would disappear on the dark rail. */
function LogoTile({ size = 40 }) {
  return <Box aria-hidden="true" sx={{ width: size, height: size, borderRadius: `${Math.round(size * .24)}px`, bgcolor: '#fff', display: 'grid', placeItems: 'center', flexShrink: 0 }}><BrandMark size={Math.round(size * .82)} /></Box>
}
/** Wordmark: "TruSpace" over the workspace name (AIMS rail lockup). */
function RailBrand() {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
      <LogoTile />
      <Box sx={{ minWidth: 0 }}>
        <Box sx={{ fontWeight: 800, letterSpacing: '.02em', fontSize: 20, lineHeight: 1, color: '#fff', fontFamily: 'var(--f-display)' }}>TruSpace</Box>
        <Box sx={{ fontSize: 9, fontWeight: 600, letterSpacing: '.155em', textTransform: 'uppercase', color: 'rgba(255,255,255,.58)', mt: .5, whiteSpace: 'nowrap' }}>TrustLab Facilities &amp; Leases</Box>
      </Box>
    </Box>
  )
}

/** Count pill in the rail (AIMS nav badge). tone: ok (green) | warn (gold). */
function CountBadge({ count, tone = 'ok' }) {
  if (!count) return null
  const warn = tone === 'warn'
  return <Box component="span" sx={{ minWidth: 20, height: 20, px: .75, borderRadius: '10px', display: 'grid', placeItems: 'center', fontFamily: MONO, fontSize: 11, fontWeight: 700, color: warn ? '#2b2200' : '#fff', bgcolor: warn ? GOLD : 'rgba(30,122,69,.95)', border: warn ? 'none' : '1px solid rgba(255,255,255,.14)' }}>{count > 99 ? '99+' : count}</Box>
}
/** Small dot on a collapsed rail icon when its count is above zero. */
function CountDot({ count, tone }) {
  if (!count) return null
  return <Box component="span" sx={{ position: 'absolute', top: -3, right: -3, width: 8, height: 8, borderRadius: '50%', bgcolor: tone === 'warn' ? GOLD : '#12C48B', boxShadow: '0 0 0 2px #0E3529' }} />
}

function RailGroup({ label, open }) {
  if (!open) return <Box sx={{ mx: 1.5, my: 1.25, borderTop: '1px solid rgba(255,255,255,.09)' }} />
  return <Box sx={{ px: 1.25, pt: 2, pb: .75, fontFamily: MONO, fontWeight: 600, fontSize: 10, letterSpacing: '.12em', textTransform: 'uppercase', color: RAIL_MUTED, whiteSpace: 'nowrap' }}>{label}</Box>
}

/** Rail row (AIMS nav row): coloured icon tile + uppercase label + count. Active = sky-blue tint with a bar in the
 *  item's own colour on the left. Collapsed (`open` false): the icon tile only. */
function RailLink({ k, label, open, count, current }) {
  const [IconC, color] = MOD[k] || [DashboardOutlinedIcon, '#7FB3FF']
  const tone = BADGE_TONE[k] || 'ok'
  return (
    <Box component="button" type="button" onClick={() => go(k)} aria-current={current ? 'page' : undefined} aria-label={open ? undefined : label} title={open ? undefined : label}
      sx={{
        '--ic': color, all: 'unset', boxSizing: 'border-box', width: '100%', cursor: 'pointer', position: 'relative', display: 'flex', alignItems: 'center', gap: 1.5,
        px: open ? 1.25 : 0, py: open ? .75 : .5, mb: '3px', minHeight: 44, justifyContent: open ? 'flex-start' : 'center', borderRadius: '10px', border: '1px solid transparent', color: RAIL_INK, transition: 'background-color .12s ease',
        '&:hover': { backgroundColor: 'rgba(255,255,255,.07)' }, '&:focus-visible': { outline: `2px solid ${GOLD}`, outlineOffset: -2 },
        ...(current ? (open
          ? { backgroundColor: 'rgba(46,177,255,.16)', borderColor: 'rgba(46,177,255,.35)', color: '#fff', '&::before': { content: '""', position: 'absolute', left: -9, top: 6, bottom: 6, width: 4, borderRadius: '0 4px 4px 0', backgroundColor: 'var(--ic)' } }
          : { '& .rail-ico': { backgroundColor: 'color-mix(in srgb, var(--ic) 26%, transparent)' } }) : {}),
      }}>
      <Box className="rail-ico" sx={{ position: 'relative', width: 34, height: 34, flexShrink: 0, borderRadius: '9px', display: 'grid', placeItems: 'center', color: 'var(--ic)', backgroundColor: 'rgba(255,255,255,.06)', filter: 'brightness(1.18) saturate(1.15)', '& .MuiSvgIcon-root': { fontSize: 19 } }}>
        <IconC />{!open ? <CountDot count={count} tone={tone} /> : null}
      </Box>
      {open ? <><Box component="span" sx={{ flex: 1, fontSize: 11, fontWeight: 600, letterSpacing: '.9px', textTransform: 'uppercase', lineHeight: 1.25, textAlign: 'left', overflowWrap: 'anywhere' }}>{label}</Box><CountBadge count={count} tone={tone} /></> : null}
    </Box>
  )
}

/** "Sign out?" confirmation shared by every sign-out button. Returns [ask, dialog]: call ask() from the button, render dialog once. */
function useConfirmSignOut(before) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const confirm = async () => {
    setBusy(true)
    try { before?.(); const r = await signOut(); if (r?.message) toast(r.message, 'success') } finally { setBusy(false); setOpen(false) }
  }
  const dialog = (
    <Dialog open={open} onClose={() => (busy ? null : setOpen(false))} aria-labelledby="so-title" slotProps={{ paper: { sx: { borderRadius: '16px', p: .5, minWidth: 320 } } }}>
      <DialogTitle id="so-title" sx={{ fontFamily: 'var(--f-display)', fontWeight: 700, pb: .5 }}>Sign out?</DialogTitle>
      <DialogContent sx={{ color: 'var(--muted)', fontSize: 14 }}>You will need your email or mobile number and password to sign in again.</DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
        <Button onClick={() => setOpen(false)} disabled={busy} variant="outlined" sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 600 }}>Stay signed in</Button>
        <Button onClick={confirm} disabled={busy} variant="contained" autoFocus sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 700, bgcolor: 'var(--bad)', '&:hover': { bgcolor: 'color-mix(in srgb, var(--bad) 85%, black)' } }}>{busy ? 'Signing out…' : 'Sign out'}</Button>
      </DialogActions>
    </Dialog>
  )
  return [() => setOpen(true), dialog]
}

/** Foot of the rail, as on TruSentinel: the small verified line. */
function RailFoot({ open }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: open ? 'flex-start' : 'center', gap: 1, px: 2, py: 1.5, borderTop: '1px solid rgba(255,255,255,.09)', color: RAIL_MUTED, fontFamily: MONO, fontSize: 11, whiteSpace: 'nowrap', flexShrink: 0 }}>
      <VerifiedUserOutlinedIcon sx={{ fontSize: 15 }} />{open ? <span>TruSpace</span> : null}
    </Box>
  )
}

const TOPBAR_HEIGHT = 60
/** Account chip in the top bar (TruSentinel user menu): avatar with the gold ring, name and role; opens the account
 *  menu — My details / Portal access, Messages with the unread count, and Sign out (which asks first). */
function UserMenu() {
  const u = APP.user
  const [anchor, setAnchor] = useState(null)
  const [out, confirmDialog] = useConfirmSignOut()
  const counts = navCounts()
  if (!u) return null
  const roleName = ROLE_LABEL[u.role] || u.role
  const avatar = size => <Box aria-hidden="true" sx={{ width: size, height: size, borderRadius: '50%', bgcolor: '#0F766E', color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: size * .38, flexShrink: 0, boxShadow: `0 0 0 2px #fff, 0 0 0 3.5px ${GOLD}` }}>{initialsOf(u.name) || '?'}</Box>
  const goTo = k => { setAnchor(null); go(k) }
  const account = u.role === 'owner' ? ['o-me', 'My details'] : u.role === 'franchisee' ? ['sites', 'My locations'] : ['access', 'Portal access']
  return (
    <>
      <ButtonBase onClick={e => setAnchor(e.currentTarget)} aria-haspopup="menu" aria-expanded={anchor ? 'true' : undefined} aria-label={`Account menu, ${u.name}`}
        sx={{ gap: 1, pl: .75, pr: 1.5, py: .5, borderRadius: '14px', bgcolor: '#E6F2F1', border: '1px solid rgba(15,118,110,.28)', '&:hover': { borderColor: '#0F766E' } }}>
        {avatar(30)}
        <Box sx={{ textAlign: 'left', display: { xs: 'none', lg: 'block' } }}>
          <Box sx={{ fontSize: 13, fontWeight: 700, lineHeight: 1.2, whiteSpace: 'nowrap' }}>{u.name}</Box>
          <Box sx={{ fontSize: 11, color: '#7E8A96', lineHeight: 1.2, whiteSpace: 'nowrap' }}>{roleName}</Box>
        </Box>
        <KeyboardArrowDownIcon sx={{ fontSize: 18, color: '#4A5763' }} />
      </ButtonBase>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { sx: { mt: 1, width: 300, borderRadius: '18px', boxShadow: '0 18px 46px rgba(16,21,28,.16)' } } }}>
        <Box sx={{ display: 'flex', gap: 1.5, px: 2.5, py: 2, alignItems: 'center' }}>
          {avatar(48)}
          <Box sx={{ minWidth: 0 }}>
            <Box sx={{ fontSize: 16, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{u.name}</Box>
            <Box sx={{ fontSize: 12, color: '#7E8A96', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{roleName}{u.email ? ` · ${u.email}` : u.phone ? ` · ${u.phone}` : ''}</Box>
          </Box>
        </Box>
        <Divider />
        <MenuItem onClick={() => goTo(account[0])} sx={{ py: 1.25, px: 2.5, gap: 1.5 }}><PersonOutlineOutlinedIcon sx={{ fontSize: 18, color: '#0F766E' }} />{account[1]}</MenuItem>
        <MenuItem onClick={() => goTo('messages')} sx={{ py: 1.25, px: 2.5, gap: 1.5 }}>
          <ChatBubbleOutlineOutlinedIcon sx={{ fontSize: 18, color: '#0F766E' }} /><Box sx={{ flex: 1 }}>Messages</Box>
          {counts.messages ? <Box component="span" sx={{ fontFamily: MONO, fontSize: 11, px: 1, borderRadius: '20px', bgcolor: '#FBEAE9', color: '#B3261E' }}>{counts.messages}</Box> : null}
        </MenuItem>
        <Divider />
        <MenuItem onClick={() => { setAnchor(null); out() }} sx={{ py: 1.25, px: 2.5, gap: 1.5, color: '#B3261E', '&:hover': { bgcolor: '#FBEAE9' } }}><LogoutOutlinedIcon sx={{ fontSize: 18 }} />Sign out</MenuItem>
      </Menu>
      {confirmDialog}
    </>
  )
}

/** Desktop top bar (TruSentinel topbar): breadcrumb, date, messages bell, user chip. */
function TopBar() {
  const counts = navCounts()
  const items = navItems()
  const key = UI.route === 'property' ? (isOwner() ? 'o-home' : 'properties') : UI.route
  const page = items.find(([k]) => k === key)?.[1] || ''
  const group = MOD[key]?.[2] || ''
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
  return (
    <Box component="header" sx={{ position: 'sticky', top: 0, zIndex: 1100, height: TOPBAR_HEIGHT, px: 2.5, display: 'flex', alignItems: 'center', gap: 1.5, bgcolor: 'var(--surface)', borderBottom: '1px solid var(--line)', boxShadow: '0 4px 12px -8px rgba(16,21,28,.22)' }}>
      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: .75, minWidth: 0 }}>
        {group ? <><Box sx={{ fontSize: 12.5, color: '#7E8A96', whiteSpace: 'nowrap' }}>{group}</Box><Box sx={{ fontSize: 12.5, color: '#7E8A96' }}>›</Box></> : null}
        <Box sx={{ fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{page}</Box>
      </Box>
      <Box sx={{ flex: 1 }} />
      <Box sx={{ fontFamily: MONO, fontSize: 11.5, color: '#4A5763', display: { xs: 'none', lg: 'block' } }}>{today}</Box>
      <IconButton onClick={() => go('messages')} aria-label={counts.messages ? `Messages, ${counts.messages} unread` : 'Messages'} title="Messages" sx={{ color: '#4A5763' }}>
        <MuiBadge badgeContent={counts.messages} color="error" max={99} sx={{ '& .MuiBadge-badge': { fontFamily: MONO, fontSize: 10, minWidth: 16, height: 16, px: .5 } }}><NotificationsNoneOutlinedIcon /></MuiBadge>
      </IconButton>
      <Box sx={{ width: '1px', height: 26, bgcolor: 'var(--line)' }} />
      <UserMenu />
    </Box>
  )
}

const isCurrent = k => UI.route === k || (UI.route === 'property' && k === (isOwner() ? 'o-home' : 'properties'))

/** Desktop sidebar (GateBook rail): 258px; unpinned it collapses to 66px of icons and opens over the page while hovered. */
function DesktopRail() {
  const [pinned, setPinned] = useState(readPinned)
  const [hover, setHover] = useState(false)
  const open = pinned || hover
  const counts = navCounts()
  const togglePin = () => { setPinned(p => { try { localStorage.setItem(PIN_KEY, p ? '0' : '1') } catch { /* storage blocked: keep it for this visit only */ } return !p }); setHover(false) }
  return (
    <Box sx={{ width: pinned ? RAIL_WIDTH : RAIL_COLLAPSED, flexShrink: 0, transition: 'width .16s ease' }}>
      <Box component="nav" aria-label="Main menu" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
        sx={{ position: 'fixed', top: 0, left: 0, bottom: 0, zIndex: 1200, width: open ? RAIL_WIDTH : RAIL_COLLAPSED, transition: 'width .16s ease', overflow: 'hidden', background: RAIL_BG, color: RAIL_INK, display: 'flex', flexDirection: 'column',
          boxShadow: hover && !pinned ? '6px 0 24px rgba(16,21,28,.22)' : '2px 0 16px -8px rgba(0,0,0,.45), inset -1px 0 0 rgba(255,255,255,.055)' }}>
        <Box sx={{ height: RAIL_HEAD, px: open ? 1.75 : 1.5, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, flexShrink: 0, background: 'linear-gradient(180deg, rgba(255,255,255,.07), rgba(255,255,255,.018))', borderBottom: '1px solid rgba(255,255,255,.09)' }}>
          {open ? <RailBrand /> : <LogoTile />}
          {open ? (
            <IconButton size="small" onClick={togglePin} aria-pressed={pinned} aria-label={pinned ? 'Unpin menu (collapse to icons)' : 'Pin menu open'} title={pinned ? 'Collapse menu' : 'Keep menu open'}
              sx={{ color: pinned ? GOLD : RAIL_MUTED, transform: pinned ? 'rotate(45deg)' : 'none', transition: 'transform .15s ease, color .12s ease', '&:hover': { color: GOLD, bgcolor: 'rgba(255,255,255,.07)' } }}>
              <PushPinOutlinedIcon fontSize="small" />
            </IconButton>
          ) : null}
        </Box>
        <Box sx={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', px: 1.25, pt: 1.5, pb: 1, scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }}>
          {railGroups().map(([g, rows]) => (
            <Box key={g}>
              <RailGroup label={g} open={open} />
              {rows.map(([k, l]) => <RailLink key={k} k={k} label={l} open={open} count={counts[k]} current={isCurrent(k)} />)}
            </Box>
          ))}
        </Box>
        <RailFoot open={open} />
      </Box>
    </Box>
  )
}

/* ---------- tablet top bar and phone chrome (unchanged) ---------- */
/** Signed-in user with Sign out. compact = avatar + sign-out only (tablet top bar). */
function UserCard({ compact }) {
  const u = APP.user
  const [out, confirmDialog] = useConfirmSignOut(() => { APP.sheet = false })
  if (!u) return null
  const avatar = <Box aria-hidden="true" sx={{ width: 34, height: 34, flex: 'none', borderRadius: '50%', bgcolor: 'var(--accent)', color: 'var(--accent-ink)', display: 'grid', placeItems: 'center', font: '600 13px var(--f-body)' }}>{initialsOf(u.name)}</Box>
  const btn = <Box component="button" type="button" onClick={out} title="Sign out" sx={{ all: 'unset', cursor: 'pointer', fontSize: 12.5, fontWeight: 600, color: 'var(--muted)', px: 1, py: .5, borderRadius: '6px', '&:hover': { color: 'var(--bad)', bgcolor: 'var(--sunk)' }, '&:focus-visible': { outline: '2px solid var(--accent)' }, '@media (pointer:coarse)': { py: 1.25 } }}>Sign out</Box>
  if (compact) return <Box sx={{ display: 'flex', alignItems: 'center', gap: .75 }} title={u.name + ' · ' + ROLE_LABEL[u.role]}>{avatar}{btn}{confirmDialog}</Box>
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
      {avatar}
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Box sx={{ fontWeight: 600, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{u.name}</Box>
        <Box sx={{ fontSize: 11.5, color: 'var(--muted)' }}>{ROLE_LABEL[u.role]}</Box>
      </Box>
      {btn}
      {confirmDialog}
    </Box>
  )
}

function NavList({ grid }) {
  const counts = navCounts()
  return (
    <Box component="nav" aria-label="Modules" sx={grid ? { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 0.5 } : { display: 'flex', flexDirection: 'row', overflowX: 'auto', width: '100%', order: 3, gap: '2px' }}>
      {navItems().map(([k, l]) => {
        const c = counts[k]; const cur = isCurrent(k)
        return (
          <Box component="button" key={k} onClick={() => go(k)} aria-current={cur ? 'page' : undefined}
            sx={{ all: 'unset', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, px: 1.25, py: 1, borderRadius: '6px', color: cur ? 'var(--ink)' : 'var(--muted)', fontWeight: 500, whiteSpace: 'nowrap', bgcolor: cur ? 'color-mix(in srgb,var(--accent) 13%,transparent)' : 'transparent', '&:hover': { bgcolor: cur ? undefined : 'var(--sunk)', color: 'var(--ink)' }, '&:focus-visible': { outline: '2px solid var(--accent)' }, ...(grid ? { minHeight: 48, border: '1px solid var(--line)', boxSizing: 'border-box' } : {}) }}>
            <span>{l}</span>{c ? <Badge n={c} hot={k === 'messages'} /> : null}
          </Box>
        )
      })}
    </Box>
  )
}

function Brand() {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, px: 0.75 }}>
      <BrandMark size={36} sx={{ '@media (max-width:760px)': { width: 32, height: 32 } }} />
      <div>
        <Box component="b" sx={{ font: '700 17px var(--f-display)', display: 'block', lineHeight: 1, '@media (max-width:760px)': { fontSize: 16 } }}>TruSpace</Box>
        <Box component="span" sx={{ fontSize: 11, color: 'var(--muted)' }}>TrustLab Facilities &amp; Leases</Box>
      </div>
    </Box>
  )
}

const ICON = {
  home: <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  check: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 3v3h6V3M8.5 13l2.5 2.5 4.5-5" /></>,
  tool: <path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L3 17.8V21h3.2l6.3-6.3a4 4 0 0 0 5.2-5.4l-2.6 2.6-2.4-.6-.6-2.4z" />,
  chat: <path d="M4 5h16v11H9l-5 4z" />,
  more: <path d="M4 7h16M4 12h16M4 17h16" />,
}
function TabBar() {
  const r = role(); const counts = navCounts()
  const TABS = r.kind === 'franchisee'
    ? (frFull(r) ? [['overview', 'Home', 'home'], ['inspections', 'Inspect', 'check'], ['tickets', 'Repairs', 'tool'], ['messages', 'Messages', 'chat']] : [['sites', 'Locations', 'home']])
    : r.kind === 'owner' ? [['o-home', 'Home', 'home'], ['inspections', 'Inspect', 'check'], ['tickets', 'Repairs', 'tool'], ['messages', 'Messages', 'chat']]
      : [['overview', 'Home', 'home'], ['inspections', 'Inspect', 'check'], ['tickets', 'Repairs', 'tool'], ['messages', 'Messages', 'chat']]
  const cur = UI.route === 'property' ? (r.kind === 'owner' ? 'o-home' : '') : UI.route
  const inMore = !TABS.some(t => t[0] === cur)
  const tab = (key, label, ic, onClick, current, count) => (
    <Box component="button" key={key} onClick={onClick} aria-current={current ? 'page' : undefined}
      sx={{ all: 'unset', cursor: 'pointer', display: 'grid', justifyItems: 'center', gap: '2px', pt: 1, pb: 0.75, fontSize: 11, fontWeight: 500, color: current ? 'var(--accent)' : 'var(--muted)', position: 'relative', minHeight: 52, boxSizing: 'border-box', '& svg': { width: 24, height: 24, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinejoin: 'round', strokeLinecap: 'round' }, '&:focus-visible': { outline: '2px solid var(--accent)', outlineOffset: '-2px' } }}>
      <svg viewBox="0 0 24 24" aria-hidden="true">{ICON[ic]}</svg><span>{label}</span>
      {count ? <Box component="i" sx={{ position: 'absolute', top: 4, left: 'calc(50% + 6px)', font: '600 10px var(--f-mono)', fontStyle: 'normal', bgcolor: 'var(--bad)', color: '#fff', borderRadius: '9px', px: '5px', py: '1px' }}>{count}</Box> : null}
    </Box>
  )
  return (
    <Box component="nav" aria-label="Main" sx={{ display: 'grid', gridTemplateColumns: `repeat(${TABS.length + 1},1fr)`, position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 1100, bgcolor: 'var(--surface)', borderTop: '1px solid var(--line)', pb: 'env(safe-area-inset-bottom,0px)', pl: 'env(safe-area-inset-left,0px)', pr: 'env(safe-area-inset-right,0px)' }}>
      {TABS.map(([k, l, ic]) => tab(k, l, ic, () => go(k), cur === k, counts[k]))}
      {tab('more', 'More', 'more', () => { APP.sheet = true; emit() }, inMore)}
    </Box>
  )
}

function MoreSheet() {
  return (
    <Drawer anchor="bottom" open={APP.sheet} onClose={() => { APP.sheet = false; emit() }}
      slotProps={{ paper: { sx: { borderRadius: '16px 16px 0 0', maxHeight: '85vh', bgcolor: 'var(--surface)', pt: 1, pb: 'calc(16px + env(safe-area-inset-bottom,0px))', px: 2, display: 'grid', gap: 1.25 } } }}>
      <Box sx={{ width: 40, height: 4, borderRadius: 2, bgcolor: 'var(--line)', mx: 'auto', mt: 0.5, mb: 0.75 }} />
      <NavList grid />
      <Box sx={{ borderTop: '1px solid var(--line)', pt: 1.25 }}><UserCard /></Box>
      <p className="small muted" style={{ margin: '6px 4px 0' }}>Use TruSpace like an app: open the menu in your phone’s browser and choose “Add to Home Screen”.</p>
    </Drawer>
  )
}

export default function AppShell({ children }) {
  useStore()
  const phone = useMediaQuery('(max-width:760px)')
  const wide = useMediaQuery('(min-width:901px)')
  const r = role()
  normalizeRoute()
  return (
    <Box sx={{ display: 'flex', minHeight: '100%', alignItems: 'stretch' }}>
      {wide ? <DesktopRail /> : null}
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        {wide && r.kind !== 'none' ? <TopBar /> : null}
        {!wide ? (
          <Box component="header" aria-label="Modules"
            sx={{ bgcolor: 'var(--surface)', borderBottom: '1px solid var(--line)', position: 'sticky', top: 'env(safe-area-inset-top,0px)', zIndex: 1000, display: 'flex', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', py: 1.25, px: 2, gap: 1.25,
              '@media (max-width:760px)': { top: 0, pt: 'calc(8px + env(safe-area-inset-top,0px))', pb: 1, flexWrap: 'nowrap' } }}>
            <Brand />
            {r.kind !== 'none' && !phone ? <><Box sx={{ m: '0 0 0 auto', display: 'flex', alignItems: 'center', gap: 1.5 }}><UserCard compact /></Box><NavList /></> : null}
          </Box>
        ) : null}
        <Box component="main" sx={{ minWidth: 0, pt: 2.75, pb: 7.5, pl: 'max(16px, env(safe-area-inset-left,0px))', pr: 'max(16px, env(safe-area-inset-right,0px))', '@media (max-width:760px)': { pt: 1.75, pb: 'calc(88px + env(safe-area-inset-bottom,0px))' } }}>
          <Box sx={{ maxWidth: 1280, mx: 'auto', display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 2.5, '&>*': { minWidth: 0 } }}>{children}</Box>
        </Box>
      </Box>
      {phone && r.kind !== 'none' ? <><TabBar /><MoreSheet /></> : null}
    </Box>
  )
}
