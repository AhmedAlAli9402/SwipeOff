import { Link, Stack } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

const FIRE_ACCENT = '#EF5544';
const SCREEN_BACKGROUND = '#0A0A0A';
const TEXT_PRIMARY = '#FFFFFF';

export default function NotFoundScreen() {
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.container}>
        <Text style={styles.title}>This screen does not exist.</Text>
        <Link href="/" style={styles.link}>
          Back to start
        </Link>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    backgroundColor: SCREEN_BACKGROUND,
  },
  title: {
    color: TEXT_PRIMARY,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 24,
    textAlign: 'center',
  },
  link: {
    marginTop: 15,
    paddingVertical: 15,
    color: FIRE_ACCENT,
    fontWeight: '700',
    fontSize: 16,
  },
});
