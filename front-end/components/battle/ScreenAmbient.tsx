import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet } from 'react-native';
import { memo } from 'react';

export const ScreenAmbient = memo(() => (
  <>
    <LinearGradient
      pointerEvents="none"
      colors={['rgba(168, 246, 255, 0.62)', 'rgba(35, 120, 160, 0.28)', 'rgba(6, 8, 13, 0.92)']}
      locations={[0, 0.42, 1]}
      style={[styles.screenAmbientHalf, styles.screenAmbientTop]}
    />
    <LinearGradient
      pointerEvents="none"
      colors={['rgba(6, 8, 13, 0.92)', 'rgba(120, 30, 22, 0.32)', 'rgba(239, 85, 68, 0.48)']}
      locations={[0, 0.58, 1]}
      style={[styles.screenAmbientHalf, styles.screenAmbientBottom]}
    />
  </>
));
ScreenAmbient.displayName = 'ScreenAmbient';

const styles = StyleSheet.create({
  screenAmbientHalf: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: '50%',
  },
  screenAmbientTop: {
    top: 0,
  },
  screenAmbientBottom: {
    bottom: 0,
  },
});
