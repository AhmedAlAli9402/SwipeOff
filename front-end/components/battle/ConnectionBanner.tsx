import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

// Tells a group player their room connection dropped, or that the room is
// gone for good, on whichever screen they are on.
export function ConnectionBanner({ state, onLeave }: { state: 'open' | 'reconnecting' | 'gone'; onLeave: () => void }) {
  if (state === 'open') return null;
  const gone = state === 'gone';
  return (
    <View
      style={[styles.connectionBanner, gone && styles.connectionBannerGone]}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
    >
      {!gone && <ActivityIndicator size="small" color="#06080D" />}
      <Text style={styles.connectionBannerText}>
        {gone ? 'This room no longer exists.' : 'Connection lost. Reconnecting…'}
      </Text>
      {gone && (
        <TouchableOpacity onPress={onLeave} accessibilityRole="button" style={styles.connectionBannerButton}>
          <Text style={styles.connectionBannerButtonText}>Back to start</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  connectionBanner: {
    position: 'absolute',
    top: 12,
    left: 16,
    right: 16,
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: '#FFD166',
  },
  connectionBannerGone: {
    backgroundColor: '#FF7A7A',
  },
  connectionBannerText: {
    flex: 1,
    color: '#06080D',
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
  },
  connectionBannerButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#06080D',
  },
  connectionBannerButtonText: {
    color: '#FFFFFF',
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 13,
  },
});
