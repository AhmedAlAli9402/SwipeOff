import { useCallback, useMemo, useState } from 'react';
import { LayoutChangeEvent, PanResponder, StyleSheet, View } from 'react-native';

const THUMB_SIZE = 28;
const TRACK_HEIGHT = 6;

interface SliderControlProps {
  min: number;
  max: number;
  step?: number;
  value: number;
  onChange: (value: number) => void;
  minimumTrackTintColor?: string;
  maximumTrackTintColor?: string;
  thumbColor?: string;
}

export default function SliderControl({
  min,
  max,
  step = 1,
  value,
  onChange,
  minimumTrackTintColor = '#007AFF',
  maximumTrackTintColor = '#D1D1D6',
  thumbColor = '#FFFFFF',
}: SliderControlProps) {
  const [trackWidth, setTrackWidth] = useState(0);

  const range = max - min <= 0 ? 1 : max - min;
  const clampedValue = Math.min(max, Math.max(min, value));
  const ratio = range === 0 ? 0 : (clampedValue - min) / range;
  const position = trackWidth * ratio;
  const thumbTranslate = useMemo(() => {
    const center = position - THUMB_SIZE / 2;
    if (trackWidth <= 0) { return -THUMB_SIZE / 2; }
    return Math.min(trackWidth - THUMB_SIZE / 2, Math.max(-THUMB_SIZE / 2, center));
  }, [position, trackWidth]);

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    setTrackWidth(event.nativeEvent.layout.width);
  }, []);

  const snapToStep = useCallback((raw: number) => {
    if (step <= 0) return raw;
    const steps = Math.round((raw - min) / step);
    return min + steps * step;
  }, [min, step]);

  const updateValueFromLocation = useCallback((locationX: number) => {
    if (trackWidth <= 0) return;
    const clamped = Math.min(trackWidth, Math.max(0, locationX));
    const target = min + (clamped / trackWidth) * range;
    const snapped = Math.min(max, Math.max(min, snapToStep(target)));
    if (snapped !== value) {
      onChange(snapped);
    }
  }, [trackWidth, range, min, max, snapToStep, onChange, value]);

  const panResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onStartShouldSetPanResponderCapture: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (evt) => updateValueFromLocation(evt.nativeEvent.locationX),
    onPanResponderMove: (evt) => updateValueFromLocation(evt.nativeEvent.locationX),
  }), [updateValueFromLocation]);

  const activeTrackWidth = useMemo(() => {
    if (trackWidth <= 0) return 0;
    return Math.min(trackWidth, Math.max(0, position));
  }, [trackWidth, position]);

  return (
    <View
      style={styles.trackContainer}
      onLayout={handleLayout}
      {...panResponder.panHandlers}
    >
      <View style={[styles.track, { backgroundColor: maximumTrackTintColor }]} />
      <View style={[styles.track, styles.activeTrack, { backgroundColor: minimumTrackTintColor, width: activeTrackWidth }]} />
      <View style={[styles.thumb, { backgroundColor: thumbColor, transform: [{ translateX: thumbTranslate }] }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  trackContainer: {
    width: '100%',
    height: THUMB_SIZE,
    justifyContent: 'center',
    position: 'relative',
  },
  track: {
    position: 'absolute',
    height: TRACK_HEIGHT,
    borderRadius: TRACK_HEIGHT / 2,
    width: '100%',
    alignSelf: 'center',
  },
  activeTrack: {
    width: 0,
  },
  thumb: {
    position: 'absolute',
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
});
