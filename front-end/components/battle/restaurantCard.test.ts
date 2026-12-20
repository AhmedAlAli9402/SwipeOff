import { countdownFraction } from '@/components/battle/CountdownBadge';
import {
  buildRestaurantVisuals,
  dishName,
  isLogoLikeImage,
  restaurantMetaLine,
} from '@/components/battle/restaurantCard';
import type { RestaurantImage } from '@/lib/api';

const img = (id: string, url: string, extra: Partial<RestaurantImage> = {}): RestaurantImage => ({
  id, url, isPrimary: false, order: 0, ...extra,
});

describe('dishName', () => {
  const attrs = { popular_dishes: [{ name: 'Adana Kebab' }, 'Mezze', { image: 'x.jpg' }] };

  it('uses the caption first', () => {
    expect(dishName({ caption: 'Beef Kabab' }, 0, attrs)).toBe('Beef Kabab');
  });
  it('falls back to the matching popular dish, by object or string', () => {
    expect(dishName({}, 0, attrs)).toBe('Adana Kebab');
    expect(dishName({ caption: '  ' }, 1, attrs)).toBe('Mezze');
  });
  it('hides the label rather than inventing one', () => {
    expect(dishName({}, 2, attrs)).toBeNull();
    expect(dishName({}, 5, attrs)).toBeNull();
    expect(dishName({}, 0, {})).toBeNull();
  });
});

describe('isLogoLikeImage', () => {
  it('treats seed covers and logo files as logos', () => {
    expect(isLogoLikeImage('https://api.test/assets/images/restaurants/healthy_calorie.jpg')).toBe(true);
    expect(isLogoLikeImage('/assets/images/restaurants/kfc.jpg')).toBe(true);
    expect(isLogoLikeImage('https://cdn.test/brand-logo.png')).toBe(true);
  });
  it('treats dish photos and other URLs as photos', () => {
    expect(isLogoLikeImage('/assets/images/restaurants/KFC/Chicken--Fillet.jpg')).toBe(false);
    expect(isLogoLikeImage('https://api.test/google-places/photo?name=x')).toBe(false);
    expect(isLogoLikeImage('https://cdn.test/catalogue.jpg')).toBe(false);
    expect(isLogoLikeImage(null)).toBe(false);
  });
});

describe('buildRestaurantVisuals', () => {
  const primary = 'https://api.test/hero.jpg';

  it('shows up to three dishes, skipping the primary and logos', () => {
    const gallery = [
      img('p', primary, { isPrimary: true }),
      img('l', 'https://api.test/assets/images/restaurants/kfc.jpg'),
      img('1', 'https://api.test/1.jpg', { caption: 'One' }),
      img('2', 'https://api.test/2.jpg'),
      img('3', 'https://api.test/3.jpg'),
      img('4', 'https://api.test/4.jpg'),
    ];
    const { hero, dishes } = buildRestaurantVisuals(primary, gallery, { popular_dishes: [{ name: 'A' }, { name: 'B' }] });
    expect(hero).toBe(primary);
    expect(dishes).toEqual([
      { image: 'https://api.test/1.jpg', name: 'One' },
      { image: 'https://api.test/2.jpg', name: 'B' },
      { image: 'https://api.test/3.jpg', name: null },
    ]);
  });

  it('does not pad when there are fewer than three dishes, and hides the strip with none', () => {
    expect(buildRestaurantVisuals(primary, [img('1', 'https://api.test/1.jpg')], {}).dishes).toHaveLength(1);
    expect(buildRestaurantVisuals(primary, [], {}).dishes).toEqual([]);
  });

  it('puts the first dish photo in place of a logo primary', () => {
    const logo = 'https://api.test/assets/images/restaurants/kfc.jpg';
    const gallery = [img('1', 'https://api.test/1.jpg', { caption: 'Fillet' }), img('2', 'https://api.test/2.jpg')];
    const { hero, dishes } = buildRestaurantVisuals(logo, gallery, {});
    expect(hero).toBe('https://api.test/1.jpg');
    expect(dishes.map((d) => d.image)).toEqual(['https://api.test/2.jpg']);
  });

  it('keeps a logo primary when there is no dish photo', () => {
    const logo = 'https://api.test/assets/images/restaurants/kfc.jpg';
    expect(buildRestaurantVisuals(logo, [], {}).hero).toBe(logo);
  });
});

describe('restaurantMetaLine', () => {
  it('joins only the parts that exist', () => {
    expect(restaurantMetaLine({ cuisines: ['lebanese_restaurant'], price: '$$', distance_km: 1.23 })).toBe('Lebanese · $$ · 1.2 km');
    expect(restaurantMetaLine({ cuisines: ['Restaurant', 'Burgers'], price_level: 1 })).toBe('Burgers · $');
    expect(restaurantMetaLine({ google_primary_type: 'pizza_restaurant' })).toBe('Pizza');
    expect(restaurantMetaLine({ distance_km: 0.4 })).toBe('400 m');
    expect(restaurantMetaLine({})).toBe('');
  });
});

describe('countdownFraction', () => {
  it('is the share of the round left, kept within 0–1', () => {
    expect(countdownFraction(7, 10)).toBeCloseTo(0.7);
    expect(countdownFraction(12, 10)).toBe(1);
    expect(countdownFraction(-1, 10)).toBe(0);
    expect(countdownFraction(5, 0)).toBe(0);
  });
});
