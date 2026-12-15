import { MaterialCommunityIcons } from '@expo/vector-icons';
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  BattleSettingsValue,
  canStart,
  RestaurantCategory,
  RestaurantStartMode,
  ROUNDS_RANGE,
  TIMER_RANGE,
  totalTimeText,
} from '@/components/setup/battleSettings';
import { InfoTip, InfoTipHost, useRepositionInfoTips } from '@/components/setup/InfoTip';
import { RestaurantSearchSheet } from '@/components/setup/RestaurantSearchSheet';
import { SegmentedToggle, SegmentOption } from '@/components/setup/SegmentedToggle';
import { StepHeader } from '@/components/setup/StepHeader';
import { ValueSlider } from '@/components/setup/ValueSlider';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { Domain, listRestaurants, RestaurantListItem } from '@/lib/api';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { fonts, ThemeTokens } from '@/theme/tokens';

export const FIRST_RESTAURANT_TIP =
  'The restaurant your first matchup starts with. Choose one you already like and the next matchups stay close to it in style and price, or leave it on Random.';

const FOOD_TYPES: readonly SegmentOption<RestaurantCategory>[] = [
  { value: 'all', label: 'All food', icon: 'silverware-fork-knife' },
  { value: 'dessert', label: 'Dessert', icon: 'cupcake' },
];

const START_MODES: readonly SegmentOption<RestaurantStartMode>[] = [
  { value: 'random', label: 'Random', icon: 'shuffle-variant' },
  { value: 'pick', label: 'Choose one', icon: 'map-marker-radius-outline' },
];

type Props = {
  domain: Domain;
  groupMode: boolean;
  settings: BattleSettingsValue;
  onChange: (next: BattleSettingsValue) => void;
  onBack: () => void;
  onStart: () => void;
  starting: boolean;
  error: string | null;
};

// Step 3 of setup: food type, pace and first restaurant on one screen, with
// Start pinned under them. Movies show only the pace.
export function BattleSettings(props: Props) {
  return (
    <InfoTipHost>
      <SettingsBody {...props} />
    </InfoTipHost>
  );
}

function SettingsBody({ domain, groupMode, settings, onChange, onBack, onStart, starting, error }: Props) {
  const theme = useTheme();
  const styles = useThemedStyles(makeStyles);
  const repositionTips = useRepositionInfoTips();
  const reduceMotion = useReducedMotion();
  const scrollRef = useRef<ScrollView>(null);
  const restaurants = domain === 'restaurants';
  const set = useCallback(
    (patch: Partial<BattleSettingsValue>) => onChange({ ...settings, ...patch }),
    [onChange, settings],
  );

  const [sheetOpen, setSheetOpen] = useState(false);
  const [options, setOptions] = useState<RestaurantListItem[]>([]);
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const choosing = restaurants && settings.startMode === 'pick';
  const category = settings.restaurantCategory;

  useEffect(() => {
    if (!choosing) return undefined;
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
  }, [choosing, category, reloadKey]);

  // "Choose one" adds the search row at the bottom of the list, which can be
  // below the fold: bring it into view. Not on the first render.
  const wasChoosing = useRef(choosing);
  useEffect(() => {
    if (choosing && !wasChoosing.current) {
      const id = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: !reduceMotion }), 60);
      wasChoosing.current = choosing;
      return () => clearTimeout(id);
    }
    wasChoosing.current = choosing;
    return undefined;
  }, [choosing, reduceMotion]);

  const ready = canStart(domain, settings);
  const needsRestaurant = choosing && !settings.starterRestaurant;

  return (
    <View style={styles.screen}>
      <StepHeader step={3} onBack={onBack} />

      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        onScroll={repositionTips}
        scrollEventThrottle={32}
      >
        <View style={styles.chips}>
          <Chip>{restaurants ? 'Restaurants' : 'Movies'}</Chip>
          <Chip>{groupMode ? 'Group' : 'Just me'}</Chip>
        </View>

        {restaurants ? (
          <Card title="Food type">
            <SegmentedToggle
              options={FOOD_TYPES}
              value={category}
              // Another type lists other restaurants, so a chosen one goes.
              onChange={(restaurantCategory) => set({ restaurantCategory, starterRestaurant: null })}
              accessibilityLabel="Food type"
              testID="food-type"
            />
          </Card>
        ) : null}

        <Card title="Pace" gap={14}>
          <ValueSlider
            label="Rounds"
            value={settings.questionCount}
            min={ROUNDS_RANGE.min}
            max={ROUNDS_RANGE.max}
            onChange={(questionCount) => set({ questionCount })}
            minLabel={String(ROUNDS_RANGE.min)}
            maxLabel={String(ROUNDS_RANGE.max)}
          />
          <ValueSlider
            label="Time to pick"
            value={settings.timerSeconds}
            min={TIMER_RANGE.min}
            max={TIMER_RANGE.max}
            onChange={(timerSeconds) => set({ timerSeconds })}
            format={(v) => `${v}s`}
            minLabel={`${TIMER_RANGE.min}s`}
            maxLabel={`${TIMER_RANGE.max}s`}
          />
          <View style={styles.total}>
            <MaterialCommunityIcons name="timer-outline" size={16} color={theme.inkMuted} />
            <Text style={styles.totalText} testID="total-time">
              {totalTimeText(settings.questionCount, settings.timerSeconds)}
            </Text>
          </View>
        </Card>

        {restaurants ? (
          <Card
            title="First restaurant"
            accessory={<InfoTip label="What is the first restaurant?" text={FIRST_RESTAURANT_TIP} />}
          >
            <SegmentedToggle
              options={START_MODES}
              value={settings.startMode}
              onChange={(startMode) => set({ startMode, starterRestaurant: null })}
              accessibilityLabel="First restaurant"
              testID="start-mode"
            />
            {choosing ? (
              <Pressable
                onPress={() => setSheetOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={settings.starterRestaurant
                  ? `First restaurant: ${settings.starterRestaurant.name}. Change`
                  : 'Search restaurants'}
                testID="search-restaurants"
                style={({ pressed }) => [styles.searchRow, pressed && styles.pressed]}
              >
                <MaterialCommunityIcons name="magnify" size={18} color={theme.ink} />
                <Text style={styles.searchText} numberOfLines={1}>
                  {settings.starterRestaurant?.name ?? 'Search restaurants'}
                </Text>
                <MaterialCommunityIcons name="chevron-right" size={18} color={theme.ink} />
              </Pressable>
            ) : null}
          </Card>
        ) : null}
      </ScrollView>

      <View style={styles.footer}>
        {needsRestaurant ? (
          <View style={styles.helper} accessibilityLiveRegion="polite" role="status">
            <MaterialCommunityIcons name="map-marker-outline" size={16} color={theme.inkMuted} />
            <Text style={styles.helperText}>Choose a restaurant to start</Text>
          </View>
        ) : null}
        {error ? (
          <View style={styles.errorBox} accessibilityLiveRegion="polite" role="alert">
            <MaterialCommunityIcons name="alert-circle-outline" size={18} color={theme.error} />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}
        <StartButton ready={ready} starting={starting} onStart={onStart} />
      </View>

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

function Chip({ children }: { children: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.chip}>
      <Text style={styles.chipText}>{children}</Text>
    </View>
  );
}

function Card({
  title,
  accessory,
  gap = 12,
  children,
}: {
  title: string;
  accessory?: ReactNode;
  gap?: number;
  children: ReactNode;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.card, { gap }]}>
      <View style={styles.cardTitleRow}>
        <Text style={styles.cardTitle} accessibilityRole="header">{title}</Text>
        {accessory}
      </View>
      {children}
    </View>
  );
}

