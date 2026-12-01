/* Loading placeholders, PhonePe style: white cards on the page with faint pale lines inside, and a bright shimmer
   sweeping across every line in step. A screen that is fetching looks laid out and alive, never blank or grey.
     <Skeleton w h r />  <Skeleton circle size />   one line / circle (pale, shimmering)
     <SkeletonRows rows avatar />                    a white card of list rows: circle + two lines each
     <SkeletonTiles n />                             two-column white stat tiles
     <SkeletonCard lines />                          a white card with a heading and text lines
     <SkeletonScreen kind />                         a whole screen: home | list | detail | ledger | thread | form | hero | invoices | invoice
   All sweeps share one animation so they move together. */
import React, { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { colors, ms, s, vs, shadows } from '../theme';

/* One shared sweep (0 → 1) for every skeleton on screen. */
const sweep = new Animated.Value(0);
let running = null;
function startSweep() {
  if (running) return;
  running = Animated.loop(Animated.timing(sweep, { toValue: 1, duration: 1300, easing: Easing.inOut(Easing.ease), useNativeDriver: true }));
  running.start();
}

const PALE = '#F3F6F5'; // the line colour: just off white, so lines read on a white card
const STEPS = [0.1, 0.3, 0.55, 0.8, 0.95, 0.8, 0.55, 0.3, 0.1]; // the band: stepped white opacities stand in for a gradient

export default function Skeleton({ w = '100%', h = 14, r = 7, circle, size, tone = 'line', style }) {
  const [width, setWidth] = useState(0);
  useEffect(() => { startSweep(); }, []);
  const sz = circle ? ms(size || 44) : null;
  const band = Math.max(90, width * 0.7);
  const translateX = sweep.interpolate({ inputRange: [0, 1], outputRange: [-band, Math.max(width, 1) + band] });
  const base = tone === 'mist' ? '#DCEEE9' : tone === 'white' ? colors.white : PALE;
  const shape = circle ? { width: sz, height: sz, borderRadius: sz / 2 } : { width: w, height: typeof h === 'number' ? ms(h) : h, borderRadius: ms(r) };
  return (
    <View onLayout={e => setWidth(e.nativeEvent.layout.width)} style={[styles.base, { backgroundColor: base }, shape, style]}>
      {width > 0 ? (
        <Animated.View pointerEvents="none" style={[styles.band, { width: band, transform: [{ translateX }] }]}>
          {STEPS.map((o, i) => <View key={i} style={[styles.slice, { opacity: o }]} />)}
        </Animated.View>
      ) : null}
    </View>
  );
}

/** A white card (the page is white too, so a hairline and a soft shadow give it an edge). */
function Card({ children, style }) { return <View style={[styles.card, style]}>{children}</View>; }

/** A white card of list rows: an avatar circle and two text lines each, hairlines between. */
export function SkeletonRows({ rows = 6, avatar = true, right = 'text', card = true, style }) {
  const Wrap = card ? Card : View;
  return (
    <Wrap style={style}>
      {Array.from({ length: rows }).map((_, i) => (
        <View key={i} style={[styles.row, i ? styles.rowLine : null, !card && styles.rowPlain]}>
          {avatar ? <Skeleton circle size={42} /> : null}
          <View style={styles.grow}>
            <Skeleton w={i % 2 ? '58%' : '72%'} h={13} />
            <Skeleton w={i % 3 ? '64%' : '52%'} h={11} style={styles.second} />
          </View>
          {right === 'amount' ? (
            <View style={styles.amountCol}>
              <Skeleton w={s(72)} h={14} />
              <Skeleton w={s(52)} h={18} r={9} style={styles.second} />
            </View>
          ) : right === 'none' ? null : <Skeleton w={s(56)} h={13} />}
          {right === 'amount' ? <Skeleton w={s(8)} h={14} r={2} tone="line" style={styles.chev} /> : null}
        </View>
      ))}
    </Wrap>
  );
}

/** Two-column white stat tiles. */
export function SkeletonTiles({ n = 4, style }) {
  return (
    <View style={[styles.tiles, style]}>
      {Array.from({ length: n }).map((_, i) => (
        <Card key={i} style={styles.tile}>
          <Skeleton w="55%" h={10} />
          <Skeleton w="68%" h={20} r={9} style={styles.tileValue} />
          <Skeleton w="82%" h={10} style={styles.second} />
        </Card>
      ))}
    </View>
  );
}

/** A white card with a heading line and a few text lines. */
export function SkeletonCard({ lines = 3, style }) {
  return (
    <Card style={style}>
      <Skeleton w="46%" h={15} r={8} />
      {Array.from({ length: lines }).map((_, i) => <Skeleton key={i} w={['92%', '76%', '84%', '62%', '88%'][i % 5]} h={11} style={styles.line} />)}
    </Card>
  );
}

/** The payout card: eyebrow and pill, big figure, caption, four progress segments with their labels, and a footer line. */
function Hero() {
  return (
    <Card style={styles.hero}>
      <View style={styles.heroTop}><Skeleton w="30%" h={10} /><Skeleton w={s(64)} h={22} r={11} /></View>
      <Skeleton w="58%" h={32} r={12} style={styles.heroValue} />
      <Skeleton w="46%" h={12} style={styles.second} />
      <View style={styles.segs}>{[0, 1, 2, 3].map(i => <Skeleton key={i} w={null} h={6} r={3} style={styles.seg} />)}</View>
      <View style={styles.segs}>{[0, 1, 2, 3].map(i => <View key={i} style={styles.seg}><Skeleton w="64%" h={9} /><Skeleton w="48%" h={8} style={styles.tiny} /></View>)}</View>
      <View style={styles.heroFoot}><Skeleton w="70%" h={11} /><Skeleton w={s(40)} h={11} /></View>
    </Card>
  );
}

/** Chat bubbles, alternating sides. */
function Thread() {
  return (
    <View style={styles.thread}>
      {[0, 1, 0, 0, 1, 0].map((mine, i) => (
        <View key={i} style={[styles.bubble, mine ? styles.bubbleOut : styles.bubbleIn, { width: ['70%', '55%', '62%', '48%', '66%', '58%'][i] }]}>
          <Skeleton w="92%" h={12} />
          <Skeleton w="44%" h={10} style={styles.second} />
        </View>
      ))}
    </View>
  );
}

/** Whole-screen placeholders shaped like the screen that is loading. */
export function SkeletonScreen({ kind = 'list', rows, style }) {
  if (kind === 'home') return <View style={[styles.screen, style]}><Hero /><SkeletonTiles n={4} /><SkeletonRows rows={rows || 3} /></View>;
  if (kind === 'hero') return <View style={[styles.screen, style]}><Hero /></View>;
  if (kind === 'detail') return <View style={[styles.screen, style]}><Skeleton w="38%" h={11} /><Skeleton w="78%" h={22} r={10} style={styles.second} /><SkeletonTiles n={2} style={styles.gap} /><SkeletonCard lines={4} /><SkeletonRows rows={rows || 3} /></View>;
  if (kind === 'ledger') return <View style={[styles.screen, style]}><SkeletonTiles n={2} /><SkeletonRows rows={rows || 7} avatar={false} /></View>;
  if (kind === 'thread') return <View style={[styles.screen, style]}><Thread /></View>;
  if (kind === 'invoices') return <View style={[styles.screenTight, style]}><Skeleton w="30%" h={11} style={styles.countLine} /><SkeletonRows rows={rows || 8} avatar={false} right="amount" card={false} /></View>;
  if (kind === 'invoice') return (
    <View style={[styles.screen, style]}>
      <Card><View style={styles.tracker}>{[0, 1, 2, 3].map(i => <View key={i} style={styles.trackerStep}><Skeleton circle size={26} /><Skeleton w="70%" h={10} style={styles.second} /></View>)}</View></Card>
      <Card><Skeleton w="38%" h={11} /><Skeleton w="56%" h={30} r={12} style={styles.heroValue} />{[0, 1, 2].map(i => <View key={i} style={styles.kv}><Skeleton w="34%" h={12} /><Skeleton w="22%" h={12} /></View>)}</Card>
      <Card>{[0, 1, 2, 3].map(i => <View key={i} style={[styles.kv, !i && styles.kvFirst]}><Skeleton w={i ? '30%' : '26%'} h={12} /><Skeleton w={i % 2 ? '40%' : '28%'} h={12} /></View>)}</Card>
      <Skeleton w="34%" h={14} r={7} style={styles.gap} /><Skeleton w="42%" h={12} />
      <Skeleton w="28%" h={14} r={7} style={styles.gap} /><SkeletonRows rows={3} avatar={false} right="none" card={false} />
    </View>
  );
  if (kind === 'form') return <View style={[styles.screen, style]}>{Array.from({ length: rows || 6 }).map((_, i) => <View key={i}><Skeleton w="34%" h={11} /><Skeleton h={48} r={14} tone="white" style={[styles.second, styles.field]} /></View>)}</View>;
  return <View style={[styles.screen, style]}><Skeleton h={48} r={24} tone="white" style={styles.search} /><SkeletonRows rows={rows || 8} /></View>;
}

const styles = StyleSheet.create({
  base: { overflow: 'hidden' },
  band: { position: 'absolute', top: 0, bottom: 0, left: 0, flexDirection: 'row' },
  slice: { flex: 1, backgroundColor: '#fff' },
  card: { backgroundColor: colors.white, borderRadius: ms(18), paddingHorizontal: s(14), paddingVertical: vs(12), borderWidth: 1, borderColor: colors.lineSoft, ...shadows.card },
  screen: { gap: vs(14), paddingBottom: vs(24) },
  screenTight: { paddingBottom: vs(24) },
  countLine: { marginTop: vs(12), marginBottom: vs(6) },
  rowPlain: { paddingVertical: vs(14) },
  amountCol: { alignItems: 'flex-end' },
  chev: { marginLeft: s(2) },
  tracker: { flexDirection: 'row', paddingVertical: vs(4) },
  trackerStep: { flex: 1, alignItems: 'center' },
  kv: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: vs(11), borderTopWidth: 1, borderTopColor: colors.lineSoft },
  kvFirst: { borderTopWidth: 0 },
  gap: { marginTop: vs(6) },
  row: { flexDirection: 'row', alignItems: 'center', gap: s(12), paddingVertical: vs(10) },
  rowLine: { borderTopWidth: 1, borderTopColor: colors.lineSoft },
  grow: { flex: 1 },
  second: { marginTop: vs(8) },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: s(10) },
  tile: { width: '48%', flexGrow: 1, paddingVertical: vs(14) },
  tileValue: { marginTop: vs(10) },
  line: { marginTop: vs(10) },
  hero: { paddingVertical: vs(18), paddingHorizontal: s(18) },
  heroValue: { marginTop: vs(14) },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  segs: { flexDirection: 'row', gap: s(6), marginTop: vs(12) },
  seg: { flex: 1 },
  tiny: { marginTop: vs(4) },
  heroFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: vs(16), paddingTop: vs(12), borderTopWidth: 1, borderTopColor: colors.lineSoft },
  thread: { gap: vs(10) },
  bubble: { backgroundColor: colors.white, borderRadius: ms(18), padding: s(14), borderWidth: 1, borderColor: colors.lineSoft, ...shadows.card },
  bubbleIn: { alignSelf: 'flex-start' },
  bubbleOut: { alignSelf: 'flex-end', backgroundColor: '#EAF4F1', borderColor: '#DCEEE9' },
  search: { borderWidth: 1, borderColor: colors.lineSoft },
  field: { borderWidth: 1, borderColor: colors.line },
});
