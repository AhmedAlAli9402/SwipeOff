import { useRouter } from 'expo-router';
import { useNavigation } from '@react-navigation/native';
import { KeyboardAvoidingView, Platform, Share, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCallback, useEffect, useState } from 'react';

import { rememberInitialBattle, rememberMembership } from '@/lib/session-handoff';
import { ApiError, createSession, Domain, joinSession, SessionResponse } from '@/lib/api';
import { InviteModal } from '@/components/home/InviteModal';
import { JoinModal } from '@/components/home/JoinModal';
import { StepHeader } from '@/components/setup/StepHeader';
import { ThemeMenu } from '@/components/setup/ThemeMenu';
import { SwipeChoice, SwipeChoiceOption } from '@/components/setup/SwipeChoice';
import {
  canStart,
  DEFAULT_FINE_TUNE,
  FineTune,
  FineTuneSettings,
  TIMER_RANGE,
} from '@/components/setup/FineTune';
import { clampSliderValue } from '@/components/setup/ValueSlider';
import { useTheme } from '@/theme/ThemeProvider';

type Step = 1 | 2 | 3;
type PlayMode = 'solo' | 'group';

const DOMAIN_TOP: SwipeChoiceOption<Domain> = {
  key: 'restaurants',
  title: 'Restaurants',
  description: 'Somewhere to eat',
  icon: 'silverware-fork-knife',
};
const DOMAIN_BOTTOM: SwipeChoiceOption<Domain> = {
  key: 'movies',
  title: 'Movies',
  description: 'Something to watch',
  icon: 'movie-open-outline',
};
const MODE_TOP: SwipeChoiceOption<PlayMode> = {
  key: 'solo',
  title: 'Just me',
  description: 'You decide every round',
  icon: 'account-outline',
};
const MODE_BOTTOM: SwipeChoiceOption<PlayMode> = {
  key: 'group',
  title: 'Group',
  description: 'Friends vote with you in real time',
  icon: 'account-group-outline',
};

function errorMessage(err: unknown, fallback: string) {
  return err instanceof ApiError || err instanceof Error ? err.message : fallback;
}

