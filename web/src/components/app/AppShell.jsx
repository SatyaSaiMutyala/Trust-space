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
import AppBar from '@mui/material/AppBar'
import Toolbar from '@mui/material/Toolbar'
import BottomNavigation from '@mui/material/BottomNavigation'
import BottomNavigationAction from '@mui/material/BottomNavigationAction'
import AddIcon from '@mui/icons-material/Add'
import MenuIcon from '@mui/icons-material/Menu'
import useMediaQuery from '@mui/material/useMediaQuery'
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined'
import LogoutOutlinedIcon from '@mui/icons-material/LogoutOutlined'
import DashboardOutlinedIcon from '@mui/icons-material/DashboardOutlined'
import TravelExploreOutlinedIcon from '@mui/icons-material/TravelExploreOutlined'
import ApartmentOutlinedIcon from '@mui/icons-material/ApartmentOutlined'
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined'
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined'
import RequestQuoteOutlinedIcon from '@mui/icons-material/RequestQuoteOutlined'
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined'
import BoltOutlinedIcon from '@mui/icons-material/BoltOutlined'
import WaterDropOutlinedIcon from '@mui/icons-material/WaterDropOutlined'
import HandymanOutlinedIcon from '@mui/icons-material/HandymanOutlined'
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
import BusinessOutlinedIcon from '@mui/icons-material/BusinessOutlined'
import AccountBalanceWalletOutlinedIcon from '@mui/icons-material/AccountBalanceWalletOutlined'
import EngineeringOutlinedIcon from '@mui/icons-material/EngineeringOutlined'
import ShieldOutlinedIcon from '@mui/icons-material/ShieldOutlined'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import { UI, APP, emit, role, isOwner, frFull, go, toast, useStore } from '../../store/store'
import { newLease, newInvoice, newTicket } from '../../store/actions'
import { meIsCoShare } from '../../domain/lease'
import { navItems, navCounts, normalizeRoute } from '../../store/nav'
import { levelOf } from '../../store/access'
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
  invoices: [ReceiptLongOutlinedIcon, '#FFC400', 'Money'], 'bills-elec': [BoltOutlinedIcon, '#FFD84D', 'Money'], 'bills-water': [WaterDropOutlinedIcon, '#5FB8F3', 'Money'], 'bills-other': [HandymanOutlinedIcon, '#FF9E4A', 'Money'], ledgers: [AccountBalanceOutlinedIcon, '#5FD3F3', 'Money'], opening: [PlaylistAddCheckOutlinedIcon, '#976BFF', 'Money'], register: [RequestQuoteOutlinedIcon, '#4DB6AC', 'Payment activity'], tds: [PercentOutlinedIcon, '#F5A300', 'Money'],
  inspections: [FactCheckOutlinedIcon, '#33CC55', 'Operations'], tickets: [BuildOutlinedIcon, '#FF5D5D', 'Operations'], messages: [ChatBubbleOutlineOutlinedIcon, '#FF7FB6', 'Operations'], exits: [MeetingRoomOutlinedIcon, '#FF9E4A', 'Operations'],
  owners: [PeopleAltOutlinedIcon, '#0EA5A5', 'People & admin'], access: [AdminPanelSettingsOutlinedIcon, '#93A8B8', 'People & admin'], trash: [DeleteOutlineOutlinedIcon, '#93A8B8', 'People & admin'],
}
const GROUP_ORDER = ['Portfolio', 'Money', 'Operations', 'People & admin', 'Payment activity']
/** Icon and colour of each fold-out group in the rail (AIMS NAV groups). */
const GROUP_ICON = {
  Portfolio: [BusinessOutlinedIcon, '#12C48B'], Money: [AccountBalanceWalletOutlinedIcon, '#FFC400'], Operations: [EngineeringOutlinedIcon, '#FF5D5D'],
  'People & admin': [ShieldOutlinedIcon, '#93A8B8'], 'Payment activity': [RequestQuoteOutlinedIcon, '#4DB6AC'],
}
/** Home pages sit on their own at the top of the rail, like AIMS's MLD and My Queue. */
const SOLO = new Set(['overview', 'o-home'])
const BADGE_TONE = { 'bills-elec': 'warn', 'bills-water': 'warn', 'bills-other': 'warn', messages: 'warn', tickets: 'warn', inspections: 'warn', exits: 'ok', invoices: 'ok', sites: 'ok' }
const groupOf = k => MOD[k]?.[2] || 'Portfolio'
/** The role's modules for the rail: home pages as single rows first, then each group with its pages (items keep their
 *  own order). A group holding one page is shown as that page on its own. */
