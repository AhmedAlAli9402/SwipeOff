import {
  FlatList,
  NativeScrollEvent,
  NativeSyntheticEvent,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { sharedStyles } from '@/components/home/styles';
import { NEUTRAL_ACCENT, ICE_ACCENT, FIRE_ACCENT } from '@/components/home/theme';

export const NUMBER_PICKER_VISIBLE_ROWS = 8;
export const NUMBER_PICKER_ITEM_HEIGHT = 80;
export const NUMBER_PICKER_HIGHLIGHT_OFFSET = -8;

type NumberPickerProps = {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
  suffix?: string;
  active: boolean;
  variant: 'ice' | 'fire' | 'neutral';
};

export function NumberPicker({
  label,
  min,
  max,
  value,
  onChange,
  suffix = '',
  active,
  variant,
}: NumberPickerProps) {
  const accent = variant === 'fire'
    ? FIRE_ACCENT
    : variant === 'ice'
      ? ICE_ACCENT
      : NEUTRAL_ACCENT;
  const brightAccent = variant === 'fire'
    ? '#F47666'
    : variant === 'ice'
      ? '#D8FBFF'
      : '#FFF9EA';
  const highlightBorder = variant === 'fire'
    ? 'rgba(239,85,68,0.82)'
    : variant === 'ice'
      ? 'rgba(216,251,255,0.88)'
      : 'rgba(255,249,234,0.82)';
  const highlightFill = variant === 'fire'
    ? 'rgba(239,85,68,0.2)'
    : variant === 'ice'
      ? 'rgba(168,246,255,0.18)'
      : 'rgba(255,249,234,0.14)';

  const data = useMemo(() => {
    const items: number[] = [];
    for (let i = min; i <= max; i += 1) {
      items.push(i);
    }
    return items;
  }, [max, min]);

  const listRef = useRef<FlatList<number>>(null);
  const padding = ((NUMBER_PICKER_VISIBLE_ROWS - 1) / 2) * NUMBER_PICKER_ITEM_HEIGHT;

  useEffect(() => {
    if (!active) return;
    const index = data.indexOf(value);
    if (index >= 0) {
      requestAnimationFrame(() => {
        listRef.current?.scrollToOffset({
          offset: index * NUMBER_PICKER_ITEM_HEIGHT - NUMBER_PICKER_HIGHLIGHT_OFFSET,
          animated: false,
        });
      });
    }
  }, [active, data, value]);

  const handleMomentumEnd = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offset = event.nativeEvent.contentOffset.y;
    const index = Math.round((offset + NUMBER_PICKER_HIGHLIGHT_OFFSET) / NUMBER_PICKER_ITEM_HEIGHT);
    const nextValue = data[index];
    if (typeof nextValue === 'number' && nextValue !== value) {
      onChange(nextValue);
    }
  }, [data, onChange, value]);

  return (
    <View style={sharedStyles.pickerContainer}>
      <Text style={[sharedStyles.pickerLabel, { color: accent }]}>{label}</Text>
      <View style={sharedStyles.pickerWheel}>
        <FlatList
          ref={listRef}
          data={data}
          keyExtractor={(item) => item.toString()}
          renderItem={({ item }) => {
            const selected = item === value;
            return (
              <View style={[styles.pickerItem, selected && sharedStyles.pickerItemSelected]}>
                <Text style={[
                  styles.pickerItemText,
                  selected && styles.pickerItemTextSelected,
                  selected ? { color: brightAccent, textShadowColor: accent } : null,
                ]}
                >
                  {item}{suffix}
                </Text>
              </View>
            );
          }}
          showsVerticalScrollIndicator={false}
          snapToInterval={NUMBER_PICKER_ITEM_HEIGHT}
          decelerationRate="fast"
          onMomentumScrollEnd={handleMomentumEnd}
          getItemLayout={(_, index) => ({
            length: NUMBER_PICKER_ITEM_HEIGHT,
            offset: NUMBER_PICKER_ITEM_HEIGHT * index,
            index,
          })}
          contentContainerStyle={{
            paddingVertical: padding,
          }}
        />
        <View
          pointerEvents="none"
          style={[
            sharedStyles.pickerHighlight,
            {
              borderColor: highlightBorder,
              backgroundColor: highlightFill,
              shadowColor: accent,
            },
          ]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pickerItem: {
    height: NUMBER_PICKER_ITEM_HEIGHT,
    justifyContent: 'center',
    alignItems: 'center',
  },
  pickerItemText: {
    color: 'rgba(255,255,255,0.4)',
    fontSize: 28,
    fontFamily: 'FredokaOne_400Regular',
  },
  pickerItemTextSelected: {
    color: '#D8FBFF',
    fontSize: 38,
    textShadowColor: ICE_ACCENT,
    textShadowRadius: 12,
    textShadowOffset: { width: 0, height: 0 },
  },
});
