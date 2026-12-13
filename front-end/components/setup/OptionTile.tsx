import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { IconName } from '@/components/setup/SwipeChoice';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { fonts, ThemeTokens } from '@/theme/tokens';

type Props = {
  icon: IconName;
  title: string;
  subtitle: string;
  selected: boolean;
  onPress: () => void;
};

// One choice of a two-column group on the Fine-tune screen.
export function OptionTile({ icon, title, subtitle, selected, onPress }: Props) {
  const theme = useTheme();
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected, checked: selected }}
      accessibilityLabel={`${title}, ${subtitle}`}
      style={({ pressed }) => [
        styles.tile,
        selected ? styles.tileSelected : styles.tileIdle,
        pressed && styles.pressed,
      ]}
    >
      <MaterialCommunityIcons name={icon} size={28} color={selected ? theme.ice : theme.inkMuted} />
      <View style={styles.text}>
        <Text style={styles.title} numberOfLines={2}>{title}</Text>
        <Text style={styles.subtitle} numberOfLines={2}>{subtitle}</Text>
      </View>
    </Pressable>
  );
}

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
  tile: {
    flex: 1,
    height: 84,
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
  },
  tileIdle: {
    borderWidth: 1,
    borderColor: t.line,
    backgroundColor: t.surface,
    // Keeps the content from shifting when the border thickens on selection.
    padding: 1,
  },
  tileSelected: {
    borderWidth: 2,
    borderColor: t.ice,
    backgroundColor: t.iceTint,
  },
  pressed: {
    opacity: 0.8,
  },
  text: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontFamily: fonts.display,
    fontSize: 18,
    lineHeight: 21,
    color: t.ink,
  },
  subtitle: {
    fontSize: 12,
    color: t.inkMuted,
    marginTop: 2,
  },
});
