import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { themeIcon, themeLabel } from '@/components/setup/ThemeMenu';
import { useTheme, useThemedStyles, useThemePreference } from '@/theme/ThemeProvider';
import { fonts, ThemeTokens } from '@/theme/tokens';

export const SETUP_STEP_COUNT = 3;

/** Below this window width the join pill says just "Join", so the row fits. */
const FULL_JOIN_LABEL_WIDTH = 390;

type Props = {
  /** 1-based step number. */
  step: number;
  onBack?: () => void;
  onJoinWithCode?: () => void;
  /** Opens the Light / Dark / Match device menu (step 1 only). */
  onOpenTheme?: () => void;
};

// One 44px row: wordmark and the appearance button, or Back, on the left; step
// dots in the middle; the "Join with code" pill or a spacer on the right. No
// headline: the cards say what the step is.
export function StepHeader({ step, onBack, onJoinWithCode, onOpenTheme }: Props) {
  const theme = useTheme();
  const { preference } = useThemePreference();
  const { width } = useWindowDimensions();
  const styles = useThemedStyles(makeStyles);
  const first = step === 1;

  return (
    <View style={styles.row}>
      {first ? (
        <View style={styles.left}>
          <Text style={styles.wordmark} accessibilityRole="header" accessibilityLabel="SwipeOff">
            <Text style={{ color: theme.ice }}>Swipe</Text>
            <Text style={{ color: theme.fireText }}>Off</Text>
          </Text>
          {onOpenTheme ? (
            <Pressable
              onPress={onOpenTheme}
              accessibilityRole="button"
              accessibilityLabel={`Appearance: ${themeLabel(preference)}`}
              hitSlop={4}
              testID="theme-button"
              style={({ pressed }) => [styles.themeButton, pressed && styles.pressed]}
            >
              <MaterialCommunityIcons name={themeIcon(preference)} size={18} color={theme.ink} />
            </Pressable>
          ) : null}
        </View>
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
          <Text style={styles.joinText}>{width < FULL_JOIN_LABEL_WIDTH ? 'Join' : 'Join with code'}</Text>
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
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  themeButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: t.line,
    backgroundColor: t.surface,
    alignItems: 'center',
    justifyContent: 'center',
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
    borderColor: t.controlBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
  // Centred in the space between the two sides, which are about the same
  // width on every step, so the dots never run into them.
  dots: {
    flex: 1,
    marginHorizontal: 8,
    justifyContent: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  // Upcoming dots are ink at 30%, done ones 60%, the current one full ink.
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: t.ink,
    opacity: 0.3,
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
