import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { OptionTile } from '@/components/setup/OptionTile';
import { RestaurantSearchSheet } from '@/components/setup/RestaurantSearchSheet';
import { StepHeader } from '@/components/setup/StepHeader';
import { ValueSlider } from '@/components/setup/ValueSlider';
import { Domain, listRestaurants, RestaurantListItem } from '@/lib/api';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { fonts, ThemeTokens } from '@/theme/tokens';

export type RestaurantCategory = 'all' | 'dessert';
export type RestaurantStartMode = 'random' | 'pick';

export const TIMER_RANGE = { min: 5, max: 60, default: 10 } as const;
export const ROUNDS_RANGE = { min: 5, max: 25, default: 10 } as const;

export type FineTuneSettings = {
  timerSeconds: number;
  questionCount: number;
  restaurantCategory: RestaurantCategory;
  startMode: RestaurantStartMode;
  starterRestaurant: RestaurantListItem | null;
};

export const DEFAULT_FINE_TUNE: FineTuneSettings = {
  timerSeconds: TIMER_RANGE.default,
  questionCount: ROUNDS_RANGE.default,
  restaurantCategory: 'all',
  startMode: 'random',
  starterRestaurant: null,
};

/** Start needs a chosen restaurant when the user said they'd pick one. */
export function canStart(domain: Domain, settings: FineTuneSettings): boolean {
  return !(domain === 'restaurants' && settings.startMode === 'pick' && !settings.starterRestaurant);
}

type Props = {
  domain: Domain;
  settings: FineTuneSettings;
  onChange: (next: FineTuneSettings) => void;
  onBack: () => void;
  onStart: () => void;
  starting: boolean;
  error: string | null;
};

