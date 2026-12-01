/* A photo card for a checklist item or an area: one large preview, a row of thumbnails underneath (the selected
   one ringed), an "Add" tile with the camera, and a full-screen viewer on tap. Photos still on the phone show a
   small "Waiting" badge until they upload. With no photos it is a dashed "Add a photo" card (or a quiet note when
   the person can't add).
     <PhotoGallery photos={[{ uri, waiting }]} onAdd={canEdit ? take : undefined} required title="Photos" /> */
import React, { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { colors, ms, s, vs } from '../theme';
import AppText from './AppText';
import Icon from './Icon';
import PhotoViewer from './PhotoViewer';

export default function PhotoGallery({ photos = [], onAdd, required, title = 'Photos', emptyText = 'No photos for this item.', caption, style }) {
  const [sel, setSel] = useState(0);
  const [viewer, setViewer] = useState(false);
  const at = Math.min(sel, Math.max(0, photos.length - 1));
  const cur = photos[at];
  const uris = photos.map(p => p.uri).filter(Boolean);
  if (!photos.length) {
    return onAdd ? (
      <Pressable onPress={onAdd} accessibilityRole="button" accessibilityLabel="Add a photo" style={({ pressed }) => [styles.empty, required && styles.emptyReq, pressed && styles.pressed, style]}>
        <View style={[styles.emptyIcon, required && styles.emptyIconReq]}><Icon name="camera" size={24} color={required ? colors.amberInk : colors.teal} /></View>
        <View style={styles.flex}>
          <AppText variant="bodySemi">Add a photo</AppText>
          <AppText variant="small" color={required ? 'amberInk' : 'muted'} style={styles.emptySub}>{required ? 'Required for this item' : 'Take one or pick from the gallery'}</AppText>
        </View>
        <Icon name="plus" size={20} color={colors.muted} />
      </Pressable>
    ) : <AppText variant="small" color="muted" style={style}>{emptyText}</AppText>;
  }
  return (
    <View style={style}>
      <View style={styles.head}>
        <AppText variant="smallSemi" color="muted">{title} · {photos.length}</AppText>
        {cur?.waiting ? <View style={styles.waitPill}><View style={styles.waitDot} /><AppText variant="caption" color="amberInk">Saved on phone, uploading</AppText></View> : null}
      </View>
      <Pressable onPress={() => cur?.uri && setViewer(true)} accessibilityRole="imagebutton" accessibilityLabel={`Open photo ${at + 1} of ${photos.length}`} style={styles.hero}>
        {cur?.uri ? <Image source={{ uri: cur.uri }} style={StyleSheet.absoluteFill} resizeMode="cover" accessibilityIgnoresInvertColors /> : null}
        <View style={styles.heroCount}><Icon name="eye" size={14} color={colors.white} /><AppText variant="captionSemi" color="white">{at + 1} / {photos.length}</AppText></View>
      </Pressable>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.thumbs} style={styles.thumbRow}>
        {photos.map((p, i) => (
          <Pressable key={`${i}-${p.uri}`} onPress={() => setSel(i)} accessibilityRole="button" accessibilityLabel={`Photo ${i + 1}`} style={[styles.thumb, i === at && styles.thumbOn]}>
            {p.uri ? <Image source={{ uri: p.uri }} style={styles.thumbImg} resizeMode="cover" accessibilityIgnoresInvertColors /> : null}
            {p.waiting ? <View style={styles.thumbWait} /> : null}
          </Pressable>
        ))}
        {onAdd ? (
          <Pressable onPress={onAdd} accessibilityRole="button" accessibilityLabel="Add photo" style={({ pressed }) => [styles.thumb, styles.addThumb, pressed && styles.pressed]}>
            <Icon name="camera" size={20} color={colors.teal} />
            <AppText variant="caption" color="teal">Add</AppText>
          </Pressable>
        ) : null}
      </ScrollView>
      <PhotoViewer open={viewer} uris={uris} index={at} caption={caption} onClose={() => setViewer(false)} />
    </View>
  );
}

const T = 64;
const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: vs(8) },
  hero: { height: vs(200), borderRadius: ms(18), overflow: 'hidden', backgroundColor: colors.sunk },
  heroCount: { position: 'absolute', right: s(10), bottom: s(10), flexDirection: 'row', alignItems: 'center', gap: s(5), backgroundColor: 'rgba(16,32,30,0.65)', borderRadius: 999, paddingHorizontal: s(9), paddingVertical: vs(3) },
  thumbRow: { marginTop: vs(10) },
  thumbs: { gap: s(8) },
  thumb: { width: ms(T), height: ms(T), borderRadius: ms(12), overflow: 'hidden', backgroundColor: colors.sunk, borderWidth: 2, borderColor: 'transparent' },
  thumbOn: { borderColor: colors.teal },
  thumbImg: { width: '100%', height: '100%' },
  thumbWait: { position: 'absolute', top: ms(5), right: ms(5), width: ms(9), height: ms(9), borderRadius: ms(5), backgroundColor: colors.amber, borderWidth: 1.5, borderColor: colors.white },
  addThumb: { alignItems: 'center', justifyContent: 'center', gap: vs(2), borderStyle: 'dashed', borderColor: colors.line, backgroundColor: colors.tealTint },
  waitPill: { flexDirection: 'row', alignItems: 'center', gap: s(5) },
  waitDot: { width: ms(7), height: ms(7), borderRadius: ms(4), backgroundColor: colors.amber },
  empty: { flexDirection: 'row', alignItems: 'center', gap: s(12), padding: s(14), borderRadius: ms(18), borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.line, backgroundColor: colors.surface },
  emptyReq: { borderColor: '#EBCB7E', backgroundColor: colors.amberTint },
  emptyIcon: { width: ms(46), height: ms(46), borderRadius: ms(14), backgroundColor: colors.tealTint, alignItems: 'center', justifyContent: 'center' },
  emptyIconReq: { backgroundColor: '#F7E5B5' },
  emptySub: { marginTop: vs(2) },
  pressed: { opacity: 0.85 },
  flex: { flex: 1 },
});
