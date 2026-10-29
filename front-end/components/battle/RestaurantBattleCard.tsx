import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';

import { loadRestaurantGalleryUris, resolveMediaUrl } from '@/components/battle/media';
import { sharedStyles } from '@/components/battle/styles';
import { BattleCardProps } from '@/components/battle/types';

const DISH_CARD_WIDTH = 86;
const DISH_CARD_GAP = 8;

type DishPreview = {
  name: string;
  image?: string | null;
};

export function RestaurantBattleCard({ choice, layout }: BattleCardProps) {
  const isTop = layout === 'battleTop';
  const attrs = useMemo<Record<string, unknown>>(
    () => (choice.attributes ?? {}) as Record<string, unknown>,
    [choice.attributes],
  );
  const cuisines = useMemo(() => {
    const raw = attrs['cuisines'];
    if (!Array.isArray(raw)) return [];
    return raw.filter((item): item is string => typeof item === 'string');
  }, [attrs]);

  const price = typeof attrs['price'] === 'string' ? attrs['price'] : null;
  const ratingAttr = typeof attrs['rating'] === 'number' ? attrs['rating'] : null;
  const descriptionLines = useMemo(
    () => buildRestaurantDescriptions(cuisines, attrs, ratingAttr),
    [attrs, cuisines, ratingAttr],
  );
  const heroImage = useMemo(() => resolveMediaUrl(choice.mediaPrimary), [choice.mediaPrimary]);
  const [galleryUris, setGalleryUris] = useState<string[]>([]);

  useEffect(() => {
    if (!choice.itemId) {
      setGalleryUris([]);
      return;
    }
    let active = true;
    loadRestaurantGalleryUris(choice.itemId)
      .then((uris) => {
        if (active) {
          setGalleryUris(uris);
        }
      })
      .catch(() => {
        if (active) {
          setGalleryUris([]);
        }
      });
    return () => {
      active = false;
    };
  }, [choice.itemId]);

  const extractedDishes = useMemo(() => {
    const potentials = attrs['popular_dishes'] ?? attrs['popularDishes'];
    if (!Array.isArray(potentials)) {
      return [];
    }
    return potentials
      .map((entry): DishPreview | null => {
        if (typeof entry === 'string') {
          return {
            name: entry,
            image: resolveMediaUrl(choice.mediaPrimary),
          };
        }
        if (entry && typeof entry === 'object') {
          const maybeRecord = entry as Record<string, unknown>;
          const name = typeof maybeRecord['name'] === 'string' ? maybeRecord['name'] : 'Dish';
          const image = typeof maybeRecord['image'] === 'string'
            ? resolveMediaUrl(maybeRecord['image'])
            : resolveMediaUrl(choice.mediaPrimary);
          return {
            name,
            image,
          };
        }
        return null;
      })
      .filter((item): item is DishPreview => Boolean(item));
  }, [attrs, choice.mediaPrimary]);

  const galleryPreviews = useMemo<DishPreview[]>(() => (
    galleryUris.map((uri, index) => ({
      name: `Dish ${index + 1}`,
      image: uri,
    }))
  ), [galleryUris]);

  const fallbackDishes = useMemo<DishPreview[]>(() => {
    const primaryImage = resolveMediaUrl(choice.mediaPrimary);
    return primaryImage ? [
      { name: 'Featured dish', image: primaryImage },
      { name: 'Popular dish', image: primaryImage },
      { name: 'Signature dish', image: primaryImage },
    ] : [];
  }, [choice.mediaPrimary]);

  const dishes = galleryPreviews.length > 0
    ? galleryPreviews
    : extractedDishes.length > 0
      ? extractedDishes
      : fallbackDishes;

  return (
    <View style={[styles.optionSurface, isTop ? styles.optionSurfaceTop : styles.optionSurfaceBottom]}>
      {heroImage ? (
        <Image
          source={{ uri: heroImage }}
          style={styles.restaurantBattleBackground}
          contentFit="cover"
          blurRadius={isTop ? 5 : 4}
        />
      ) : null}
      <LinearGradient
        colors={isTop
          ? ['rgba(168, 246, 255, 0.18)', 'rgba(4, 18, 28, 0.94)']
          : ['rgba(50, 9, 10, 0.93)', 'rgba(239, 85, 68, 0.2)']}
        start={{ x: 0.5, y: isTop ? 0 : 1 }}
        end={{ x: 0.5, y: isTop ? 1 : 0 }}
        style={styles.restaurantBattleOverlay}
      />
      <View style={[
        styles.optionContent,
        isTop ? styles.optionContentTop : styles.optionContentBottom,
      ]}
      >
        <View style={styles.restaurantInfoBlock}>
          <View style={[
            sharedStyles.optionBadge,
            styles.restaurantNameBadge,
            isTop ? sharedStyles.optionBadgePrimary : sharedStyles.optionBadgeSecondary,
          ]}>
            <Text
              style={[sharedStyles.optionBadgeText, styles.restaurantNameText]}
              numberOfLines={2}
              adjustsFontSizeToFit
            >
              {choice.title}
            </Text>
          </View>
          <View style={styles.restaurantDescriptionGroup}>
            <Text style={styles.restaurantDescriptionText} numberOfLines={1}>{descriptionLines.join(' · ')}</Text>
          </View>
          <PriceMeter price={price} />
          <RestaurantDishesTicker dishes={dishes} reverse={!isTop} />
        </View>
      </View>
      <View style={[
        sharedStyles.optionDivider,
        isTop ? sharedStyles.optionDividerPrimary : sharedStyles.optionDividerAccent,
        isTop ? sharedStyles.optionDividerBottom : sharedStyles.optionDividerTop,
      ]}
      />
    </View>
  );
}

