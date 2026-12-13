import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useCallback, useMemo, useRef } from 'react';
import {
  Animated,
  Easing,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import { PickButton } from '@/components/PickButton';
import { SwipeHintToast } from '@/components/SwipeHintToast';
import { useArrowKeyPick } from '@/hooks/useArrowKeyPick';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { nudgeCard, useSwipeHint } from '@/hooks/useSwipeHint';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { fonts, ThemeTokens } from '@/theme/tokens';

export type IconName = keyof typeof MaterialCommunityIcons.glyphMap;

export type SwipeChoiceOption<K extends string> = {
  key: K;
  title: string;
  description: string;
  icon: IconName;
};

export type SwipeChoiceProps<K extends string> = {
  top: SwipeChoiceOption<K>;
  bottom: SwipeChoiceOption<K>;
  /** Called with the card the user KEEPS. */
  onChoose: (key: K) => void;
  /** Ignores swipes, taps and keys, e.g. while a modal is open. */
  disabled?: boolean;
};

type Side = 'top' | 'bottom';

const FLICK_VELOCITY = 0.9;
const useNativeDriver = Platform.OS !== 'web';

/** Drag distance that drops a card: 18% of the screen height, at most 200. */
export function swipeThreshold(screenHeight: number) {
  return Math.min(screenHeight * 0.18, 200);
}

/**
 * Which card a released vertical drag throws away, if any: dragging up past
 * the threshold (or flicking up) drops the top card, down drops the bottom one.
 */
export function droppedSide(dy: number, vy: number, threshold: number): Side | null {
  if (dy < 0 && (dy <= -threshold || vy <= -FLICK_VELOCITY)) return 'top';
  if (dy > 0 && (dy >= threshold || vy >= FLICK_VELOCITY)) return 'bottom';
  return null;
}

// Two cards, one above the other: swipe away the one you don't want, and
// onChoose gets the one you kept. Tapping a card does not choose it; it shows
// how to swipe instead. Keyboard and screen-reader users choose with the arrow
// keys or the hidden PickButton on each card.
export function SwipeChoice<K extends string>({ top, bottom, onChoose, disabled = false }: SwipeChoiceProps<K>) {
  const styles = useThemedStyles(makeStyles);
  const { height: screenHeight } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const threshold = swipeThreshold(screenHeight);

  const topY = useRef(new Animated.Value(0)).current;
  const bottomY = useRef(new Animated.Value(0)).current;
  const locked = useRef(false);
  const [hintVisible, showHint] = useSwipeHint();

  // A tap on one card: shake the other one the way it would be swiped away.
  const tapped = useCallback((side: Side) => {
    if (locked.current || disabled) return;
    showHint();
    if (side === 'top') nudgeCard(bottomY, 1, reduceMotion);
    else nudgeCard(topY, -1, reduceMotion);
  }, [bottomY, disabled, reduceMotion, showHint, topY]);

  const drop = useCallback((side: Side) => {
    if (locked.current || disabled) return;
    locked.current = true;
    const kept = side === 'top' ? bottom.key : top.key;
    const value = side === 'top' ? topY : bottomY;
    const direction = side === 'top' ? -1 : 1;
    Animated.timing(value, {
      toValue: direction * (screenHeight + 160),
      duration: reduceMotion ? 0 : 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver,
    }).start(() => onChoose(kept));
  }, [bottom.key, bottomY, disabled, onChoose, reduceMotion, screenHeight, top.key, topY]);

  const pan = useMemo(() => {
    const springBack = () => {
      Animated.spring(topY, { toValue: 0, useNativeDriver, bounciness: 12 }).start();
      Animated.spring(bottomY, { toValue: 0, useNativeDriver, bounciness: 12 }).start();
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, g) => !disabled && !locked.current && Math.abs(g.dy) > 6,
      onPanResponderMove: (_, { dy }) => {
        if (dy < 0) {
          topY.setValue(dy);
          bottomY.setValue(0);
        } else {
          bottomY.setValue(dy);
          topY.setValue(0);
        }
      },
      onPanResponderRelease: (_, { dy, vy }) => {
        const side = droppedSide(dy, vy, threshold);
        if (side) drop(side);
        else springBack();
      },
      onPanResponderTerminate: springBack,
    });
  }, [bottomY, disabled, drop, threshold, topY]);

  useArrowKeyPick(!disabled, () => drop('top'), () => drop('bottom'));

  return (
    <View style={styles.container}>
      <View testID="swipe-choice-stack" style={styles.stack} {...pan.panHandlers}>
        <ChoiceCard
          option={top}
          side="top"
          translate={topY}
          tilt={!reduceMotion}
          disabled={disabled}
          onTap={() => tapped('top')}
          onPick={() => drop('bottom')}
        />
        <ChoiceCard
          option={bottom}
          side="bottom"
          translate={bottomY}
          tilt={!reduceMotion}
          disabled={disabled}
          onTap={() => tapped('bottom')}
          onPick={() => drop('top')}
        />
        <View pointerEvents="none" style={styles.orBadge}>
          <Text style={styles.orText}>OR</Text>
        </View>
        <SwipeHintToast visible={hintVisible} />
      </View>
    </View>
  );
}

