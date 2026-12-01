/* Label on the left, value on the right (mono for money). bold for totals; valueColor for coral deductions. */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { colors, vs } from '../theme';
import AppText from './AppText';

export default function KeyValueRow({ label, value, mono = true, bold, valueColor, labelColor, divider = true, style, size = 'md' }) {
  const lg = size === 'lg', sm = size === 'sm';
  return (
    <View style={[styles.row, divider && styles.divider, lg && styles.lg, sm && styles.sm, style]}>
      <AppText variant={bold ? (lg ? 'h4' : sm ? 'smallSemi' : 'bodySemi') : sm ? 'small' : 'body'} weight={bold && !lg ? 'semibold' : undefined} color={labelColor || (bold ? 'ink' : 'muted')} style={styles.label}>{label}</AppText>
      {typeof value === 'string' || typeof value === 'number'
        ? <AppText variant={mono ? (lg ? 'monoLg' : sm ? 'mono' : 'monoMd') : sm ? 'small' : 'body'} weight={bold ? 'semibold' : undefined} color={valueColor || 'ink'} right>{value}</AppText>
        : value}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: vs(11), gap: 12 },
  sm: { paddingVertical: vs(8) },
  lg: { paddingVertical: vs(14) },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  label: { flexShrink: 1 },
});
