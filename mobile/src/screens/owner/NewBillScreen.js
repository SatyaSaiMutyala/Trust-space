/* New bill (owner): an electricity or water bill on one of the property's connections, or a repair the owner paid for
   that the tenant reimburses (type Other). Electricity and water: the connection's agreed rate, fixed charge, taxes and
   minimum fill in, with the last reading; the payable amount is worked out as the owner types (shared/calc/utility.js).
   Repair: the work, its repair ticket, the contractor's invoice, proof of payment and photos. A bill returned by the
   facilities team opens here to correct (params.id) and goes back for checking. The API recalculates every amount. */
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { s, vs } from '../../theme';
import { Screen, AppText, Header, Input, FilterChip, Footer, Button, PhotoArch, Dropdown, PhotoPickerSheet, usePhotoPicker, Skeleton, Banner, KeyValueRow, Card } from '../../components';
import { useAppSelector, useLookup } from '../../store/hooks';
import { useInvoiceDefaultsQuery, useOneQuery, useCreateRecordMutation, usePatchRecordMutation, errorMessage, inr, perLabel, fmtDate, todayISO } from '../../store/api';
import { uploadAll } from '../../store/uploads';
import { utilityBill, repairBill, REPAIR_CATS } from '../../../../shared/calc/utility.js';

const KINDS = [['Electricity', 'Electricity'], ['Water', 'Water'], ['Other', 'Repair I paid']];
const MODES = ['UPI', 'Bank transfer', 'Cheque', 'Cash'];
const num = v => (v === '' || v === null || v === undefined ? '' : +String(v).replace(/[^\d.]/g, '') || 0);
const blank = v => v === '' || v === null || v === undefined;
const unitOf = t => (t === 'Water' ? 'KL' : 'kWh');
const metered = c => !!c && ['Board meter', 'Sub-meter'].includes(c.basis);
const flat = c => !!c && c.basis === 'Flat monthly';
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
/** The last 60 days, newest first, for the date pickers. */
const DAYS = (() => { const t = todayISO(); return Array.from({ length: 60 }, (_, k) => { const d = addDays(t, -k); return { label: k === 0 ? `Today · ${fmtDate(d)}` : fmtDate(d), value: d }; }); })();

