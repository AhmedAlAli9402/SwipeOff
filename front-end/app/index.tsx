import { useRouter } from 'expo-router';
import {
  ActivityIndicator,
  Animated,
  Easing,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  PanResponder,
  Platform,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  ColorValue,
  useWindowDimensions,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { createSession, Domain, ApiError, joinSession, SessionResponse } from '@/lib/api';

const MIN_TIMER = 5;
const MAX_TIMER = 60;
const DEFAULT_TIMER = 10;
const MIN_QUESTIONS = 5;
const MAX_QUESTIONS = 25;
const DEFAULT_QUESTIONS = 10;
const PRIMARY_ACCENT = '#FF6B35';
const SECONDARY_ACCENT = '#FF6B35';
const SCREEN_BACKGROUND = '#0A0A0A';
const PANEL_BASE = '#121212';
const PANEL_BORDER = '#2A2A2A';
const TEXT_PRIMARY = '#FFFFFF';
const TEXT_MUTED = 'rgba(255, 255, 255, 0.75)';
const TEXT_SUBTLE = 'rgba(255, 255, 255, 0.55)';
const STEP_TITLES = [
  'Create or join',
  'Choose setup',
  'Pick a category',
  'Set your timer',
  'Choose rounds',
  'Choose battle mode',
  'Review & start',
];
const TOTAL_STEPS = STEP_TITLES.length;
const NUMBER_PICKER_VISIBLE_ROWS = 8;
const NUMBER_PICKER_ITEM_HEIGHT = 80;
const TOP_SELECTION_GRADIENT: readonly [ColorValue, ColorValue] = [
  'rgba(10,10,10,0.6)',
  'rgba(10,10,10,0.15)',
] as const;
const BOTTOM_SELECTION_GRADIENT: readonly [ColorValue, ColorValue] = [
  'rgba(10,10,10,0.25)',
  'rgba(10,10,10,0.7)',
] as const;

type SelectionOption<Key extends string> = {
  key: Key;
  title: string;
  description: string;
  accent: string;
};

const DOMAIN_CHOICES: SelectionOption<Domain>[] = [
  {
    key: 'restaurants',
    title: 'Restaurants',
    description: 'Swipe away if you would rather watch movies tonight.',
    accent: PRIMARY_ACCENT,
  },
  {
    key: 'movies',
    title: 'Movies',
    description: 'Swipe away if the plan is to pick somewhere to eat.',
    accent: SECONDARY_ACCENT,
  },
];

const MODE_CHOICES: SelectionOption<'group' | 'solo'>[] = [
  {
    key: 'group',
    title: 'Group battle',
    description: 'Invite friends to swipe and vote together in real time.',
    accent: SECONDARY_ACCENT,
  },
  {
    key: 'solo',
    title: 'Solo battle',
    description: 'Take on the matchup yourself and decide every round.',
    accent: PRIMARY_ACCENT,
  },
];

const ENTRY_CHOICES: SelectionOption<'create' | 'join'>[] = [
  {
    key: 'create',
    title: 'Create battle',
    description: 'Set up the matchup flow, then invite others once you are ready.',
    accent: PRIMARY_ACCENT,
  },
  {
    key: 'join',
    title: 'Join with code',
    description: 'Enter the invite code from a friend to jump straight into their battle.',
    accent: SECONDARY_ACCENT,
  },
];

const SETUP_CHOICES: SelectionOption<'default' | 'custom'>[] = [
  {
    key: 'default',
    title: 'Default settings',
    description: 'Restaurants, 10 seconds, 10 rounds, solo battle.',
    accent: PRIMARY_ACCENT,
  },
  {
    key: 'custom',
    title: 'Custom setup',
    description: 'Pick the category, timer, rounds, and battle mode yourself.',
    accent: '#D4FF00',
  },
];

export default function HomeScreen() {
  const router = useRouter();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const [currentStep, setCurrentStep] = useState(0);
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

  const restaurantTranslate = useRef(new Animated.Value(0)).current;
  const movieTranslate = useRef(new Animated.Value(0)).current;
  const [dismissedDomain, setDismissedDomain] = useState<Domain | null>(null);
  const [domainLocked, setDomainLocked] = useState(false);
  const VERTICAL_SWIPE_THRESHOLD = Math.min(screenHeight * 0.18, 200);
  const HORIZONTAL_SWIPE_THRESHOLD = Math.min(screenWidth * 0.18, 140);
  const modeTopTranslate = useRef(new Animated.Value(0)).current;
  const modeBottomTranslate = useRef(new Animated.Value(0)).current;
  const [dismissedMode, setDismissedMode] = useState<'group' | 'solo' | null>(null);
  const [modeLocked, setModeLocked] = useState(false);
  const entryTopTranslate = useRef(new Animated.Value(0)).current;
  const entryBottomTranslate = useRef(new Animated.Value(0)).current;
  const [dismissedEntry, setDismissedEntry] = useState<'create' | 'join' | null>(null);
  const [entryLocked, setEntryLocked] = useState(false);
  const setupTopTranslate = useRef(new Animated.Value(0)).current;
  const setupBottomTranslate = useRef(new Animated.Value(0)).current;
  const [dismissedSetup, setDismissedSetup] = useState<'default' | 'custom' | null>(null);
  const [setupLocked, setSetupLocked] = useState(false);
  const [setupRoute, setSetupRoute] = useState<'default' | 'custom' | null>(null);
  const [flowRoute, setFlowRoute] = useState<'create' | 'join' | null>(null);

  const goToStep = useCallback((step: number) => {
    setCurrentStep(Math.max(0, Math.min(step, TOTAL_STEPS - 1)));
  }, []);

  const goNext = useCallback(() => {
    setCurrentStep((prev) => Math.min(prev + 1, TOTAL_STEPS - 1));
  }, []);

  const goBack = useCallback(() => {
    setCurrentStep((prev) => {
      if (prev === TOTAL_STEPS - 1 && setupRoute === 'default') {
        return 1;
      }
      const next = Math.max(prev - 1, 0);
      if (next <= 0) {
        setFlowRoute(null);
        setSetupRoute(null);
      }
      return next;
    });
  }, [setFlowRoute, setupRoute]);

  const showNavigationArrows = useMemo(() => {
    if (showInviteModal || showJoinModal) return false;
    if (isStarting || joiningRoom || isJoiningExisting) return false;
    return true;
  }, [isJoiningExisting, isStarting, joiningRoom, showInviteModal, showJoinModal]);

  const horizontalSwipeEnabled = useMemo(() => showNavigationArrows, [showNavigationArrows]);
  const isCardStackStep = useMemo(() => [0, 1, 2, 5].includes(currentStep), [currentStep]);

  const horizontalSwipePan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: (_, gesture) => horizontalSwipeEnabled && Math.abs(gesture.dx) > Math.abs(gesture.dy) && Math.abs(gesture.dx) > 6,
    onMoveShouldSetPanResponder: (_, gesture) => horizontalSwipeEnabled && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.2 && Math.abs(gesture.dx) > 18,
    onPanResponderRelease: (_, { dx, vx }) => {
      if (!horizontalSwipeEnabled) {
        return;
      }
      const velocityThreshold = 0.55;
      if ((dx <= -HORIZONTAL_SWIPE_THRESHOLD || vx <= -velocityThreshold) && currentStep < TOTAL_STEPS - 1 && !isCardStackStep) {
        goNext();
      } else if ((dx >= HORIZONTAL_SWIPE_THRESHOLD || vx >= velocityThreshold) && currentStep > 0) {
        goBack();
      }
    },
  }), [HORIZONTAL_SWIPE_THRESHOLD, currentStep, goBack, goNext, horizontalSwipeEnabled, isCardStackStep]);

  const entryPanEnabled = currentStep === 0 && !entryLocked;

  const resetEntryState = useCallback((options?: { keepFlowRoute?: boolean }) => {
    setDismissedEntry(null);
    entryTopTranslate.setValue(0);
    entryBottomTranslate.setValue(0);
    setEntryLocked(false);
    if (!options?.keepFlowRoute) {
      setFlowRoute(null);
    }
  }, [entryBottomTranslate, entryTopTranslate, setFlowRoute]);

  const completeEntrySelection = useCallback((choice: 'create' | 'join') => {
    if (choice === 'create') {
      setFlowRoute('create');
      setEntryLocked(true);
      setTimeout(() => {
        goToStep(1);
        resetEntryState({ keepFlowRoute: true });
      }, 240);
      return;
    }
    setFlowRoute('join');
    setTimeout(() => {
      resetEntryState();
      setShowJoinModal(true);
      setJoinError(null);
    }, 180);
  }, [goToStep, resetEntryState, setFlowRoute, setShowJoinModal, setJoinError]);

  const animateEntryDismiss = useCallback((removed: 'create' | 'join', direction: number) => {
    if (entryLocked || currentStep !== 0) {
      return;
    }
    setEntryLocked(true);
    const animatedValue = removed === 'create' ? entryTopTranslate : entryBottomTranslate;
    Animated.timing(animatedValue, {
      toValue: direction * (screenHeight + 160),
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(() => {
      setDismissedEntry(removed);
      const remaining = removed === 'create' ? 'join' : 'create';
      completeEntrySelection(remaining);
    });
  }, [completeEntrySelection, currentStep, entryBottomTranslate, entryLocked, entryTopTranslate, screenHeight, setDismissedEntry, setEntryLocked]);

  const entryLastDirection = useRef<'up' | 'down' | null>(null);

  const entryStackPan = useMemo(() => {
    const resetTransforms = () => {
      Animated.spring(entryTopTranslate, {
        toValue: 0,
        useNativeDriver: true,
        bounciness: 12,
      }).start();
      Animated.spring(entryBottomTranslate, {
        toValue: 0,
        useNativeDriver: true,
        bounciness: 12,
      }).start();
      entryLastDirection.current = null;
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => entryPanEnabled,
      onMoveShouldSetPanResponder: (_, gesture) => entryPanEnabled && Math.abs(gesture.dy) > 6,
      onPanResponderMove: (_, { dy }) => {
        if (dy < -1) {
          entryTopTranslate.setValue(Math.min(0, dy));
          entryBottomTranslate.setValue(0);
          entryLastDirection.current = 'up';
        } else if (dy > 1) {
          entryBottomTranslate.setValue(Math.max(0, dy));
          entryTopTranslate.setValue(0);
          entryLastDirection.current = 'down';
        }
      },
      onPanResponderRelease: (_, { dy, vy }) => {
        const direction = entryLastDirection.current;
        if (direction === 'up') {
          const shouldDismiss = dy <= -VERTICAL_SWIPE_THRESHOLD || vy <= -0.9;
          if (shouldDismiss) {
            animateEntryDismiss('create', -1);
            return;
          }
        } else if (direction === 'down') {
          const shouldDismiss = dy >= VERTICAL_SWIPE_THRESHOLD || vy >= 0.9;
          if (shouldDismiss) {
            animateEntryDismiss('join', 1);
            return;
          }
        }
        resetTransforms();
      },
      onPanResponderTerminate: resetTransforms,
    });
  }, [animateEntryDismiss, entryBottomTranslate, entryPanEnabled, entryTopTranslate, VERTICAL_SWIPE_THRESHOLD]);

  const setupPanEnabled = currentStep === 1 && !setupLocked;

  const resetSetupState = useCallback((options?: { keepSetupRoute?: boolean }) => {
    setDismissedSetup(null);
    setupTopTranslate.setValue(0);
    setupBottomTranslate.setValue(0);
    setSetupLocked(false);
    if (!options?.keepSetupRoute) {
      setSetupRoute(null);
    }
  }, [setupBottomTranslate, setupTopTranslate]);

  const completeSetupSelection = useCallback((selection: 'default' | 'custom') => {
    setSetupRoute(selection);
    setSetupLocked(true);
    setTimeout(() => {
      if (selection === 'default') {
        setDomain('restaurants');
        setTimer(DEFAULT_TIMER);
        setQuestionCount(DEFAULT_QUESTIONS);
        setGroupMode(false);
        goToStep(TOTAL_STEPS - 1);
      } else {
        goToStep(2);
      }
      resetSetupState({ keepSetupRoute: true });
    }, 240);
  }, [goToStep, resetSetupState, setDomain, setGroupMode, setQuestionCount, setTimer]);

  const animateSetupDismiss = useCallback((removed: 'default' | 'custom', direction: number) => {
    if (setupLocked || currentStep !== 1) {
      return;
    }
    setSetupLocked(true);
    const animatedValue = removed === 'default' ? setupTopTranslate : setupBottomTranslate;
    Animated.timing(animatedValue, {
      toValue: direction * (screenHeight + 160),
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(() => {
      setDismissedSetup(removed);
      completeSetupSelection(removed === 'default' ? 'custom' : 'default');
    });
  }, [completeSetupSelection, currentStep, screenHeight, setupBottomTranslate, setupLocked, setupTopTranslate]);

  const setupLastDirection = useRef<'up' | 'down' | null>(null);

  const setupStackPan = useMemo(() => {
    const resetTransforms = () => {
      Animated.spring(setupTopTranslate, {
        toValue: 0,
        useNativeDriver: true,
        bounciness: 12,
      }).start();
      Animated.spring(setupBottomTranslate, {
        toValue: 0,
        useNativeDriver: true,
        bounciness: 12,
      }).start();
      setupLastDirection.current = null;
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => setupPanEnabled,
      onMoveShouldSetPanResponder: (_, gesture) => setupPanEnabled && Math.abs(gesture.dy) > 6,
      onPanResponderMove: (_, { dy }) => {
        if (dy < -1) {
          setupTopTranslate.setValue(Math.min(0, dy));
          setupBottomTranslate.setValue(0);
          setupLastDirection.current = 'up';
        } else if (dy > 1) {
          setupBottomTranslate.setValue(Math.max(0, dy));
          setupTopTranslate.setValue(0);
          setupLastDirection.current = 'down';
        }
      },
      onPanResponderRelease: (_, { dy, vy }) => {
        const direction = setupLastDirection.current;
        if (direction === 'up') {
          const shouldDismiss = dy <= -VERTICAL_SWIPE_THRESHOLD || vy <= -0.9;
          if (shouldDismiss) {
            animateSetupDismiss('default', -1);
            return;
          }
        } else if (direction === 'down') {
          const shouldDismiss = dy >= VERTICAL_SWIPE_THRESHOLD || vy >= 0.9;
          if (shouldDismiss) {
            animateSetupDismiss('custom', 1);
            return;
          }
        }
        resetTransforms();
      },
      onPanResponderTerminate: resetTransforms,
    });
  }, [animateSetupDismiss, setupBottomTranslate, setupPanEnabled, setupTopTranslate, VERTICAL_SWIPE_THRESHOLD]);

  const completeDomainSelection = useCallback((chosen: Domain) => {
    setDomain(chosen);
    setDomainLocked(true);
    setTimeout(() => {
      goToStep(3);
      setDomainLocked(false);
      setDismissedDomain(null);
      restaurantTranslate.setValue(0);
      movieTranslate.setValue(0);
    }, 240);
  }, [goToStep, movieTranslate, restaurantTranslate, setDomain]);

  const animateDismiss = useCallback((removed: Domain, direction: number) => {
    if (domainLocked || currentStep !== 2) {
      return;
    }
    setDomainLocked(true);
    const animatedValue = removed === 'restaurants' ? restaurantTranslate : movieTranslate;
    Animated.timing(animatedValue, {
      toValue: direction * (screenHeight + 160),
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(() => {
      setDismissedDomain(removed);
      const remaining = DOMAIN_CHOICES.find((option) => option.key !== removed);
      if (remaining) {
        completeDomainSelection(remaining.key);
      } else {
        setDomainLocked(false);
      }
    });
  }, [completeDomainSelection, currentStep, domainLocked, movieTranslate, restaurantTranslate, screenHeight, setDismissedDomain, setDomainLocked]);

  const domainPanEnabled = currentStep === 2 && !domainLocked;

  const domainLastDirection = useRef<'up' | 'down' | null>(null);

  const domainStackPan = useMemo(() => {
    const resetTransforms = () => {
      Animated.spring(restaurantTranslate, {
        toValue: 0,
        useNativeDriver: true,
        bounciness: 12,
      }).start();
      Animated.spring(movieTranslate, {
        toValue: 0,
        useNativeDriver: true,
        bounciness: 12,
      }).start();
      domainLastDirection.current = null;
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => domainPanEnabled,
      onMoveShouldSetPanResponder: (_, gesture) => domainPanEnabled && Math.abs(gesture.dy) > 6,
      onPanResponderMove: (_, { dy }) => {
        if (dy < -1) {
          restaurantTranslate.setValue(Math.min(0, dy));
          movieTranslate.setValue(0);
          domainLastDirection.current = 'up';
        } else if (dy > 1) {
          movieTranslate.setValue(Math.max(0, dy));
          restaurantTranslate.setValue(0);
          domainLastDirection.current = 'down';
        }
      },
      onPanResponderRelease: (_, { dy, vy }) => {
        const direction = domainLastDirection.current;
        if (direction === 'up') {
          const shouldDismiss = dy <= -VERTICAL_SWIPE_THRESHOLD || vy <= -0.9;
          if (shouldDismiss) {
            animateDismiss('restaurants', -1);
            return;
          }
        } else if (direction === 'down') {
          const shouldDismiss = dy >= VERTICAL_SWIPE_THRESHOLD || vy >= 0.9;
          if (shouldDismiss) {
            animateDismiss('movies', 1);
            return;
          }
        }
        resetTransforms();
      },
      onPanResponderTerminate: resetTransforms,
    });
  }, [animateDismiss, domainPanEnabled, movieTranslate, restaurantTranslate, VERTICAL_SWIPE_THRESHOLD]);

  useEffect(() => {
    if (currentStep === 0) {
      resetEntryState();
    }
  }, [currentStep, resetEntryState]);

  useEffect(() => {
    if (currentStep === 1) {
      resetSetupState();
    }
  }, [currentStep, resetSetupState]);

  useEffect(() => {
    if (currentStep === 2) {
      setDismissedDomain(null);
      setDomainLocked(false);
      restaurantTranslate.setValue(0);
      movieTranslate.setValue(0);
    }
  }, [currentStep, movieTranslate, restaurantTranslate, setDismissedDomain, setDomainLocked]);

  useEffect(() => {
    if (currentStep >= 1 && flowRoute !== 'create') {
      goToStep(0);
    }
  }, [currentStep, flowRoute, goToStep]);

  useEffect(() => {
    if (currentStep >= 2 && setupRoute !== 'custom' && currentStep !== TOTAL_STEPS - 1) {
      goToStep(1);
    }
  }, [currentStep, goToStep, setupRoute]);

  useEffect(() => {
    if (currentStep === 5) {
      setDismissedMode(null);
      setModeLocked(false);
      modeTopTranslate.setValue(0);
      modeBottomTranslate.setValue(0);
    }
  }, [currentStep, modeBottomTranslate, modeTopTranslate, setDismissedMode, setModeLocked]);

  const completeModeSelection = useCallback((selection: 'group' | 'solo') => {
    setGroupMode(selection === 'group');
    setModeLocked(true);
    setTimeout(() => {
      goToStep(6);
      setModeLocked(false);
      setDismissedMode(null);
      modeTopTranslate.setValue(0);
      modeBottomTranslate.setValue(0);
    }, 240);
  }, [goToStep, modeBottomTranslate, modeTopTranslate, setGroupMode]);

  const animateModeDismiss = useCallback((removed: 'group' | 'solo', direction: number) => {
    if (modeLocked || currentStep !== 5) {
      return;
    }
    setModeLocked(true);
    const animatedValue = removed === 'group' ? modeTopTranslate : modeBottomTranslate;
    Animated.timing(animatedValue, {
      toValue: direction * (screenHeight + 160),
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(() => {
      setDismissedMode(removed);
      completeModeSelection(removed === 'group' ? 'solo' : 'group');
    });
  }, [completeModeSelection, currentStep, modeBottomTranslate, modeLocked, modeTopTranslate, screenHeight, setDismissedMode, setModeLocked]);

  const modePanEnabled = currentStep === 5 && !modeLocked;

  const modeLastDirection = useRef<'up' | 'down' | null>(null);

  const modeStackPan = useMemo(() => {
    const resetTransforms = () => {
      Animated.spring(modeTopTranslate, {
        toValue: 0,
        useNativeDriver: true,
        bounciness: 12,
      }).start();
      Animated.spring(modeBottomTranslate, {
        toValue: 0,
        useNativeDriver: true,
        bounciness: 12,
      }).start();
      modeLastDirection.current = null;
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => modePanEnabled,
      onMoveShouldSetPanResponder: (_, gesture) => modePanEnabled && Math.abs(gesture.dy) > 6,
      onPanResponderMove: (_, { dy }) => {
        if (dy < -1) {
          modeTopTranslate.setValue(Math.min(0, dy));
          modeBottomTranslate.setValue(0);
          modeLastDirection.current = 'up';
        } else if (dy > 1) {
          modeBottomTranslate.setValue(Math.max(0, dy));
          modeTopTranslate.setValue(0);
          modeLastDirection.current = 'down';
        }
      },
      onPanResponderRelease: (_, { dy, vy }) => {
        const direction = modeLastDirection.current;
        if (direction === 'up') {
          const shouldDismiss = dy <= -VERTICAL_SWIPE_THRESHOLD || vy <= -0.9;
          if (shouldDismiss) {
            animateModeDismiss('group', -1);
            return;
          }
        } else if (direction === 'down') {
          const shouldDismiss = dy >= VERTICAL_SWIPE_THRESHOLD || vy >= 0.9;
          if (shouldDismiss) {
            animateModeDismiss('solo', 1);
            return;
          }
        }
        resetTransforms();
      },
      onPanResponderTerminate: resetTransforms,
    });
  }, [animateModeDismiss, modeBottomTranslate, modePanEnabled, modeTopTranslate, VERTICAL_SWIPE_THRESHOLD]);

  const handleStart = useCallback(async () => {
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
  }, [domain, groupMode, isStarting, questionCount, router, timer]);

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
  }, [isJoiningExisting, joinCode, joinDisplayName, router]);

  const renderEntryStep = () => (
    <View style={styles.selectionContainer}>
      <View style={styles.selectionStack} {...entryStackPan.panHandlers}>
        <Animated.View
          style={[
            styles.domainCardWrapper,
            styles.domainCardTop,
            dismissedEntry === 'create' ? styles.domainCardHidden : null,
            {
              transform: [
                { translateY: entryTopTranslate },
                {
                  rotate: entryTopTranslate.interpolate({
                    inputRange: [-240, 0, 240],
                    outputRange: ['-3deg', '0deg', '3deg'],
                  }),
                },
              ],
            },
          ]}
        >
          <SelectionCard
            option={ENTRY_CHOICES[0]}
            disabled={!entryPanEnabled}
            hint={entryPanEnabled ? 'Swipe up to remove this card' : 'Release to reset'}
            position="top"
          />
        </Animated.View>
        <Animated.View
          style={[
            styles.domainCardWrapper,
            styles.domainCardBottom,
            dismissedEntry === 'join' ? styles.domainCardHidden : null,
            {
              transform: [
                { translateY: entryBottomTranslate },
                {
                  rotate: entryBottomTranslate.interpolate({
                    inputRange: [-240, 0, 240],
                    outputRange: ['-3deg', '0deg', '3deg'],
                  }),
                },
              ],
            },
          ]}
        >
          <SelectionCard
            option={ENTRY_CHOICES[1]}
            disabled={!entryPanEnabled}
            hint={entryPanEnabled ? 'Swipe down to remove this card' : 'Release to reset'}
            position="bottom"
          />
        </Animated.View>
      </View>
    </View>
  );

  const renderSetupStep = () => (
    <View style={styles.selectionContainer}>
      <View style={styles.selectionStack} {...setupStackPan.panHandlers}>
        <Animated.View
          style={[
            styles.domainCardWrapper,
            styles.domainCardTop,
            dismissedSetup === 'default' ? styles.domainCardHidden : null,
            {
              transform: [
                { translateY: setupTopTranslate },
                {
                  rotate: setupTopTranslate.interpolate({
                    inputRange: [-240, 0, 240],
                    outputRange: ['-3deg', '0deg', '3deg'],
                  }),
                },
              ],
            },
          ]}
        >
          <SelectionCard
            option={SETUP_CHOICES[0]}
            disabled={!setupPanEnabled}
            hint={setupPanEnabled ? 'Swipe up to remove this card' : 'Release to reset'}
            position="top"
          />
        </Animated.View>
        <Animated.View
          style={[
            styles.domainCardWrapper,
            styles.domainCardBottom,
            dismissedSetup === 'custom' ? styles.domainCardHidden : null,
            {
              transform: [
                { translateY: setupBottomTranslate },
                {
                  rotate: setupBottomTranslate.interpolate({
                    inputRange: [-240, 0, 240],
                    outputRange: ['-3deg', '0deg', '3deg'],
                  }),
                },
              ],
            },
          ]}
        >
          <SelectionCard
            option={SETUP_CHOICES[1]}
            disabled={!setupPanEnabled}
            hint={setupPanEnabled ? 'Swipe down to remove this card' : 'Release to reset'}
            position="bottom"
          />
        </Animated.View>
      </View>
    </View>
  );

  const renderDomainStep = () => (
    <View style={styles.selectionContainer}>
      <View style={styles.selectionStack} {...domainStackPan.panHandlers}>
        <Animated.View
          style={[
            styles.domainCardWrapper,
            styles.domainCardTop,
            dismissedDomain === 'restaurants' ? styles.domainCardHidden : null,
            {
              transform: [
                { translateY: restaurantTranslate },
                {
                  rotate: restaurantTranslate.interpolate({
                    inputRange: [-240, 0, 240],
                    outputRange: ['-3deg', '0deg', '3deg'],
                  }),
                },
              ],
            },
          ]}
        >
          <SelectionCard
            option={DOMAIN_CHOICES[0]}
            disabled={!domainPanEnabled}
            hint={domainPanEnabled ? 'Swipe up to remove this card' : 'Release to reset'}
            position="top"
          />
        </Animated.View>
        <Animated.View
          style={[
            styles.domainCardWrapper,
            styles.domainCardBottom,
            dismissedDomain === 'movies' ? styles.domainCardHidden : null,
            {
              transform: [
                { translateY: movieTranslate },
                {
                  rotate: movieTranslate.interpolate({
                    inputRange: [-240, 0, 240],
                    outputRange: ['-3deg', '0deg', '3deg'],
                  }),
                },
              ],
            },
          ]}
        >
          <SelectionCard
            option={DOMAIN_CHOICES[1]}
            disabled={!domainPanEnabled}
            hint={domainPanEnabled ? 'Swipe down to remove this card' : 'Release to reset'}
            position="bottom"
          />
        </Animated.View>
      </View>
    </View>
  );

  const renderTimerStep = () => (
    <View style={styles.pickerStage}>
      <NumberPicker
        label="Seconds"
        min={MIN_TIMER}
        max={MAX_TIMER}
        value={timer}
        onChange={setTimer}
        suffix="s"
        active={currentStep === 3}
      />
      <Text style={styles.stageSwipeHint}>Swipe left to continue or right to go back.</Text>
    </View>
  );

  const renderQuestionStep = () => (
    <View style={styles.pickerStage}>
      <NumberPicker
        label="Rounds"
        min={MIN_QUESTIONS}
        max={MAX_QUESTIONS}
        value={questionCount}
        onChange={setQuestionCount}
        active={currentStep === 4}
      />
      <Text style={styles.stageSwipeHint}>Swipe left to continue or right to go back.</Text>
    </View>
  );

  const renderModeStep = () => (
    <View style={styles.selectionContainer}>
      <View style={styles.selectionStack} {...modeStackPan.panHandlers}>
        <Animated.View
          style={[
            styles.domainCardWrapper,
            styles.domainCardTop,
            dismissedMode === 'group' ? styles.domainCardHidden : null,
            {
              transform: [
                { translateY: modeTopTranslate },
                {
                  rotate: modeTopTranslate.interpolate({
                    inputRange: [-240, 0, 240],
                    outputRange: ['-3deg', '0deg', '3deg'],
                  }),
                },
              ],
            },
          ]}
        >
          <SelectionCard
            option={MODE_CHOICES[0]}
            disabled={!modePanEnabled}
            hint={modePanEnabled ? 'Swipe up to remove this card' : 'Release to reset'}
            position="top"
          />
        </Animated.View>
        <Animated.View
          style={[
            styles.domainCardWrapper,
            styles.domainCardBottom,
            dismissedMode === 'solo' ? styles.domainCardHidden : null,
            {
              transform: [
                { translateY: modeBottomTranslate },
                {
                  rotate: modeBottomTranslate.interpolate({
                    inputRange: [-240, 0, 240],
                    outputRange: ['-3deg', '0deg', '3deg'],
                  }),
                },
              ],
            },
          ]}
        >
          <SelectionCard
            option={MODE_CHOICES[1]}
            disabled={!modePanEnabled}
            hint={modePanEnabled ? 'Swipe down to remove this card' : 'Release to reset'}
            position="bottom"
          />
        </Animated.View>
      </View>
    </View>
  );

  const renderSummaryStep = () => (
    <View style={styles.summaryContainer}>
      <View style={styles.summaryCard}>
        <Text style={styles.summaryHeading}>Battle setup</Text>
        <SummaryRow label="Category" value={domain === 'movies' ? 'Movies' : 'Restaurants'} />
        <SummaryRow label="Timer" value={`${timer} seconds`} />
        <SummaryRow label="Rounds" value={`${questionCount} matchups`} />
        <SummaryRow label="Mode" value={groupMode ? 'Group battle' : 'Solo battle'} />
      </View>

      {error && <Text style={styles.errorText}>{error}</Text>}

      <TouchableOpacity
        style={[styles.primaryButton, isStarting && styles.primaryButtonDisabled]}
        activeOpacity={0.8}
        disabled={isStarting}
        onPress={handleStart}
      >
        {isStarting ? (
          <ActivityIndicator color={SCREEN_BACKGROUND} />
        ) : (
          <Text style={styles.primaryButtonText}>Start battle</Text>
        )}
      </TouchableOpacity>
    </View>
  );

  const stepContent = (() => {
    if (currentStep === 0) return renderEntryStep();
    if (currentStep === 1) return renderSetupStep();
    if (currentStep === 2) return renderDomainStep();
    if (currentStep === 3) return renderTimerStep();
    if (currentStep === 4) return renderQuestionStep();
    if (currentStep === 5) return renderModeStep();
    return renderSummaryStep();
  })();

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.outer}
    >
      <View style={styles.screen}>
        <View style={styles.stepHeader}>
          {currentStep > 0 ? (
            <TouchableOpacity style={styles.headerButton} onPress={goBack}>
              <Text style={styles.headerButtonText}>Back</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.headerPlaceholder} />
          )}
          <Text style={styles.stepTitle}>{STEP_TITLES[currentStep]}</Text>
          <Text style={styles.stepCounter}>{currentStep + 1}/{TOTAL_STEPS}</Text>
        </View>
        <View
          style={styles.stageContainer}
        >
          <View
            style={styles.stage}
            {...(horizontalSwipeEnabled ? horizontalSwipePan.panHandlers : {})}
          >
            {stepContent}
          </View>
        </View>
      </View>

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

