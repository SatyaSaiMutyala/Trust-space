/* Full-screen photo viewer: black backdrop, swipe left/right between photos, "2 of 5" counter, close ✕.
     <PhotoViewer open index={i} uris={['https://…', 'file://…']} onClose={() => setOpen(false)} />  */
import React, { useEffect, useRef, useState } from 'react';
import { FlatList, Image, Modal, Pressable, StatusBar, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, ms, s, vs } from '../theme';
import AppText from './AppText';
import Icon from './Icon';

export default function PhotoViewer({ open, uris = [], index = 0, onClose, caption }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [at, setAt] = useState(index);
  const list = useRef(null);
  useEffect(() => { if (open) setAt(index); }, [open, index]);
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <StatusBar barStyle="light-content" />
      <View style={styles.backdrop}>
        <FlatList ref={list} data={uris} keyExtractor={(u, i) => `${i}-${u}`} horizontal pagingEnabled showsHorizontalScrollIndicator={false}
          initialScrollIndex={Math.min(index, Math.max(0, uris.length - 1))} getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          onMomentumScrollEnd={e => setAt(Math.round(e.nativeEvent.contentOffset.x / width))}
          renderItem={({ item }) => <View style={{ width, height }}><Image source={{ uri: item }} style={styles.image} resizeMode="contain" accessibilityIgnoresInvertColors /></View>} />
        <View style={[styles.top, { paddingTop: insets.top + vs(8) }]}>
          <AppText variant="smallSemi" color="white">{uris.length ? `${at + 1} of ${uris.length}` : ''}</AppText>
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close photo" style={styles.close}>
            <Icon name="x" size={22} color={colors.white} strokeWidth={2.2} />
          </Pressable>
        </View>
        {caption ? <View style={[styles.bottom, { paddingBottom: insets.bottom + vs(14) }]}><AppText variant="small" color="white" center>{caption}</AppText></View> : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#000' },
  image: { flex: 1 },
  top: { position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: s(16) },
  close: { width: ms(40), height: ms(40), borderRadius: ms(20), backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: s(20), paddingTop: vs(14), backgroundColor: 'rgba(0,0,0,0.45)' },
});
