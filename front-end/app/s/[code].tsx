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
import { rememberInitialBattle, rememberMembership } from '@/lib/session-handoff';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import type { ThemeTokens } from '@/theme/tokens';


export default function JoinByCodeScreen() {
  const router = useRouter();
  const theme = useTheme();
  const styles = useThemedStyles(makeStyles);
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
      rememberInitialBattle(response.sessionId, response.currentBattle);
      router.replace({
        pathname: '/battle',
        params: {
          sessionId: response.sessionId,
          domain: response.domain,
          timer: String(response.timerSeconds ?? 10),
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
          placeholderTextColor={theme.inkSubtle}
        />

        {error ? <Text style={styles.errorText}>{error}</Text> : null}

        <TouchableOpacity style={styles.joinButton} onPress={handleJoin} disabled={isJoining}>
          {isJoining ? (
            <ActivityIndicator color={theme.onFire} />
          ) : (
            <Text style={styles.joinButtonText}>Join Battle</Text>
          )}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: t.bg,
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  card: {
    backgroundColor: t.surface,
    borderRadius: 20,
    padding: 24,
    borderWidth: 1,
    borderColor: t.line,
    shadowColor: t.scheme === 'dark' ? t.ice : '#101418',
    shadowOpacity: t.scheme === 'dark' ? 0.18 : 0.08,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  title: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 26,
    color: t.ice,
    textAlign: 'center',
    marginBottom: 20,
  },
  inviteLabel: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: t.inkMuted,
    textAlign: 'center',
  },
  inviteCode: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 24,
    color: t.fireText,
    textAlign: 'center',
    marginBottom: 24,
  },
  input: {
    backgroundColor: t.bg,
    borderWidth: 1,
    borderColor: t.line,
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 18,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 16,
    color: t.ink,
    marginBottom: 16,
  },
  errorText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: t.fireText,
    textAlign: 'center',
    marginBottom: 12,
  },
  joinButton: {
    backgroundColor: t.fire,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  joinButtonText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 18,
    color: t.onFire,
  },
});
