import { Animated, StyleSheet, Text, View } from 'react-native';

import { TEXT_PRIMARY, ICE_ACCENT, FIRE_ACCENT } from '@/components/home/theme';

export type SwipeCueStep = 'entry' | 'setup' | 'domain' | 'restaurantCategory' | 'restaurantStart' | 'mode';
export type SwipeCueTarget = 'top' | 'bottom';

export type SwipeCue = {
  step: SwipeCueStep;
  target: SwipeCueTarget;
};

export function SwipeCueOverlay({
  direction,
  progress,
}: {
  direction: 'up' | 'down';
  progress: Animated.Value;
}) {
  const isUp = direction === 'up';
  const arrowTranslate = progress.interpolate({
    inputRange: [0, 1],
    outputRange: isUp ? [10, -12] : [-10, 12],
  });
  const arrowOpacity = progress.interpolate({
    inputRange: [0, 0.45, 1],
    outputRange: [0.55, 1, 0.7],
  });
  return (
    <View
      pointerEvents="none"
      style={styles.swipeCueOverlay}
    >
      <Animated.Text
        style={[
          styles.swipeCueArrow,
          {
            opacity: arrowOpacity,
            transform: [{ translateY: arrowTranslate }],
          },
        ]}
      >
        {isUp ? '↑' : '↓'}
      </Animated.Text>
      <Text style={styles.swipeCueText}>Swipe off to remove</Text>
    </View>
  );
}

export function PreBattleWinBurst({
  side,
  activeSide,
  progress,
}: {
  side: SwipeCueTarget;
  activeSide: SwipeCueTarget | null;
  progress: Animated.Value;
}) {
  if (side !== activeSide) {
    return null;
  }

  const scale = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.96, 1.04],
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.preBattleWinBurst,
        side === 'top' ? styles.preBattleWinBurstIce : styles.preBattleWinBurstFire,
        {
          opacity: progress,
          transform: [{ scale }],
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  preBattleWinBurst: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 8,
  },
  preBattleWinBurstIce: {
    backgroundColor: 'rgba(168, 246, 255, 0.3)',
    borderBottomWidth: 4,
    borderBottomColor: ICE_ACCENT,
    shadowColor: ICE_ACCENT,
    shadowOpacity: 0.8,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 0 },
  },
  preBattleWinBurstFire: {
    backgroundColor: 'rgba(239, 85, 68, 0.26)',
    borderTopWidth: 4,
    borderTopColor: FIRE_ACCENT,
    shadowColor: FIRE_ACCENT,
    shadowOpacity: 0.8,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 0 },
  },
  swipeCueOverlay: {
    position: 'absolute',
    top: '50%',
    left: 32,
    right: 32,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    paddingHorizontal: 18,
    borderRadius: 18,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    zIndex: 20,
    elevation: 20,
    transform: [{ translateY: -52 }],
  },
  swipeCueArrow: {
    color: FIRE_ACCENT,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 36,
    lineHeight: 38,
  },
  swipeCueText: {
    marginTop: 6,
    color: TEXT_PRIMARY,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 12,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
});
