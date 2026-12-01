/* Search everything you can see, from the server: staff search properties, owners, leases, invoices, repairs and
   sites; an owner searches their invoices, repairs and agreements; a partner their locations. Results are grouped
   with the total per group, and each row opens the thing. Typing waits a moment before asking the server. */
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { colors, ms, s, vs } from '../../theme';
import { Screen, AppText, SearchBar, ListRow, Chip, Avatar, Arch, Icon, SkeletonRows, EmptyState } from '../../components';
import { useAppSelector, useDebounced, useLookup } from '../../store/hooks';
import { useListQuery, inr, perLabel, fmtDate, invState, leaseState, todayISO } from '../../store/api';

const LIMIT = 5;
const INV_TONE = { Paid: 'teal', Approved: 'teal', Verified: 'blue', Submitted: 'blue', Overdue: 'coral', Rejected: 'coral' };
const PSTAT_TONE = { Active: 'teal', 'Under fit-out': 'blue', Pipeline: 'grey', 'Notice served': 'amber', Vacated: 'coral' };
const initials = n => String(n || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();

/* How each kind of result is drawn; built outside the screen so React keeps the rows between renders. */
function rowsFor({ nav, owner, props, ownersLk, today }) {
  return {
    properties: p => <ListRow key={p.id} left={<Arch photo width={48} height={54} bottomRadius={10} />} title={p.name} sub={`${p.code} · ${p.city || p.type || ''}`} right={<Chip label={p.status} tone={PSTAT_TONE[p.status] || 'grey'} size="sm" />} chevron onPress={() => nav.navigate('PropertyDetail', { id: p.id })} />,
    owners: o => <ListRow key={o.id} left={<Avatar initials={initials(o.name)} size={40} />} title={o.name} sub={[o.pan, o.phone].filter(Boolean).join(' · ') || o.kind} chevron onPress={() => nav.navigate('Thread', { ownerId: o.id })} />,
    invoices: x => { const st = invState(x, today); return <ListRow key={x.id} title={`${perLabel(x.period)} ${x.voucher ? 'rent payment' : x.type.toLowerCase()}`} sub={`${owner ? props.name(x.propertyId) : ownersLk.name(x.ownerId) || props.name(x.propertyId)} · ${x.number}`} right={<><AppText variant="monoMd">{inr(x.net)}</AppText><Chip label={st} tone={INV_TONE[st] || 'grey'} size="sm" /></>} chevron onPress={() => nav.navigate(owner ? 'OwnerInvoice' : 'ToApprove', { id: x.id })} />; },
    tickets: t => <ListRow key={t.id} left={<View style={styles.icon}><Icon name="wrench" size={20} color={colors.teal} /></View>} title={t.title} sub={`${t.no} · ${t.status}${t.assignee ? ` · ${t.assignee}` : ''}`} right={<Chip label={t.priority} tone={t.priority === 'P1' ? 'coral' : t.priority === 'P2' ? 'amber' : 'grey'} size="sm" />} chevron onPress={() => nav.navigate('TicketDetail', { id: t.id })} />,
    leases: L => { const st = leaseState(L); return <ListRow key={L.id} left={<View style={styles.icon}><Icon name="file-text" size={20} color={colors.teal} /></View>} title={props.name(L.propertyId) || L.ref} sub={`${L.ref} · ${fmtDate(L.start)} – ${fmtDate(L.end)}`} right={<Chip label={st} tone={st === 'Active' ? 'teal' : /due|notice/i.test(st) ? 'amber' : 'grey'} size="sm" />} chevron onPress={() => (owner ? nav.navigate('Agreements') : nav.navigate('PropertyDetail', { id: L.propertyId, tab: 'Lease' }))} />; },
    sites: x => <ListRow key={x.id} left={<Arch photo width={48} height={54} bottomRadius={10} />} title={x.name} sub={[x.locality, x.city].filter(Boolean).join(', ')} right={<Chip label={x.stage} tone="blue" size="sm" />} chevron onPress={() => nav.navigate('SiteEvaluation', { id: x.id })} />,
  };
}

export default function SearchScreen() {
  const nav = useNavigation();
  const { role } = useAppSelector(st => st.auth);
  const [q, setQ] = useState('');
  const term = useDebounced(q.trim(), 300);
  const live = term.length >= 2;
  const staff = role === 'admin' || role === 'staff';
  const owner = role === 'owner';
  const partner = role === 'franchise';
  const params = { search: term, limit: LIMIT };
  const ask = (resource, on) => useListQuery({ resource, params }, { skip: !live || !on }); // eslint-disable-line react-hooks/rules-of-hooks
  const properties = ask('properties', staff);
  const owners = ask('owners', staff);
  const leases = ask('leases', staff || owner);
  const invoices = ask('invoices', staff || owner);
  const tickets = ask('tickets', staff || owner);
  const sites = ask('sites', staff || partner);
  const props = useLookup('properties');
  const ownersLk = useLookup('owners');
  const today = todayISO();
  const draw = rowsFor({ nav, owner, props, ownersLk, today });
  const groups = [
    { key: 'properties', title: 'Properties', q: properties },
    { key: 'owners', title: 'Owners', q: owners },
    { key: 'invoices', title: owner ? 'Your invoices' : 'Invoices', q: invoices },
    { key: 'tickets', title: 'Repairs', q: tickets },
    { key: 'leases', title: owner ? 'Agreements' : 'Leases', q: leases },
    { key: 'sites', title: partner ? 'Your locations' : 'Site scouting', q: sites },
  ].filter(g => !g.q.isUninitialized || g.q.isFetching);
  const busy = live && groups.some(g => g.q.isFetching && !g.q.data);
  const shown = groups.filter(g => (g.q.data?.data || []).length);
  const none = live && !busy && !shown.length && groups.every(g => g.q.data);
  const scope = staff ? 'properties, owners, invoices, repairs, leases, sites' : owner ? 'invoices, repairs, agreements' : 'locations';
  return (
    <Screen>
      <SearchBar value={q} onChangeText={setQ} placeholder={`Search ${scope}`} autoFocus onClose={() => nav.goBack()} style={styles.bar} />
      {!live ? (
        <View style={styles.hintBox}>
          <AppText variant="body" color="muted" center>Type at least two letters.</AppText>
          <AppText variant="small" color="muted" center style={styles.hint}>{staff ? 'An invoice number, a property or city, an owner name or PAN, a ticket number, a UTR.' : owner ? 'An invoice number, a month like 2026-10, a UTR, or a repair.' : 'A location name, locality or city.'}</AppText>
        </View>
      ) : busy && !shown.length ? <SkeletonRows rows={5} style={styles.skel} />
        : none ? <EmptyState title={`Nothing matches “${term}”`} body="Check the spelling or try part of the word." />
          : shown.map(g => {
            const rows = g.q.data.data; const total = g.q.data.pagination?.total || rows.length;
            return (
              <View key={g.key} style={styles.group}>
                <AppText variant="title" color="muted" style={styles.groupTitle}>{g.title}{total > rows.length ? ` · showing ${rows.length} of ${total}` : ''}</AppText>
                {rows.map(draw[g.key])}
              </View>
            );
          })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  bar: { marginTop: vs(8) },
  hintBox: { marginTop: vs(60), paddingHorizontal: s(16) },
  hint: { marginTop: vs(8) },
  skel: { marginTop: vs(16) },
  group: { marginTop: vs(18) },
  groupTitle: { marginBottom: vs(2), fontSize: ms(14) },
  icon: { width: ms(40), height: ms(40), borderRadius: ms(13), backgroundColor: colors.tealTint, alignItems: 'center', justifyContent: 'center' },
});
