/* The app's search field: a sunk rounded box with the search glass, a clear ✕ while there is text, and optionally a
   filter button on the right that shows how many filters are on.
     <SearchBar value onChangeText placeholder />
     <SearchBar value onChangeText onFilter={() => setOpen(true)} filterCount={2} />
   Every list in the app uses this, so search looks and behaves the same everywhere. */
import React from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { colors, fonts, ms, s, vs } from '../theme';
import AppText from './AppText';
import Icon from './Icon';

export default function SearchBar({ value, onChangeText, placeholder = 'Search', onFilter, filterCount = 0, autoFocus, onSubmit, onClose, style }) {
  const on = filterCount > 0;
  return (
    <View style={[styles.row, style]}>
      <View style={styles.field}>
        <Icon name="search" size={20} color={colors.muted} />
        <TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={colors.muted} style={styles.input}
          returnKeyType="search" autoCapitalize="none" autoCorrect={false} autoFocus={autoFocus} onSubmitEditing={onSubmit} accessibilityLabel={placeholder} />
        {value ? (
          <Pressable onPress={() => onChangeText('')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear search" style={styles.clear}>
            <Icon name="x" size={14} color={colors.white} strokeWidth={2.6} />
          </Pressable>
        ) : null}
      </View>
      {onFilter ? (
        <Pressable onPress={onFilter} accessibilityRole="button" accessibilityLabel={on ? `Filters, ${filterCount} on` : 'Filters'} style={({ pressed }) => [styles.filter, on && styles.filterOn, pressed && styles.pressed]}>
          <Icon name="sliders" size={22} color={on ? colors.white : colors.ink} strokeWidth={1.8} />
          {on ? <View style={styles.count}><AppText variant="captionSemi" color="white">{filterCount}</AppText></View> : null}
        </Pressable>
      ) : null}
      {onClose ? (
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close search" style={({ pressed }) => [styles.filter, pressed && styles.pressed]}>
          <Icon name="x" size={22} color={colors.ink} strokeWidth={1.8} />
        </Pressable>
      ) : null}
    </View>
  );
}

const H = 48;
const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: s(10) },
  field: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: s(10), backgroundColor: colors.sunk, borderRadius: ms(16), height: vs(H), paddingLeft: s(16), paddingRight: s(12) },
  input: { flex: 1, fontFamily: fonts.body, fontSize: ms(15), color: colors.ink, paddingVertical: 0 },
  clear: { width: ms(20), height: ms(20), borderRadius: ms(10), backgroundColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
  filter: { width: vs(H), height: vs(H), borderRadius: ms(16), backgroundColor: colors.sunk, alignItems: 'center', justifyContent: 'center' },
  filterOn: { backgroundColor: colors.teal },
  count: { position: 'absolute', top: -ms(4), right: -ms(4), minWidth: ms(18), height: ms(18), borderRadius: ms(9), paddingHorizontal: ms(4), backgroundColor: colors.amber, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.surface },
  pressed: { opacity: 0.8 },
});