const GENERIC_RESTAURANT_TAGS = new Set([
  'Establishment',
  'Food',
  'Point Of Interest',
  'Restaurant',
]);

function formatRestaurantDescriptor(value: string): string | null {
  const spaced = value
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  if (!spaced) return null;

  const withoutRestaurantSuffix = spaced.endsWith(' Restaurant')
    ? spaced.replace(/ Restaurant$/, '')
    : spaced;
  if (GENERIC_RESTAURANT_TAGS.has(withoutRestaurantSuffix)) {
    return null;
  }
  return withoutRestaurantSuffix;
}

function buildRestaurantDescriptions(
  cuisines: string[],
  attrs: Record<string, unknown>,
  rating: number | null,
): string[] {
  const descriptors: string[] = [];
  const addDescriptor = (value: string | null) => {
    if (!value || descriptors.length >= 3) return;
    const duplicate = descriptors.some((existing) => existing.toLowerCase() === value.toLowerCase());
    if (!duplicate) {
      descriptors.push(value);
    }
  };

  cuisines.forEach((cuisine) => addDescriptor(formatRestaurantDescriptor(cuisine)));

  const primaryTypeDisplay = attrs['google_primary_type_display_name'];
  if (typeof primaryTypeDisplay === 'string') {
    addDescriptor(formatRestaurantDescriptor(primaryTypeDisplay));
  }

  const primaryType = attrs['google_primary_type'];
  if (typeof primaryType === 'string') {
    addDescriptor(formatRestaurantDescriptor(primaryType));
  }

  if (rating !== null && descriptors.length < 3) {
    addDescriptor(`${rating.toFixed(1)} rating`);
  }

  while (descriptors.length < 3) {
    addDescriptor(['Local pick', 'Bahrain dining', 'Food spot'][descriptors.length]);
  }

  return descriptors.slice(0, 3);
}

function PriceMeter({ price }: { price: string | null }) {
  const activeCount = price ? Math.min(4, Math.max(0, price.replace(/[^$]/g, '').length)) : 0;
  return (
    <View style={styles.priceMeter}>
      {[0, 1, 2, 3].map((index) => (
        <Text
          key={index}
          style={[
            styles.priceMeterSymbol,
            index < activeCount ? styles.priceMeterSymbolActive : styles.priceMeterSymbolInactive,
          ]}
        >
          $
        </Text>
      ))}
    </View>
  );
}

type DishesTickerProps = {
  dishes: DishPreview[];
  reverse?: boolean;
};

