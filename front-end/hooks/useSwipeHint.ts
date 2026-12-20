import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform } from 'react-native';

/** How long the "swipe to choose" hint stays up after a tap. */
export const SWIPE_HINT_MS = 2800;

const useNativeDriver = Platform.OS !== 'web';

/**
 * Cards are chosen by swiping only. A tap instead shows a hint for a few
 * seconds; tapping again restarts the timer. Returns whether the hint is up
 * and the function to call on a tap.
 */
export function useSwipeHint(): [boolean, () => void] {
  const [visible, setVisible] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const show = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setVisible(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      setVisible(false);
    }, SWIPE_HINT_MS);
  }, []);

  return [visible, show];
}

/**
 * Shows the swipe on a card: moves it a little in the direction it would be
 * thrown (-1 up, 1 down) and springs it back. Does nothing under reduced motion.
 */
export function nudgeCard(value: Animated.Value, direction: -1 | 1, reduceMotion: boolean) {
  if (reduceMotion) return;
  Animated.sequence([
    Animated.timing(value, {
      toValue: direction * 44,
      duration: 200,
      easing: Easing.out(Easing.quad),
      useNativeDriver,
    }),
    Animated.spring(value, { toValue: 0, bounciness: 14, useNativeDriver }),
  ]).start();
}
