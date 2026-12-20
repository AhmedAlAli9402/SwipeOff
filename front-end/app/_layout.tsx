import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useFonts, FredokaOne_400Regular } from '@expo-google-fonts/fredoka-one';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from '@expo-google-fonts/inter';
import { useEffect } from 'react';
import { View, ActivityIndicator, Platform } from 'react-native';

import { ThemeProvider, useTheme, useThemePreference } from '@/theme/ThemeProvider';
import { ContentColumn } from '@/theme/layout';

export default function Layout() {
  return (
    <ThemeProvider>
      <ThemedStack />
    </ThemeProvider>
  );
}

function ThemedStack() {
  const theme = useTheme();
  const { ready: themeReady } = useThemePreference();
  const [fontsLoaded] = useFonts({
    FredokaOne_400Regular,
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  // The app's choices are swipes. On web, a mouse drag over a card image or a
  // text selection started the browser's native drag instead, which cancels
  // the pointer events the swipe needs. Nothing in the app uses HTML drag and
  // drop, so it is turned off everywhere.
  useEffect(() => {
    if (Platform.OS !== 'web') return undefined;
    const preventDrag = (event: Event) => event.preventDefault();
    document.addEventListener('dragstart', preventDrag);
    return () => document.removeEventListener('dragstart', preventDrag);
  }, []);

  // Wait for the saved appearance too, so the app does not open in the
  // device's scheme and then switch.
  if (!fontsLoaded || !themeReady) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: theme.bg }}>
        <ActivityIndicator size="large" color={theme.ice} />
      </View>
    );
  }

  return (
    <ContentColumn>
      <StatusBar style={theme.scheme === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerTitleStyle: { fontFamily: 'FredokaOne_400Regular' },
          contentStyle: { backgroundColor: theme.bg },
        }}
      >
        <Stack.Screen name="battle" options={{ headerShown: false }} />
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="s/[code]" options={{ headerShown: false }} />
      </Stack>
    </ContentColumn>
  );
}
