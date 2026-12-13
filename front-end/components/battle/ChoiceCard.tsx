import { StyleSheet, View } from 'react-native';
import { useMemo } from 'react';

import { ChoiceItem, Domain } from '@/lib/api';
import { MovieBattleCard } from '@/components/battle/MovieBattleCard';
import { MovieCardContent } from '@/components/battle/MovieCardContent';
import { RestaurantBattleCard } from '@/components/battle/RestaurantBattleCard';
import { RestaurantCardContent } from '@/components/battle/RestaurantCardContent';
import { BattleSide, sideAccent } from '@/components/battle/theme';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import type { ThemeTokens } from '@/theme/tokens';

type ChoiceCardLayout = 'battleTop' | 'battleBottom' | 'result';

type ChoiceCardProps = {
  choice: ChoiceItem;
  domain?: Domain;
  highlight?: boolean;
  highlightSide?: BattleSide | null;
  layout?: ChoiceCardLayout;
};

export function ChoiceCard({ choice, domain, highlight, highlightSide, layout = 'result' }: ChoiceCardProps) {
  const theme = useTheme();
  const styles = useThemedStyles(makeStyles);
  const details = useMemo(() => describeChoice(choice), [choice]);
  const effectiveDomain: Domain = (domain ?? choice.domain) as Domain;

  if (layout === 'battleTop' || layout === 'battleBottom') {
    if (effectiveDomain === 'movies') {
      return (
        <MovieBattleCard
          choice={choice}
          details={details}
          layout={layout}
        />
      );
    }

    return (
      <RestaurantBattleCard
        choice={choice}
        details={details}
        layout={layout}
      />
    );
  }

  if (effectiveDomain === 'movies') {
    return (
      <View style={[
        styles.cardContainer,
        styles.cardContainerMovie,
        highlight && styles.cardHighlight,
        highlight && highlightSide ? {
          borderColor: sideAccent(highlightSide, theme),
          shadowColor: sideAccent(highlightSide, theme),
        } : null,
      ]}
      >
        <MovieCardContent
          choice={choice}
          details={details}
          highlight={highlight}
        />
      </View>
    );
  }

  return (
    <View style={[
      styles.cardContainer,
      highlight && styles.cardHighlight,
      highlight && highlightSide ? {
        borderColor: sideAccent(highlightSide, theme),
        shadowColor: sideAccent(highlightSide, theme),
      } : null,
    ]}>
      <RestaurantCardContent
        choice={choice}
        details={details}
      />
    </View>
  );
}

function describeChoice(choice: ChoiceItem): string[] {
  const attrs = (choice.attributes ?? {}) as Record<string, unknown>;
  const details: string[] = [];

  if (choice.domain === 'restaurants') {
    const price = attrs['price'];
    const cuisines = attrs['cuisines'];
    if (typeof price === 'string' && price.length > 0) {
      details.push(`Price: ${price}`);
    }
    if (Array.isArray(cuisines)) {
      const normalized = cuisines.filter((item): item is string => typeof item === 'string');
      if (normalized.length > 0) {
        details.push(normalized.join(' · '));
      }
    }
  }

  if (choice.domain === 'movies') {
    const year = attrs['year'];
    const rating = attrs['rating'];
    const runtime = attrs['runtime_min'];
    const genres = attrs['genres'];

    if (typeof year === 'number') {
      details.push(`Year: ${year}`);
    }
    if (typeof rating === 'number') {
      details.push(`Rating: ${rating.toFixed(1)}`);
    }
    if (typeof runtime === 'number') {
      details.push(`${runtime} min`);
    }
    if (Array.isArray(genres)) {
      const normalized = genres.filter((item): item is string => typeof item === 'string');
      if (normalized.length > 0) {
        details.push(normalized.join(' · '));
      }
    }
  }

  return details;
}

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
  cardContainer: {
    flex: 1,
    width: '100%',
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: t.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 18,
  },
  cardContainerMovie: {
    alignSelf: 'stretch',
    justifyContent: 'center',
  },
  cardHighlight: {
    borderWidth: 2,
    borderColor: t.ice,
    borderRadius: 20,
    shadowColor: t.ice,
    shadowOpacity: t.scheme === 'dark' ? 0.6 : 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 10 },
    elevation: 14,
  },
});
