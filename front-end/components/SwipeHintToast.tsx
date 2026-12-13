import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useEffect, useRef } from 'react';
import { Animated, Platform, StyleSheet, Text } from 'react-native';

import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import type { ThemeTokens } from '@/theme/tokens';

const useNativeDriver = Platform.OS !== 'web';

/**
 * "Swipe to choose", shown in the middle of a pair of swipe cards after a tap.
 * Render it inside the cards' container, which positions it. It ignores
 * touches, so a swipe that starts on it still reaches the cards.
 */
export function SwipeHintToast({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return <Toast />;
}

function Toast() {
  const theme = useTheme();
  const styles = useThemedStyles(makeStyles);
  const reduceMotion = useReducedMotion();
  const appear = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;

  useEffect(() => {
    if (reduceMotion) return;
    Animated.spring(appear, { toValue: 1, bounciness: 8, useNativeDriver }).start();
  }, [appear, reduceMotion]);

  return (
    <Animated.View
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      testID="swipe-hint"
      style={[
        styles.toast,
        {
          opacity: appear,
          transform: [{ scale: appear.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) }],
        },
      ]}
    >
      <MaterialCommunityIcons name="gesture-swipe-vertical" size={28} color={theme.bg} />
      <Text style={styles.title}>Swipe to choose</Text>
      <Text style={styles.detail}>Drag the one you don&apos;t want off the screen</Text>
    </Animated.View>
  );
}

const TOAST_WIDTH = 240;

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
  // Inverted colours (white in dark mode, near-black in light) so it stands
  // out over either card.
  toast: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    width: TOAST_WIDTH,
    marginLeft: -TOAST_WIDTH / 2,
    marginTop: -58,
    zIndex: 20,
    elevation: 20,
    alignItems: 'center',
    gap: 4,
    paddingVertical: 16,
    paddingHorizontal: 18,
    borderRadius: 22,
    backgroundColor: t.ink,
    shadowColor: '#000000',
    shadowOpacity: 0.3,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
  },
  title: {
    color: t.bg,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 20,
  },
  detail: {
    color: t.bg,
    fontSize: 13,
    textAlign: 'center',
  },
});
