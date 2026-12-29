/* Ledger as a passbook (GET /ledgers data). Type chips, two figures — Received and Pending — then the bills month by
   month: one line per bill with the property, the amount and whether it is paid ("Paid 5 Dec") or pending.
   Payments and TDS are folded into their bill, so nothing has to be added up by eye. Used by the owner's Ledger and
   the staff Owner ledgers screens. */
import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { colors, s, vs, ms } from '../theme';
import AppText from './AppText';
import Icon from './Icon';
import FilterChip from './FilterChip';
import Card from './Card';
import { useLookup } from '../store/hooks';

export const LEDGER_TABS = [['Rent', 'Rent'], ['Maintenance', 'Maintenance'], ['Electricity', 'Electricity'], ['Water', 'Water'], ['Other', 'Deposits & other']];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const inr = n => '₹' + Math.round(Math.abs(+n || 0)).toLocaleString('en-IN');
const monthName = p => `${MONTHS[+p.slice(5, 7) - 1]} ${p.slice(0, 4)}`;
const day = d => (d ? `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1].slice(0, 3)}` : '');
const isTds = r => /^TDS/.test(r.part || '');

/** Which bill a ledger line belongs to. Newer servers send it (g); older ones only the invoice id or opening item. */
const billKey = (r, i) => r.g || (r.inv ? `iv${r.inv}` : r.ob ? `ob${r.ob.lease}${r.ob.item}` : `x${r.p || r.d.slice(0, 7)}${i}`);

/** One item per bill (its invoice, payment and TDS together), grouped by month, newest first.
    nameOf(code) gives a property's name from its code, for servers that do not send it. */
function billsByMonth(rows, nameOf) {
  const bills = new Map();
  rows.forEach((r, i) => {
    const k = billKey(r, i);
    if (!bills.has(k)) bills.set(k, { k, p: r.p || r.d.slice(0, 7), pn: '', wn: r.wn, no: '', kind: r.kind || (r.ob ? 'opening' : 'invoice'), billed: 0, paid: 0, tds: 0, paidOn: '' });
    const b = bills.get(k);
    if (!b.pn) b.pn = r.pn || (r.dr ? nameOf((r.sub || '').split(' · ').find(x => nameOf(x)) || '') : '');
    if (!b.no) b.no = r.no || ((r.part || '').match(/invoice (\S+)/) || [])[1] || '';
    if (r.p && b.p !== r.p) b.p = r.p;
    b.billed += r.dr || 0;
    if (r.cr) {
      if (isTds(r)) b.tds += r.cr;
      else { b.paid += r.cr; if (r.d > b.paidOn) b.paidOn = r.d; if (/deposit/i.test(r.part || '')) b.kind = 'deposit'; }
    }
  });
  const months = new Map();
  [...bills.values()].forEach(b => {
    b.left = Math.max(0, b.billed - b.paid - b.tds);
    if (!months.has(b.p)) months.set(b.p, { p: b.p, bills: [], left: 0 });
    const m = months.get(b.p); m.bills.push(b); m.left += b.left;
  });
  return [...months.values()].sort((a, b) => b.p.localeCompare(a.p));
}

function Bill({ b, last }) {
  const done = b.left <= 0;
  const status = done
    ? (b.kind === 'deposit' ? 'From deposit' : b.paidOn ? `Paid ${day(b.paidOn)}` : 'Paid')
    : b.paid || b.tds ? `${inr(b.left)} pending` : 'Pending';
  const detail = [b.wn, b.kind === 'opening' ? 'Opening balance' : b.no, b.tds ? `TDS ${inr(b.tds)}` : ''].filter(Boolean).join(' · ');
  return (
    <View style={[styles.bill, !last && styles.line]}>
      <View style={[styles.dot, { backgroundColor: done ? colors.tealTint : colors.amberTint }]}>
        <Icon name={done ? 'check' : 'calendar'} size={15} color={done ? colors.teal : colors.amberInk} strokeWidth={2.2} />
      </View>
      <View style={styles.flex}>
        <AppText variant="smallSemi" numberOfLines={1}>{b.pn || 'Property'}</AppText>
        {detail ? <AppText variant="caption" color="muted" numberOfLines={1}>{detail}</AppText> : null}
      </View>
      <View style={styles.right}>
        <AppText variant="mono">{inr(b.billed || b.paid + b.tds)}</AppText>
        <AppText variant="captionSemi" color={done ? 'teal' : 'amberInk'}>{status}</AppText>
      </View>
    </View>
  );
}

/**
 * data: the /ledgers payload · tab / onTab: the type shown · pendingLabel: what "Pending" means to this reader
 * loading / loadingView: what to show under the chips while it loads · note: a line under the ledger.
 */