function railGroups() {
  const items = navItems(); const out = []
  for (const it of items) if (SOLO.has(it[0])) out.push({ solo: it })
  for (const g of GROUP_ORDER) {
    const rows = items.filter(([k]) => !SOLO.has(k) && groupOf(k) === g)
    if (rows.length === 1) out.push({ solo: rows[0] })
    else if (rows.length) out.push({ g, rows })
  }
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

/** Top-level rail row (AIMS `.rail-grp` / `.rl.solo`): coloured icon tile + uppercase label + count, and a chevron
 *  that turns when a group is open. Lit (sky-blue tint and a bar in its own colour) when it is the current page or
 *  an open group. Collapsed (`open` false): the icon tile only, tinted when it holds the current page. */
function RailRow({ icon: IconC, color, label, open, count, tone = 'ok', lit, here, expanded, onClick, page }) {
  const group = expanded !== undefined
  return (
    <Box component="button" type="button" onClick={onClick} aria-current={page && here ? 'page' : undefined} aria-expanded={group && open ? expanded : undefined}
      aria-label={open ? undefined : label} title={open ? undefined : label}
      sx={{
        '--ic': color, all: 'unset', boxSizing: 'border-box', width: '100%', cursor: 'pointer', position: 'relative', display: 'flex', alignItems: 'center', gap: 1.5,
        px: open ? 1.25 : 0, py: open ? .75 : .5, mb: '3px', minHeight: 44, justifyContent: open ? 'flex-start' : 'center', borderRadius: '10px', border: '1px solid transparent', color: RAIL_INK, transition: 'background-color .12s ease',
        '&:hover': { backgroundColor: 'rgba(255,255,255,.07)', '& .rail-ico': { filter: 'brightness(1.32) saturate(1.2)' } }, '&:focus-visible': { outline: `2px solid ${GOLD}`, outlineOffset: -2 },
        ...(open && lit ? { backgroundColor: 'rgba(46,177,255,.16)', borderColor: 'rgba(46,177,255,.35)', color: '#fff', '&::before': { content: '""', position: 'absolute', left: -9, top: 8, bottom: 8, width: 4, borderRadius: '0 4px 4px 0', backgroundColor: 'var(--ic)' } } : {}),
        ...(here && !(open && lit) ? { '& .rail-ico': { backgroundColor: 'color-mix(in srgb, var(--ic) 26%, transparent)' } } : {}),
      }}>
      <Box className="rail-ico" sx={{ position: 'relative', width: 34, height: 34, flexShrink: 0, borderRadius: '9px', display: 'grid', placeItems: 'center', color: 'var(--ic)', backgroundColor: 'rgba(255,255,255,.06)', filter: 'brightness(1.18) saturate(1.15)', '& .MuiSvgIcon-root': { fontSize: 19 } }}>
        <IconC />{!open ? <CountDot count={count} tone={tone} /> : null}
      </Box>
      {open ? <>
        <Box component="span" sx={{ flex: 1, minWidth: 0, fontSize: 11, fontWeight: 600, letterSpacing: '.9px', textTransform: 'uppercase', lineHeight: 1.25, textAlign: 'left', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</Box>
        <CountBadge count={count} tone={tone} />
        {group ? <ChevronRightIcon sx={{ fontSize: 16, flex: 'none', color: '#7FA397', transform: expanded ? 'rotate(90deg)' : 'none', transition: 'transform .2s' }} /> : null}
      </> : null}
    </Box>
  )
}

/** A page inside an open group (AIMS `.rail-sub .rl`): small coloured icon, sentence-case label, count. */
function RailKid({ k, label, count, current }) {
  const [IconC, color] = MOD[k] || [DashboardOutlinedIcon, '#7FB3FF']
  return (
    <Box component="button" type="button" onClick={() => go(k)} aria-current={current ? 'page' : undefined}
      sx={{
        all: 'unset', boxSizing: 'border-box', width: '100%', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 1.25, pl: '30px', pr: 1.5, py: 1, minHeight: 36,
        fontSize: 12, fontWeight: current ? 600 : 500, letterSpacing: '.25px', color: current ? '#2EB1FF' : '#C4D8D0', transition: 'color .15s, background-color .15s',
        '&:hover': { color: current ? '#2EB1FF' : '#fff', backgroundColor: 'rgba(255,255,255,.04)', '& .kid-ico': { filter: 'brightness(1.38) saturate(1.25)' } },
        '&:focus-visible': { outline: `2px solid ${GOLD}`, outlineOffset: -2 },
      }}>
      <IconC className="kid-ico" sx={{ fontSize: 16, flex: 'none', color: current ? '#2EB1FF' : color, filter: 'brightness(1.22) saturate(1.18)' }} />
      <Box component="span" sx={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', textAlign: 'left' }}>{label}</Box>
      <CountBadge count={count} tone={BADGE_TONE[k] || 'ok'} />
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
        {levelOf(key) === 'view' ? <Box title="You can open and read this module but not change it" sx={{ ml: .75, alignSelf: 'center', fontSize: 11, fontWeight: 600, px: 1, py: .25, borderRadius: 99, bgcolor: '#FFF6E0', color: '#8A5A00', border: '1px solid #F2D492', whiteSpace: 'nowrap' }}>View only</Box> : null}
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

/** The role's primary action (GateBook's "Check in"): staff start a lease, owners raise an invoice (co-shares report a repair), partners report a repair. */
function primaryAction() {
  const r = role()
  if (r.kind === 'owner') return meIsCoShare() ? { label: 'Report an issue', run: () => newTicket() } : { label: 'New invoice', run: () => newInvoice() }
  if (r.kind === 'franchisee') return frFull(r) ? { label: 'New lease', run: () => newLease() } : { label: 'Report an issue', run: () => newTicket() }
  if (r.kind === 'none') return null
  return { label: 'New lease', run: () => newLease() }
}

const isCurrent = k => UI.route === k || (UI.route === 'property' && k === (isOwner() ? 'o-home' : 'properties'))

/** Desktop sidebar (GateBook rail): 258px; unpinned it collapses to 66px of icons and opens over the page while hovered. */
function DesktopRail() {
  const [pinned, setPinned] = useState(readPinned)
  const [hover, setHover] = useState(false)
  const open = pinned || hover
  const counts = navCounts()
  /* Groups fold out one by one and stay as they were left. The group holding a page opens when you go to that page,
     never on page load, so a refresh does not come back with a menu hanging open (AIMS openGroupFor). */
  const [openG, setOpenG] = useState(() => new Set())
  const [seen, setSeen] = useState(UI.route)
  if (seen !== UI.route) {
    setSeen(UI.route)
    const k = UI.route === 'property' ? (isOwner() ? 'o-home' : 'properties') : UI.route
    if (MOD[k] && !SOLO.has(k) && !openG.has(groupOf(k))) setOpenG(new Set(openG).add(groupOf(k)))
  }
  const toggleGroup = g => setOpenG(s => { const n = new Set(s); if (n.has(g)) n.delete(g); else n.add(g); return n })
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
          {railGroups().map(item => {
            if (item.solo) {
              const [k, l] = item.solo; const [IconC, color] = MOD[k] || [DashboardOutlinedIcon, '#7FB3FF']; const cur = isCurrent(k)
              return <RailRow key={k} page icon={IconC} color={color} label={l} open={open} count={counts[k]} tone={BADGE_TONE[k]} lit={cur} here={cur} onClick={() => go(k)} />
            }
            const { g, rows } = item; const [IconC, color] = GROUP_ICON[g] || [DashboardOutlinedIcon, '#7FB3FF']
            const expanded = openG.has(g); const here = rows.some(([k]) => isCurrent(k))
            const count = rows.reduce((s, [k]) => s + (counts[k] || 0), 0)
            const tone = rows.some(([k]) => counts[k] && BADGE_TONE[k] === 'warn') ? 'warn' : 'ok'
            return (
              <Box key={g}>
                <RailRow icon={IconC} color={color} label={g} open={open} count={expanded ? 0 : count} tone={tone} lit={expanded} here={here} expanded={expanded} onClick={() => toggleGroup(g)} />
                {open && expanded ? (
                  <Box role="group" aria-label={g} sx={{ m: '-1px 4px 6px', py: .5, borderRadius: '10px', bgcolor: 'rgba(0,0,0,.28)', overflow: 'hidden' }}>
                    {rows.map(([k, l]) => <RailKid key={k} k={k} label={l} count={counts[k]} current={isCurrent(k)} />)}
                  </Box>
                ) : null}
              </Box>
            )
          })}
        </Box>
        <RailFoot open={open} />
      </Box>
    </Box>
  )
}

/* ---------- phone chrome (GateBook PhoneChrome): dark app bar, dark bottom tabs with the raised primary action ---------- */
/** Signed-in user with Sign out, for the "More" sheet. */
function UserCard() {
  const u = APP.user
  const [out, confirmDialog] = useConfirmSignOut(() => { APP.sheet = false })
  if (!u) return null
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
      <Box aria-hidden="true" sx={{ width: 36, height: 36, flex: 'none', borderRadius: '50%', bgcolor: '#0F766E', color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: 13, boxShadow: `0 0 0 2px #fff, 0 0 0 3.5px ${GOLD}` }}>{initialsOf(u.name)}</Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Box sx={{ fontWeight: 700, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{u.name}</Box>
        <Box sx={{ fontSize: 11.5, color: 'var(--muted)' }}>{ROLE_LABEL[u.role]}</Box>
      </Box>
      <Button onClick={out} startIcon={<LogoutOutlinedIcon />} sx={{ color: '#B3261E', textTransform: 'none', fontWeight: 600, '&:hover': { bgcolor: '#FBEAE9' } }}>Sign out</Button>
      {confirmDialog}
    </Box>
  )
}

/** All modules as a grid, for the "More" sheet. */
function NavGrid() {
  const counts = navCounts()
  return (
    <Box component="nav" aria-label="Modules" sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 0.75 }}>
      {navItems().map(([k, l]) => {
        const [IconC, color] = MOD[k] || [DashboardOutlinedIcon, '#7FB3FF']; const c = counts[k]; const cur = isCurrent(k)
        return (
          <Box component="button" key={k} onClick={() => { APP.sheet = false; go(k) }} aria-current={cur ? 'page' : undefined}
            sx={{ all: 'unset', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 1.25, px: 1.25, py: 1, minHeight: 52, boxSizing: 'border-box', borderRadius: '10px', border: '1px solid', borderColor: cur ? '#0F766E' : 'var(--line)', bgcolor: cur ? '#E6F2F1' : 'var(--surface)', color: 'var(--ink)', fontSize: 13, fontWeight: 600, '&:focus-visible': { outline: '2px solid #0F766E' } }}>
            <Box sx={{ width: 32, height: 32, flexShrink: 0, borderRadius: '9px', display: 'grid', placeItems: 'center', color, bgcolor: 'color-mix(in srgb, ' + color + ' 16%, transparent)', '& .MuiSvgIcon-root': { fontSize: 18 } }}><IconC /></Box>
            <span style={{ flex: 1 }}>{l}</span>{c ? <Badge n={c} hot={k === 'messages'} /> : null}
          </Box>
        )
      })}
    </Box>
  )
}

function MoreSheet() {
  return (
    <Drawer anchor="bottom" open={APP.sheet} onClose={() => { APP.sheet = false; emit() }}
      slotProps={{ paper: { sx: { borderRadius: '16px 16px 0 0', maxHeight: '85vh', bgcolor: 'var(--surface)', pt: 1, pb: 'calc(16px + env(safe-area-inset-bottom,0px))', px: 2, display: 'grid', gap: 1.25 } } }}>
      <Box sx={{ width: 40, height: 4, borderRadius: 2, bgcolor: 'var(--line)', mx: 'auto', mt: 0.5, mb: 0.75 }} />
      <NavGrid />
      <Box sx={{ borderTop: '1px solid var(--line)', pt: 1.25 }}><UserCard /></Box>
      <p className="small muted" style={{ margin: '6px 4px 0' }}>Use TruSpace like an app: open the menu in your phone’s browser and choose “Add to Home Screen”.</p>
    </Drawer>
  )
}

/** Phone tabs per role, GateBook style: four modules, the raised primary action in the middle, "More" for the rest. */
function phoneTabs(r) {
  if (r.kind === 'owner') return [['o-home', 'Home'], ['invoices', 'Invoices'], ['tickets', 'Repairs'], ['messages', 'Messages']]
  if (r.kind === 'franchisee' && !frFull(r)) return [['sites', 'Locations'], ['messages', 'Messages']]
  return [['overview', 'Home'], ['inspections', 'Inspect'], ['tickets', 'Repairs'], ['messages', 'Messages']]
}
function TabBadge({ count, tone, children }) {
  return <MuiBadge badgeContent={count || 0} max={999} sx={{ '& .MuiBadge-badge': { bgcolor: tone === 'warn' ? GOLD : '#1E7A45', color: tone === 'warn' ? '#10151C' : '#fff', fontFamily: MONO, fontSize: 11 } }}>{children}</MuiBadge>
}
function PhoneChrome() {
  const r = role(); const counts = navCounts(); const action = primaryAction()
  const tabs = phoneTabs(r)
  const cur = UI.route === 'property' ? (r.kind === 'owner' ? 'o-home' : 'properties') : UI.route
  const value = tabs.some(([k]) => k === cur) ? cur : 'more'
  const left = tabs.slice(0, Math.ceil(tabs.length / 2)), right = tabs.slice(Math.ceil(tabs.length / 2))
  const tab = ([k, l]) => { const [IconC] = MOD[k] || [DashboardOutlinedIcon]; const c = counts[k]; const icon = <IconC />; return <BottomNavigationAction key={k} value={k} label={l} icon={c ? <TabBadge count={c} tone={BADGE_TONE[k] || 'ok'}>{icon}</TabBadge> : icon} /> }
  return (
    <>
      <AppBar position="sticky" elevation={0} sx={{ background: RAIL_BG, color: RAIL_INK }}>
        <Toolbar sx={{ gap: 1.5, justifyContent: 'space-between', minHeight: 60, px: 2, pt: 'env(safe-area-inset-top,0px)' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
            <LogoTile size={32} />
            <Box sx={{ minWidth: 0 }}>
              <Box sx={{ fontWeight: 800, letterSpacing: '.02em', fontSize: 18, lineHeight: 1, color: '#fff', fontFamily: 'var(--f-display)' }}>TruSpace</Box>
              <Box sx={{ fontSize: 9, fontWeight: 600, letterSpacing: '.155em', textTransform: 'uppercase', color: 'rgba(255,255,255,.58)', mt: .5, whiteSpace: 'nowrap' }}>TrustLab Facilities &amp; Leases</Box>
            </Box>
          </Box>
          <IconButton onClick={() => go('messages')} aria-label={counts.messages ? `Messages, ${counts.messages} unread` : 'Messages'} sx={{ color: RAIL_INK }}>
            <MuiBadge badgeContent={counts.messages} max={99} sx={{ '& .MuiBadge-badge': { bgcolor: GOLD, color: '#10151C', fontFamily: MONO, fontSize: 10 } }}><NotificationsNoneOutlinedIcon /></MuiBadge>
          </IconButton>
        </Toolbar>
      </AppBar>
      <Box component="nav" aria-label="Main" sx={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 1100, background: 'linear-gradient(180deg, #134A38 0%, #0A2620 100%)', pb: 'env(safe-area-inset-bottom,0px)', borderTop: '1px solid rgba(255,255,255,0.06)',
        '& .MuiBottomNavigationAction-root': { color: RAIL_MUTED, minWidth: 0, px: .5, '&.Mui-selected': { color: '#fff' } }, '& .MuiBottomNavigationAction-label': { fontSize: 11, '&.Mui-selected': { fontSize: 11 } } }}>
        <BottomNavigation showLabels value={value} onChange={(_, v) => { if (v === 'more') { APP.sheet = true; emit() } else if (v === 'action') action?.run(); else go(v) }} sx={{ bgcolor: 'transparent', height: 64 }}>
          {left.map(tab)}
          {action ? <BottomNavigationAction value="action" label={action.label} aria-label={action.label} sx={{ '&.Mui-selected': { color: GOLD } }}
            icon={<Box sx={{ width: 52, height: 52, mt: '-26px', mb: '2px', borderRadius: '50%', bgcolor: '#0F766E', color: '#fff', display: 'grid', placeItems: 'center', border: '3px solid', borderColor: GOLD, boxShadow: '0 6px 16px rgba(0,0,0,0.35)' }}><AddIcon sx={{ fontSize: 28 }} /></Box>} /> : null}
          {right.map(tab)}
          <BottomNavigationAction value="more" label="More" icon={<MenuIcon />} />
        </BottomNavigation>
      </Box>
      <MoreSheet />
    </>
  )
}

export default function AppShell({ children }) {
  useStore()
  const desktop = useMediaQuery('(min-width:861px)') // GateBook's DESKTOP_MIN
  const r = role()
  normalizeRoute()
  const wide = UI.route === 'register' // Register invoice uses the whole width
  return (
    <Box sx={{ display: 'flex', minHeight: '100dvh', alignItems: 'stretch' }}>
      {desktop ? <DesktopRail /> : null}
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        {r.kind !== 'none' ? (desktop ? <TopBar /> : <PhoneChrome />) : null}
        <Box component="main" sx={{ flex: 1, width: '100%', maxWidth: wide ? 'none' : 1600, mx: 'auto', boxSizing: 'border-box', px: { xs: 1.75, md: 2.5 }, pt: { xs: 2, md: 2.5 }, pb: { xs: 'calc(96px + env(safe-area-inset-bottom,0px))', md: 3 } }}>
          <Box sx={{ maxWidth: wide ? 'none' : 1280, mx: 'auto', display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 2.5, '&>*': { minWidth: 0 } }}>{children}</Box>
        </Box>
      </Box>
    </Box>
  )
}
