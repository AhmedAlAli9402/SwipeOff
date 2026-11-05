import { Animated, StyleSheet, Text, TouchableOpacity, View, ColorValue } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useMemo } from 'react';

import { MaterialCommunityIconName, SelectionOption } from '@/components/home/choices';
import { TEXT_PRIMARY, TEXT_MUTED, ICE_ACCENT, FIRE_ACCENT } from '@/components/home/theme';

const TOP_SELECTION_GRADIENT: readonly [ColorValue, ColorValue] = [
  'rgba(168, 246, 255, 0.58)',
  'rgba(14, 67, 94, 0.96)',
] as const;

const BOTTOM_SELECTION_GRADIENT: readonly [ColorValue, ColorValue] = [
  'rgba(86, 14, 16, 0.95)',
  'rgba(239, 85, 68, 0.58)',
] as const;

const CARD_ICONS: Record<string, MaterialCommunityIconName> = {
  create: 'plus-circle-outline',
  join: 'qrcode-scan',
  restaurants: 'silverware-fork-knife',
  movies: 'movie-open-outline',
  all: 'silverware-fork-knife',
  dessert: 'cupcake',
  random: 'shuffle-variant',
  pick: 'map-marker-radius-outline',
  default: 'lightning-bolt-outline',
  custom: 'tune-variant',
  group: 'account-group-outline',
  solo: 'account-outline',
};

export function SelectionCard({
  option,
  disabled,
  position,
  onPress,
  showInfo,
  anyInfoVisible,
  onToggleInfo,
  onDismissInfo,
}: {
  option: SelectionOption<string>;
  disabled: boolean;
  hint?: string;
  position: 'top' | 'bottom';
  onPress?: () => void;
  showInfo: boolean;
  anyInfoVisible: boolean;
  onToggleInfo: () => void;
  onDismissInfo: () => void;
}) {
  const gradientColors = useMemo<readonly [ColorValue, ColorValue]>(() => (
    position === 'top' ? TOP_SELECTION_GRADIENT : BOTTOM_SELECTION_GRADIENT
  ), [position]);
  const themeAccent = position === 'top' ? ICE_ACCENT : FIRE_ACCENT;
  const titleColor = position === 'top' ? '#EAFBFF' : '#FFF3EA';
  const surfaceStyles = [
    styles.selectionSurface,
    position === 'top' ? styles.selectionSurfaceTop : styles.selectionSurfaceBottom,
  ];
  const handleCardPress = () => {
    if (showInfo || anyInfoVisible) {
      onDismissInfo();
      return;
    }
    onPress?.();
  };

  return (
    <View style={[
      styles.domainCard,
      position === 'top' ? styles.domainCardIceFrame : styles.domainCardFireFrame,
    ]}>
      <LinearGradient
        colors={gradientColors}
        start={{ x: 0.5, y: position === 'top' ? 0 : 1 }}
        end={{ x: 0.5, y: position === 'top' ? 1 : 0 }}
        style={StyleSheet.absoluteFillObject}
      />
      <TouchableOpacity
        activeOpacity={0.92}
        disabled={disabled || (!anyInfoVisible && !onPress)}
        onPress={handleCardPress}
        style={surfaceStyles}
      >
        <View style={styles.domainCardCenterContent}>
          <MaterialCommunityIcons
            name={CARD_ICONS[option.key] ?? 'circle-outline'}
            size={52}
            color={themeAccent}
            style={styles.domainCardIcon}
          />
          <Text
            style={[styles.domainCardTitle, { color: titleColor, textShadowColor: themeAccent }]}
            numberOfLines={2}
            adjustsFontSizeToFit
          >
            {option.title}
          </Text>
          <TouchableOpacity
            activeOpacity={0.8}
            hitSlop={{ top: 12, right: 12, bottom: 12, left: 12 }}
            style={styles.domainInfoButton}
            onPress={onToggleInfo}
          >
            <MaterialCommunityIcons
              name={showInfo ? 'close-circle-outline' : 'information-outline'}
              size={24}
              color={themeAccent}
            />
          </TouchableOpacity>
          {showInfo ? (
            <TouchableOpacity
              activeOpacity={1}
              onPress={() => undefined}
              style={[styles.domainInfoTextPanel, { borderColor: themeAccent }]}
            >
              <Text style={styles.domainCardText}>{option.description}</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </TouchableOpacity>
    </View>
  );
}

export function SelectionDragReveal({
  position,
  translate,
}: {
  position: 'top' | 'bottom';
  translate: Animated.Value;
}) {
  const opacity = translate.interpolate({
    inputRange: position === 'top' ? [-180, -70, 0] : [0, 70, 180],
    outputRange: position === 'top' ? [1, 0.45, 0] : [0, 0.45, 1],
    extrapolate: 'clamp',
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.selectionDragReveal,
        position === 'top' ? styles.selectionDragRevealTop : styles.selectionDragRevealBottom,
        position === 'top' ? styles.selectionDragRevealFire : styles.selectionDragRevealIce,
        { opacity },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  domainCard: {
    flex: 1,
    backgroundColor: 'rgba(18, 18, 18, 0.82)',
    overflow: 'hidden',
    position: 'relative',
    borderWidth: 3,
    shadowOpacity: 0.42,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 0 },
    elevation: 10,
  },
  domainCardIceFrame: {
    borderColor: 'rgba(168, 246, 255, 0.9)',
    shadowColor: ICE_ACCENT,
  },
  domainCardFireFrame: {
    borderColor: 'rgba(239, 85, 68, 0.84)',
    shadowColor: FIRE_ACCENT,
  },
  selectionDragReveal: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: '50%',
    zIndex: 1,
  },
  selectionDragRevealTop: {
    top: 0,
  },
  selectionDragRevealBottom: {
    bottom: 0,
  },
  selectionDragRevealIce: {
    backgroundColor: 'rgba(168, 246, 255, 0.44)',
    borderTopWidth: 4,
    borderTopColor: ICE_ACCENT,
    shadowColor: ICE_ACCENT,
    shadowOpacity: 0.8,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 0 },
  },
  selectionDragRevealFire: {
    backgroundColor: 'rgba(239, 85, 68, 0.34)',
    borderBottomWidth: 4,
    borderBottomColor: FIRE_ACCENT,
    shadowColor: FIRE_ACCENT,
    shadowOpacity: 0.8,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 0 },
  },
  domainCardIcon: {
    marginBottom: 10,
    opacity: 0.92,
  },
  domainCardTitle: {
    color: TEXT_PRIMARY,
    fontSize: 44,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    maxWidth: '92%',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 18,
  },
  domainCardCenterContent: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  domainCardText: {
    color: TEXT_MUTED,
    fontSize: 14,
    fontFamily: 'FredokaOne_400Regular',
    lineHeight: 20,
    textAlign: 'center',
  },
  selectionSurface: {
    flex: 1,
    paddingHorizontal: 24,
    paddingVertical: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  selectionSurfaceTop: {
    justifyContent: 'center',
  },
  selectionSurfaceBottom: {
    justifyContent: 'center',
  },
  domainInfoButton: {
    marginTop: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  domainInfoTextPanel: {
    position: 'absolute',
    top: '100%',
    marginTop: 10,
    maxWidth: '92%',
    width: '92%',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 16,
    backgroundColor: 'rgba(0,0,0,0.38)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    zIndex: 8,
  },
});
