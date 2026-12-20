import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { fonts, ThemeTokens } from '@/theme/tokens';

const SIZE = 76;
const STROKE = 5;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** Share of the round left, 0–1. */
export function countdownFraction(secondsLeft: number, totalSeconds: number): number {
  if (!Number.isFinite(secondsLeft) || !Number.isFinite(totalSeconds) || totalSeconds <= 0) return 0;
  return Math.min(1, Math.max(0, secondsLeft / totalSeconds));
}

type Props = {
  secondsLeft: number;
  totalSeconds: number;
};

// Sits on the seam between the two battle cards: a ring that empties as the
// round runs out, the seconds left, and "VS".
export function CountdownBadge({ secondsLeft, totalSeconds }: Props) {
  const theme = useTheme();
  const styles = useThemedStyles(makeStyles);
  const fraction = countdownFraction(secondsLeft, totalSeconds);
  const seconds = Math.max(0, Math.ceil(secondsLeft));
  const urgent = seconds <= 3;

  return (
    <View
      pointerEvents="none"
      style={styles.badge}
      accessible
      accessibilityRole="timer"
      accessibilityLabel={`${seconds} seconds left`}
    >
      <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
        <Circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} stroke={theme.line} strokeWidth={STROKE} fill="none" />
        <Circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          stroke={urgent ? theme.fire : theme.ink}
          strokeWidth={STROKE}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={`${CIRCUMFERENCE} ${CIRCUMFERENCE}`}
          strokeDashoffset={CIRCUMFERENCE * (1 - fraction)}
          // Starts at 12 o'clock.
          transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
        />
      </Svg>
      <Text style={[styles.seconds, urgent && { color: theme.fireText }]}>{seconds}</Text>
      <Text style={styles.vs}>VS</Text>
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
  badge: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    backgroundColor: t.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seconds: {
    fontFamily: fonts.display,
    fontSize: 26,
    lineHeight: 28,
    color: t.ink,
  },
  vs: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
    color: t.inkMuted,
  },
});