/** The files picked for one kind of document, with an add tile. */
function Files({ list, label, sub, onAdd, onRemove }) {
  return (
    <View style={styles.upload}>
      {list.map((v, i) => <PhotoArch key={i} state="photo" label={v.name} labelPosition="chip" width={110} ratio={0.9} uri={/^image\//.test(v.type || '') ? v.uri : undefined} onPress={() => onRemove(i)} />)}
      <PhotoArch state={list.length ? 'add' : 'needed'} label={list.length ? 'Add more' : label} sub={sub} width={140} ratio={0.9} onPress={onAdd} />
    </View>
  );
}

export default function NewBillScreen() {
  const nav = useNavigation();
  const params = useRoute().params || {};
  const { user } = useAppSelector(st => st.auth);
  const old = useOneQuery({ resource: 'invoices', id: params.id }, { skip: !params.id }).data?.data;
  const props = useLookup('properties');
  const [type, setType] = useState(params.type || 'Electricity');
  const [property, setProperty] = useState(params.propertyId || '');
  const [period, setPeriod] = useState(todayISO().slice(0, 7));
  const [cid, setCid] = useState('');
  const [f, setF] = useState({ billNo: '', open: '', close: '', units: '', rate: '', fixed: '', taxPct: '', min: '', arrears: '', category: REPAIR_CATS[0], work: '', ticketId: '', contractor: '', rBillNo: '', billDate: todayISO(), paidOn: todayISO(), mode: 'UPI', amount: '', gstPct: '18' });
  const [files, setFiles] = useState({ bill: [], invoice: [], proof: [], photo: [] });
  const [pick, pickerProps] = usePhotoPicker();
  const [create, cState] = useCreateRecordMutation();
  const [patch, pState] = usePatchRecordMutation();
  const [err, setErr] = useState('');
  const [loaded, setLoaded] = useState(false);
  const set = k => v => setF(x => ({ ...x, [k]: v }));
  const other = type === 'Other';

  // correcting a returned bill: start from what was sent
  useEffect(() => {
    if (!old || loaded) return;
    const R = old.reading || {}, X = old.repair || {};
    setType(old.type); setProperty(old.propertyId); setPeriod(old.period); setCid(R.connectionId || '');
    setF(x => ({ ...x, billNo: R.billNo || '', open: String(R.open ?? ''), close: String(R.close ?? ''), units: String(R.units ?? ''), rate: String(R.rate ?? ''), fixed: String(R.fixed ?? ''), taxPct: String(R.taxPct ?? ''), min: String(R.min ?? ''), arrears: String(R.arrears ?? ''),
      category: X.category || x.category, work: X.work || '', ticketId: X.ticketId || '', contractor: X.contractor || '', rBillNo: X.billNo || '', billDate: X.billDate || x.billDate, paidOn: X.paidOn || x.paidOn, mode: X.mode || 'UPI', amount: String(X.amount ?? ''), gstPct: String(X.gstPct ?? '18') }));
    setLoaded(true);
  }, [old, loaded]);
  useEffect(() => { if (!property && props.list.length) setProperty(props.list[0].id); }, [props.list, property]);
  const d = useInvoiceDefaultsQuery({ propertyId: property, type, period: other ? (f.billDate || todayISO()).slice(0, 7) : period }, { skip: !property });
  const D = d.data?.data;
  const conns = D?.connections || [];
  const c = conns.find(x => x.id === cid) || null;
  // a connection chosen (or the first one): take its agreed charges and the last reading, unless correcting a bill
  useEffect(() => {
    if (other || !D || (params.id && !loaded)) return;
    const pickC = conns.find(x => x.id === cid) || conns[0];
    if (!pickC) { setCid(''); return; }
    if (pickC.id !== cid) setCid(pickC.id);
    if (params.id && old?.reading?.connectionId === pickC.id) return;
    setF(x => ({ ...x, open: pickC.lastReading != null ? String(pickC.lastReading) : '', rate: String(pickC.rate ?? ''), fixed: String(pickC.fixed || 0), taxPct: String(pickC.taxPct || 0), min: String(pickC.min || 0) }));
  }, [D, cid]); // eslint-disable-line react-hooks/exhaustive-deps

  const reading = { connectionId: cid, billNo: f.billNo.trim(), open: metered(c) ? num(f.open) : '', close: metered(c) ? num(f.close) : '', units: metered(c) ? '' : flat(c) ? 1 : num(f.units), rate: num(f.rate), fixed: num(f.fixed) || 0, taxPct: num(f.taxPct) || 0, min: num(f.min) || 0, arrears: num(f.arrears) || 0 };
  const repair = { category: f.category, work: f.work.trim(), ticketId: f.ticketId, contractor: f.contractor.trim(), billNo: f.rBillNo.trim(), billDate: f.billDate, paidOn: f.paidOn, mode: f.mode, amount: num(f.amount) || 0, gstPct: num(f.gstPct) || 0 };
  const x = useMemo(() => (other ? repairBill(repair) : utilityBill(reading, c)), [JSON.stringify(other ? repair : reading), c]); // eslint-disable-line react-hooks/exhaustive-deps
  const unit = flat(c) ? 'month' : unitOf(type);
  const months = (D?.months || [period]).map(p => ({ label: perLabel(p), value: p }));
  const addFiles = tag => async () => {
    const got = await pick({ multiple: tag === 'photo' || tag === 'bill', title: { bill: 'Bill copy', invoice: 'Contractor invoice', proof: 'Proof of payment', photo: 'Photos of the work' }[tag], files: tag !== 'photo' });
    if (got.error) { setErr(got.error); return; }
    if (got.length) setFiles(fs => ({ ...fs, [tag]: fs[tag].concat(got) }));
  };
  const billed = !other && c?.billed && c.billed.id !== params.id ? c.billed : null;

  const submit = async () => {
    setErr('');
    if (!D) { setErr('Pick the property first.'); return; }
    if (!other) {
      if (!c) { setErr(`This property has no ${type.toLowerCase()} connection yet. Ask the facilities team to add it.`); return; }
      if (billed) { setErr(`${perLabel(period)} is already sent for this connection (${billed.number}).`); return; }
      if (!f.billNo.trim()) { setErr('Enter the bill number as printed on the bill.'); return; }
      if (metered(c) && (blank(f.close) || num(f.close) < num(f.open))) { setErr('Enter this month’s reading (not below the last one).'); return; }
      if (!metered(c) && !flat(c) && !(num(f.units) > 0)) { setErr(`Enter the ${unitOf(type)} billed.`); return; }
    } else if (!repair.work || !(repair.amount > 0) || !repair.billNo) { setErr('Describe the work, and enter the contractor’s invoice number and amount.'); return; }
    try {
      const up = async tag => (files[tag].length ? (await uploadAll(files[tag])).map(a => ({ id: a.id, url: a.url, name: a.name, type: a.type, tag })) : []);
      const assets = other ? [...await up('invoice'), ...await up('proof'), ...await up('photo')] : await up('bill');
      const at = new Date().toISOString();
      const per = other ? f.billDate.slice(0, 7) : period;
      const desc = other ? `${repair.category}: ${repair.work}` : `${type} ${perLabel(per)} · ${[c.provider, c.no].filter(Boolean).join(' ')}`;
      const fields = { propertyId: property, leaseId: D.leaseId, ownerId: D.ownerId, type, period: per, base: x.total, gst: 0, source: 'Uploaded', status: 'Submitted', desc, ...(other ? { repair } : { reading }) };
      if (old) {
        await patch({ resource: 'invoices', id: old.id, body: { ...fields, files: (old.files || []).concat(assets), log: (old.log || []).concat({ at, by: user?.name || 'Owner', text: 'Corrected and sent again for verification' }) } }).unwrap();
      } else {
        const date = other ? f.billDate : todayISO();
        await create({ resource: 'invoices', body: { ...fields, number: D.number, date, dueDate: addDays(todayISO(), other ? 15 : 14), files: assets, log: [{ at, by: user?.name || 'Owner', text: 'Bill lodged by owner' }] } }).unwrap();
      }
      nav.goBack();
    } catch (e) { setErr(e.message && !e.status ? e.message : errorMessage(e)); }
  };

  return (
    <Screen footer={<Footer hint={err || (billed ? `${perLabel(period)} already sent for this connection (${billed.status}).` : undefined)} hintColor={err || billed ? 'coralInk' : 'muted'}><Button title={old ? 'Send again for checking' : 'Send bill'} variant="primary" full onPress={submit} loading={cState.isLoading || pState.isLoading} disabled={!D || !!billed} /></Footer>}>
      <Header heading={old ? 'Correct bill' : 'New bill'} sub={old ? old.number : 'Electricity, water or a repair you paid for'} />
      {old?.status === 'Returned' && old.reason ? <Banner icon="alert-circle" lead="Sent back to correct:" text={old.reason} style={styles.field} /> : null}
      {!old ? <View style={styles.chips}>{KINDS.map(([v, l]) => <FilterChip key={v} label={l} size="lg" selected={type === v} onPress={() => { setType(v); setCid(''); setErr(''); }} />)}</View> : null}
      <Dropdown label="Property" value={property} options={props.list.map(p => ({ label: p.name, value: p.id }))} onSelect={v => { setProperty(v); setCid(''); }} placeholder={props.isLoading ? 'Loading…' : 'Pick the property'} style={styles.field} />
      {other ? (
        <>
          <AppText variant="label" style={styles.label}>What was repaired?</AppText>
          <View style={styles.chips}>{REPAIR_CATS.map(k => <FilterChip key={k} label={k} selected={f.category === k} onPress={() => set('category')(k)} />)}</View>
          <Input label="Work done" value={f.work} onChangeText={set('work')} autoCapitalize="sentences" multiline placeholder="What was fixed and where" style={styles.field} />
          <Dropdown label="Repair ticket" value={f.ticketId} options={[{ label: 'No ticket', value: '' }, ...(D?.tickets || []).map(t => ({ label: `${t.no} · ${t.title}`, value: t.id }))]} onSelect={set('ticketId')} placeholder="Pick the repair ticket" style={styles.field} hint={D && !(D.tickets || []).length ? 'No repair ticket is logged for this property.' : undefined} />
          <Input label="Contractor" value={f.contractor} onChangeText={set('contractor')} autoCapitalize="words" style={styles.field} />
          <View style={styles.row}>
            <Input label="Invoice number" value={f.rBillNo} onChangeText={set('rBillNo')} autoCapitalize="characters" style={styles.half} />
            <Dropdown label="Invoice date" value={f.billDate} options={DAYS} searchable onSelect={set('billDate')} style={styles.half} />
          </View>
          <View style={styles.row}>
            <Dropdown label="I paid on" value={f.paidOn} options={DAYS} searchable onSelect={set('paidOn')} style={styles.half} />
            <Dropdown label="Paid by" value={f.mode} options={MODES.map(m => ({ label: m, value: m }))} onSelect={set('mode')} style={styles.half} />
          </View>
          <View style={styles.row}>
            <Input label="Amount before GST" prefix="₹" value={f.amount} onChangeText={set('amount')} keyboardType="numeric" style={styles.half} />
            <Input label="GST on the bill" value={f.gstPct} onChangeText={set('gstPct')} keyboardType="numeric" right={<AppText variant="body" color="muted">%</AppText>} style={styles.half} />
          </View>
          <AppText variant="label" style={styles.label}>Contractor’s invoice</AppText>
          <Files list={files.invoice} onAdd={addFiles('invoice')} onRemove={k => setFiles(fs => ({ ...fs, invoice: fs.invoice.filter((_, j) => j !== k) }))} label="Add the invoice" sub="Photo or PDF" />
          <AppText variant="label" style={styles.label}>Proof that you paid</AppText>
          <Files list={files.proof} onAdd={addFiles('proof')} onRemove={k => setFiles(fs => ({ ...fs, proof: fs.proof.filter((_, j) => j !== k) }))} label="Add the proof" sub="Receipt or screenshot" />
          <AppText variant="label" style={styles.label}>Photos of the work</AppText>
          <Files list={files.photo} onAdd={addFiles('photo')} onRemove={k => setFiles(fs => ({ ...fs, photo: fs.photo.filter((_, j) => j !== k) }))} label="Add photos" sub="After the repair" />
        </>
      ) : (
        <>
          {d.isFetching && !D ? <Skeleton h={56} r={16} style={styles.field} /> : D && !conns.length ? <Banner icon="alert-triangle" lead={`No ${type.toLowerCase()} connection yet.`} text="Ask the facilities team to add this property’s connection, with its rate and minimum charge." style={styles.field} /> : null}
          {conns.length ? <Dropdown label="Connection" value={cid} options={conns.map(k => ({ label: `${k.provider || k.basis} · ${k.no}`, value: k.id }))} onSelect={v => setCid(v)} style={styles.field} hint={c ? `${c.basis} · agreed ₹${c.rate} per ${unit}${c.min ? ` · minimum ${inr(c.min)}` : ''}` : undefined} /> : null}
          <View style={styles.row}>
            <Dropdown label="Month" value={period} options={months} searchable onSelect={setPeriod} style={styles.half} />
            <Input label="Bill number" value={f.billNo} onChangeText={set('billNo')} autoCapitalize="characters" style={styles.half} />
          </View>
          {metered(c) ? (
            <View style={styles.row}>
              <Input label="Last reading" value={f.open} onChangeText={set('open')} keyboardType="numeric" style={styles.half} />
              <Input label="This reading" value={f.close} onChangeText={set('close')} keyboardType="numeric" style={styles.half} hint={`${Number(x.units || 0).toLocaleString('en-IN')} ${unitOf(type)} used`} />
            </View>
          ) : c && !flat(c) ? <Input label={`${unitOf(type)} billed`} value={f.units} onChangeText={set('units')} keyboardType="numeric" style={styles.field} /> : null}
          <View style={styles.row}>
            <Input label={`Rate a ${unit === 'month' ? 'month' : 'unit'}`} prefix="₹" value={f.rate} onChangeText={set('rate')} keyboardType="numeric" style={styles.half} />
            <Input label="Fixed charge" prefix="₹" value={f.fixed} onChangeText={set('fixed')} keyboardType="numeric" style={styles.half} />
          </View>
          <View style={styles.row}>
            <Input label="Taxes and duty" value={f.taxPct} onChangeText={set('taxPct')} keyboardType="numeric" right={<AppText variant="body" color="muted">%</AppText>} style={styles.half} />
            <Input label="Arrears" prefix="₹" value={f.arrears} onChangeText={set('arrears')} keyboardType="numeric" style={styles.half} />
          </View>
          <AppText variant="label" style={styles.label}>Bill copy</AppText>
          <Files list={files.bill} onAdd={addFiles('bill')} onRemove={k => setFiles(fs => ({ ...fs, bill: fs.bill.filter((_, j) => j !== k) }))} label="Add the bill" sub="Photo or PDF" />
        </>
      )}
      {D ? (
        <Card tone="white" shadow style={styles.card}>
          {other ? (
            <>
              <KeyValueRow size="sm" label="Bill amount" value={inr(x.amount)} />
              <KeyValueRow size="sm" label={`GST ${num(f.gstPct) || 0}%`} value={inr(x.gst)} />
              <KeyValueRow size="sm" label="You claim" value={inr(x.claim)} bold divider={false} />
            </>
          ) : (
            <>
              <KeyValueRow size="sm" label={flat(c) ? 'Monthly charge' : `${Number(x.units || 0).toLocaleString('en-IN')} ${unitOf(type)} × ₹${num(f.rate) || 0}`} value={inr(x.cons)} />
              <KeyValueRow size="sm" label="Fixed charge" value={inr(x.fixed)} />
              <KeyValueRow size="sm" label={`Taxes ${num(f.taxPct) || 0}%`} value={inr(x.tax)} />
              {x.minApplied ? <KeyValueRow size="sm" label={`Below the minimum, so ${inr(x.min)} is payable`} value={inr(x.cur)} /> : null}
              {x.arrears ? <KeyValueRow size="sm" label="Arrears" value={inr(x.arrears)} /> : null}
              <KeyValueRow size="sm" label="Payable to you" value={inr(x.total)} bold divider={false} />
            </>
          )}
        </Card>
      ) : null}
      <PhotoPickerSheet {...pickerProps} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  field: { marginBottom: vs(18) },
  label: { marginBottom: vs(10) },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: s(10), marginTop: vs(16), marginBottom: vs(20) },
  row: { flexDirection: 'row', gap: s(12) },
  half: { flex: 1, marginBottom: vs(18) },
  upload: { flexDirection: 'row', flexWrap: 'wrap', gap: s(12), justifyContent: 'center', marginBottom: vs(18) },
  card: { marginTop: vs(4) },
});
