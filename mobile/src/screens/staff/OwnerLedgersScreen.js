/* Owner ledgers (staff) from GET /ledgers: pick an owner, financial year and type (Rent, Maintenance, Electricity,
   Water, Deposits & other); the ledger month by month. */
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { s, vs } from '../../theme';
import { Screen, Header, ErrorState, Dropdown, SkeletonScreen, LedgerView } from '../../components';
import { useLedgerQuery, errorMessage, todayISO } from '../../store/api';
import { useLookup } from '../../store/hooks';

const fyOf = d => { const y = +d.slice(0, 4), m = +d.slice(5, 7); const a = m >= 4 ? y : y - 1; return `${String(a).slice(2)}-${String(a + 1).slice(2)}`; };

export default function OwnerLedgersScreen() {
  const owners = useLookup('owners');
  const [ownerId, setOwnerId] = useState('');
  const [fy, setFy] = useState(fyOf(todayISO()));
  const [tab, setTab] = useState('Rent');
  const { data, isLoading, isFetching, error, refetch } = useLedgerQuery({ tab, fy, ...(ownerId ? { ownerId } : {}) });
  const d = data?.data;
  const loading = isLoading || (isFetching && (d?.tab !== tab || d?.fy !== fy || (d?.ownerId || '') !== ownerId));
  return (
    <Screen>
      <Header heading="Owner ledgers" sub="Month by month" />
      <View style={styles.pickers}>
        <Dropdown value={ownerId} options={[{ label: 'All owners', value: '' }, ...owners.list.map(o => ({ label: o.name, value: o.id }))]} onSelect={setOwnerId} searchable style={styles.flex} />
        <Dropdown value={fy} options={(d?.fys || [fy]).map(f => ({ label: `FY ${f}`, value: f }))} onSelect={setFy} style={styles.fy} />
      </View>
      {error ? <ErrorState title="Couldn't load this ledger" body={errorMessage(error)} action="Try again" onAction={refetch} /> : (
        <LedgerView data={d} tab={tab} onTab={setTab} pendingLabel={ownerId ? "Pending to owner" : "Pending to owners"} loading={loading} loadingView={<SkeletonScreen kind="ledger" style={styles.skel} />}
          note="The CSV statement downloads from the web." />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  pickers: { flexDirection: 'row', gap: s(10), marginTop: vs(14), zIndex: 2 },
  flex: { flex: 1 },
  fy: { width: s(136) },
  skel: { marginTop: vs(16) },
});
