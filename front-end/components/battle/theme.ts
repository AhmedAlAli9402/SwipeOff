// Side colours of the battle and winner screens: ice (blue) is the top/left
// side, fire (red) the bottom/right one. Base colours come from
// theme/tokens.ts; each helper takes the active token set (dark by default).
import { darkTokens, ThemeTokens } from '@/theme/tokens';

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

/** Border, ring and fill colour of a side. */
export function sideAccent(side?: BattleSide | null, t: ThemeTokens = darkTokens) {
  return side === 'right' ? t.fire : t.ice;
}

/** Text and icon colour of a side (fire is darker in light mode, for contrast). */
export function sideText(side?: BattleSide | null, t: ThemeTokens = darkTokens) {
  return side === 'right' ? t.fireText : t.ice;
}

/** Text on a button filled with the side's accent. */
export function onSideAccent(side?: BattleSide | null, t: ThemeTokens = darkTokens) {
  // Dark text fails on the light-mode teal (4.0:1); white passes (4.9:1).
  return side !== 'right' && t.scheme === 'light' ? '#FFFFFF' : t.onFire;
}

export function winnerTitleColor(side?: BattleSide | null, t: ThemeTokens = darkTokens) {
  return side === 'right' ? t.fireTitle : t.iceTitle;
}

export function winnerBackgroundColors(side?: BattleSide | null, t: ThemeTokens = darkTokens): readonly [string, string] {
  if (t.scheme === 'light') {
    return side === 'right' ? [t.bg, '#F9D2CC'] : ['#C4EFF5', t.bg];
  }
  return side === 'right'
    ? ['rgba(86, 14, 16, 0.95)', 'rgba(239, 85, 68, 0.58)']
    : ['rgba(168, 246, 255, 0.58)', 'rgba(14, 67, 94, 0.96)'];
}

/** The soft glow behind the winner. */
export function winnerGlow(side?: BattleSide | null, t: ThemeTokens = darkTokens) {
  if (t.scheme === 'light') {
    return side === 'right' ? 'rgba(239, 85, 68, 0.18)' : 'rgba(14, 124, 143, 0.16)';
  }
  return side === 'right' ? 'rgba(239, 85, 68, 0.58)' : 'rgba(168, 246, 255, 0.58)';
}