export function FineTune({ domain, settings, onChange, onBack, onStart, starting, error }: Props) {
  const theme = useTheme();
  const styles = useThemedStyles(makeStyles);
  const restaurants = domain === 'restaurants';
  const set = useCallback(
    (patch: Partial<FineTuneSettings>) => onChange({ ...settings, ...patch }),
    [onChange, settings],
  );

  const [sheetOpen, setSheetOpen] = useState(false);
  const [options, setOptions] = useState<RestaurantListItem[]>([]);
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const wantList = restaurants && settings.startMode === 'pick';
  const category = settings.restaurantCategory;

  useEffect(() => {
    if (!wantList) return undefined;
    let cancelled = false;
    setOptionsLoading(true);
    setOptionsError(null);
    listRestaurants(category)
      .then((items) => {
        if (!cancelled) setOptions(items);
      })
      .catch((err) => {
        if (!cancelled) {
          setOptions([]);
          setOptionsError(err instanceof Error ? err.message : 'Unable to load restaurants.');
        }
      })
      .finally(() => {
        if (!cancelled) setOptionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [wantList, category, reloadKey]);

  const startEnabled = canStart(domain, settings) && !starting;

  return (
    <View style={styles.screen}>
      <StepHeader step={3} onBack={onBack} />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {restaurants ? (
          <View style={styles.section}>
            <Text style={styles.sectionLabel} accessibilityRole="header">TYPE</Text>
            <View style={styles.tiles} accessibilityRole="radiogroup">
              <OptionTile
                icon="silverware-fork-knife"
                title="All food"
                subtitle="Every restaurant"
                selected={category === 'all'}
                onPress={() => set({ restaurantCategory: 'all', starterRestaurant: null })}
              />
              <OptionTile
                icon="cupcake"
                title="Dessert"
                subtitle="Cafés & sweets"
                selected={category === 'dessert'}
                onPress={() => set({ restaurantCategory: 'dessert', starterRestaurant: null })}
              />
            </View>
          </View>
        ) : null}

        <ValueSlider
          label="Seconds per round"
          value={settings.timerSeconds}
          min={TIMER_RANGE.min}
          max={TIMER_RANGE.max}
          onChange={(timerSeconds) => set({ timerSeconds })}
          format={(v) => `${v}s`}
          minLabel="5s · quick"
          maxLabel="60s · relaxed"
        />

        <ValueSlider
          label="Rounds"
          value={settings.questionCount}
          min={ROUNDS_RANGE.min}
          max={ROUNDS_RANGE.max}
          onChange={(questionCount) => set({ questionCount })}
          minLabel="5 · fast"
          maxLabel="25 · thorough"
        />

        {restaurants ? (
          <View style={styles.section}>
            <Text style={styles.sectionLabel} accessibilityRole="header">STARTING RESTAURANT</Text>
            <Text style={styles.explainer}>
              The first place you&apos;ll see. Later matchups stay close to it in style and price.
            </Text>
            <View style={styles.tiles} accessibilityRole="radiogroup">
              <OptionTile
                icon="shuffle-variant"
                title="Surprise me"
                subtitle="We pick it"
                selected={settings.startMode === 'random'}
                onPress={() => set({ startMode: 'random', starterRestaurant: null })}
              />
              <OptionTile
                icon="map-marker-radius-outline"
                title="I'll choose"
                subtitle="Start from a favourite"
                selected={settings.startMode === 'pick'}
                onPress={() => set({ startMode: 'pick' })}
              />
            </View>
            {settings.startMode === 'pick' ? (
              <Pressable
                onPress={() => setSheetOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={settings.starterRestaurant
                  ? `Starting restaurant: ${settings.starterRestaurant.name}. Change`
                  : 'Choose a restaurant'}
                style={({ pressed }) => [styles.pickRow, pressed && styles.pressed]}
              >
                <MaterialCommunityIcons name="storefront-outline" size={20} color={theme.ice} />
                <Text
                  style={[styles.pickText, !settings.starterRestaurant && styles.pickPlaceholder]}
                  numberOfLines={1}
                >
                  {settings.starterRestaurant?.name ?? 'Choose a restaurant'}
                </Text>
                <MaterialCommunityIcons name="chevron-right" size={22} color={theme.inkMuted} />
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </ScrollView>

      {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}
      <Pressable
        onPress={onStart}
        disabled={!startEnabled}
        accessibilityRole="button"
        accessibilityLabel="Start SwipeOff"
        accessibilityState={{ disabled: !startEnabled, busy: starting }}
        style={({ pressed }) => [
          styles.start,
          !startEnabled && !starting && styles.startDisabled,
          pressed && styles.pressed,
        ]}
      >
        {starting ? (
          <ActivityIndicator color={theme.onFire} />
        ) : (
          <Text style={styles.startText}>Start SwipeOff</Text>
        )}
      </Pressable>

      <RestaurantSearchSheet
        visible={sheetOpen}
        items={options}
        loading={optionsLoading}
        error={optionsError}
        selectedId={settings.starterRestaurant?.id ?? null}
        onSelect={(item) => {
          set({ starterRestaurant: item });
          setSheetOpen(false);
        }}
        onClose={() => setSheetOpen(false)}
        onRetry={() => setReloadKey((k) => k + 1)}
      />
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
  screen: {
    flex: 1,
    minHeight: 0,
    gap: 14,
  },
  scroll: {
    flex: 1,
  },
  content: {
    gap: 18,
    paddingBottom: 8,
  },
  section: {
    gap: 8,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 1,
    color: t.inkMuted,
  },
  explainer: {
    fontSize: 13,
    lineHeight: 18,
    color: t.inkMuted,
  },
  tiles: {
    flexDirection: 'row',
    gap: 12,
  },
  pickRow: {
    height: 48,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: t.line,
    backgroundColor: t.surface,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
  },
  pickText: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: t.ink,
  },
  pickPlaceholder: {
    color: t.ice,
  },
  pressed: {
    opacity: 0.8,
  },
  error: {
    color: t.fireText,
    fontSize: 14,
    textAlign: 'center',
  },
  start: {
    height: 58,
    borderRadius: 18,
    backgroundColor: t.fire,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startDisabled: {
    opacity: 0.45,
  },
  startText: {
    fontFamily: fonts.display,
    fontSize: 19,
    color: t.onFire,
  },
});