function RestaurantDishesTicker({ dishes, reverse = false }: DishesTickerProps) {
  const animation = useRef(new Animated.Value(0)).current;
  const visibleDishes = useMemo(() => dishes.filter((dish) => Boolean(dish.image)), [dishes]);
  const itemCount = visibleDishes.length;
  const travelDistance = itemCount > 0 ? itemCount * (DISH_CARD_WIDTH + DISH_CARD_GAP) : 0;

  useEffect(() => {
    if (travelDistance === 0) {
      return;
    }
    animation.stopAnimation();
    animation.setValue(0);
    const loopAnimation = Animated.loop(
      Animated.timing(animation, {
        toValue: 1,
        duration: Math.max(7000, itemCount * 2200),
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loopAnimation.start();
    return () => {
      loopAnimation.stop();
    };
  }, [animation, itemCount, reverse, travelDistance]);

  if (itemCount === 0) {
    return null;
  }

  const duplicated = Array.from({ length: 6 }, () => visibleDishes).flat();
  const animatedStyle = {
    transform: [
      {
        translateX: animation.interpolate({
          inputRange: [0, 1],
          outputRange: reverse ? [-travelDistance, 0] : [0, -travelDistance],
        }),
      },
    ],
  };

  return (
    <View style={styles.tickerContainer}>
      <Animated.View style={[styles.tickerRow, animatedStyle]}>
        {duplicated.map((dish, index) => {
          const imageUri = dish.image ? resolveMediaUrl(dish.image) : null;
          const isLast = index === duplicated.length - 1;
          return (
            <View
              key={`${dish.name}-${index}`}
              style={[
                styles.tickerCard,
                !isLast ? { marginRight: DISH_CARD_GAP } : null,
              ]}
            >
              {imageUri ? (
                <Image
                  source={{ uri: imageUri }}
                  style={styles.tickerCardImage}
                  contentFit="cover"
                />
              ) : (
                <View style={styles.tickerCardFallback}>
                  <MaterialCommunityIcons name="silverware-fork-knife" size={24} color="rgba(255,255,255,0.62)" />
                </View>
              )}
            </View>
          );
        })}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  optionSurface: {
    flex: 1,
    position: 'relative',
    overflow: 'hidden',
  },
  optionSurfaceTop: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(168, 246, 255, 0.5)',
  },
  optionSurfaceBottom: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(239, 85, 68, 0.5)',
  },
  restaurantBattleBackground: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.65,
  },
  restaurantBattleOverlay: {
    ...StyleSheet.absoluteFillObject,
  },
  optionContent: {
    flex: 1,
    paddingHorizontal: 24,
  },
  optionContentTop: {
    paddingTop: 32,
    paddingBottom: 28,
    justifyContent: 'flex-end',
  },
  optionContentBottom: {
    paddingTop: 28,
    paddingBottom: 32,
    justifyContent: 'flex-end',
  },
  restaurantNameBadge: {
    alignSelf: 'flex-start',
    maxWidth: '92%',
    minHeight: 46,
    paddingHorizontal: 18,
    paddingVertical: 9,
  },
  restaurantNameText: {
    fontSize: 18,
    letterSpacing: 0.5,
  },
  restaurantInfoBlock: {
    alignItems: 'flex-start',
  },
  restaurantDescriptionGroup: {
    marginTop: 12,
    maxWidth: '100%',
  },
  restaurantDescriptionText: {
    fontSize: 18,
    color: '#FFFFFF',
    fontFamily: 'FredokaOne_400Regular',
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowRadius: 8,
    textShadowOffset: { width: 0, height: 1 },
  },
  priceMeter: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  priceMeterSymbol: {
    fontSize: 22,
    fontFamily: 'FredokaOne_400Regular',
    marginRight: 4,
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowRadius: 6,
    textShadowOffset: { width: 0, height: 1 },
  },
  priceMeterSymbolActive: {
    color: '#81D98A',
  },
  priceMeterSymbolInactive: {
    color: 'rgba(255,255,255,0.38)',
  },
  tickerContainer: {
    height: DISH_CARD_WIDTH,
    marginTop: 12,
    marginHorizontal: -24,
    overflow: 'hidden',
  },
  tickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tickerCard: {
    width: DISH_CARD_WIDTH,
    height: DISH_CARD_WIDTH,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  tickerCardImage: {
    width: '100%',
    height: '100%',
  },
  tickerCardFallback: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
