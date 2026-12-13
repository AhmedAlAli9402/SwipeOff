import { Image } from 'expo-image';

import { API_BASE_URL, ChoiceItem, getRestaurantImages, RestaurantImage } from '@/lib/api';

// A restaurant's gallery, with URLs already resolved. One request per
// restaurant, shared by the preloader and the card.
const RESTAURANT_GALLERY_CACHE: Record<string, RestaurantImage[]> = {};

const RESTAURANT_GALLERY_PENDING_CACHE: Record<string, Promise<RestaurantImage[]>> = {};

export function cachedRestaurantGallery(restaurantId: string): RestaurantImage[] | undefined {
  return RESTAURANT_GALLERY_CACHE[restaurantId];
}

export async function loadRestaurantGallery(restaurantId: string): Promise<RestaurantImage[]> {
  const cached = RESTAURANT_GALLERY_CACHE[restaurantId];
  if (cached) {
    return cached;
  }
  const pending = RESTAURANT_GALLERY_PENDING_CACHE[restaurantId];
  if (pending) {
    return pending;
  }

  const request = getRestaurantImages(restaurantId)
    .then((images) => {
      const resolved = images
        .map((image) => ({ ...image, url: resolveMediaUrl(image.url) ?? '' }))
        .filter((image) => Boolean(image.url));
      RESTAURANT_GALLERY_CACHE[restaurantId] = resolved;
      return resolved;
    })
    .catch(() => {
      RESTAURANT_GALLERY_CACHE[restaurantId] = [];
      return [];
    })
    .finally(() => {
      delete RESTAURANT_GALLERY_PENDING_CACHE[restaurantId];
    });

  RESTAURANT_GALLERY_PENDING_CACHE[restaurantId] = request;
  return request;
}

export async function loadRestaurantGalleryUris(restaurantId: string): Promise<string[]> {
  const images = await loadRestaurantGallery(restaurantId);
  return images.map((image) => image.url);
}

export async function preloadRestaurantChoiceImages(choice: ChoiceItem): Promise<void> {
  const primary = resolveMediaUrl(choice.mediaPrimary);
  const galleryUris = await loadRestaurantGalleryUris(choice.itemId);
  const uris = Array.from(new Set([
    primary,
    ...galleryUris,
  ].filter((uri): uri is string => Boolean(uri)))).slice(0, 7);

  if (uris.length > 0) {
    await Image.prefetch(uris, { cachePolicy: 'memory-disk' }).catch(() => false);
  }
}

export function resolveMediaUrl(value?: string | null): string | null {
  if (!value) {
    return null;
  }
  if (/^https?:/i.test(value)) {
    return value;
  }
  if (value.startsWith('/')) {
    return `${API_BASE_URL}${value}`;
  }
  return `${API_BASE_URL}/${value}`;
}
