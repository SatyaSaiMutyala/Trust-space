/* Owner's own ledger from GET /ledgers (the server scopes it to them), month by month, one type at a time:
   Rent, Maintenance, Electricity, Water, Deposits & other. */
import React, { useState } from 'react';
import { StyleSheet } from 'react-native';
import { s, vs } from '../../theme';
import { Screen, Header, Dropdown, ErrorState, SkeletonScreen, LedgerView } from '../../components';
import { useLedgerQuery, errorMessage, todayISO } from '../../store/api';

const fyOf = d => { const y = +d.slice(0, 4), m = +d.slice(5, 7); const a = m >= 4 ? y : y - 1; return `${String(a).slice(2)}-${String(a + 1).slice(2)}`; };

export default function OwnerLedgerScreen() {
  const [fy, setFy] = useState(fyOf(todayISO()));
  const [tab, setTab] = useState('Rent');
  const { data, isLoading, isFetching, error, refetch } = useLedgerQuery({ tab, fy });
  const d = data?.data;
  const loading = isLoading || (isFetching && (d?.tab !== tab || d?.fy !== fy));
  return (
    <Screen>
      <Header heading="Ledger" sub="Month by month" right={<Dropdown value={fy} options={(d?.fys || [fy]).map(f => ({ label: `FY ${f}`, value: f }))} onSelect={setFy} style={styles.fy} />} />
      {error ? <ErrorState title="Couldn't load your ledger" body={errorMessage(error)} action="Try again" onAction={refetch} /> : (
        <LedgerView data={d} tab={tab} onTab={setTab} pendingLabel="Pending to you" loading={loading} loadingView={<SkeletonScreen kind="ledger" style={styles.skel} />}
          note={tab === 'Rent' ? 'TDS deducted from your rent is credited to your PAN; Form 16A is under Agreements.' : null} />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  fy: { width: s(136) },
  skel: { marginTop: vs(16) },
});
