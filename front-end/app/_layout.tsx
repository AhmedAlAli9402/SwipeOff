import { Stack } from 'expo-router';
import { useFonts, FredokaOne_400Regular } from '@expo-google-fonts/fredoka-one';
import { View, ActivityIndicator } from 'react-native';

export default function Layout() {
  const [fontsLoaded] = useFonts({
    FredokaOne_400Regular,
  });

  if (!fontsLoaded) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  return (
    <Stack
      screenOptions={{
        headerTitleStyle: { fontFamily: 'FredokaOne_400Regular' },
      }}
    >
      <Stack.Screen name="battle" options={{ headerShown: false }} />
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="s/[code]" options={{ headerShown: false }} />
    </Stack>
  );
}
