/* One invoice, as the owner sees it (GET /invoices/:id): where it is (Sent → Checked → Approved → Paid), the money
   (amount, GST, TDS, net to the owner), the facts, the payment once made, attached files, and the activity log.
   A rejected invoice shows the reason and "Raise corrected invoice"; one still at Sent can be withdrawn. */
import React, { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { colors, ms, s, vs } from '../../theme';
import { Screen, AppText, Header, Chip, Stepper, Card, KeyValueRow, SectionHeader, ListRow, Icon, IconButton, Button, Footer, ConfirmDialog, ErrorState, SkeletonScreen, PhotoArch } from '../../components';
import { useAppSelector, useLookup } from '../../store/hooks';
import { useOneQuery, useDeleteRecordMutation, errorMessage, inr, perLabel, perRange, fmtDate, invState, todayISO, fileUrl } from '../../store/api';

const TONE = { Paid: 'teal', Approved: 'teal', Verified: 'blue', Submitted: 'blue', Overdue: 'coral', Rejected: 'coral', Returned: 'coral' };
const LABEL = { Submitted: 'Sent', Verified: 'Checked', Approved: 'Approved', Paid: 'Paid', Overdue: 'Overdue', Rejected: 'Rejected', Returned: 'Sent back' };
const ORDER = { Submitted: 1, Verified: 2, Approved: 3, Paid: 4 };
const SOURCE = { Generated: 'Made in the app', Uploaded: 'Uploaded copy' };
const when = iso => (iso ? `${fmtDate(iso.slice(0, 10))}, ${new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}` : '');
const isImg = f => /^image\//.test(f?.type || '');

export default function OwnerInvoiceScreen() {
  const nav = useNavigation();
  const { id } = useRoute().params || {};
  const { user, mediaToken } = useAppSelector(st => st.auth);
  const q = useOneQuery({ resource: 'invoices', id }, { skip: !id });
  const props = useLookup('properties'); const leases = useLookup('leases');
  const [withdraw, { isLoading: removing }] = useDeleteRecordMutation();
  const [askWithdraw, setAskWithdraw] = useState(false);
  const [err, setErr] = useState('');
  const inv = q.data?.data;
  const today = todayISO();
  const st = inv ? invState(inv, today) : '';
  const word = inv?.voucher ? 'rent payment' : 'invoice';
  const at = inv ? ORDER[inv.status] || 0 : 0;
  const stamp = re => { const l = (inv?.log || []).filter(x => re.test(x.text)).pop(); return l ? fmtDate(l.at.slice(0, 10)) : ''; };
  const steps = inv && inv.status !== 'Rejected' ? [
    { label: 'Sent', sub: fmtDate(inv.date) }, { label: 'Checked', sub: stamp(/verified/i) }, { label: 'Approved', sub: stamp(/approved/i) }, { label: 'Paid', sub: inv.paidDate ? fmtDate(inv.paidDate) : '' },
  ].map((x, k) => ({ ...x, state: k + 1 < at || inv.status === 'Paid' ? 'done' : k + 1 === at ? 'current' : 'todo' })) : [];
  const files = inv?.files || [];
  const open = f => Linking.openURL(fileUrl(f.id || f, mediaToken));
  const doWithdraw = async () => {
    setErr('');
    try { await withdraw({ resource: 'invoices', id: inv.id }).unwrap(); setAskWithdraw(false); nav.goBack(); } catch (e) { setAskWithdraw(false); setErr(errorMessage(e)); }
  };
  const footer = !inv ? null
    : inv.status === 'Returned' ? <Button title="Correct and send again" variant="primary" full icon="file-text" onPress={() => nav.navigate('NewBill', { id: inv.id })} />
    : inv.status === 'Rejected' && !inv.voucher ? <Button title="Raise corrected invoice" variant="primary" full icon="file-text" onPress={() => nav.navigate('NewInvoice', { propertyId: inv.propertyId, type: inv.type, period: inv.period })} />
      : ['Submitted', 'Returned'].includes(inv.status) && !inv.voucher && !inv.lt?.ref && !inv.aims?.srn ? <Button title="Withdraw invoice" variant="secondary" full color={colors.coral} onPress={() => setAskWithdraw(true)} />
        : null;
  return (
    <Screen footer={footer || err ? <Footer hint={err || (inv?.status === 'Submitted' ? 'Not checked yet. You can still withdraw it and send a corrected one.' : undefined)} hintColor={err ? 'coralInk' : 'muted'}>{footer}</Footer> : null}>
      <Header heading={inv ? `${perLabel(inv.period)} ${word}` : 'Invoice'} sub={inv ? `${inv.number} · ${props.name(inv.propertyId)}` : ''} right={inv ? <Chip label={LABEL[st] || st} tone={TONE[st] || 'grey'} /> : null} />
      {q.isLoading ? <SkeletonScreen kind="invoice" style={styles.skel} />
        : q.error ? <ErrorState title={`Couldn't load this ${word}`} body={errorMessage(q.error)} action="Try again" onAction={q.refetch} />
          : !inv ? null : (
            <>
              {inv.status === 'Rejected' || inv.status === 'Returned' ? (
                <Card tone="white" shadow style={[styles.card, styles.rejected]}>
                  <View style={styles.rejRow}>
                    <View style={styles.rejIcon}><Icon name="x" size={18} color={colors.white} strokeWidth={2.6} /></View>
                    <View style={styles.flex}>
                      <AppText variant="bodySemi">{inv.status === 'Returned' ? 'Sent back to correct' : 'Sent back'} {stamp(/rejected|returned/i) ? `on ${stamp(/rejected|returned/i)}` : ''}</AppText>
                      <AppText variant="small" color="muted" style={styles.rejText}>{inv.reason || 'See the note below.'}</AppText>
                    </View>
                  </View>
                </Card>
              ) : (
                <Card tone="white" shadow style={styles.card}>
                  <Stepper ring="amber" steps={steps} />
                  <View style={styles.stepDates}>{steps.map(x => <AppText key={x.label} variant="caption" color="muted" center style={styles.flex}>{x.sub || (x.state === 'todo' ? 'soon' : '')}</AppText>)}</View>
                  {st === 'Overdue' ? <AppText variant="small" color="coralInk" center style={styles.overdue}>Due {fmtDate(inv.dueDate)} · the facilities team has it</AppText> : null}
                </Card>
              )}

              <Card tone="white" shadow style={styles.card}>
                <AppText variant="small" color="muted">Net payable to you</AppText>
                <AppText variant="monoXl" color="tealInk" style={styles.net} numberOfLines={1} adjustsFontSizeToFit>{inr(inv.net)}</AppText>
                <KeyValueRow size="sm" label={inv.type === 'Rent' ? 'Rent' : inv.type} value={inr(inv.base)} />
                {inv.gst ? <KeyValueRow size="sm" label="GST 18%" value={`+ ${inr(inv.gst)}`} /> : inv.rcm ? <KeyValueRow size="sm" label="GST under RCM (paid by the tenant)" value={inr(inv.rcm)} /> : null}
                {inv.tds ? <KeyValueRow size="sm" label={`TDS ${inv.tdsRate || Math.round((inv.tds / (inv.base || 1)) * 100)}% (credited to your PAN)`} value={`– ${inr(inv.tds)}`} valueColor={colors.coral} /> : null}
                <KeyValueRow size="sm" label="Invoice total" value={inr(inv.total)} bold divider={false} />
              </Card>

              {inv.status === 'Paid' ? (
                <Card tone="white" shadow style={styles.card}>
                  <SectionHeader title="Payment" variant="h4" style={styles.inCard} />
                  <KeyValueRow size="sm" label="Paid on" value={fmtDate(inv.paidDate || '')} mono={false} />
                  <KeyValueRow size="sm" label="Amount transferred" value={inr(inv.paidAmount ?? inv.net)} />
                  <KeyValueRow size="sm" label="UTR / reference" value={inv.utr || '—'} divider={false} />
                </Card>
              ) : null}

              <Card tone="white" shadow style={styles.card}>
                <SectionHeader title="Details" variant="h4" style={styles.inCard} />
                <KeyValueRow size="sm" label="Property" value={props.name(inv.propertyId)} mono={false} />
                <KeyValueRow size="sm" label="Period" value={perRange(inv.period, leases.byId[inv.leaseId])} mono={false} />
                <KeyValueRow size="sm" label="Invoice date" value={fmtDate(inv.date)} mono={false} />
                <KeyValueRow size="sm" label="Due by" value={fmtDate(inv.dueDate)} mono={false} />
                {inv.reading && inv.reading.connectionId ? <>
                  {inv.reading.billNo ? <KeyValueRow size="sm" label="Bill number" value={inv.reading.billNo} /> : null}
                  {inv.reading.close !== '' && inv.reading.close != null ? <KeyValueRow size="sm" label="Readings" value={`${inv.reading.open} → ${inv.reading.close}`} /> : null}
                  <KeyValueRow size="sm" label="Rate" value={`₹${inv.reading.rate}${inv.reading.fixed ? ` + ₹${inv.reading.fixed} fixed` : ''}${inv.reading.taxPct ? ` + ${inv.reading.taxPct}% tax` : ''}`} />
                  {inv.reading.min ? <KeyValueRow size="sm" label="Minimum charge" value={inr(inv.reading.min)} /> : null}
                </> : inv.reading ? <KeyValueRow size="sm" label="Meter" value={`${inv.reading.open}–${inv.reading.close} @ ₹${inv.reading.rate}${inv.reading.fixed ? ` + ₹${inv.reading.fixed}` : ''}`} /> : null}
                {inv.repair ? <>
                  <KeyValueRow size="sm" label="Contractor" value={`${inv.repair.contractor || '—'}${inv.repair.billNo ? ` · ${inv.repair.billNo}` : ''}`} mono={false} />
                  <KeyValueRow size="sm" label="You claimed" value={inr((+inv.repair.amount || 0) * (1 + (+inv.repair.gstPct || 0) / 100))} />
                  {inv.repair.approved != null ? <KeyValueRow size="sm" label="Approved" value={inr(inv.repair.approved)} /> : null}
                  {inv.repair.settle ? <KeyValueRow size="sm" label="Paid as" value={inv.repair.settle === 'Adjust against next rent' ? 'With your next rent' : 'Separate payment'} mono={false} /> : null}
                </> : null}
                {inv.withRent ? <KeyValueRow size="sm" label="Paid with rent" value={inv.withRent} /> : null}
                {inv.desc ? <KeyValueRow size="sm" label="For" value={inv.desc} mono={false} /> : null}
                <KeyValueRow size="sm" label="Source" value={SOURCE[inv.source] || inv.source || '—'} mono={false} divider={false} />
              </Card>

              <SectionHeader title="Attachments" variant="h4" />
              {files.length ? (
                <View style={styles.files}>
                  {files.map((f, i) => isImg(f)
                    ? <PhotoArch key={f.id || i} state="photo" label={f.name} labelPosition="chip" width={120} ratio={0.9} uri={fileUrl(f.id, mediaToken)} onPress={() => open(f)} />
                    : <ListRow key={f.id || i} left={<View style={styles.fileIcon}><Icon name="file-text" size={22} color={colors.teal} /></View>} title={f.name || 'Document'} titleVariant="bodySemi" sub="Tap to open" right={<IconButton name="download" variant="sunk" size={40} iconSize={20} color={colors.teal} onPress={() => open(f)} accessibilityLabel={`Open ${f.name || 'document'}`} />} onPress={() => open(f)} divider={false} style={styles.fileRow} />)}
                </View>
              ) : <AppText variant="small" color="muted">No files attached.</AppText>}

              <SectionHeader title="Activity" variant="h4" />
              {(inv.log || []).slice().reverse().map((l, i, arr) => (
                <View key={i} style={[styles.logRow, i < arr.length - 1 && styles.logDivider]}>
                  <View style={[styles.logDot, /reject/i.test(l.text) && styles.logDotBad, /paid/i.test(l.text) && styles.logDotGood]} />
                  <View style={styles.flex}>
                    <AppText variant="small" weight="semibold">{l.text}</AppText>
                    <AppText variant="caption" color="muted" style={styles.logSub}>{l.by === user?.name ? 'You' : l.by} · {when(l.at)}</AppText>
                  </View>
                </View>
              ))}
              {!(inv.log || []).length ? <AppText variant="small" color="muted">Nothing yet.</AppText> : null}
            </>
          )}
      <ConfirmDialog open={askWithdraw} icon="alert-triangle" tone="danger" title={`Withdraw this ${word}?`} text="It is removed before anyone checks it. You can send a corrected one afterwards." confirmLabel="Withdraw" loading={removing} onCancel={() => setAskWithdraw(false)} onConfirm={doWithdraw} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  skel: { marginTop: vs(16) },
  card: { marginTop: vs(14) },
  rejected: { borderWidth: 1, borderColor: colors.coral },
  rejRow: { flexDirection: 'row', gap: s(12), alignItems: 'flex-start' },
  rejIcon: { width: ms(32), height: ms(32), borderRadius: ms(16), backgroundColor: colors.coral, alignItems: 'center', justifyContent: 'center' },
  rejText: { marginTop: vs(4) },
  stepDates: { flexDirection: 'row', marginTop: vs(8) },
  overdue: { marginTop: vs(10) },
  net: { marginTop: vs(2), marginBottom: vs(6) },
  inCard: { marginTop: 0, marginBottom: vs(4) },
  files: { flexDirection: 'row', flexWrap: 'wrap', gap: s(12) },
  fileIcon: { width: ms(44), height: ms(44), borderRadius: ms(14), backgroundColor: colors.tealTint, alignItems: 'center', justifyContent: 'center' },
  fileRow: { width: '100%' },
  logRow: { flexDirection: 'row', gap: s(12), paddingVertical: vs(8) },
  logDivider: { borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  logDot: { width: ms(10), height: ms(10), borderRadius: ms(5), backgroundColor: colors.blue || colors.teal, marginTop: vs(6) },
  logDotBad: { backgroundColor: colors.coral },
  logDotGood: { backgroundColor: colors.teal },
  logSub: { marginTop: vs(2) },
  flex: { flex: 1 },
});