function StartButton({ ready, starting, onStart }: { ready: boolean; starting: boolean; onStart: () => void }) {
  const theme = useTheme();
  const styles = useThemedStyles(makeStyles);
  const disabled = !ready;
  const ink = disabled ? theme.disabledInk : theme.onIce;
  return (
    <Pressable
      onPress={() => {
        if (!disabled && !starting) onStart();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel="Start SwipeOff"
      accessibilityState={{ disabled, busy: starting }}
      testID="start-button"
      style={({ pressed }) => [
        styles.start,
        disabled ? styles.startDisabled : styles.startEnabled,
        pressed && !disabled && !starting && styles.startPressed,
      ]}
    >
      {starting ? (
        <ActivityIndicator color={theme.onIce} />
      ) : (
        <>
          <MaterialCommunityIcons name="sword-cross" size={20} color={ink} />
          <Text style={[styles.startText, { color: ink }]}>Start SwipeOff</Text>
        </>
      )}
    </Pressable>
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
    gap: 14,
    paddingBottom: 8,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    minHeight: 32,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: t.divider,
    backgroundColor: t.surface,
    justifyContent: 'center',
  },
  chipText: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: t.inkMuted,
  },
  card: {
    backgroundColor: t.surface,
    borderWidth: 1,
    borderColor: t.divider,
    borderRadius: 20,
    padding: 16,
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  cardTitle: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: t.ink,
  },
  total: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: t.divider,
  },
  totalText: {
    fontFamily: fonts.regular,
    fontSize: 13,
    color: t.inkMuted,
  },
  searchRow: {
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: t.controlBorder,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
  },
  searchText: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 15,
    color: t.ink,
  },
  pressed: {
    opacity: 0.75,
  },
  footer: {
    gap: 10,
    paddingTop: 12,
    backgroundColor: t.bg,
  },
  helper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  helperText: {
    fontFamily: fonts.regular,
    fontSize: 13,
    color: t.inkMuted,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.error,
    backgroundColor: t.errorTint,
  },
  errorText: {
    flex: 1,
    fontFamily: fonts.regular,
    fontSize: 14,
    color: t.error,
  },
  start: {
    minHeight: 56,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  startEnabled: {
    backgroundColor: t.ice,
  },
  startDisabled: {
    backgroundColor: t.disabledBg,
  },
  startPressed: {
    transform: [{ scale: 0.98 }],
  },
  startText: {
    fontFamily: fonts.semibold,
    fontSize: 17,
  },
});
