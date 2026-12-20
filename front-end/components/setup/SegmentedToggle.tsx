import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useEffect, useRef } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import type { IconName } from '@/components/setup/SwipeChoice';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { fonts, ThemeTokens } from '@/theme/tokens';

export type SegmentOption<V extends string> = {
  value: V;
  label: string;
  icon: IconName;
};

type Props<V extends string> = {
  options: readonly SegmentOption<V>[];
  value: V;
  onChange: (value: V) => void;
  /** Names the group for screen readers, e.g. "Food type". */
  accessibilityLabel: string;
  /** Each segment gets `${testID}-${value}`. */
  testID?: string;
};

const FADE_MS = 150;
const useNativeDriver = Platform.OS !== 'web';

// Two or more side-by-side choices, one selected. The selected segment is
// filled with ice; screen readers hear a radio group.
export function SegmentedToggle<V extends string>({ options, value, onChange, accessibilityLabel, testID }: Props<V>) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.group} accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel}>
      {options.map((option) => (
        <Segment
          key={option.value}
          option={option}
          selected={option.value === value}
          onPress={() => {
            if (option.value !== value) onChange(option.value);
          }}
          testID={testID ? `${testID}-${option.value}` : undefined}
        />
      ))}
    </View>
  );
}

function Segment<V extends string>({
  option,
  selected,
  onPress,
  testID,
}: {
  option: SegmentOption<V>;
  selected: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const theme = useTheme();
  const styles = useThemedStyles(makeStyles);
  const reduceMotion = useReducedMotion();
  const fill = useRef(new Animated.Value(selected ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(fill, {
      toValue: selected ? 1 : 0,
      duration: reduceMotion ? 0 : FADE_MS,
      useNativeDriver,
    }).start();
  }, [fill, reduceMotion, selected]);

  const color = selected ? theme.onIce : theme.inkMuted;
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, selected }}
      accessibilityLabel={option.label}
      style={styles.segment}
    >
      <Animated.View pointerEvents="none" style={[styles.fill, { opacity: fill }]} />
      <MaterialCommunityIcons name={option.icon} size={20} color={color} />
      <Text style={[styles.label, { color }]} numberOfLines={1}>{option.label}</Text>
    </Pressable>
  );
}

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
  group: {
    flexDirection: 'row',
    gap: 4,
    padding: 4,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: t.controlBorder,
    backgroundColor: t.bg,
  },
  segment: {
    flex: 1,
    minHeight: 48,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 8,
  },
  // The selected fill, faded in behind the icon and label.
  fill: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 12,
    backgroundColor: t.ice,
  },
  label: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    flexShrink: 1,
  },
});
