import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Switch,
  Modal,
  TextInput,
  Share,
  Image,
  Linking,
} from 'react-native';
import Slider from '@/components/SliderControl';

import { createSession, Domain, ApiError, joinSession, SessionResponse } from '@/lib/api';

const MIN_TIMER = 5;
const MAX_TIMER = 60;
const DEFAULT_TIMER = 10;
const MIN_QUESTIONS = 5;
const MAX_QUESTIONS = 25;
const DEFAULT_QUESTIONS = 10;

export default function HomeScreen() {
  const router = useRouter();
  const [domain, setDomain] = useState<Domain>('restaurants');
  const [timer, setTimer] = useState(DEFAULT_TIMER);
  const [questionCount, setQuestionCount] = useState(DEFAULT_QUESTIONS);
  const [groupMode, setGroupMode] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inviteDetails, setInviteDetails] = useState<SessionResponse | null>(null);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinDisplayName, setJoinDisplayName] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [isJoiningExisting, setIsJoiningExisting] = useState(false);
  const [hostName, setHostName] = useState('');
  const [joiningRoom, setJoiningRoom] = useState(false);
  const inviteUrl = inviteDetails?.inviteUrl ?? '';
  const qrUri = useMemo(() => (
    inviteUrl ? `https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(inviteUrl)}` : undefined
  ), [inviteUrl]);

  const handleStart = async () => {
    if (isStarting) return;
    const numericTimer = clampTimer(timer);
    setTimer(numericTimer);
    setError(null);

    try {
      setIsStarting(true);
      const session = await createSession(domain, {
        timerSeconds: numericTimer,
        groupMode,
        questionCount,
      });
      if (groupMode) {
        setInviteDetails(session);
        setShowInviteModal(true);
        return;
      }
      router.push({
        pathname: '/battle',
        params: {
          sessionId: session.sessionId,
          domain,
          timer: String(numericTimer),
          initialBattle: JSON.stringify(session.nextBattle),
          questionCount: String(questionCount),
        },
      });
    } catch (err) {
      const message = err instanceof ApiError || err instanceof Error
        ? err.message
        : 'Unable to start a battle.';
      setError(message);
    } finally {
      setIsStarting(false);
    }
  };

  const handleJoinExisting = async () => {
    if (isJoiningExisting) return;
    const trimmedCode = joinCode.trim();
    const trimmedName = joinDisplayName.trim();
    if (!trimmedCode) {
      setJoinError('Please enter the invite code.');
      return;
    }
    if (!trimmedName) {
      setJoinError('Please enter your display name.');
      return;
    }
    try {
      setIsJoiningExisting(true);
      setJoinError(null);
      const joined = await joinSession(trimmedCode, trimmedName);
      setShowJoinModal(false);
      setJoinCode('');
      setJoinDisplayName('');
      router.push({
        pathname: '/battle',
        params: {
          sessionId: joined.sessionId,
          memberId: joined.memberId,
          domain: joined.domain,
          timer: String(joined.timerSeconds ?? DEFAULT_TIMER),
          initialBattle: joined.currentBattle ? JSON.stringify(joined.currentBattle) : undefined,
          inviteUrl: `https://app/s/${trimmedCode}`,
          isGroup: 'true',
          isHost: 'false',
          questionCount: joined.maxBattles ? String(joined.maxBattles) : undefined,
        },
      });
    } catch (err) {
      const message = err instanceof ApiError || err instanceof Error
        ? err.message
        : 'Unable to join the shared battle.';
      setJoinError(message);
    } finally {
      setIsJoiningExisting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.outer}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        style={styles.scroll}
        bounces={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.container}>
          <Text style={styles.title}>Left or Right</Text>
          <Text style={styles.subtitle}>
            Choose a category, set the timer, and decide how many matchups you want to blaze through.
          </Text>
          <View style={styles.section}>
            <View style={styles.toggleRow}>
              <Text style={[styles.toggleLabel, domain === 'restaurants' && styles.toggleLabelActive]}>Restaurants</Text>
              <Switch
                value={domain === 'movies'}
                onValueChange={(value) => setDomain(value ? 'movies' : 'restaurants')}
                trackColor={{ false: '#F5B7B1', true: '#A9CCE3' }}
                thumbColor={domain === 'movies' ? '#1F3A93' : '#922B21'}
              />
              <Text style={[styles.toggleLabel, domain === 'movies' && styles.toggleLabelActive]}>Movies</Text>
            </View>
          </View>

          <View style={styles.section}>
            <View style={styles.toggleRow}>
              <Text style={[styles.toggleLabel, !groupMode && styles.toggleLabelActive]}>Solo</Text>
              <Switch
                value={groupMode}
                onValueChange={setGroupMode}
                trackColor={{ false: '#FDEDEC', true: '#D6EAF8' }}
                thumbColor={groupMode ? '#21618C' : '#922B21'}
              />
              <Text style={[styles.toggleLabel, groupMode && styles.toggleLabelActive]}>Group</Text>
            </View>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Decision timer</Text>
            <View style={styles.sliderHeader}>
              <Text style={styles.sliderValue}>{timer} s</Text>
            </View>
            <Slider
              min={MIN_TIMER}
              max={MAX_TIMER}
              step={1}
              value={timer}
              minimumTrackTintColor="#8B0000"
              maximumTrackTintColor="#DDD"
              thumbColor="#8B0000"
              onChange={(value) => setTimer(value)}
            />
            <View style={styles.sliderLabels}>
              <Text style={styles.sliderLabel}>{MIN_TIMER}s</Text>
              <Text style={styles.sliderLabel}>{MAX_TIMER}s</Text>
            </View>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>How many choices?</Text>
            <View style={styles.sliderHeader}>
              <Text style={styles.sliderValue}>{questionCount}</Text>
              <Text style={styles.sliderCaption}>matchups lined up</Text>
            </View>
            <Slider
              min={MIN_QUESTIONS}
              max={MAX_QUESTIONS}
              step={1}
              value={questionCount}
              minimumTrackTintColor="#00008B"
              maximumTrackTintColor="#DDD"
              thumbColor="#00008B"
              onChange={(value) => setQuestionCount(value)}
            />
            <View style={styles.sliderLabels}>
              <Text style={styles.sliderLabel}>{MIN_QUESTIONS}</Text>
              <Text style={styles.sliderLabel}>{MAX_QUESTIONS}</Text>
            </View>
          </View>

          {error && <Text style={styles.errorText}>{error}</Text>}

          <TouchableOpacity
            style={[styles.startButton, isStarting && styles.startButtonDisabled]}
            activeOpacity={0.8}
            disabled={isStarting}
            onPress={handleStart}
          >
            {isStarting ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <Text style={styles.startButtonText}>Start</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.joinExistingButton}
            activeOpacity={0.85}
            onPress={() => {
              setShowJoinModal(true);
              setJoinError(null);
            }}
          >
            <Text style={styles.joinExistingButtonText}>Have a code? Join a battle</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      <InviteModal
        visible={showInviteModal}
        onRequestClose={() => {
          if (!joiningRoom) {
            setShowInviteModal(false);
          }
        }}
        inviteUrl={inviteUrl}
        inviteCode={inviteDetails?.inviteCode ?? ''}
        qrUri={qrUri}
        hostName={hostName}
        setHostName={setHostName}
        joiningRoom={joiningRoom}
        onShareLink={async () => {
          if (!inviteUrl) return;
          await Share.share({ message: inviteUrl });
        }}
        onOpenLink={() => {
          if (!inviteUrl) return;
          Linking.openURL(inviteUrl).catch(() => {
            setError('Unable to open invite link.');
          });
        }}
        onEnterRoom={async () => {
          if (!inviteDetails) return;
          const name = hostName.trim() || 'Host';
          try {
            setJoiningRoom(true);
            const joined = await joinSession(inviteDetails.inviteCode, name);
            setShowInviteModal(false);
            router.push({
              pathname: '/battle',
              params: {
                sessionId: joined.sessionId,
                memberId: joined.memberId,
                domain,
                timer: String(clampTimer(timer)),
                questionCount: joined.maxBattles ? String(joined.maxBattles) : String(questionCount),
                initialBattle: joined.currentBattle ? JSON.stringify(joined.currentBattle) : JSON.stringify(inviteDetails.nextBattle),
                inviteUrl: inviteDetails.inviteUrl,
                isGroup: 'true',
                isHost: 'true',
              },
            });
          } catch (err) {
            const message = err instanceof ApiError || err instanceof Error
              ? err.message
              : 'Unable to join the shared battle.';
            setError(message);
          } finally {
            setJoiningRoom(false);
          }
        }}
      />

      <JoinModal
        visible={showJoinModal}
        joinCode={joinCode}
        joinName={joinDisplayName}
        onChangeCode={setJoinCode}
        onChangeName={setJoinDisplayName}
        onRequestClose={() => {
          if (!isJoiningExisting) {
            setShowJoinModal(false);
          }
        }}
        onJoin={handleJoinExisting}
        isJoining={isJoiningExisting}
        error={joinError}
      />
    </KeyboardAvoidingView>
  );
}