function ChoiceCard<K extends string>({
  option,
  side,
  translate,
  tilt,
  disabled,
  onTap,
  onPick,
}: {
  option: SwipeChoiceOption<K>;
  side: Side;
  translate: Animated.Value;
  tilt: boolean;
  disabled: boolean;
  /** A pointer tap: shows the swipe hint, never chooses. */
  onTap: () => void;
  /** Keyboard and screen-reader choice, through the hidden PickButton. */
  onPick: () => void;
}) {
  const theme = useTheme();
  const styles = useThemedStyles(makeStyles);
  const ice = side === 'top';
  const accent = ice ? theme.ice : theme.fireText;
  const transform = tilt
    ? [
      { translateY: translate },
      { rotate: translate.interpolate({ inputRange: [-240, 0, 240], outputRange: ['-3deg', '0deg', '3deg'] }) },
    ]
    : [{ translateY: translate }];

  return (
    <Animated.View style={[styles.cardWrap, { transform }]}>
      <Pressable
        testID={`swipe-choice-${option.key}`}
        disabled={disabled}
        onPress={onTap}
        // The hidden PickButton below is the accessible control; this is the
        // pointer target, and a tap only shows the swipe hint.
        accessible={false}
        style={[styles.card, ice ? styles.cardIce : styles.cardFire]}
      >
        <MaterialCommunityIcons name={option.icon} size={56} color={accent} />
        <Text style={[styles.title, { color: ice ? theme.iceTitle : theme.fireTitle }]} numberOfLines={1} adjustsFontSizeToFit>
          {option.title}
        </Text>
      </Pressable>
      {!disabled && <PickButton title={option.title} onPick={onPick} hint={option.description} />}
    </Animated.View>
  );
}

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
  container: {
    flex: 1,
    minHeight: 0,
    gap: 12,
  },
  stack: {
    flex: 1,
    minHeight: 0,
    gap: 16,
    // A mouse drag on web selected text instead of moving the card.
    userSelect: 'none',
  },
  cardWrap: {
    flex: 1,
    minHeight: 0,
  },
  card: {
    flex: 1,
    minHeight: 0,
    borderRadius: 24,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    gap: 6,
    overflow: 'hidden',
  },
  cardIce: {
    borderColor: t.ice,
    backgroundColor: t.iceTint,
  },
  cardFire: {
    borderColor: t.fire,
    backgroundColor: t.fireTint,
  },
  title: {
    fontFamily: fonts.display,
    fontSize: 32,
    textAlign: 'center',
    marginTop: 4,
  },
  orBadge: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    width: 52,
    height: 52,
    marginTop: -26,
    marginLeft: -26,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: t.line,
    backgroundColor: t.bg,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 5,
    elevation: 5,
  },
  orText: {
    fontFamily: fonts.display,
    fontSize: 16,
    color: t.ink,
  },
});
