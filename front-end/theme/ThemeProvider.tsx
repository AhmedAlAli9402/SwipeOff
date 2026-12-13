import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';

import { ThemeTokens, tokensFor } from '@/theme/tokens';

/** 'system' follows the device; the others override it. */
export type ThemePreference = 'system' | 'light' | 'dark';

export const THEME_PREFERENCE_KEY = 'swipeoff.themePreference';

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

/** The scheme to draw: the user's choice, or the device's when it is 'system'. */
export function resolveScheme(preference: ThemePreference, device: string | null | undefined): 'light' | 'dark' {
  if (preference !== 'system') return preference;
  return device === 'light' ? 'light' : 'dark';
}

type PreferenceContextValue = {
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => void;
  /** False until the saved choice has been read, so nothing flashes. */
  ready: boolean;
};

const ThemeContext = createContext<ThemeTokens>(tokensFor('dark'));
const PreferenceContext = createContext<PreferenceContextValue>({
  preference: 'system',
  setPreference: () => {},
  ready: true,
});

// Follows the device's colour scheme (app.json sets "userInterfaceStyle":
// "automatic"; on web it is prefers-color-scheme) unless the user picked Light
// or Dark, which is kept on the device.
export function ThemeProvider({ children }: { children: ReactNode }) {
  const device = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>('system');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(THEME_PREFERENCE_KEY)
      .then((saved) => {
        if (!cancelled && isThemePreference(saved)) setPreferenceState(saved);
      })
      .catch(() => {
        // Unreadable storage: follow the device.
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    AsyncStorage.setItem(THEME_PREFERENCE_KEY, next).catch(() => {
      // Not saved: it still applies until the app closes.
    });
  }, []);

  const scheme = resolveScheme(preference, device);
  const tokens = useMemo(() => tokensFor(scheme), [scheme]);
  const preferenceValue = useMemo(
    () => ({ preference, setPreference, ready }),
    [preference, ready, setPreference],
  );

  return (
    <PreferenceContext.Provider value={preferenceValue}>
      <ThemeContext.Provider value={tokens}>{children}</ThemeContext.Provider>
    </PreferenceContext.Provider>
  );
}

export function useTheme(): ThemeTokens {
  return useContext(ThemeContext);
}

/** The user's Light / Dark / Match device choice and the way to change it. */
export function useThemePreference(): PreferenceContextValue {
  return useContext(PreferenceContext);
}

/**
 * Builds a style object from the theme and memoises it per theme, so screens
 * can write `const styles = useThemedStyles(makeStyles)` with
 * `makeStyles = (t: ThemeTokens) => StyleSheet.create({...})` at module level.
 */
export function useThemedStyles<T>(makeStyles: (theme: ThemeTokens) => T): T {
  const theme = useTheme();
  return useMemo(() => makeStyles(theme), [makeStyles, theme]);
}
