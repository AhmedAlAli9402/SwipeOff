import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { fonts, ThemeTokens } from '@/theme/tokens';

export const SETUP_STEP_COUNT = 3;

type Props = {
  /** 1-based step number. */
  step: number;
  onBack?: () => void;
  onJoinWithCode?: () => void;
};

// One 44px row: wordmark or Back on the left, step dots in the middle, the
// "Join with code" pill or a spacer on the right. No headline: the cards say
// what the step is.
export function StepHeader({ step, onBack, onJoinWithCode }: Props) {
  const theme = useTheme();
  const styles = useThemedStyles(makeStyles);
  const first = step === 1;

  return (
    <View style={styles.row}>
      {first ? (
        <Text style={styles.wordmark} accessibilityRole="header" accessibilityLabel="SwipeOff">
          <Text style={{ color: theme.ice }}>Swipe</Text>
          <Text style={{ color: theme.fireText }}>Off</Text>
        </Text>
      ) : (
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
        >
          <MaterialCommunityIcons name="chevron-left" size={24} color={theme.ink} />
        </Pressable>
      )}

      <View
        pointerEvents="none"
        style={styles.dots}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={`Step ${step} of ${SETUP_STEP_COUNT}`}
      >
        {Array.from({ length: SETUP_STEP_COUNT }, (_, i) => {
          const n = i + 1;
          return (
            <View
              key={n}
              style={[
                styles.dot,
                n < step && styles.dotDone,
                n === step && styles.dotCurrent,
              ]}
            />
          );
        })}
      </View>

      {first ? (
        <Pressable
          onPress={onJoinWithCode}
          accessibilityRole="button"
          accessibilityLabel="Join with code"
          hitSlop={{ top: 4, bottom: 4 }}
          style={({ pressed }) => [styles.joinPill, pressed && styles.pressed]}
        >
          <MaterialCommunityIcons name="qrcode-scan" size={16} color={theme.ice} />
          <Text style={styles.joinText}>Join with code</Text>
        </Pressable>
      ) : (
        <View style={styles.spacer} />
      )}
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
  row: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  wordmark: {
    fontFamily: fonts.display,
    fontSize: 24,
  },
  back: {
    width: 44,
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: t.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
  // Centred on the row whatever the widths on either side.
  dots: {
    position: 'absolute',
    left: 0,
    right: 0,
    justifyContent: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: t.line,
  },
  dotDone: {
    backgroundColor: t.ink,
    opacity: 0.6,
  },
  dotCurrent: {
    width: 18,
    backgroundColor: t.ink,
    opacity: 1,
  },
  joinPill: {
    height: 36,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: t.line,
    backgroundColor: t.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  joinText: {
    color: t.ink,
    fontSize: 13,
    fontWeight: '600',
  },
  spacer: {
    width: 44,
    height: 44,
  },
});
