// Colours of the battle screen: ice (blue) is the top/left side, fire (red)
// the bottom/right one.
export const ICE_ACCENT = '#A8F6FF';
export const FIRE_ACCENT = '#EF5544';
export const ICE_GLOW = 'rgba(168, 246, 255, 0.58)';
export const FIRE_GLOW = 'rgba(239, 85, 68, 0.55)';
export const SECONDARY_ACCENT = ICE_ACCENT;
export const SCREEN_BACKGROUND = '#0A0A0A';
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
  return side === 'right' ? '#FFF3EA' : '#EAFBFF';
}

export function winnerBackgroundColors(side?: BattleSide | null): readonly [string, string] {
  return side === 'right'
    ? [WINNER_FIRE_DEEP, WINNER_FIRE_SOFT]
    : [WINNER_ICE_SOFT, WINNER_ICE_DEEP];
}
