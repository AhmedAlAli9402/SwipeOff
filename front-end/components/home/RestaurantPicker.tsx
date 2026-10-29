import {
  FlatList,
  NativeScrollEvent,
  NativeSyntheticEvent,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef } from 'react';

import { RestaurantListItem } from '@/lib/api';
import {
  NUMBER_PICKER_VISIBLE_ROWS,
  NUMBER_PICKER_ITEM_HEIGHT,
  NUMBER_PICKER_HIGHLIGHT_OFFSET,
} from '@/components/home/NumberPicker';
import { sharedStyles } from '@/components/home/styles';
import { TEXT_MUTED, ICE_ACCENT, FIRE_ACCENT } from '@/components/home/theme';

type RestaurantPickerProps = {
  items: RestaurantListItem[];
  value: string | null;
  onChange: (value: string) => void;
  active: boolean;
};

export function RestaurantPicker({
  items,
  value,
  onChange,
  active,
}: RestaurantPickerProps) {
  const listRef = useRef<FlatList<RestaurantListItem>>(null);
  const padding = ((NUMBER_PICKER_VISIBLE_ROWS - 1) / 2) * NUMBER_PICKER_ITEM_HEIGHT;
  const selectedIndex = value ? items.findIndex((item) => item.id === value) : -1;

  useEffect(() => {
    if (!active || selectedIndex < 0) return;
    requestAnimationFrame(() => {
      listRef.current?.scrollToOffset({
        offset: selectedIndex * NUMBER_PICKER_ITEM_HEIGHT - NUMBER_PICKER_HIGHLIGHT_OFFSET,
        animated: false,
      });
    });
  }, [active, selectedIndex]);

  const handleMomentumEnd = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offset = event.nativeEvent.contentOffset.y;
    const index = Math.round((offset + NUMBER_PICKER_HIGHLIGHT_OFFSET) / NUMBER_PICKER_ITEM_HEIGHT);
    const nextValue = items[index]?.id;
    if (nextValue && nextValue !== value) {
      onChange(nextValue);
    }
  }, [items, onChange, value]);

  if (items.length === 0) {
    return (
      <View style={styles.restaurantEmptyState}>
        <MaterialCommunityIcons name="store-search-outline" size={34} color={ICE_ACCENT} />
        <Text style={styles.restaurantEmptyText}>No restaurants found.</Text>
      </View>
    );
  }

  return (
    <View style={sharedStyles.pickerContainer}>
      <Text style={[sharedStyles.pickerLabel, { color: ICE_ACCENT }]}>Restaurant</Text>
      <View style={[sharedStyles.pickerWheel, styles.restaurantWheel]}>
        <FlatList
          ref={listRef}
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => {
            const selected = item.id === value;
            const subtitle = item.cuisines?.slice(0, 3).join(' • ') || 'Restaurant';
            return (
              <View style={[styles.restaurantPickerItem, selected && sharedStyles.pickerItemSelected]}>
                <Text
                  style={[
                    styles.restaurantPickerName,
                    selected ? styles.restaurantPickerNameSelected : null,
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {item.name}
                </Text>
                <Text
                  style={[
                    styles.restaurantPickerMeta,
                    selected ? styles.restaurantPickerMetaSelected : null,
                  ]}
                  numberOfLines={1}
                >
                  {subtitle}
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
            styles.restaurantPickerHighlight,
          ]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  restaurantWheel: {
    maxWidth: 330,
  },
  restaurantPickerHighlight: {
    borderColor: 'rgba(239,85,68,0.82)',
    backgroundColor: 'rgba(239,85,68,0.18)',
    shadowColor: FIRE_ACCENT,
  },
  restaurantPickerItem: {
    height: NUMBER_PICKER_ITEM_HEIGHT,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 18,
  },
  restaurantPickerName: {
    color: 'rgba(255,255,255,0.42)',
    fontSize: 18,
    fontFamily: 'FredokaOne_400Regular',
    maxWidth: '100%',
  },
  restaurantPickerNameSelected: {
    color: '#FFF3EA',
    fontSize: 23,
    textShadowColor: FIRE_ACCENT,
    textShadowRadius: 12,
    textShadowOffset: { width: 0, height: 0 },
  },
  restaurantPickerMeta: {
    color: 'rgba(255,255,255,0.26)',
    fontSize: 11,
    fontFamily: 'FredokaOne_400Regular',
    marginTop: 4,
    maxWidth: '100%',
  },
  restaurantPickerMetaSelected: {
    color: 'rgba(255,255,255,0.74)',
  },
  restaurantEmptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  restaurantEmptyText: {
    color: TEXT_MUTED,
    fontSize: 14,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
  },
});
