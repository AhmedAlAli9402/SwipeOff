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
      router.replace({
        pathname: '/battle',
        params: {
          sessionId: response.sessionId,
          memberId: response.memberId,
          domain: response.domain,
          timer: String(response.timerSeconds ?? 10),
          initialBattle: undefined,
          inviteUrl: `https://app/s/${inviteCode}`,
          isGroup: 'true',
          isHost: 'false',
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
            <ActivityIndicator color="#FFF" />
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
    backgroundColor: '#FCEEE9',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  card: {
    backgroundColor: '#FFF',
    borderRadius: 20,
    padding: 24,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  title: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 26,
    color: '#333',
    textAlign: 'center',
    marginBottom: 20,
  },
  inviteLabel: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: '#666',
    textAlign: 'center',
  },
  inviteCode: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 24,
    color: '#8B0000',
    textAlign: 'center',
    marginBottom: 24,
  },
  input: {
    backgroundColor: '#FDFDFD',
    borderWidth: 1,
    borderColor: '#DDD',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 18,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 16,
    color: '#333',
    marginBottom: 16,
  },
  errorText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: '#B00020',
    textAlign: 'center',
    marginBottom: 12,
  },
  joinButton: {
    backgroundColor: '#8B0000',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  joinButtonText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 18,
    color: '#FFF',
  },
});
