// The battle settings screen's rules, kept apart from its layout so they can
// be tested on their own.
import { clampSliderValue } from '@/components/setup/ValueSlider';
import type { CreateSessionOptions, Domain, RestaurantListItem } from '@/lib/api';

export type RestaurantCategory = 'all' | 'dessert';
/** 'random' lets the server pick the first restaurant; 'pick' uses the user's. */
export type RestaurantStartMode = 'random' | 'pick';

export const TIMER_RANGE = { min: 5, max: 60, default: 10 } as const;
export const ROUNDS_RANGE = { min: 5, max: 25, default: 10 } as const;

export type BattleSettingsValue = {
  timerSeconds: number;
  questionCount: number;
  restaurantCategory: RestaurantCategory;
  startMode: RestaurantStartMode;
  starterRestaurant: RestaurantListItem | null;
};

export const DEFAULT_BATTLE_SETTINGS: BattleSettingsValue = {
  timerSeconds: TIMER_RANGE.default,
  questionCount: ROUNDS_RANGE.default,
  restaurantCategory: 'all',
  startMode: 'random',
  starterRestaurant: null,
};

/** Start needs a chosen restaurant when the user said they'd choose one. */
export function canStart(domain: Domain, settings: BattleSettingsValue): boolean {
  return !(domain === 'restaurants' && settings.startMode === 'pick' && !settings.starterRestaurant);
}

/**
 * "At most 1 min 40 s in total" for rounds × seconds, leaving out a zero
 * minutes or seconds part.
 */
export function totalTimeText(rounds: number, seconds: number): string {
  const total = Math.max(0, Math.round(rounds) * Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  const parts = [m ? `${m} min` : '', s || !m ? `${s} s` : ''].filter(Boolean);
  return `At most ${parts.join(' ')} in total`;
}

/**
 * The createSession options for these settings. Movies send no restaurant
 * fields, and Random sends no starter restaurant.
 */
export function sessionOptions(
  domain: Domain,
  groupMode: boolean,
  settings: BattleSettingsValue,
): CreateSessionOptions {
  const options: CreateSessionOptions = {
    timerSeconds: clampSliderValue(settings.timerSeconds, TIMER_RANGE.min, TIMER_RANGE.max),
    questionCount: clampSliderValue(settings.questionCount, ROUNDS_RANGE.min, ROUNDS_RANGE.max),
    groupMode,
  };
  if (domain === 'restaurants') {
    options.restaurantCategory = settings.restaurantCategory;
    if (settings.startMode === 'pick' && settings.starterRestaurant) {
      options.starterRestaurantId = settings.starterRestaurant.id;
    }
  }
  return options;
}
