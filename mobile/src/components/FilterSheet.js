/* Filters in a bottom sheet: groups of choice chips (one pick per group), "Clear all" and "Show results".
     <FilterSheet open onClose title="Filters"
       groups={[{ key: 'type', label: 'Type', options: [{ label: 'All', value: '' }, { label: 'Rent', value: 'Rent' }] }]}
       values={{ type: '' }} onApply={v => setFilters(v)} />
   Picks are kept in the sheet until Show results, so tapping around never reloads the list underneath. */
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { colors, s, vs } from '../theme';
import AppText from './AppText';
import BottomSheet from './BottomSheet';
import Button from './Button';
import ChoiceChip from './ChoiceChip';

export default function FilterSheet({ open, onClose, title = 'Filters', groups, values, onApply }) {
  const [draft, setDraft] = useState(values || {});
  useEffect(() => { if (open) setDraft(values || {}); }, [open, values]);
  const defaults = Object.fromEntries(groups.map(g => [g.key, g.options[0]?.value]));
  const changed = groups.filter(g => (draft[g.key] ?? defaults[g.key]) !== defaults[g.key]).length;
  const apply = v => { onApply(v); onClose(); };
  return (
    <BottomSheet open={open} onClose={onClose} title={title} scroll
      footer={(
        <View style={styles.footer}>
          <Button title="Clear all" variant="secondary" size="md" onPress={() => apply(defaults)} disabled={!changed} style={styles.flex} />
          <Button title="Show results" variant="primary" size="md" onPress={() => apply(draft)} style={styles.flex} />
        </View>
      )}>
      {groups.map((g, i) => (
        <View key={g.key} style={[styles.group, i === groups.length - 1 && styles.last]}>
          <AppText variant="label" style={styles.label}>{g.label}</AppText>
          {g.hint ? <AppText variant="small" color="muted" style={styles.hint}>{g.hint}</AppText> : null}
          <View style={styles.chips}>
            {g.options.map(o => <ChoiceChip key={String(o.value)} label={o.label} tone={o.tone || 'teal'} selected={(draft[g.key] ?? defaults[g.key]) === o.value} onPress={() => setDraft(d => ({ ...d, [g.key]: o.value }))} />)}
          </View>
        </View>
      ))}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  group: { marginBottom: vs(22) },
  last: { marginBottom: vs(8) },
  label: { marginBottom: vs(10) },
  hint: { marginTop: -vs(6), marginBottom: vs(10) },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: s(10) },
  footer: { flexDirection: 'row', gap: s(12), paddingTop: vs(4), borderTopWidth: 1, borderTopColor: colors.lineSoft },
  flex: { flex: 1 },
});
