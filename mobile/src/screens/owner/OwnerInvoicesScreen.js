/* Owner invoices tab from GET /invoices (scoped to the owner): the shared search bar (number, month, type, UTR) with a
   filter sheet (type, sort), quick status chips, rows with amount and state that open the invoice, and New invoice
   beside the title. A co-share (not on the agreement) sees their monthly rent payments instead and raises nothing. */
import React, { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { s, vs } from '../../theme';
import { Screen, AppText, ListRow, Chip, FilterChip, Button, SearchBar, FilterSheet, ErrorState, EmptyState, SkeletonScreen } from '../../components';
import { useList, useLookup, useAppSelector } from '../../store/hooks';
import { useOneQuery, errorMessage, inr, perLabel, invState, todayISO } from '../../store/api';

const TONE = { Paid: 'teal', Approved: 'teal', Verified: 'blue', Submitted: 'blue', Overdue: 'coral', Rejected: 'coral', Returned: 'coral' };
const LABEL = { Submitted: 'Sent', Verified: 'Checked', Approved: 'Approved', Paid: 'Paid', Overdue: 'Overdue', Rejected: 'Rejected', Returned: 'Sent back' };
// quick status chips → server filters
const STATES = [['all', 'All', {}], ['open', 'Waiting', { open: true }], ['overdue', 'Overdue', { overdue: true }], ['paid', 'Paid', { status: 'Paid' }], ['rejected', 'Sent back', { status: 'Rejected' }]];
const SORTS = { newest: { sort: 'date', order: 'desc' }, oldest: { sort: 'date', order: 'asc' }, amount: { sort: 'net', order: 'desc' } };
const GROUPS = [
  { key: 'type', label: 'Type', options: [{ label: 'All types', value: '' }, { label: 'Rent', value: 'Rent' }, { label: 'Electricity', value: 'Electricity' }, { label: 'Maintenance', value: 'Maintenance' }, { label: 'Water', value: 'Water' }, { label: 'Other', value: 'Other' }] },
  { key: 'sort', label: 'Order', options: [{ label: 'Newest first', value: 'newest' }, { label: 'Oldest first', value: 'oldest' }, { label: 'Highest amount', value: 'amount' }] },
];
const DEFAULTS = { type: '', sort: 'newest' };

export default function OwnerInvoicesScreen() {
  const nav = useNavigation();
  const [state, setState] = useState('all');
  const [fl, setFl] = useState(DEFAULTS);
  const [sheet, setSheet] = useState(false);
  const filters = { ...STATES.find(x => x[0] === state)[2], ...(fl.type ? { type: fl.type } : {}) };
  const { items, total, isLoading, error, refetch, hasMore, loadMore, isFetching, search, setSearch } = useList('invoices', filters, SORTS[fl.sort] || SORTS.newest);
  const props = useLookup('properties');
  const today = todayISO();
  const { user } = useAppSelector(st => st.auth);
  const me = useOneQuery({ resource: 'owners', id: user?.ownerId }, { skip: !user?.ownerId });
  const cs = me.data?.data?.party === 'Co-share';
  const word = cs ? 'payments' : 'invoices';
  const filterCount = (fl.type ? 1 : 0) + (fl.sort !== 'newest' ? 1 : 0);
  const narrowed = state !== 'all' || filterCount > 0 || !!search;
  const clearAll = () => { setState('all'); setFl(DEFAULTS); setSearch(''); };
  return (
    <Screen tabs padded={false}>
      <View style={styles.pad}>
        <View style={styles.head}>
          <AppText variant="display" style={styles.title}>{cs ? 'Rent payments' : 'Invoices'}</AppText>
          {cs ? null : <View style={styles.acts}><Button title="Bill" variant="tonal" size="sm" icon="plus" onPress={() => nav.navigate('NewBill')} /><Button title="Invoice" variant="tonal" size="sm" icon="plus" onPress={() => nav.navigate('NewInvoice')} /></View>}
        </View>
        {cs ? <AppText variant="small" color="muted" style={styles.csNote}>Your share of the rent is generated as a payment each month, with TDS on your PAN, and paid to your bank.</AppText> : null}
        <SearchBar value={search} onChangeText={setSearch} placeholder="Search number, month, type or UTR" onFilter={cs ? undefined : () => setSheet(true)} filterCount={filterCount} style={styles.search} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={styles.chipsWrap}>
        {STATES.map(([k, label]) => <FilterChip key={k} label={label} selected={state === k} onPress={() => setState(k)} />)}
      </ScrollView>
      <View style={styles.pad}>
        {!isLoading && !error && total ? (
          <View style={styles.countRow}>
            <AppText variant="small" color="muted">{total} {total === 1 ? word.slice(0, -1) : word}{narrowed ? ' match' : ''}{fl.sort !== 'newest' ? ` · ${GROUPS[1].options.find(o => o.value === fl.sort).label.toLowerCase()}` : ''}</AppText>
            {narrowed ? <AppText variant="smallSemi" color="teal" onPress={clearAll}>Clear</AppText> : null}
          </View>
        ) : null}
        {isLoading ? <SkeletonScreen kind="invoices" />
          : error ? <ErrorState title={`Couldn't load your ${word}`} body={errorMessage(error)} action="Try again" onAction={refetch} />
            : !items.length ? (
              <EmptyState title={narrowed ? `No ${word} match` : cs ? 'No payments yet' : 'No invoices yet'}
                body={narrowed ? 'Try another word or clear the filters.' : cs ? 'Your rent payments appear here on the 1st of each month, or on the last day of the month if your rent is paid in arrears.' : 'Rent invoices appear here on the 1st of each month, or on the last day of the month if your rent is paid in arrears.'}
                action={narrowed ? 'Clear filters' : undefined} onAction={narrowed ? clearAll : undefined} />
            ) : items.map((x, i) => {
              const st = invState(x, today);
              return (
                <ListRow key={x.id} title={`${perLabel(x.period)} ${x.voucher ? 'rent payment' : x.type.toLowerCase()}`}
                  sub={`${props.name(x.propertyId)} · ${x.number}${st === 'Paid' && x.paidDate ? ` · paid ${x.paidDate.slice(8, 10)}/${x.paidDate.slice(5, 7)}` : st === 'Overdue' && x.dueDate ? ` · due ${x.dueDate.slice(8, 10)}/${x.dueDate.slice(5, 7)}` : ''}`}
                  right={<><AppText variant="monoMd">{inr(x.net)}</AppText><Chip label={LABEL[st] || st} tone={TONE[st] || 'grey'} size="sm" /></>}
                  chevron onPress={() => nav.navigate('OwnerInvoice', { id: x.id })} divider={i < items.length - 1} />
              );
            })}
        {hasMore ? <Button title={isFetching ? 'Loading…' : `Load more (${items.length} of ${total})`} variant="tonal" size="md" onPress={loadMore} disabled={isFetching} style={styles.more} /> : null}
      </View>
      <FilterSheet open={sheet} onClose={() => setSheet(false)} title="Filter invoices" groups={GROUPS} values={fl} onApply={v => setFl({ ...DEFAULTS, ...v })} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  acts: { flexDirection: 'row', gap: s(8) },
  pad: { paddingHorizontal: s(20) },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: vs(14) },
  title: { flex: 1 },
  csNote: { marginTop: vs(8) },
  search: { marginTop: vs(14) },
  chipsWrap: { flexGrow: 0, marginTop: vs(12) },
  chips: { paddingHorizontal: s(20), gap: s(8) },
  countRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: vs(12), marginBottom: vs(2) },
  more: { marginTop: vs(16), alignSelf: 'center' },
});