// Setup: pick restaurants or movies, then solo or group (each a swipe-or-tap
// choice between two cards), then fine-tune and start.
export default function HomeScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  const [step, setStep] = useState<Step>(1);
  const [domain, setDomain] = useState<Domain>('restaurants');
  const [groupMode, setGroupMode] = useState(false);
  const [settings, setSettings] = useState<FineTuneSettings>(DEFAULT_FINE_TUNE);
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [inviteDetails, setInviteDetails] = useState<SessionResponse | null>(null);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [hostName, setHostName] = useState('');
  const [joiningRoom, setJoiningRoom] = useState(false);
  const inviteUrl = inviteDetails?.inviteUrl ?? '';

  const [showJoinModal, setShowJoinModal] = useState(false);
  const [showThemeMenu, setShowThemeMenu] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinDisplayName, setJoinDisplayName] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [isJoiningExisting, setIsJoiningExisting] = useState(false);

  const goBack = useCallback(() => {
    setError(null);
    setStep((current) => (current > 1 ? ((current - 1) as Step) : current));
  }, []);

  // The Android back button and back gesture step back one step.
  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', (e: any) => {
      if (step > 1) {
        e.preventDefault();
        goBack();
      }
    });
    return unsubscribe;
  }, [navigation, step, goBack]);

  const chooseDomain = useCallback((chosen: Domain) => {
    setDomain(chosen);
    setStep(2);
  }, []);

  const chooseMode = useCallback((chosen: PlayMode) => {
    setGroupMode(chosen === 'group');
    setStep(3);
  }, []);

  const handleStart = useCallback(async () => {
    if (isStarting || !canStart(domain, settings)) return;
    const timerSeconds = clampSliderValue(settings.timerSeconds, TIMER_RANGE.min, TIMER_RANGE.max);
    const { questionCount, restaurantCategory } = settings;
    const starterRestaurantId = domain === 'restaurants' && settings.startMode === 'pick'
      ? settings.starterRestaurant?.id ?? null
      : null;
    setError(null);
    try {
      setIsStarting(true);
      const session = await createSession(domain, {
        timerSeconds,
        groupMode,
        questionCount,
        restaurantCategory: domain === 'restaurants' ? restaurantCategory : undefined,
        starterRestaurantId,
      });
      if (groupMode) {
        setInviteDetails(session);
        setShowInviteModal(true);
        return;
      }
      rememberInitialBattle(session.sessionId, session.nextBattle);
      router.push({
        pathname: '/battle',
        params: {
          sessionId: session.sessionId,
          domain,
          timer: String(timerSeconds),
          questionCount: String(questionCount),
          restaurantCategory,
          starterRestaurantId: starterRestaurantId ?? undefined,
        },
      });
    } catch (err) {
      setError(errorMessage(err, 'Unable to start a Swipeoff.'));
    } finally {
      setIsStarting(false);
    }
  }, [domain, groupMode, isStarting, router, settings]);

  const handleJoinExisting = useCallback(async () => {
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
      rememberMembership(joined.sessionId, { memberId: joined.memberId, isHost: false });
      rememberInitialBattle(joined.sessionId, joined.currentBattle);
      setShowJoinModal(false);
      setJoinCode('');
      setJoinDisplayName('');
      router.push({
        pathname: '/battle',
        params: {
          sessionId: joined.sessionId,
          domain: joined.domain,
          timer: String(joined.timerSeconds ?? TIMER_RANGE.default),
          isGroup: 'true',
          questionCount: joined.maxBattles ? String(joined.maxBattles) : undefined,
        },
      });
    } catch (err) {
      setJoinError(errorMessage(err, 'Unable to join the shared Swipeoff.'));
    } finally {
      setIsJoiningExisting(false);
    }
  }, [isJoiningExisting, joinCode, joinDisplayName, router]);

  const handleEnterRoom = useCallback(async () => {
    if (!inviteDetails) return;
    const name = hostName.trim() || 'Host';
    try {
      setJoiningRoom(true);
      const joined = await joinSession(inviteDetails.inviteCode, name);
      rememberMembership(joined.sessionId, { memberId: joined.memberId, isHost: true });
      rememberInitialBattle(joined.sessionId, joined.currentBattle ?? inviteDetails.nextBattle);
      setShowInviteModal(false);
      router.push({
        pathname: '/battle',
        params: {
          sessionId: joined.sessionId,
          domain,
          timer: String(clampSliderValue(settings.timerSeconds, TIMER_RANGE.min, TIMER_RANGE.max)),
          questionCount: joined.maxBattles ? String(joined.maxBattles) : String(settings.questionCount),
          isGroup: 'true',
        },
      });
    } catch (err) {
      setError(errorMessage(err, 'Unable to join the shared Swipeoff.'));
    } finally {
      setJoiningRoom(false);
    }
  }, [domain, hostName, inviteDetails, router, settings.questionCount, settings.timerSeconds]);

  const modalOpen = showInviteModal || showJoinModal || showThemeMenu;
  const openJoin = useCallback(() => {
    setJoinError(null);
    setShowJoinModal(true);
  }, []);

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.outer, { backgroundColor: theme.bg }]}
    >
      <View
        style={[
          styles.screen,
          { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 24 },
        ]}
      >
        {step === 1 ? (
          <>
            <StepHeader step={1} onJoinWithCode={openJoin} onOpenTheme={() => setShowThemeMenu(true)} />
            <SwipeChoice key="domain" top={DOMAIN_TOP} bottom={DOMAIN_BOTTOM} onChoose={chooseDomain} disabled={modalOpen} />
          </>
        ) : step === 2 ? (
          <>
            <StepHeader step={2} onBack={goBack} />
            <SwipeChoice key="mode" top={MODE_TOP} bottom={MODE_BOTTOM} onChoose={chooseMode} disabled={modalOpen} />
          </>
        ) : (
          <FineTune
            domain={domain}
            settings={settings}
            onChange={setSettings}
            onBack={goBack}
            onStart={handleStart}
            starting={isStarting || joiningRoom}
            error={error}
          />
        )}
      </View>

      <InviteModal
        visible={showInviteModal}
        sessionId={inviteDetails?.sessionId ?? ''}
        onRequestClose={() => {
          if (!joiningRoom) setShowInviteModal(false);
        }}
        inviteCode={inviteDetails?.inviteCode ?? ''}
        inviteUrl={inviteUrl}
        hostName={hostName}
        setHostName={setHostName}
        joiningRoom={joiningRoom}
        onShareLink={async () => {
          if (!inviteUrl) return;
          await Share.share({ message: inviteUrl });
        }}
        onEnterRoom={handleEnterRoom}
      />

      <ThemeMenu visible={showThemeMenu} onClose={() => setShowThemeMenu(false)} />
      <JoinModal
        visible={showJoinModal}
        joinCode={joinCode}
        joinName={joinDisplayName}
        onChangeCode={setJoinCode}
        onChangeName={setJoinDisplayName}
        onRequestClose={() => {
          if (!isJoiningExisting) setShowJoinModal(false);
        }}
        onJoin={handleJoinExisting}
        isJoining={isJoiningExisting}
        error={joinError}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  outer: {
    flex: 1,
  },
  screen: {
    flex: 1,
    minHeight: 0,
    paddingHorizontal: 20,
    gap: 16,
  },
});
