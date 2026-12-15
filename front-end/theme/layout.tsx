import { ReactNode } from 'react';
import { Platform, StyleSheet, View, useWindowDimensions } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

/** Widest the app's content column gets on web. */
export const MAX_CONTENT_WIDTH = 480;
/** Window width above which web content is capped. */
const CAP_ABOVE_WIDTH = 600;

function isCapped(windowWidth: number) {
  return Platform.OS === 'web' && windowWidth > CAP_ABOVE_WIDTH;
}

/**
 * The width the screens actually get: the window width, or the capped column
 * width on wide web windows. Use it instead of the window width for layout.
 */
export function useContentWidth(): number {
  const { width } = useWindowDimensions();
  return isCapped(width) ? Math.min(width, MAX_CONTENT_WIDTH) : width;
}

/**
 * On wide web windows, centres the app in a column at most 480px wide; the
 * background still fills the window. Elsewhere it is a plain full-size view.
 */
export function ContentColumn({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const capped = isCapped(width);
  return (
    <View style={[styles.outer, { backgroundColor: theme.bg }]}>
      <View style={[styles.column, capped && styles.columnCapped]}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    flex: 1,
    alignItems: 'center',
  },
  column: {
    flex: 1,
    width: '100%',
  },
  columnCapped: {
    maxWidth: MAX_CONTENT_WIDTH,
  },
});
