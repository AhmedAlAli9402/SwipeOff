import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import type { IconName } from '@/components/setup/SwipeChoice';
import { ThemePreference, useTheme, useThemedStyles, useThemePreference } from '@/theme/ThemeProvider';
import { fonts, ThemeTokens } from '@/theme/tokens';

export const THEME_OPTIONS: { value: ThemePreference; label: string; icon: IconName }[] = [
  { value: 'system', label: 'Match device', icon: 'theme-light-dark' },
  { value: 'light', label: 'Light', icon: 'white-balance-sunny' },
  { value: 'dark', label: 'Dark', icon: 'weather-night' },
];

export function themeIcon(preference: ThemePreference): IconName {
  return THEME_OPTIONS.find((o) => o.value === preference)?.icon ?? 'theme-light-dark';
}

export function themeLabel(preference: ThemePreference): string {
  return THEME_OPTIONS.find((o) => o.value === preference)?.label ?? 'Match device';
}

// Light / Dark / Match device. Choosing one applies it, saves it and closes.
export function ThemeMenu({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const theme = useTheme();
  const styles = useThemedStyles(makeStyles);
  const { preference, setPreference } = useThemePreference();

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" accessibilityRole="button">
        {/* Swallows taps so a tap on the card does not close it. */}
        <Pressable style={styles.card} onPress={() => {}} accessible={false}>
          <Text style={styles.title} accessibilityRole="header">Appearance</Text>
          <View accessibilityRole="radiogroup" style={styles.options}>
            {THEME_OPTIONS.map((option) => {
              const selected = option.value === preference;
              return (
                <Pressable
                  key={option.value}
                  testID={`theme-${option.value}`}
                  accessibilityRole="radio"
                  accessibilityState={{ selected, checked: selected }}
                  accessibilityLabel={option.label}
                  onPress={() => {
                    setPreference(option.value);
                    onClose();
                  }}
                  style={({ pressed }) => [
                    styles.option,
                    selected && styles.optionSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  <MaterialCommunityIcons
                    name={option.icon}
                    size={22}
                    color={selected ? theme.ice : theme.inkMuted}
                  />
                  <Text style={styles.optionLabel}>{option.label}</Text>
                  {selected ? <MaterialCommunityIcons name="check" size={20} color={theme.ice} /> : null}
                </Pressable>
              );
            })}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: t.scrim,
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    alignSelf: 'center',
    backgroundColor: t.surface,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: t.line,
    padding: 20,
    gap: 14,
  },
  title: {
    fontFamily: fonts.display,
    fontSize: 22,
    color: t.ink,
    textAlign: 'center',
  },
  options: {
    gap: 8,
  },
  option: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: t.line,
  },
  optionSelected: {
    borderWidth: 2,
    borderColor: t.ice,
    backgroundColor: t.iceTint,
  },
  optionLabel: {
    flex: 1,
    color: t.ink,
    fontSize: 16,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.75,
  },
});
