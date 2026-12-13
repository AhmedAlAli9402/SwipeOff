// What a restaurant battle card shows: the hero photo, the meta line and up to
// three named dishes. Pure functions, so they can be tested without a screen.

import type { RestaurantImage } from '@/lib/api';

export type Dish = {
  image: string;
  /** Dish name, or null to show the photo without a label. Never "Dish 1". */
  name: string | null;
};

export const MAX_DISHES = 3;

/**
 * Seed covers sit directly under /assets/images/restaurants/ and are logos
 * (healthy_calorie.jpg); dish photos sit one folder down. Anything named like
 * a logo counts too.
 */
export function isLogoLikeImage(url: string | null | undefined): boolean {
  if (!url) return false;
  let path = url;
  try {
    path = new URL(url, 'http://local').pathname;
  } catch {
    // Not a URL; test the raw string.
  }
  if (/\/assets\/images\/restaurants\/[^/]+$/i.test(path)) return true;
  const file = path.split('/').pop() ?? '';
  return /(^|[^a-z])logo([^a-z]|$)/i.test(file);
}

function popularDishNames(attrs: Record<string, unknown>): (string | null)[] {
  const raw = attrs['popular_dishes'] ?? attrs['popularDishes'];
  if (!Array.isArray(raw)) return [];
  return raw.map((entry) => {
    if (typeof entry === 'string') return entry.trim() || null;
    if (entry && typeof entry === 'object') {
      const name = (entry as Record<string, unknown>)['name'];
      return typeof name === 'string' && name.trim() ? name.trim() : null;
    }
    return null;
  });
}

/**
 * A dish's label: its caption, else the matching popular_dishes entry, else
 * none (the label is hidden).
 */
export function dishName(
  image: Pick<RestaurantImage, 'caption'>,
  index: number,
  attrs: Record<string, unknown>,
): string | null {
  const caption = image.caption?.trim();
  if (caption) return caption;
  return popularDishNames(attrs)[index] ?? null;
}

/**
 * The hero photo and the dish strip. Dish photos are the gallery images that
 * are not the primary and not logos. When the primary looks like a logo and a
 * dish photo exists, the first dish photo becomes the hero instead (and is
 * left out of the strip).
 */
export function buildRestaurantVisuals(
  primary: string | null,
  gallery: RestaurantImage[],
  attrs: Record<string, unknown>,
): { hero: string | null; dishes: Dish[] } {
  const dishImages = gallery.filter((image) => (
    image.url && !image.isPrimary && image.url !== primary && !isLogoLikeImage(image.url)
  ));
  const dishes = dishImages.map((image, index) => ({
    image: image.url,
    name: dishName(image, index, attrs),
  }));
  if ((!primary || isLogoLikeImage(primary)) && dishes.length > 0) {
    return { hero: dishes[0].image, dishes: dishes.slice(1, 1 + MAX_DISHES) };
  }
  return { hero: primary, dishes: dishes.slice(0, MAX_DISHES) };
}

const GENERIC_TAGS = new Set(['Establishment', 'Food', 'Point Of Interest', 'Restaurant']);

function formatDescriptor(value: string): string | null {
  const spaced = value
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/ restaurant$/i, '');
  if (!spaced || GENERIC_TAGS.has(spaced)) return null;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function cuisineLabel(attrs: Record<string, unknown>): string | null {
  const cuisines = Array.isArray(attrs['cuisines']) ? attrs['cuisines'] : [];
  for (const cuisine of cuisines) {
    if (typeof cuisine === 'string') {
      const label = formatDescriptor(cuisine);
      if (label) return label;
    }
  }
  for (const key of ['google_primary_type_display_name', 'google_primary_type']) {
    const value = attrs[key];
    if (typeof value === 'string') {
      const label = formatDescriptor(value);
      if (label) return label;
    }
  }
  return null;
}

function priceLabel(attrs: Record<string, unknown>): string | null {
  const price = attrs['price'];
  if (typeof price === 'string' && price.trim()) return price.trim();
  const level = attrs['price_level'];
  if (typeof level === 'number' && level >= 1 && level <= 4) return '$'.repeat(Math.round(level));
  return null;
}

function distanceLabel(attrs: Record<string, unknown>): string | null {
  const km = attrs['distance_km'];
  if (typeof km !== 'number' || !Number.isFinite(km) || km < 0) return null;
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
}

/** "Turkish · $$ · 1.2 km", with only the parts that exist. */
export function restaurantMetaLine(attrs: Record<string, unknown>): string {
  return [cuisineLabel(attrs), priceLabel(attrs), distanceLabel(attrs)]
    .filter((part): part is string => Boolean(part))
    .join(' · ');
}