function SelectionCard({
  option,
  disabled,
  hint,
  position,
}: {
  option: SelectionOption<string>;
  disabled: boolean;
  hint?: string;
  position: 'top' | 'bottom';
}) {
  const helperText = disabled ? 'Release to reset' : hint ?? 'Swipe up or down to remove a card';
  const gradientColors = useMemo<readonly [ColorValue, ColorValue]>(() => (
    position === 'top' ? TOP_SELECTION_GRADIENT : BOTTOM_SELECTION_GRADIENT
  ), [position]);
  const surfaceStyles = [
    styles.selectionSurface,
    position === 'top' ? styles.selectionSurfaceTop : styles.selectionSurfaceBottom,
  ];
  return (
    <View style={styles.domainCard}>
      <LinearGradient
        colors={gradientColors}
        start={{ x: 0.5, y: position === 'top' ? 0 : 1 }}
        end={{ x: 0.5, y: position === 'top' ? 1 : 0 }}
        style={StyleSheet.absoluteFillObject}
      />
      <View style={[styles.domainCardAccent, { backgroundColor: option.accent }]} />
      <View style={surfaceStyles}>
        <View>
          <Text style={styles.domainCardTitle}>{option.title}</Text>
          <Text style={styles.domainCardText}>{option.description}</Text>
        </View>
        <Text style={styles.domainCardHint}>{helperText}</Text>
      </View>
    </View>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.summaryRow}>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={styles.summaryValue}>{value}</Text>
    </View>
  );
}

