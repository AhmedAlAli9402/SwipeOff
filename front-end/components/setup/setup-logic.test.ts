import { canStart, DEFAULT_BATTLE_SETTINGS } from '@/components/setup/battleSettings';
import { filterRestaurants } from '@/components/setup/RestaurantSearchSheet';
import { clampSliderValue } from '@/components/setup/ValueSlider';
import type { RestaurantListItem } from '@/lib/api';

describe('clampSliderValue', () => {
  it('keeps values within the range', () => {
    expect(clampSliderValue(3, 5, 60)).toBe(5);
    expect(clampSliderValue(61, 5, 60)).toBe(60);
    expect(clampSliderValue(30, 5, 60)).toBe(30);
  });
  it('rounds to the step', () => {
    expect(clampSliderValue(10.4, 5, 60)).toBe(10);
    expect(clampSliderValue(10.6, 5, 60)).toBe(11);
    expect(clampSliderValue(12, 5, 25, 5)).toBe(10);
  });
  it('turns non-numbers into the minimum', () => {
    expect(clampSliderValue(Number.NaN, 5, 25)).toBe(5);
    expect(clampSliderValue(Number.POSITIVE_INFINITY, 5, 25)).toBe(5);
  });
});

describe('canStart', () => {
  const place: RestaurantListItem = { id: 'r1', name: 'Tren', cuisines: [] };
  it('needs a restaurant when the user chose to pick one', () => {
    expect(canStart('restaurants', { ...DEFAULT_BATTLE_SETTINGS, startMode: 'pick' })).toBe(false);
    expect(canStart('restaurants', { ...DEFAULT_BATTLE_SETTINGS, startMode: 'pick', starterRestaurant: place })).toBe(true);
  });
  it('is always allowed for a random start and for movies', () => {
    expect(canStart('restaurants', DEFAULT_BATTLE_SETTINGS)).toBe(true);
    expect(canStart('movies', { ...DEFAULT_BATTLE_SETTINGS, startMode: 'pick' })).toBe(true);
  });
});

describe('filterRestaurants', () => {
  const items: RestaurantListItem[] = [
    { id: '1', name: 'Tren Tren', cuisines: [] },
    { id: '2', name: 'Café Crème', cuisines: [] },
    { id: '3', name: 'Burger Hub', cuisines: [] },
  ];
  it('matches part of a name, ignoring case and accents', () => {
    expect(filterRestaurants(items, 'tren').map((i) => i.id)).toEqual(['1']);
    expect(filterRestaurants(items, 'CAFE cr').map((i) => i.id)).toEqual(['2']);
  });
  it('returns everything for an empty query and nothing for no match', () => {
    expect(filterRestaurants(items, '  ')).toHaveLength(3);
    expect(filterRestaurants(items, 'sushi')).toHaveLength(0);
  });
});