export default function LedgerView({ data: d, tab, onTab, pendingLabel = 'Pending', loading, loadingView, note }) {
  const props = useLookup('properties');
  const byCode = Object.fromEntries(props.list.map(x => [x.code, x.name]));
  const months = d ? billsByMonth(d.rows, code => byCode[code] || '') : [];
  const T = d?.totals;
  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs} style={styles.tabsWrap}>
        {LEDGER_TABS.map(([k, l]) => <FilterChip key={k} label={l} selected={tab === k} onPress={() => onTab(k)} />)}
      </ScrollView>
      {loading || !d ? loadingView : (
        <>
          <Card style={styles.sum}>
            <View style={styles.sumRow}>
              <View style={styles.flex}>
                <AppText variant="caption" color="muted">Received</AppText>
                <AppText variant="monoLg" color="tealInk">{inr(T.cr - T.tds)}</AppText>
              </View>
              <View style={styles.sumDiv} />
              <View style={styles.flex}>
                <AppText variant="caption" color="muted">{pendingLabel}</AppText>
                <AppText variant="monoLg" color={T.closing > 0 ? 'amberInk' : 'ink'}>{inr(Math.max(0, T.closing))}</AppText>
              </View>
            </View>
            {T.tds || (d.from && d.opening) ? (
              <AppText variant="caption" color="muted" style={styles.sumNote}>
                {[T.tds ? `TDS ${inr(T.tds)} credited to PAN` : '', d.from && d.opening ? `${inr(d.opening)} pending from last year included` : ''].filter(Boolean).join(' · ')}
              </AppText>
            ) : null}
          </Card>

          {months.map(m => (
            <View key={m.p}>
              <View style={styles.mHead}>
                <AppText variant="eyebrow" color="muted">{monthName(m.p).toUpperCase()}</AppText>
                {m.left > 0 ? <AppText variant="captionSemi" color="amberInk">{inr(m.left)} pending</AppText> : <AppText variant="captionSemi" color="teal">All paid</AppText>}
              </View>
              <Card padding={false} style={styles.card}>
                {m.bills.map((b, i) => <Bill key={b.k} b={b} last={i === m.bills.length - 1} />)}
              </Card>
            </View>
          ))}
          {!months.length ? <Card tone="grey" style={styles.empty}><AppText variant="body" color="muted">No {tab === 'Other' ? 'other' : tab.toLowerCase()} bills in this year.</AppText></Card> : null}

          {d.deposits?.length ? (
            <View>
              <View style={styles.mHead}><AppText variant="eyebrow" color="muted">SECURITY DEPOSIT & ADVANCE</AppText></View>
              <Card padding={false} style={styles.card}>
                {d.deposits.map((r, i) => (
                  <View key={i} style={[styles.bill, i < d.deposits.length - 1 && styles.line]}>
                    <View style={styles.flex}>
                      <AppText variant="smallSemi" numberOfLines={2}>{r.t}</AppText>
                      <AppText variant="caption" color="muted" numberOfLines={1}>{day(r.d)}{r.n ? ` · ${r.n}` : ''}</AppText>
                    </View>
                    <View style={styles.right}>
                      <AppText variant="mono">{r.a < 0 ? '– ' : ''}{inr(r.a)}</AppText>
                      <AppText variant="captionSemi" color="muted">{r.s}</AppText>
                    </View>
                  </View>
                ))}
              </Card>
            </View>
          ) : null}
          {note ? <AppText variant="small" color="muted" style={styles.note}>{note}</AppText> : null}
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  tabsWrap: { flexGrow: 0, marginTop: vs(14), marginHorizontal: s(-20) },
  tabs: { gap: s(8), paddingHorizontal: s(20) },
  sum: { marginTop: vs(16) },
  sumRow: { flexDirection: 'row', alignItems: 'center' },
  sumDiv: { width: 1, alignSelf: 'stretch', backgroundColor: colors.lineSoft, marginHorizontal: s(16) },
  sumNote: { marginTop: vs(10) },
  mHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: vs(22), marginBottom: vs(8), paddingHorizontal: s(4) },
  card: { paddingHorizontal: s(14) },
  bill: { flexDirection: 'row', alignItems: 'center', gap: s(12), paddingVertical: vs(13) },
  line: { borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  dot: { width: s(32), height: s(32), borderRadius: s(16), alignItems: 'center', justifyContent: 'center' },
  right: { alignItems: 'flex-end', gap: vs(2) },
  empty: { marginTop: vs(16) },
  note: { marginTop: vs(16), fontSize: ms(12.5) },
});