type NumberPickerProps = {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
  suffix?: string;
  active: boolean;
};

function NumberPicker({
  label,
  min,
  max,
  value,
  onChange,
  suffix = '',
  active,
}: NumberPickerProps) {
  const data = useMemo(() => {
    const items: number[] = [];
    for (let i = min; i <= max; i += 1) {
      items.push(i);
    }
    return items;
  }, [max, min]);

  const listRef = useRef<FlatList<number>>(null);
  const padding = ((NUMBER_PICKER_VISIBLE_ROWS - 1) / 2) * NUMBER_PICKER_ITEM_HEIGHT;

  useEffect(() => {
    if (!active) return;
    const index = data.indexOf(value);
    if (index >= 0) {
      requestAnimationFrame(() => {
        listRef.current?.scrollToOffset({
          offset: index * NUMBER_PICKER_ITEM_HEIGHT,
          animated: false,
        });
      });
    }
  }, [active, data, value]);

  const handleMomentumEnd = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offset = event.nativeEvent.contentOffset.y;
    const index = Math.round(offset / NUMBER_PICKER_ITEM_HEIGHT);
    const nextValue = data[index];
    if (typeof nextValue === 'number' && nextValue !== value) {
      onChange(nextValue);
    }
  }, [data, onChange, value]);

  return (
    <View style={styles.pickerContainer}>
      <Text style={styles.pickerLabel}>{label}</Text>
      <View style={styles.pickerWheel}>
        <FlatList
          ref={listRef}
          data={data}
          keyExtractor={(item) => item.toString()}
          renderItem={({ item }) => {
            const selected = item === value;
            return (
              <View style={[styles.pickerItem, selected && styles.pickerItemSelected]}>
                <Text style={[styles.pickerItemText, selected && styles.pickerItemTextSelected]}>
                  {item}{suffix}
                </Text>
              </View>
            );
          }}
          showsVerticalScrollIndicator={false}
          snapToInterval={NUMBER_PICKER_ITEM_HEIGHT}
          decelerationRate="fast"
          onMomentumScrollEnd={handleMomentumEnd}
          getItemLayout={(_, index) => ({
            length: NUMBER_PICKER_ITEM_HEIGHT,
            offset: NUMBER_PICKER_ITEM_HEIGHT * index,
            index,
          })}
          contentContainerStyle={{
            paddingVertical: padding,
          }}
        />
        <View pointerEvents="none" style={styles.pickerHighlight} />
      </View>
    </View>
  );
}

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
            placeholderTextColor="rgba(255,255,255,0.45)"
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
                <ActivityIndicator color={TEXT_PRIMARY} />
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
            placeholderTextColor="rgba(255,255,255,0.45)"
            style={styles.modalInput}
          />
          <TextInput
            value={joinName}
            onChangeText={onChangeName}
            placeholder="Your display name"
            placeholderTextColor="rgba(255,255,255,0.45)"
            style={styles.modalInput}
          />
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          <TouchableOpacity style={[styles.modalButton, styles.modalButtonPrimary]} onPress={onJoin} disabled={isJoining}>
            {isJoining ? (
              <ActivityIndicator color={TEXT_PRIMARY} />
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

const styles = StyleSheet.create({
  outer: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
  },
  screen: {
    flex: 1,
    paddingHorizontal: 24,
    paddingTop: Platform.select({ ios: 60, default: 32 }),
    paddingBottom: 32,
  },
  stepHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 24,
  },
  headerButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  headerButtonText: {
    color: TEXT_PRIMARY,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
  },
  headerPlaceholder: {
    width: 74,
    height: 32,
  },
  stepTitle: {
    color: TEXT_PRIMARY,
    fontSize: 20,
    fontFamily: 'FredokaOne_400Regular',
  },
  stepCounter: {
    color: TEXT_SUBTLE,
    fontSize: 14,
    fontFamily: 'FredokaOne_400Regular',
  },
  stageContainer: {
    flex: 1,
    width: '100%',
    position: 'relative',
  },
  stage: {
    flex: 1,
    justifyContent: 'center',
  },
  introContainer: {
    flex: 1,
    justifyContent: 'space-between',
    paddingVertical: 24,
    paddingHorizontal: 24,
  },
  introTitle: {
    color: TEXT_PRIMARY,
    fontSize: 28,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginBottom: 16,
  },
  introIllustration: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  introCardTop: {
    flexDirection: 'column',
    alignItems: 'center',
    marginBottom: 28,
  },
  introCardBottom: {
    flexDirection: 'column',
    alignItems: 'center',
  },
  introCard: {
    width: 220,
    height: 140,
    borderRadius: 28,
    backgroundColor: PANEL_BASE,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  introArrowUp: {
    width: 0,
    height: 0,
    borderLeftWidth: 18,
    borderRightWidth: 18,
    borderBottomWidth: 26,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: 'rgba(255,255,255,0.45)',
    marginBottom: 16,
  },
  introArrowDown: {
    width: 0,
    height: 0,
    borderLeftWidth: 18,
    borderRightWidth: 18,
    borderTopWidth: 26,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: 'rgba(255,255,255,0.45)',
    marginTop: 16,
  },
  introSwipeLabel: {
    marginTop: 32,
    color: TEXT_MUTED,
    fontSize: 18,
    letterSpacing: 1.1,
    fontFamily: 'FredokaOne_400Regular',
  },
  selectionContainer: {
    flex: 1,
  },
  selectionInstruction: {
    color: TEXT_MUTED,
    fontSize: 16,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginBottom: 16,
    paddingHorizontal: 12,
  },
  selectionStack: {
    flex: 1,
    marginHorizontal: -24,
    borderRadius: 32,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    backgroundColor: PANEL_BASE,
  },
  domainCardWrapper: {
    flex: 1,
    overflow: 'hidden',
  },
  domainCardTop: {
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.12)',
  },
  domainCardBottom: {},
  domainCardHidden: {
    opacity: 0,
  },
  domainCard: {
    flex: 1,
    backgroundColor: PANEL_BASE,
    overflow: 'hidden',
  },
  domainCardAccent: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 4,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  domainCardTitle: {
    color: TEXT_PRIMARY,
    fontSize: 28,
    fontFamily: 'FredokaOne_400Regular',
    marginBottom: 12,
  },
  domainCardText: {
    color: TEXT_MUTED,
    fontSize: 14,
    fontFamily: 'FredokaOne_400Regular',
  },
  domainCardHint: {
    marginTop: 22,
    color: 'rgba(255,255,255,0.45)',
    fontFamily: 'FredokaOne_400Regular',
    letterSpacing: 0.6,
    fontSize: 13,
    textTransform: 'uppercase',
  },
  selectionSurface: {
    flex: 1,
    paddingHorizontal: 28,
    paddingVertical: 32,
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  selectionSurfaceTop: {
    justifyContent: 'flex-end',
  },
  selectionSurfaceBottom: {
    justifyContent: 'flex-start',
  },
  pickerStage: {
    flex: 1,
    justifyContent: 'flex-start',
    alignItems: 'center',
    paddingTop: 0,
    paddingBottom: 48,
  },
  stageTitle: {
    color: TEXT_PRIMARY,
    fontSize: 24,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginBottom: 8,
  },
  stageSubtitle: {
    color: TEXT_SUBTLE,
    fontSize: 14,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginBottom: 24,
  },
  stageSwipeHint: {
    color: TEXT_SUBTLE,
    fontSize: 12,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginTop: 24,
    letterSpacing: 0.5,
  },
  pickerContainer: {
    alignItems: 'center',
    width: '100%',
  },
  pickerLabel: {
    color: TEXT_SUBTLE,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    marginBottom: 16,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  pickerWheel: {
    width: '100%',
    maxWidth: 220,
    height: NUMBER_PICKER_VISIBLE_ROWS * NUMBER_PICKER_ITEM_HEIGHT * 1.5,
    position: 'relative',
  },
  pickerHighlight: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: (NUMBER_PICKER_VISIBLE_ROWS / 2) * NUMBER_PICKER_ITEM_HEIGHT - (NUMBER_PICKER_ITEM_HEIGHT / 2),
    height: NUMBER_PICKER_ITEM_HEIGHT,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.24)',
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  pickerItem: {
    height: NUMBER_PICKER_ITEM_HEIGHT,
    justifyContent: 'center',
    alignItems: 'center',
  },
  pickerItemSelected: {
    transform: [{ scale: 1.04 }],
  },
  pickerItemText: {
    color: 'rgba(255,255,255,0.4)',
    fontSize: 28,
    fontFamily: 'FredokaOne_400Regular',
  },
  pickerItemTextSelected: {
    color: TEXT_PRIMARY,
    fontSize: 36,
  },
  primaryButton: {
    marginTop: 24,
    backgroundColor: PRIMARY_ACCENT,
    paddingVertical: 18,
    borderRadius: 18,
    alignItems: 'center',
  },
  primaryButtonDisabled: {
    opacity: 0.7,
  },
  primaryButtonText: {
    color: '#000',
    fontSize: 18,
    fontFamily: 'FredokaOne_400Regular',
  },
  summaryContainer: {
    flex: 1,
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
  summaryCard: {
    backgroundColor: PANEL_BASE,
    borderRadius: 20,
    paddingVertical: 24,
    paddingHorizontal: 24,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  summaryHeading: {
    color: TEXT_PRIMARY,
    fontSize: 20,
    fontFamily: 'FredokaOne_400Regular',
    marginBottom: 16,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  summaryLabel: {
    color: TEXT_SUBTLE,
    fontSize: 15,
    fontFamily: 'FredokaOne_400Regular',
  },
  summaryValue: {
    color: TEXT_PRIMARY,
    fontSize: 16,
    fontFamily: 'FredokaOne_400Regular',
  },
  errorText: {
    color: '#FF8A80',
    fontSize: 14,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginTop: 16,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    backgroundColor: PANEL_BASE,
    borderRadius: 20,
    paddingHorizontal: 24,
    paddingVertical: 32,
    minHeight: 390,
    borderWidth: 1,
    borderColor: PANEL_BORDER,
  },
  modalTitle: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 22,
    color: TEXT_PRIMARY,
    textAlign: 'center',
    marginBottom: 12,
  },
  modalSubtitle: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: TEXT_MUTED,
    textAlign: 'center',
    marginBottom: 20,
  },
  inviteLink: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: SECONDARY_ACCENT,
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
    borderWidth: 1,
    borderColor: PANEL_BORDER,
  },
  modalInput: {
    borderWidth: 1,
    borderColor: PANEL_BORDER,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 16,
    color: TEXT_PRIMARY,
    backgroundColor: 'rgba(255,255,255,0.05)',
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
    backgroundColor: PRIMARY_ACCENT,
    marginLeft: 12,
  },
  modalButtonSecondary: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: PANEL_BORDER,
  },
  modalButtonText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 15,
    color: TEXT_PRIMARY,
  },
  modalButtonTextSecondary: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 15,
    color: TEXT_MUTED,
  },
  inviteCodeBadge: {
    alignSelf: 'center',
    backgroundColor: 'rgba(255, 107, 53, 0.18)',
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 20,
    marginBottom: 16,
  },
  inviteCodeText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 15,
    color: PRIMARY_ACCENT,
  },
});