function clampTimer(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return DEFAULT_TIMER;
  }
  return Math.min(MAX_TIMER, Math.max(MIN_TIMER, Math.round(value)));
}

const styles = StyleSheet.create({
  outer: {
    flex: 1,
    backgroundColor: '#FCEEE9',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 80,
    paddingBottom: 40,
  },
  container: {
    flexGrow: 1,
  },
  title: {
    fontSize: 36,
    fontWeight: 'bold',
    fontFamily: 'FredokaOne_400Regular',
    color: '#333',
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 16,
    color: '#555',
    textAlign: 'center',
    marginTop: 12,
    marginBottom: 34,
    fontFamily: 'FredokaOne_400Regular',
  },
  section: {
    marginBottom: 32,
  },
  sectionTitle: {
    fontSize: 18,
    fontFamily: 'FredokaOne_400Regular',
    color: '#333',
    marginBottom: 12,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFF',
    borderRadius: 16,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: '#E5E5E5',
  },
  toggleLabel: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 16,
    color: '#777',
  },
  toggleLabelActive: {
    color: '#111',
  },
  toggleHint: {
    marginTop: 10,
    fontSize: 14,
    color: '#666',
    fontFamily: 'FredokaOne_400Regular',
  },
  sliderHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  sliderValue: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 24,
    color: '#222',
  },
  sliderCaption: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: '#555',
  },
  sliderLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  sliderLabel: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 12,
    color: '#666',
  },
  errorText: {
    color: '#B00020',
    fontSize: 14,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginBottom: 12,
  },
  startButton: {
    backgroundColor: '#8B0000',
    paddingVertical: 16,
    borderRadius: 14,
    alignItems: 'center',
    marginTop: 'auto',
    marginBottom: 24,
  },
  startButtonDisabled: {
    opacity: 0.7,
  },
  startButtonText: {
    color: '#FFF',
    fontSize: 18,
    fontFamily: 'FredokaOne_400Regular',
  },
  joinExistingButton: {
    marginTop: 16,
    paddingVertical: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#8B0000',
    alignItems: 'center',
  },
  joinExistingButtonText: {
    color: '#8B0000',
    fontSize: 16,
    fontFamily: 'FredokaOne_400Regular',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    backgroundColor: '#FFF',
    borderRadius: 20,
    padding: 24,
  },
  modalTitle: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 22,
    color: '#222',
    textAlign: 'center',
    marginBottom: 12,
  },
  modalSubtitle: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: '#555',
    textAlign: 'center',
    marginBottom: 20,
  },
  inviteLink: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: '#1F3A93',
    textAlign: 'center',
    marginBottom: 16,
  },
  qrContainer: {
    alignItems: 'center',
    marginBottom: 20,
  },
  qrImage: {
    width: 200,
    height: 200,
    borderRadius: 12,
  },
  modalInput: {
    borderWidth: 1,
    borderColor: '#DDD',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 16,
    color: '#333',
    marginBottom: 16,
  },
  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  modalButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  modalButtonPrimary: {
    backgroundColor: '#8B0000',
    marginLeft: 12,
  },
  modalButtonSecondary: {
    backgroundColor: '#F0F0F0',
  },
  modalButtonText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 15,
    color: '#FFF',
  },
  modalButtonTextSecondary: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 15,
    color: '#333',
  },
  inviteCodeBadge: {
    alignSelf: 'center',
    backgroundColor: '#FDEDEC',
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 20,
    marginBottom: 16,
  },
  inviteCodeText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 15,
    color: '#8B0000',
  },
});

