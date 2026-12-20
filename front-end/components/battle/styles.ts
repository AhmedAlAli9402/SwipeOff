import { StyleSheet } from 'react-native';

import { ICE_ACCENT, FIRE_ACCENT, SCREEN_BACKGROUND } from '@/components/battle/theme';
import type { ThemeTokens } from '@/theme/tokens';

// Badges and dividers drawn over movie photos: the same in both schemes.
export const sharedStyles = StyleSheet.create({
  optionBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  optionBadgePrimary: {
    backgroundColor: ICE_ACCENT,
  },
  optionBadgeSecondary: {
    backgroundColor: FIRE_ACCENT,
  },
  optionBadgeText: {
    fontSize: 12,
    fontFamily: 'FredokaOne_400Regular',
    color: SCREEN_BACKGROUND,
    letterSpacing: 1,
  },
  optionDivider: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 3,
    shadowOpacity: 0.8,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 0 },
    elevation: 6,
  },
  optionDividerPrimary: {
    backgroundColor: ICE_ACCENT,
    shadowColor: ICE_ACCENT,
  },
  optionDividerAccent: {
    backgroundColor: FIRE_ACCENT,
    shadowColor: FIRE_ACCENT,
  },
  optionDividerTop: {
    top: 0,
  },
  optionDividerBottom: {
    bottom: 0,
  },
});

// The result card on the winner screen.
export const makeResultCardStyles = (t: ThemeTokens) => StyleSheet.create({
  cardImageWrapper: {
    width: '100%',
    maxWidth: 320,
    aspectRatio: 1,
    backgroundColor: t.bg,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 18,
    marginTop: 12,
  },
  cardImage: {
    width: '92%',
    height: '92%',
  },
  cardMeta: {
    flex: 0,
    paddingHorizontal: 16,
    paddingVertical: 18,
    width: '100%',
    alignItems: 'center',
  },
  cardTitle: {
    fontSize: 24,
    color: t.ink,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
  },
  cardDetailGroup: {
    width: '100%',
    marginTop: 8,
  },
  cardDetail: {
    fontSize: 14,
    color: t.inkMuted,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginTop: 6,
  },
  cardFallbackSurface: {
    padding: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardFallbackTitle: {
    color: t.ink,
  },
  cardFallbackDetail: {
    color: t.inkMuted,
  },
});
