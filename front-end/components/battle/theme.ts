// Colours of the battle screen: ice (blue) is the top/left side, fire (red)
// the bottom/right one. The base colours come from theme/tokens.ts; this file
// is being folded into it as screens move to useTheme().
import { darkTokens } from '@/theme/tokens';

export const ICE_ACCENT = darkTokens.ice;
export const FIRE_ACCENT = darkTokens.fire;
export const ICE_GLOW = 'rgba(168, 246, 255, 0.58)';
export const FIRE_GLOW = 'rgba(239, 85, 68, 0.55)';
export const SECONDARY_ACCENT = ICE_ACCENT;
export const SCREEN_BACKGROUND = darkTokens.bg;
export const PANEL_BASE = '#1A1A1A';
export const PANEL_ALT = '#121212';
export const SURFACE_GLOW = ICE_GLOW;

export type BattleSide = 'left' | 'right';

const WINNER_ICE_DEEP = 'rgba(14, 67, 94, 0.96)';
const WINNER_FIRE_DEEP = 'rgba(86, 14, 16, 0.95)';
export const WINNER_ICE_SOFT = 'rgba(168, 246, 255, 0.58)';
export const WINNER_FIRE_SOFT = 'rgba(239, 85, 68, 0.58)';

export function sideAccent(side?: BattleSide | null) {
  return side === 'right' ? FIRE_ACCENT : ICE_ACCENT;
}

export function winnerTitleColor(side?: BattleSide | null) {
  return side === 'right' ? darkTokens.fireTitle : darkTokens.iceTitle;
}

export function winnerBackgroundColors(side?: BattleSide | null): readonly [string, string] {
  return side === 'right'
    ? [WINNER_FIRE_DEEP, WINNER_FIRE_SOFT]
    : [WINNER_ICE_SOFT, WINNER_ICE_DEEP];
}
