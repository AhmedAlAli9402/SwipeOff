import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { ThemeMenu } from '@/components/setup/ThemeMenu';
import {
  isThemePreference,
  resolveScheme,
  THEME_PREFERENCE_KEY,
  ThemeProvider,
  useTheme,
  useThemePreference,
} from '@/theme/ThemeProvider';

jest.mock('@expo/vector-icons', () => {
  const { createElement } = jest.requireActual('react');
  const { Text: RNText } = jest.requireActual('react-native');
  const MaterialCommunityIcons = ({ name }: { name: string }) => createElement(RNText, null, name);
  MaterialCommunityIcons.glyphMap = {};
  return { MaterialCommunityIcons };
});

function Probe() {
  const theme = useTheme();
  const { preference, ready } = useThemePreference();
  return <Text testID="probe">{`${ready ? 'ready' : 'loading'} ${preference} ${theme.scheme}`}</Text>;
}

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe('resolveScheme', () => {
  it('follows the device for "system", dark when the device says nothing', () => {
    expect(resolveScheme('system', 'light')).toBe('light');
    expect(resolveScheme('system', 'dark')).toBe('dark');
    expect(resolveScheme('system', null)).toBe('dark');
  });
  it('an explicit choice wins over the device', () => {
    expect(resolveScheme('light', 'dark')).toBe('light');
    expect(resolveScheme('dark', 'light')).toBe('dark');
  });
  it('rejects unknown saved values', () => {
    expect(isThemePreference('light')).toBe(true);
    expect(isThemePreference('sepia')).toBe(false);
    expect(isThemePreference(null)).toBe(false);
  });
});

describe('ThemeProvider', () => {
  it('restores a saved choice', async () => {
    await AsyncStorage.setItem(THEME_PREFERENCE_KEY, 'light');
    render(<ThemeProvider><Probe /></ThemeProvider>);
    await waitFor(() => expect(screen.getByTestId('probe').props.children).toBe('ready light light'));
  });

  it('ignores a corrupt saved value', async () => {
    await AsyncStorage.setItem(THEME_PREFERENCE_KEY, 'sepia');
    render(<ThemeProvider><Probe /></ThemeProvider>);
    await waitFor(() => expect(screen.getByTestId('probe').props.children).toMatch(/^ready system /));
  });

  it('choosing in the menu applies and saves it', async () => {
    const onClose = jest.fn();
    render(
      <ThemeProvider>
        <Probe />
        <ThemeMenu visible onClose={onClose} />
      </ThemeProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('probe').props.children).toMatch(/^ready/));
    await act(async () => {
      fireEvent.press(screen.getByTestId('theme-dark'));
    });
    expect(screen.getByTestId('probe').props.children).toBe('ready dark dark');
    expect(onClose).toHaveBeenCalled();
    expect(await AsyncStorage.getItem(THEME_PREFERENCE_KEY)).toBe('dark');
  });
});