function InviteModal({
  visible,
  onRequestClose,
  inviteUrl,
  inviteCode,
  qrUri,
  hostName,
  setHostName,
  joiningRoom,
  onShareLink,
  onOpenLink,
  onEnterRoom,
}: {
  visible: boolean;
  onRequestClose: () => void;
  inviteUrl: string;
  inviteCode: string;
  qrUri?: string;
  hostName: string;
  setHostName: (name: string) => void;
  joiningRoom: boolean;
  onShareLink: () => Promise<void> | void;
  onOpenLink: () => Promise<void> | void;
  onEnterRoom: () => Promise<void> | void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onRequestClose}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>Group Battle Ready</Text>
          <Text style={styles.modalSubtitle}>Share the link or QR, then enter your display name to join.</Text>
          {inviteCode ? (
            <View style={styles.inviteCodeBadge}>
              <Text style={styles.inviteCodeText}>Code: {inviteCode}</Text>
            </View>
          ) : null}
          {inviteUrl ? (
            <Text style={styles.inviteLink}>{inviteUrl}</Text>
          ) : null}
          <View style={styles.qrContainer}>
            {qrUri ? (
              <Image source={{ uri: qrUri }} resizeMode="contain" style={styles.qrImage} />
            ) : null}
          </View>
          <TextInput
            value={hostName}
            onChangeText={setHostName}
            placeholder="Your display name"
            placeholderTextColor="#888"
            style={styles.modalInput}
          />
          <View style={styles.modalButtons}>
            <TouchableOpacity style={[styles.modalButton, styles.modalButtonSecondary]} onPress={onOpenLink}>
              <Text style={styles.modalButtonTextSecondary}>Open link</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.modalButton, styles.modalButtonSecondary, { marginLeft: 12 }]} onPress={onShareLink}>
              <Text style={styles.modalButtonTextSecondary}>Share</Text>
            </TouchableOpacity>
          </View>
          <View style={[styles.modalButtons, { marginTop: 16 }]}>
            <TouchableOpacity style={[styles.modalButton, styles.modalButtonSecondary]} onPress={onRequestClose} disabled={joiningRoom}>
              <Text style={styles.modalButtonTextSecondary}>Close</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.modalButton, styles.modalButtonPrimary]} onPress={onEnterRoom} disabled={joiningRoom}>
              {joiningRoom ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={styles.modalButtonText}>Enter room</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

type JoinModalProps = {
  visible: boolean;
  joinCode: string;
  joinName: string;
  onChangeCode: (code: string) => void;
  onChangeName: (name: string) => void;
  onRequestClose: () => void;
  onJoin: () => void;
  isJoining: boolean;
  error: string | null;
};

function JoinModal({
  visible,
  joinCode,
  joinName,
  onChangeCode,
  onChangeName,
  onRequestClose,
  onJoin,
  isJoining,
  error,
}: JoinModalProps) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onRequestClose}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>Join with Code</Text>
          <Text style={styles.modalSubtitle}>Enter the invite code to hop into a group battle.</Text>
          <TextInput
            value={joinCode}
            onChangeText={onChangeCode}
            autoCorrect={false}
            autoCapitalize="none"
            placeholder="Invite code"
            placeholderTextColor="#888"
            style={styles.modalInput}
          />
          <TextInput
            value={joinName}
            onChangeText={onChangeName}
            placeholder="Your display name"
            placeholderTextColor="#888"
            style={styles.modalInput}
          />
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          <TouchableOpacity style={[styles.modalButton, styles.modalButtonPrimary]} onPress={onJoin} disabled={isJoining}>
            {isJoining ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <Text style={styles.modalButtonText}>Join</Text>
            )}
          </TouchableOpacity>
          <TouchableOpacity style={[styles.modalButton, styles.modalButtonSecondary, { marginTop: 16 }]} onPress={onRequestClose} disabled={isJoining}>
            <Text style={styles.modalButtonTextSecondary}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}
