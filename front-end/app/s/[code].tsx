import { useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { ApiError, joinSession } from '@/lib/api';
import { rememberMembership } from '@/lib/membership';

const ICE_ACCENT = '#A8F6FF';
const FIRE_ACCENT = '#EF5544';
const SCREEN_BACKGROUND = '#0A0A0A';
const PANEL_BASE = '#121212';
const TEXT_PRIMARY = '#FFFFFF';
const TEXT_MUTED = 'rgba(255, 255, 255, 0.72)';

export default function JoinByCodeScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ code?: string }>();
  const inviteCode = (params.code || '').toString();

  const [displayName, setDisplayName] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleJoin = async () => {
    if (isJoining) return;
    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setError('Please enter a display name.');
      return;
    }
    try {
      setIsJoining(true);
      setError(null);
      const response = await joinSession(inviteCode, trimmedName);
      rememberMembership(response.sessionId, { memberId: response.memberId, isHost: Boolean(response.isHost) });
      router.replace({
        pathname: '/battle',
        params: {
          sessionId: response.sessionId,
          domain: response.domain,
          timer: String(response.timerSeconds ?? 10),
          initialBattle: response.currentBattle ? JSON.stringify(response.currentBattle) : undefined,
          isGroup: 'true',
          questionCount: response.maxBattles ? String(response.maxBattles) : undefined,
        },
      });
    } catch (err) {
      const message = err instanceof ApiError || err instanceof Error
        ? err.message
        : 'Unable to join the session.';
      setError(message);
    } finally {
      setIsJoining(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.card}>
        <Text style={styles.title}>Join Group Battle</Text>
        <Text style={styles.inviteLabel}>Invite code</Text>
        <Text style={styles.inviteCode}>{inviteCode}</Text>

        <TextInput
          value={displayName}
          onChangeText={setDisplayName}
          style={styles.input}
          placeholder="Your display name"
          placeholderTextColor="#888"
        />

        {error ? <Text style={styles.errorText}>{error}</Text> : null}

        <TouchableOpacity style={styles.joinButton} onPress={handleJoin} disabled={isJoining}>
          {isJoining ? (
            <ActivityIndicator color={SCREEN_BACKGROUND} />
          ) : (
            <Text style={styles.joinButtonText}>Join Battle</Text>
          )}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  card: {
    backgroundColor: PANEL_BASE,
    borderRadius: 20,
    padding: 24,
    borderWidth: 1,
    borderColor: 'rgba(168, 246, 255, 0.24)',
    shadowColor: ICE_ACCENT,
    shadowOpacity: 0.18,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  title: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 26,
    color: ICE_ACCENT,
    textAlign: 'center',
    marginBottom: 20,
  },
  inviteLabel: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: TEXT_MUTED,
    textAlign: 'center',
  },
  inviteCode: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 24,
    color: FIRE_ACCENT,
    textAlign: 'center',
    marginBottom: 24,
  },
  input: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(168, 246, 255, 0.24)',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 18,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 16,
    color: TEXT_PRIMARY,
    marginBottom: 16,
  },
  errorText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: FIRE_ACCENT,
    textAlign: 'center',
    marginBottom: 12,
  },
  joinButton: {
    backgroundColor: FIRE_ACCENT,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  joinButtonText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 18,
    color: SCREEN_BACKGROUND,
  },
});
