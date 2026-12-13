import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import type { ReactNode } from 'react';

import {
  BattleSide,
  sideAccent,
  winnerBackgroundColors,
  winnerGlow,
} from '@/components/battle/theme';
import { useTheme } from '@/theme/ThemeProvider';

export function WinnerScreenShell({
  side,
  children,
}: {
  side: BattleSide | null;
  children: ReactNode;
}) {
  const theme = useTheme();
  const accent = sideAccent(side, theme);
  const isFire = side === 'right';
  const glow = winnerGlow(side, theme);
  return (
    <View style={styles.winnerShell}>
      <LinearGradient
        pointerEvents="none"
        colors={winnerBackgroundColors(side, theme)}
        start={{ x: 0.5, y: isFire ? 1 : 0 }}
        end={{ x: 0.5, y: isFire ? 0 : 1 }}
        style={styles.winnerBackground}
      />
      <View
        pointerEvents="none"
        style={[
          styles.winnerAmbientGlow,
          isFire ? styles.winnerAmbientGlowFire : styles.winnerAmbientGlowIce,
          { backgroundColor: glow, shadowColor: accent },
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
    shadowOpacity: 0.9,
    shadowRadius: 44,
    shadowOffset: { width: 0, height: 0 },
  },
  winnerAmbientGlowFire: {
    bottom: -90,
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
