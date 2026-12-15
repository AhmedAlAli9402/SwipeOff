import { Image } from 'expo-image';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import { useEffect, useMemo, useState } from 'react';

import { cachedRestaurantGallery, loadRestaurantGallery, resolveMediaUrl } from '@/components/battle/media';
import { buildRestaurantVisuals, restaurantMetaLine } from '@/components/battle/restaurantCard';
import { BattleCardProps } from '@/components/battle/types';
import type { RestaurantImage } from '@/lib/api';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { fonts, ThemeTokens } from '@/theme/tokens';

// The inside of a restaurant battle card; battle.tsx draws the frame. Hero
// photo, the name (the most prominent text), a meta line, then up to three
// named dishes. Nothing moves.
export function RestaurantBattleCard({ choice, layout }: BattleCardProps) {
  const theme = useTheme();
  const styles = useThemedStyles(makeStyles);
  const ice = layout === 'battleTop';
  const attrs = useMemo<Record<string, unknown>>(
    () => (choice.attributes ?? {}) as Record<string, unknown>,
    [choice.attributes],
  );
  const primary = useMemo(() => resolveMediaUrl(choice.mediaPrimary), [choice.mediaPrimary]);
  const [gallery, setGallery] = useState<RestaurantImage[]>(() => cachedRestaurantGallery(choice.itemId) ?? []);
  const [heroFailed, setHeroFailed] = useState(false);

  useEffect(() => {
    setGallery(cachedRestaurantGallery(choice.itemId) ?? []);
    if (!choice.itemId) return undefined;
    let active = true;
    loadRestaurantGallery(choice.itemId).then((images) => {
      if (active) setGallery(images);
    });
    return () => {
      active = false;
    };
  }, [choice.itemId]);

  const { hero, dishes } = useMemo(
    () => buildRestaurantVisuals(primary, gallery, attrs),
    [attrs, gallery, primary],
  );
  useEffect(() => {
    setHeroFailed(false);
  }, [hero]);
  const meta = useMemo(() => restaurantMetaLine(attrs), [attrs]);

  return (
    <View style={styles.card}>
      {/* Photos take no pointer events: on web an <img> under the pointer
          swallowed the drag, so a swipe starting on a photo did nothing. */}
      <View style={styles.hero} pointerEvents="none">
        {hero && !heroFailed ? (
          <Image
            source={{ uri: hero }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            cachePolicy="memory-disk"
            recyclingKey={`${choice.itemId}:${hero}`}
            transition={0}
            priority="high"
            accessibilityIgnoresInvertColors
            onError={() => setHeroFailed(true)}
          />
        ) : (
          <View style={styles.heroFallback}>
            <MaterialCommunityIcons name="silverware-fork-knife" size={36} color={theme.inkSubtle} />
          </View>
        )}
      </View>
      <View style={styles.text}>
        <Text
          style={[styles.name, { color: ice ? theme.iceTitle : theme.fireTitle }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          accessibilityRole="header"
        >
          {choice.title}
        </Text>
        {meta ? <Text style={styles.meta} numberOfLines={1}>{meta}</Text> : null}
      </View>
      {dishes.length > 0 ? (
        <View style={styles.dishes} pointerEvents="none">
          {dishes.map((dish) => (
            <View key={dish.image} style={styles.dish}>
              <Image
                source={{ uri: dish.image }}
                style={styles.dishImage}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={0}
                accessibilityLabel={dish.name ?? undefined}
              />
              {dish.name ? <Text style={styles.dishName} numberOfLines={1}>{dish.name}</Text> : null}
            </View>
          ))}
          {/* Keeps one or two dishes at a third of the width each. */}
          {Array.from({ length: 3 - dishes.length }, (_, i) => <View key={`gap-${i}`} style={styles.dish} />)}
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
  card: {
    flex: 1,
    minHeight: 0,
    gap: 8,
  },
  hero: {
    flex: 1,
    minHeight: 0,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: t.surface,
  },
  heroFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    paddingHorizontal: 6,
    gap: 2,
  },
  name: {
    fontFamily: fonts.display,
    fontSize: 28,
    lineHeight: 29.4,
  },
  meta: {
    fontSize: 13,
    color: t.inkMuted,
  },
  dishes: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 2,
    paddingBottom: 2,
  },
  dish: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  dishImage: {
    height: 52,
    borderRadius: 10,
    backgroundColor: t.surface,
  },
  dishName: {
    fontSize: 12,
    fontWeight: '500',
    color: t.ink,
  },
});
