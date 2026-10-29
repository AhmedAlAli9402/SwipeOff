import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import type { ReactNode } from 'react';

import {
  ICE_ACCENT,
  FIRE_ACCENT,
  BattleSide,
  WINNER_ICE_SOFT,
  WINNER_FIRE_SOFT,
  sideAccent,
  winnerBackgroundColors,
} from '@/components/battle/theme';

export function WinnerScreenShell({
  side,
  children,
}: {
  side: BattleSide | null;
  children: ReactNode;
}) {
  const accent = sideAccent(side);
  const isFire = side === 'right';
  return (
    <View style={styles.winnerShell}>
      <LinearGradient
        pointerEvents="none"
        colors={winnerBackgroundColors(side)}
        start={{ x: 0.5, y: isFire ? 1 : 0 }}
        end={{ x: 0.5, y: isFire ? 0 : 1 }}
        style={styles.winnerBackground}
      />
      <View
        pointerEvents="none"
        style={[
          styles.winnerAmbientGlow,
          isFire ? styles.winnerAmbientGlowFire : styles.winnerAmbientGlowIce,
        ]}
      />
      <View pointerEvents="none" style={[styles.winnerEdgeGlow, { borderColor: accent, shadowColor: accent }]} />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  winnerShell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    overflow: 'hidden',
  },
  winnerBackground: {
    ...StyleSheet.absoluteFillObject,
  },
  winnerAmbientGlow: {
    position: 'absolute',
    width: 360,
    height: 360,
    borderRadius: 180,
    opacity: 0.55,
    transform: [{ scaleX: 1.35 }],
  },
  winnerAmbientGlowIce: {
    top: -80,
    backgroundColor: WINNER_ICE_SOFT,
    shadowColor: ICE_ACCENT,
    shadowOpacity: 0.9,
    shadowRadius: 44,
    shadowOffset: { width: 0, height: 0 },
  },
  winnerAmbientGlowFire: {
    bottom: -90,
    backgroundColor: WINNER_FIRE_SOFT,
    shadowColor: FIRE_ACCENT,
    shadowOpacity: 0.9,
    shadowRadius: 44,
    shadowOffset: { width: 0, height: 0 },
  },
  winnerEdgeGlow: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: 4,
    opacity: 0.55,
    shadowOpacity: 0.85,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 0 },
  },
});
