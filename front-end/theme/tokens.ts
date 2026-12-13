// The app's colours, in one place for both colour schemes. Ice (blue) is the
// top/left side of every pair, fire (red) the bottom/right one.

export type ColorSchemeName = 'dark' | 'light';

export type ThemeTokens = {
  scheme: ColorSchemeName;
  /** Screen background. */
  bg: string;
  /** Panels, unselected tiles, picker rows. */
  surface: string;
  /** Primary text. */
  ink: string;
  /** Secondary text. */
  inkMuted: string;
  /** Tertiary text such as slider min/max labels. */
  inkSubtle: string;
  /** Borders and inactive dots. */
  line: string;
  /** Top/left side: borders, icons, text accents, slider. */
  ice: string;
  /** Ice card and selected-tile fill. */
  iceTint: string;
  /** Title text on an ice card. */
  iceTitle: string;
  /** Bottom/right side borders and the primary button fill. */
  fire: string;
  /** Fire-coloured text and icons; darker in light mode for contrast. */
  fireText: string;
  /** Fire card fill. */
  fireTint: string;
  /** Title text on a fire card. */
  fireTitle: string;
  /** Text on the fire button. */
  onFire: string;
  /** Battle card fills. */
  battleCardBg: { ice: string; fire: string };
  /** Whether battle cards carry a drop shadow (light mode only). */
  battleCardShadow: boolean;
  /** Modal backdrop. */
  scrim: string;

  // Settings-screen controls (battle settings redesign).
  /** Card and chip outlines, the line above the total. */
  divider: string;
  /** Toggle outline, Back button, search row, slider thumb ring. */
  controlBorder: string;
  /** Unfilled slider track. */
  track: string;
  /** Text and icons on anything filled with ice. */
  onIce: string;
  /** Disabled primary button fill. */
  disabledBg: string;
  /** Disabled primary button text and icon. */
  disabledInk: string;
  /** Tooltip bubble fill and text. */
  tipBg: string;
  tipInk: string;
  /** Error text, border and (at 12%) fill on the settings screen. */
  error: string;
  /** `error` at 12%, the error box fill. */
  errorTint: string;
};

export const darkTokens: ThemeTokens = {
  scheme: 'dark',
  bg: '#0A0A0A',
  surface: '#141414',
  ink: '#FFFFFF',
  inkMuted: 'rgba(255,255,255,0.72)',
  inkSubtle: 'rgba(255,255,255,0.6)',
  line: 'rgba(255,255,255,0.16)',
  ice: '#A8F6FF',
  iceTint: '#10262E',
  iceTitle: '#EAFBFF',
  fire: '#EF5544',
  fireText: '#EF5544',
  fireTint: '#2A1210',
  fireTitle: '#FFF3EA',
  onFire: '#0A0A0A',
  battleCardBg: { ice: '#10262E', fire: '#2A1210' },
  battleCardShadow: false,
  scrim: 'rgba(0,0,0,0.7)',
  divider: 'rgba(255,255,255,0.12)',
  controlBorder: '#6B6B6B',
  track: 'rgba(255,255,255,0.18)',
  onIce: '#0A0A0A',
  disabledBg: '#242424',
  disabledInk: 'rgba(255,255,255,0.6)',
  tipBg: '#FFFFFF',
  tipInk: '#101418',
  error: '#FFB4A9',
  errorTint: 'rgba(255,180,169,0.12)',
};

export const lightTokens: ThemeTokens = {
  scheme: 'light',
  bg: '#F6F7F9',
  surface: '#FFFFFF',
  ink: '#101418',
  inkMuted: 'rgba(16,20,24,0.72)',
  inkSubtle: 'rgba(16,20,24,0.6)',
  line: 'rgba(16,20,24,0.14)',
  ice: '#0B7285',
  iceTint: '#E3F6F9',
  iceTitle: '#08323A',
  fire: '#EF5544',
  fireText: '#C13B2C',
  fireTint: '#FDECEA',
  fireTitle: '#4A120C',
  onFire: '#0A0A0A',
  battleCardBg: { ice: '#FFFFFF', fire: '#FFFFFF' },
  battleCardShadow: true,
  scrim: 'rgba(16,20,24,0.45)',
  divider: 'rgba(16,20,24,0.10)',
  controlBorder: '#8A9097',
  track: '#D6D9DD',
  onIce: '#FFFFFF',
  disabledBg: '#E3E5E8',
  disabledInk: 'rgba(16,20,24,0.6)',
  tipBg: '#101418',
  tipInk: '#FFFFFF',
  error: '#B3261E',
  errorTint: 'rgba(179,38,30,0.12)',
};

export function tokensFor(scheme: ColorSchemeName | null | undefined): ThemeTokens {
  return scheme === 'light' ? lightTokens : darkTokens;
}

export const radii = {
  card: 24,
  cardLarge: 26,
  tile: 18,
  button: 16,
  buttonLarge: 18,
  pill: 999,
} as const;

export const spacing = {
  screen: 20,
  battleScreen: 16,
  gap: 12,
  gapLarge: 16,
  touchTarget: 44,
} as const;

export const fonts = {
  display: 'FredokaOne_400Regular',
  /** Inter by weight. Custom fonts pick the weight by family on native, so use
   *  these instead of fontWeight. */
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const;

/** The drop shadow light-mode battle cards use: 0 8 20 rgba(16,20,24,0.08). */
export const lightCardShadow = {
  shadowColor: '#101418',
  shadowOpacity: 0.08,
  shadowRadius: 20,
  shadowOffset: { width: 0, height: 8 },
  elevation: 4,
} as const;
