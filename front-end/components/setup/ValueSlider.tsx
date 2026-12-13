import Slider from '@react-native-community/slider';
import { StyleSheet, Text, View } from 'react-native';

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

// Label and live value on one line, the slider under it, then the meaning of
// either end.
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
        <Text style={styles.value} accessibilityLiveRegion="polite">{shown}</Text>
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
          maximumTrackTintColor={theme.line}
          thumbTintColor={theme.ice}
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
    fontSize: 15,
    fontWeight: '500',
    color: t.ink,
  },
  value: {
    fontFamily: fonts.display,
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
    fontSize: 12,
    color: t.inkSubtle,
  },
});
