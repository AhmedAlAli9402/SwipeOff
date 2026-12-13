import Slider from '@react-native-community/slider';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { fonts, ThemeTokens } from '@/theme/tokens';

/** Rounds to the step and keeps the value within [min, max]. Non-numbers give min. */
export function clampSliderValue(value: number, min: number, max: number, step = 1): number {
  if (!Number.isFinite(value)) return min;
  const stepped = min + Math.round((value - min) / step) * step;
  return Math.min(max, Math.max(min, stepped));
}

type Props = {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  /** Turns the value into its display text, e.g. 10 → "10s". */
  format?: (value: number) => string;
  minLabel: string;
  maxLabel: string;
};

/**
 * The web slider draws its own thumb and track and takes these props (they
 * are not in the library's types): a 26px ice thumb with a 3px surface ring
 * and a 1px control-border outline, on a 6px track. Native keeps the platform
 * slider.
 */
function webSliderProps(t: ThemeTokens): object {
  if (Platform.OS !== 'web') return {};
  return {
    thumbSize: 26,
    trackHeight: 6,
    thumbStyle: {
      borderWidth: 3,
      borderColor: t.surface,
      boxShadow: `0 0 0 1px ${t.controlBorder}`,
      overflow: 'visible',
    },
  };
}

// Label and live value on one line, the slider under it, then the two ends.
export function ValueSlider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  format = String,
  minLabel,
  maxLabel,
}: Props) {
  const theme = useTheme();
  const styles = useThemedStyles(makeStyles);
  const shown = format(clampSliderValue(value, min, max, step));

  return (
    <View>
      <View style={styles.headRow}>
        <Text style={styles.label}>{label}</Text>
        {/* The slider itself announces its value; a live region here would
            repeat every step while dragging. */}
        <Text style={styles.value}>{shown}</Text>
      </View>
      <View style={styles.sliderBox}>
        <Slider
          style={styles.slider}
          minimumValue={min}
          maximumValue={max}
          step={step}
          value={value}
          onValueChange={(next) => onChange(clampSliderValue(next, min, max, step))}
          minimumTrackTintColor={theme.ice}
          maximumTrackTintColor={theme.track}
          thumbTintColor={theme.ice}
          {...webSliderProps(theme)}
          accessibilityLabel={label}
          accessibilityValue={{ min, max, now: value, text: shown }}
        />
      </View>
      <View style={styles.endsRow}>
        <Text style={styles.end}>{minLabel}</Text>
        <Text style={styles.end}>{maxLabel}</Text>
      </View>
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
  headRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
  },
  label: {
    fontFamily: fonts.medium,
    fontSize: 15,
    color: t.ink,
  },
  value: {
    fontFamily: fonts.semibold,
    fontSize: 22,
    color: t.ice,
  },
  // At least 44px tall so the thumb is easy to hit.
  sliderBox: {
    height: 44,
    justifyContent: 'center',
  },
  slider: {
    width: '100%',
    height: 44,
  },
  endsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  end: {
    fontFamily: fonts.regular,
    fontSize: 12,
    color: t.inkSubtle,
  },
});
