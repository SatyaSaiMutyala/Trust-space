/* Owner home (design p.15): the next payout and where it is (Sent → Checked → Approving → Paid) from the owner's open
   invoices, "Your to-do" (things waiting for the owner), this year's totals from the ledger, Form 16A link. */
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useAppSelector } from '../../store/hooks';
import { colors, ms, s, vs } from '../../theme';
import { Screen, AppText, HeroCard, Tile, SectionHeader, ListRow, Icon, IconButton, ErrorState, SkeletonScreen } from '../../components';
import { useListQuery, useLedgerQuery, useNotificationsQuery, errorMessage, inr, perLabel, fmtDate, todayISO, useDepositRequestsQuery } from '../../store/api';
import { useLookup } from '../../store/hooks';

const fyOf = d => { const y = +d.slice(0, 4), m = +d.slice(5, 7); const a = m >= 4 ? y : y - 1; return `${String(a).slice(2)}-${String(a + 1).slice(2)}`; };
const STEP = { Submitted: 0, Verified: 1, Approved: 2, Paid: 3 };
const STAGE = { Submitted: 'Sent', Verified: 'Checked', Approved: 'Approving payment', Paid: 'Paid' };
const firstName = n => String(n || '').split(/\s+/)[0];

export default function OwnerHomeScreen() {
  const nav = useNavigation();
  const user = useAppSelector(st => st.auth.user);
  const today = todayISO();
  const open = useListQuery({ resource: 'invoices', params: { open: true, sort: 'date', order: 'desc', limit: 20 } });
  const ledger = useLedgerQuery({ tab: 'Rent', fy: fyOf(today) });
  const inspections = useListQuery({ resource: 'inspections', params: { status: 'Awaiting owner sign-off', limit: 5 } });
  const depReqs = useDepositRequestsQuery();
  const rejected = useListQuery({ resource: 'invoices', params: { status: 'Rejected', sort: 'date', order: 'desc', limit: 5 } });
  const returned = useListQuery({ resource: 'invoices', params: { status: 'Returned', sort: 'date', order: 'desc', limit: 5 } }); // bills sent back to correct
  const notes = useNotificationsQuery();
  const unread = notes.data?.data?.unread || 0;
  const props = useLookup('properties');
  const pending = (open.data?.data || []).filter(i => !['Rejected', 'Returned'].includes(i.status));
  const next = pending.sort((a, b) => STEP[b.status] - STEP[a.status] || (a.date < b.date ? 1 : -1))[0];
  const stepIx = next ? STEP[next.status] : 0;
  const logAt = (inv, re) => { const l = (inv?.log || []).filter(x => re.test(x.text)).pop(); return l ? fmtDate(l.at.slice(0, 10)).slice(0, 6) : null; };
  const steps = next ? [
    { label: 'Sent', value: fmtDate(next.date).slice(0, 6) }, { label: 'Checked', value: logAt(next, /verified/i) || (stepIx >= 1 ? 'done' : 'soon') },
    { label: 'Approved', value: stepIx >= 2 ? (logAt(next, /approved/i) || 'done') : stepIx === 1 ? 'now' : 'soon', current: stepIx === 1 }, { label: 'Paid', value: stepIx >= 3 ? fmtDate(next.paidDate || '').slice(0, 6) : 'soon', current: stepIx === 2 },
  ] : [];
  const todo = [
    ...(inspections.data?.data || []).map(i => ({ icon: 'pencil', title: `Sign the ${i.kind === 'Move-in' ? 'take-over' : 'handover'} check`, sub: props.name(i.propertyId), to: 'SignOff', params: { id: i.id } })),
    ...(depReqs.data?.data || []).filter(r => r.status === 'Proposed').map(r => ({ icon: 'credit-card', title: `Use your deposit for ${r.periodLabel} rent?`, sub: `${r.propertyName} · ${inr(r.amount)}`, to: 'DepositRequest', params: { id: r.id } })),
    ...(returned.data?.data || []).map(i => ({ icon: 'file-text', title: `${i.type === 'Other' ? 'Repair' : i.type} bill sent back`, sub: `${perLabel(i.period)} · ${i.reason || 'see note'}`, to: 'NewBill', params: { id: i.id } })),
    ...(rejected.data?.data || []).map(i => ({ icon: 'file-text', title: `${i.voucher ? 'Rent payment' : 'Invoice'} sent back`, sub: `${perLabel(i.period)} · ${i.reason || 'see note'}`, to: 'OwnerInvoice', params: { id: i.id } })),
  ];
  const T = ledger.data?.data?.totals;
  return (
    <Screen tabs>
      <View style={styles.top}>
        <View>
          <AppText variant="body" color="muted" style={styles.greet}>Namaskaram,</AppText>
          <AppText variant="display">{firstName(user?.name)} garu</AppText>
        </View>
        <View style={styles.icons}>
          <IconButton name="search" onPress={() => nav.navigate('Search')} iconSize={24} accessibilityLabel="Search" />
          <View>
            <IconButton name="bell" onPress={() => nav.navigate('Notifications')} iconSize={24} accessibilityLabel={unread ? `Notifications, ${unread} unread` : 'Notifications'} />
            {unread ? <View style={styles.bellDot} /> : null}
          </View>
        </View>
      </View>
      {open.isLoading ? <SkeletonScreen kind="hero" style={styles.hero} /> : open.error ? <ErrorState title="Couldn't load your payments" body={errorMessage(open.error)} action="Try again" onAction={open.refetch} /> : (
        <HeroCard style={styles.hero}>
          <View style={styles.heroTop}>
            <AppText variant="smallSemi" color={colors.onTealMuted} style={styles.eyebrow}>{next ? (next.status === 'Paid' ? 'Last payout' : 'Next payout') : 'Payouts'}</AppText>
            {next ? <View style={[styles.pill, stepIx < 3 && styles.pillLive]}><AppText variant="captionSemi" color={stepIx < 3 ? colors.amberInk : colors.white}>{STAGE[next.status] || next.status}</AppText></View> : null}
          </View>
          <AppText variant="monoXl" color="white" style={styles.amount} numberOfLines={1} adjustsFontSizeToFit>{next ? inr(next.net) : 'Nothing pending'}</AppText>
          <AppText variant="body" color={colors.onTealMuted} style={styles.heroSub}>{next ? (next.status === 'Paid' ? `paid on ${fmtDate(next.paidDate || '')}` : `coming to you${next.dueDate ? ` by ${fmtDate(next.dueDate).slice(0, 6)}` : ''}`) : 'All your invoices are paid.'}</AppText>
          {next ? (
            <>
              <View style={styles.segRow}>{steps.map((st, i) => <View key={st.label} style={[styles.seg, i <= stepIx && styles.segDone, i === stepIx && stepIx < 3 && styles.segNow]} />)}</View>
              <View style={styles.stepsRow}>
                {steps.map((st, i) => (
                  <View key={st.label} style={styles.step}>
                    <AppText variant="captionSemi" color={i === stepIx && stepIx < 3 ? colors.amber : i <= stepIx ? colors.white : colors.onTealMuted} style={styles.stepLabel}>{st.label}</AppText>
                    <AppText variant="caption" color={i <= stepIx ? colors.onTealMuted : 'rgba(255,255,255,0.45)'} style={styles.stepVal}>{st.value}</AppText>
                  </View>
                ))}
              </View>
              <Pressable onPress={() => nav.navigate('OwnerInvoice', { id: next.id })} accessibilityRole="button" accessibilityLabel="Open this invoice" style={({ pressed }) => [styles.heroFoot, pressed && styles.pressed]}>
                <AppText variant="small" color={colors.onTealMuted} numberOfLines={1} style={styles.flex}>{perLabel(next.period)} {next.voucher ? 'rent payment' : next.type.toLowerCase()} · {props.name(next.propertyId)} · after TDS</AppText>
                <AppText variant="smallSemi" color="white">View</AppText>
                <Icon name="chevron-right" size={16} color={colors.white} />
              </Pressable>
            </>
          ) : (
            <Pressable onPress={() => nav.navigate('Tabs', { screen: 'Invoices' })} accessibilityRole="button" style={({ pressed }) => [styles.heroFoot, pressed && styles.pressed]}>
              <AppText variant="small" color={colors.onTealMuted} style={styles.flex}>See all your invoices</AppText>
              <Icon name="chevron-right" size={16} color={colors.white} />
            </Pressable>
          )}
        </HeroCard>
      )}
      {todo.length ? (
        <>
          <SectionHeader title="Your to-do" />
          <View style={styles.tiles}>{todo.slice(0, 2).map(t => <Tile key={t.title} tone="amber" icon={t.icon} title={t.title} sub={t.sub} subTone="amber" subWeight="regular" onPress={() => nav.navigate(t.to, t.params)} />)}</View>
        </>
      ) : null}
      <SectionHeader title="This year" />
      <Pressable style={styles.year} onPress={() => nav.navigate('OwnerLedger')} accessibilityRole="button" accessibilityLabel="Open ledger">
        {[['Received', T ? inr(T.cr - T.tds) : '—'], ['TDS credited', T ? inr(T.tds) : '—']].map(([l, v], i) => (
          <View key={l} style={[styles.yearCol, i === 0 && styles.yearDivider]}>
            <AppText variant="body" color="muted">{l}</AppText>
            <AppText variant="monoLg" style={styles.yearVal}>{v}</AppText>
          </View>
        ))}
      </Pressable>
      <ListRow left={<View style={styles.dl}><Icon name="download" size={22} color={colors.teal} /></View>} title="Form 16A and agreements" sub="TDS certificates, lease documents" chevron onPress={() => nav.navigate('Agreements')} divider={false} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginTop: vs(10) },
  greet: { fontSize: ms(15) },
  icons: { flexDirection: 'row', alignItems: 'center' },
  bellDot: { position: 'absolute', top: ms(9), right: ms(9), width: ms(8), height: ms(8), borderRadius: ms(4), backgroundColor: colors.amber },
  hero: { marginTop: vs(20) },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  eyebrow: { textTransform: 'uppercase', letterSpacing: 1.2, fontSize: ms(11.5) },
  pill: { paddingHorizontal: s(10), height: vs(24), borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  pillLive: { backgroundColor: colors.amberTint },
  amount: { marginTop: vs(14), fontSize: ms(34) },
  heroSub: { marginTop: vs(4), fontSize: ms(15) },
  segRow: { flexDirection: 'row', gap: s(6), marginTop: vs(18) },
  seg: { flex: 1, height: vs(6), borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.22)' },
  segDone: { backgroundColor: colors.white },
  segNow: { backgroundColor: colors.amber },
  stepsRow: { flexDirection: 'row', gap: s(6), marginTop: vs(8) },
  step: { flex: 1 },
  stepLabel: { fontSize: ms(12) },
  stepVal: { marginTop: vs(1), fontSize: ms(11) },
  heroFoot: { flexDirection: 'row', alignItems: 'center', gap: s(6), marginTop: vs(16), paddingTop: vs(12), borderTopWidth: 1, borderTopColor: colors.onTealLine },
  pressed: { opacity: 0.8 },
  flex: { flex: 1 },
  tiles: { flexDirection: 'row', gap: s(12) },
  year: { flexDirection: 'row', borderWidth: 1.5, borderColor: colors.line, borderRadius: ms(20), overflow: 'hidden' },
  yearCol: { flex: 1, padding: s(16), paddingVertical: vs(18) },
  yearDivider: { borderRightWidth: 1.5, borderRightColor: colors.line },
  yearVal: { marginTop: vs(4) },
  dl: { width: ms(44), height: ms(44), borderRadius: ms(14), backgroundColor: colors.tealTint, alignItems: 'center', justifyContent: 'center' },
});
