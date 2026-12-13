import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TextStyle,
  View,
} from 'react-native';

import { RestaurantListItem } from '@/lib/api';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { fonts, ThemeTokens } from '@/theme/tokens';

// React Native Web draws the browser's focus outline inside the field; the
// field's border shows focus instead. (Not in React Native's style types.)
const webNoOutline = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : null;

function normalise(text: string) {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/** Restaurants whose name contains the query, ignoring case and accents. */
export function filterRestaurants(items: RestaurantListItem[], query: string): RestaurantListItem[] {
  const q = normalise(query);
  if (!q) return items;
  return items.filter((item) => normalise(item.name).includes(q));
}

type Props = {
  visible: boolean;
  items: RestaurantListItem[];
  loading: boolean;
  error: string | null;
  selectedId: string | null;
  onSelect: (item: RestaurantListItem) => void;
  onClose: () => void;
  onRetry: () => void;
};

// A bottom sheet with a searchable list of restaurants, for picking the
// starting one.
export function RestaurantSearchSheet({
  visible,
  items,
  loading,
  error,
  selectedId,
  onSelect,
  onClose,
  onRetry,
}: Props) {
  const theme = useTheme();
  const styles = useThemedStyles(makeStyles);
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const shown = useMemo(() => filterRestaurants(items, query), [items, query]);

  useEffect(() => {
    if (!visible) setQuery('');
  }, [visible]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" accessibilityRole="button" />
        <View style={styles.sheet} accessibilityViewIsModal>
          <View style={styles.handle} />
          <View style={styles.headRow}>
            <Text style={styles.title} accessibilityRole="header">Choose a restaurant</Text>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={styles.close}
            >
              <MaterialCommunityIcons name="close" size={22} color={theme.ink} />
            </Pressable>
          </View>
          <View style={[styles.search, searchFocused && styles.searchFocused]}>
            <MaterialCommunityIcons name="magnify" size={20} color={theme.inkMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              placeholder="Search by name"
              placeholderTextColor={theme.inkSubtle}
              autoCorrect={false}
              autoCapitalize="none"
              accessibilityLabel="Search restaurants by name"
              style={[styles.searchInput, webNoOutline]}
            />
          </View>

          {loading ? (
            <View style={styles.state}>
              <ActivityIndicator color={theme.ice} />
            </View>
          ) : error ? (
            <View style={styles.state}>
              <Text style={styles.error}>{error}</Text>
              <Pressable onPress={onRetry} accessibilityRole="button" style={styles.retry}>
                <Text style={styles.retryText}>Try again</Text>
              </Pressable>
            </View>
          ) : (
            <FlatList
              data={shown}
              keyExtractor={(item) => item.id}
              keyboardShouldPersistTaps="handled"
              style={styles.list}
              ListEmptyComponent={(
                <View style={styles.state}>
                  <MaterialCommunityIcons name="store-search-outline" size={30} color={theme.inkMuted} />
                  <Text style={styles.empty}>{items.length ? 'No restaurant matches that name.' : 'No restaurants found.'}</Text>
                </View>
              )}
              renderItem={({ item }) => {
                const selected = item.id === selectedId;
                return (
                  <Pressable
                    onPress={() => onSelect(item)}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    style={({ pressed }) => [styles.row, selected && styles.rowSelected, pressed && styles.pressed]}
                  >
                    <View style={styles.rowText}>
                      <Text style={styles.rowName} numberOfLines={1}>{item.name}</Text>
                      {item.cuisines?.length ? (
                        <Text style={styles.rowMeta} numberOfLines={1}>{item.cuisines.slice(0, 3).join(' · ')}</Text>
                      ) : null}
                    </View>
                    {selected ? <MaterialCommunityIcons name="check" size={20} color={theme.ice} /> : null}
                  </Pressable>
                );
              }}
            />
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: t.scrim,
  },
  sheet: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    height: '80%',
    backgroundColor: t.bg,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingHorizontal: 20,
    paddingBottom: 24,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: t.line,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: t.line,
    marginTop: 8,
    marginBottom: 4,
  },
  headRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontFamily: fonts.semibold,
    fontSize: 18,
    color: t.ink,
  },
  close: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: t.controlBorder,
    backgroundColor: t.surface,
    paddingHorizontal: 14,
    marginTop: 4,
    marginBottom: 8,
  },
  // Focus shows on the field's border instead of the browser's inner outline.
  searchFocused: {
    borderColor: t.ice,
    borderWidth: 2,
    paddingHorizontal: 13,
  },
  searchInput: {
    flex: 1,
    height: '100%',
    fontFamily: fonts.regular,
    fontSize: 15,
    color: t.ink,
  },
  list: {
    flex: 1,
  },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    borderRadius: 14,
  },
  rowSelected: {
    backgroundColor: t.iceTint,
  },
  pressed: {
    opacity: 0.7,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  rowName: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: t.ink,
  },
  rowMeta: {
    fontFamily: fonts.regular,
    fontSize: 13,
    color: t.inkMuted,
    marginTop: 2,
  },
  state: {
    paddingVertical: 32,
    alignItems: 'center',
    gap: 10,
  },
  empty: {
    fontFamily: fonts.regular,
    fontSize: 14,
    color: t.inkMuted,
  },
  error: {
    fontFamily: fonts.regular,
    fontSize: 14,
    color: t.error,
    textAlign: 'center',
  },
  retry: {
    minHeight: 44,
    paddingHorizontal: 18,
    justifyContent: 'center',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: t.controlBorder,
  },
  retryText: {
    color: t.ink,
    fontFamily: fonts.semibold,
  },
});
