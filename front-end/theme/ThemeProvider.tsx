import { createContext, ReactNode, useContext, useMemo } from 'react';
import { useColorScheme } from 'react-native';

import { ThemeTokens, tokensFor } from '@/theme/tokens';

const ThemeContext = createContext<ThemeTokens>(tokensFor('dark'));

// Follows the OS colour scheme. app.json sets "userInterfaceStyle": "automatic",
// so iOS and Android report the real scheme; on web it comes from
// prefers-color-scheme. There is no in-app override yet: the project has no
// persistent storage to keep one in.
export function ThemeProvider({ children }: { children: ReactNode }) {
  const scheme = useColorScheme();
  const tokens = useMemo(() => tokensFor(scheme === 'light' ? 'light' : 'dark'), [scheme]);
  return <ThemeContext.Provider value={tokens}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeTokens {
  return useContext(ThemeContext);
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
