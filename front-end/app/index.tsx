import { useRouter } from 'expo-router';
import { useNavigation } from '@react-navigation/native';
import {
  ActivityIndicator,
  Animated,
  Easing,
  KeyboardAvoidingView,
  PanResponder,
  Platform,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { rememberInitialBattle, rememberMembership } from '@/lib/session-handoff';
import { PickButton } from '@/components/PickButton';
import { useArrowKeyPick } from '@/hooks/useArrowKeyPick';
import {
  createSession,
  Domain,
  ApiError,
  joinSession,
  SessionResponse,
  listRestaurants,
  RestaurantListItem,
} from '@/lib/api';
import { InviteModal } from '@/components/home/InviteModal';
import { JoinModal } from '@/components/home/JoinModal';
import { NumberPicker } from '@/components/home/NumberPicker';
import { RestaurantPicker } from '@/components/home/RestaurantPicker';
import { SelectionCard, SelectionDragReveal } from '@/components/home/SelectionCard';
import { SummaryRow } from '@/components/home/SummaryRow';
import {
  SwipeCueStep,
  SwipeCueTarget,
  SwipeCue,
  SwipeCueOverlay,
  PreBattleWinBurst,
} from '@/components/home/SwipeCue';
import {
  DOMAIN_CHOICES,
  MODE_CHOICES,
  ENTRY_CHOICES,
  SETUP_CHOICES,
  RestaurantCategory,
  RestaurantStartMode,
  RESTAURANT_CATEGORY_CHOICES,
  RESTAURANT_START_CHOICES,
} from '@/components/home/choices';
import { sharedStyles } from '@/components/home/styles';
import {
  SCREEN_BACKGROUND,
  TEXT_PRIMARY,
  TEXT_SUBTLE,
  ICE_ACCENT,
  FIRE_ACCENT,
} from '@/components/home/theme';

const MIN_TIMER = 5;
const MAX_TIMER = 60;
const DEFAULT_TIMER = 10;
const MIN_QUESTIONS = 5;
const MAX_QUESTIONS = 25;
const DEFAULT_QUESTIONS = 10;

const STEP_TITLES = [
  'Create or join',
  'Choose setup',
  'Pick a category',
  'Choose restaurant type',
  'Choose start mode',
  'Pick a starting point',
  'Set your timer',
  'Choose rounds',
  'Choose Swipeoff mode',
  'Review & start',
];

const TOTAL_STEPS = STEP_TITLES.length;

export default function HomeScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const [currentStep, setCurrentStep] = useState(0);
  const [domain, setDomain] = useState<Domain>('restaurants');
  const [restaurantCategory, setRestaurantCategory] = useState<RestaurantCategory>('all');
  const [restaurantStartMode, setRestaurantStartMode] = useState<RestaurantStartMode>('random');
  const [starterRestaurantId, setStarterRestaurantId] = useState<string | null>(null);
  const [restaurantOptions, setRestaurantOptions] = useState<RestaurantListItem[]>([]);
  const [restaurantsLoading, setRestaurantsLoading] = useState(false);
  const [restaurantsError, setRestaurantsError] = useState<string | null>(null);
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
  const restaurantCategoryTopTranslate = useRef(new Animated.Value(0)).current;
  const restaurantCategoryBottomTranslate = useRef(new Animated.Value(0)).current;
  const [dismissedRestaurantCategory, setDismissedRestaurantCategory] = useState<RestaurantCategory | null>(null);
  const [restaurantCategoryLocked, setRestaurantCategoryLocked] = useState(false);
  const restaurantStartTopTranslate = useRef(new Animated.Value(0)).current;
  const restaurantStartBottomTranslate = useRef(new Animated.Value(0)).current;
  const [dismissedRestaurantStart, setDismissedRestaurantStart] = useState<RestaurantStartMode | null>(null);
  const [restaurantStartLocked, setRestaurantStartLocked] = useState(false);
  const [flowRoute, setFlowRoute] = useState<'create' | 'join' | null>(null);
  const [swipeCue, setSwipeCue] = useState<SwipeCue | null>(null);
  const swipeCueProgress = useRef(new Animated.Value(0)).current;
  const swipeCueTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activeInfoCard, setActiveInfoCard] = useState<string | null>(null);
  const [preBattleWinSide, setPreBattleWinSide] = useState<SwipeCueTarget | null>(null);
  const preBattleWinProgress = useRef(new Animated.Value(0)).current;
  const stepFadeAnim = useRef(new Animated.Value(1)).current;

  const goToStep = useCallback((step: number) => {
    setCurrentStep(Math.max(0, Math.min(step, TOTAL_STEPS - 1)));
  }, []);

  const goNext = useCallback(() => {
    setCurrentStep((prev) => Math.min(prev + 1, TOTAL_STEPS - 1));
  }, []);

  const resetSetupState = useCallback((options?: { keepSetupRoute?: boolean }) => {
    setDismissedSetup(null);
    setupTopTranslate.setValue(0);
    setupBottomTranslate.setValue(0);
    setSetupLocked(false);
    if (!options?.keepSetupRoute) {
      setSetupRoute(null);
    }
  }, [setupBottomTranslate, setupTopTranslate]);

  const goBack = useCallback(() => {
    if (currentStep === TOTAL_STEPS - 1) {
      if (setupRoute === 'default') {
        stepFadeAnim.stopAnimation();
        stepFadeAnim.setValue(1);
        resetSetupState();
        setCurrentStep(1);
      } else {
        modeTopTranslate.stopAnimation();
        modeTopTranslate.setValue(0);
        modeBottomTranslate.stopAnimation();
        modeBottomTranslate.setValue(0);
        setDismissedMode(null);
        setModeLocked(false);
        stepFadeAnim.stopAnimation();
        stepFadeAnim.setValue(1);
        setCurrentStep(8);
      }
      return;
    }
    if (currentStep === 6 && domain === 'restaurants' && restaurantStartMode === 'random') {
      setCurrentStep(4);
      return;
    }
    if (currentStep === 6 && domain !== 'restaurants') {
      setCurrentStep(2);
      return;
    }
    setCurrentStep((prev) => {
      const next = Math.max(prev - 1, 0);
      if (next <= 0) {
        setFlowRoute(null);
        setSetupRoute(null);
      }
      return next;
    });
  }, [currentStep, domain, modeBottomTranslate, modeTopTranslate, resetSetupState, restaurantStartMode, setDismissedMode, setFlowRoute, setModeLocked, setupRoute, stepFadeAnim]);

  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', (e: any) => {
      if (currentStep > 0) {
        e.preventDefault();
        goBack();
      }
    });
    return unsubscribe;
  }, [navigation, currentStep, goBack]);

  const showNavigationArrows = useMemo(() => {
    if (showInviteModal || showJoinModal) return false;
    if (isStarting || joiningRoom || isJoiningExisting) return false;
    return true;
  }, [isJoiningExisting, isStarting, joiningRoom, showInviteModal, showJoinModal]);

  const horizontalSwipeEnabled = useMemo(() => showNavigationArrows, [showNavigationArrows]);
  const isCardStackStep = useMemo(() => [0, 1, 2, 3, 4, 8].includes(currentStep), [currentStep]);
  const canGoBack = currentStep > 0 && showNavigationArrows;
  const canGoForward = showNavigationArrows && currentStep < TOTAL_STEPS - 1 && !isCardStackStep;
  const progressFillPercent: `${number}%` = `${((currentStep + 1) / TOTAL_STEPS) * 100}%`;
  const footerNavigationHint = currentStep === TOTAL_STEPS - 1
    ? 'Review and start Swipeoff'
    : canGoForward
      ? 'Swipe left to continue'
      : 'Swipe a card off to choose';
  const footerNavigationArrows = !canGoForward && currentStep !== TOTAL_STEPS - 1 ? '↑  ↓' : '←  →';
  const showScreenDivider = ![5, 6, 7].includes(currentStep);

  useEffect(() => {
    if (domain !== 'restaurants' || restaurantStartMode !== 'pick' || currentStep !== 5) return;
    let cancelled = false;
    setRestaurantsLoading(true);
    setRestaurantsError(null);
    listRestaurants(restaurantCategory)
      .then((items) => {
        if (!cancelled) {
          setRestaurantOptions(items);
          setStarterRestaurantId((current) => (
            current && items.some((item) => item.id === current) ? current : items[0]?.id ?? null
          ));
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setRestaurantsError(err instanceof Error ? err.message : 'Unable to load restaurants.');
          setRestaurantOptions([]);
        }
      })
      .finally(() => {
        if (!cancelled) setRestaurantsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentStep, domain, restaurantCategory, restaurantStartMode]);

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

  const cueSwipeOff = useCallback((step: SwipeCueStep, target: SwipeCueTarget, animatedValue: Animated.Value) => {
    if (swipeCueTimeoutRef.current) {
      clearTimeout(swipeCueTimeoutRef.current);
      swipeCueTimeoutRef.current = null;
    }

    setSwipeCue({ step, target });
    setActiveInfoCard(null);
    swipeCueProgress.stopAnimation();
    swipeCueProgress.setValue(0);
    const distance = Math.min(VERTICAL_SWIPE_THRESHOLD * 0.62, 104);
    const previewOffset = target === 'top' ? -distance : distance;

    animatedValue.stopAnimation();
    Animated.sequence([
      Animated.timing(animatedValue, {
        toValue: previewOffset,
        duration: 180,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.delay(520),
      Animated.spring(animatedValue, {
        toValue: 0,
        useNativeDriver: true,
        bounciness: 10,
      }),
    ]).start();
    Animated.loop(
      Animated.sequence([
        Animated.timing(swipeCueProgress, {
          toValue: 1,
          duration: 420,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(swipeCueProgress, {
          toValue: 0,
          duration: 420,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
      { iterations: 2 },
    ).start();

    swipeCueTimeoutRef.current = setTimeout(() => {
      setSwipeCue((current) => (
        current?.step === step && current.target === target ? null : current
      ));
      swipeCueProgress.stopAnimation();
      swipeCueProgress.setValue(0);
      swipeCueTimeoutRef.current = null;
    }, 1500);
  }, [VERTICAL_SWIPE_THRESHOLD, swipeCueProgress]);

  useEffect(() => () => {
    if (swipeCueTimeoutRef.current) {
      clearTimeout(swipeCueTimeoutRef.current);
      swipeCueTimeoutRef.current = null;
    }
    swipeCueProgress.stopAnimation();
  }, [swipeCueProgress]);

  useEffect(() => {
    setActiveInfoCard(null);
    setPreBattleWinSide(null);
    preBattleWinProgress.stopAnimation();
    preBattleWinProgress.setValue(0);
  }, [currentStep, preBattleWinProgress]);

  const triggerPreBattleWin = useCallback((side: SwipeCueTarget) => {
    setPreBattleWinSide(side);
    preBattleWinProgress.stopAnimation();
    preBattleWinProgress.setValue(0);
    Animated.sequence([
      Animated.timing(preBattleWinProgress, {
        toValue: 1,
        duration: 140,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.delay(180),
      Animated.timing(preBattleWinProgress, {
        toValue: 0,
        duration: 360,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (finished) {
        setPreBattleWinSide(null);
      }
    });
  }, [preBattleWinProgress]);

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
    triggerPreBattleWin(removed === 'create' ? 'bottom' : 'top');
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
  }, [completeEntrySelection, currentStep, entryBottomTranslate, entryLocked, entryTopTranslate, screenHeight, setDismissedEntry, setEntryLocked, triggerPreBattleWin]);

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
      onStartShouldSetPanResponder: () => false,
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

  const completeSetupSelection = useCallback((selection: 'default' | 'custom') => {
    setSetupRoute(selection);
    setSetupLocked(true);
    setTimeout(() => {
      resetSetupState({ keepSetupRoute: true });
      if (selection === 'default') {
        setDomain('restaurants');
        setRestaurantCategory('all');
        setRestaurantStartMode('random');
        setStarterRestaurantId(null);
        setTimer(DEFAULT_TIMER);
        setQuestionCount(DEFAULT_QUESTIONS);
        setGroupMode(false);
        goToStep(TOTAL_STEPS - 1);
      } else {
        goToStep(2);
      }
    }, 240);
  }, [goToStep, resetSetupState, setDomain, setGroupMode, setQuestionCount, setTimer]);

  const animateSetupDismiss = useCallback((removed: 'default' | 'custom', direction: number) => {
    if (setupLocked || currentStep !== 1) {
      return;
    }
    setSetupLocked(true);
    triggerPreBattleWin(removed === 'default' ? 'bottom' : 'top');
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
  }, [completeSetupSelection, currentStep, screenHeight, setupBottomTranslate, setupLocked, setupTopTranslate, triggerPreBattleWin]);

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
      onStartShouldSetPanResponder: () => false,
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
    setStarterRestaurantId(null);
    setDomainLocked(true);
    setTimeout(() => {
      goToStep(chosen === 'restaurants' ? 3 : 6);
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
    triggerPreBattleWin(removed === 'restaurants' ? 'bottom' : 'top');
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
  }, [completeDomainSelection, currentStep, domainLocked, movieTranslate, restaurantTranslate, screenHeight, setDismissedDomain, setDomainLocked, triggerPreBattleWin]);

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
      onStartShouldSetPanResponder: () => false,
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

  const completeRestaurantCategorySelection = useCallback((selection: RestaurantCategory) => {
    setRestaurantCategory(selection);
    setStarterRestaurantId(null);
    setRestaurantCategoryLocked(true);
    setTimeout(() => {
      restaurantCategoryTopTranslate.setValue(0);
      restaurantCategoryBottomTranslate.setValue(0);
      setDismissedRestaurantCategory(null);
      setRestaurantCategoryLocked(false);
      goToStep(4);
    }, 240);
  }, [goToStep, restaurantCategoryBottomTranslate, restaurantCategoryTopTranslate]);

  const animateRestaurantCategoryDismiss = useCallback((removed: RestaurantCategory, direction: number) => {
    if (restaurantCategoryLocked || currentStep !== 3) {
      return;
    }
    setRestaurantCategoryLocked(true);
    triggerPreBattleWin(removed === 'all' ? 'bottom' : 'top');
    const animatedValue = removed === 'all' ? restaurantCategoryTopTranslate : restaurantCategoryBottomTranslate;
    Animated.timing(animatedValue, {
      toValue: direction * (screenHeight + 160),
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(() => {
      setDismissedRestaurantCategory(removed);
      completeRestaurantCategorySelection(removed === 'all' ? 'dessert' : 'all');
    });
  }, [completeRestaurantCategorySelection, currentStep, restaurantCategoryBottomTranslate, restaurantCategoryLocked, restaurantCategoryTopTranslate, screenHeight, triggerPreBattleWin]);

  const restaurantCategoryPanEnabled = currentStep === 3 && domain === 'restaurants' && !restaurantCategoryLocked;
  const restaurantCategoryLastDirection = useRef<'up' | 'down' | null>(null);

  const restaurantCategoryStackPan = useMemo(() => {
    const resetTransforms = () => {
      Animated.spring(restaurantCategoryTopTranslate, {
        toValue: 0,
        useNativeDriver: true,
        bounciness: 12,
      }).start();
      Animated.spring(restaurantCategoryBottomTranslate, {
        toValue: 0,
        useNativeDriver: true,
        bounciness: 12,
      }).start();
      restaurantCategoryLastDirection.current = null;
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, gesture) => restaurantCategoryPanEnabled && Math.abs(gesture.dy) > 6,
      onPanResponderMove: (_, { dy }) => {
        if (dy < -1) {
          restaurantCategoryTopTranslate.setValue(Math.min(0, dy));
          restaurantCategoryBottomTranslate.setValue(0);
          restaurantCategoryLastDirection.current = 'up';
        } else if (dy > 1) {
          restaurantCategoryBottomTranslate.setValue(Math.max(0, dy));
          restaurantCategoryTopTranslate.setValue(0);
          restaurantCategoryLastDirection.current = 'down';
        }
      },
      onPanResponderRelease: (_, { dy, vy }) => {
        const direction = restaurantCategoryLastDirection.current;
        if (direction === 'up') {
          const shouldDismiss = dy <= -VERTICAL_SWIPE_THRESHOLD || vy <= -0.9;
          if (shouldDismiss) {
            animateRestaurantCategoryDismiss('all', -1);
            return;
          }
        } else if (direction === 'down') {
          const shouldDismiss = dy >= VERTICAL_SWIPE_THRESHOLD || vy >= 0.9;
          if (shouldDismiss) {
            animateRestaurantCategoryDismiss('dessert', 1);
            return;
          }
        }
        resetTransforms();
      },
      onPanResponderTerminate: resetTransforms,
    });
  }, [VERTICAL_SWIPE_THRESHOLD, animateRestaurantCategoryDismiss, restaurantCategoryBottomTranslate, restaurantCategoryPanEnabled, restaurantCategoryTopTranslate]);

  const completeRestaurantStartSelection = useCallback((selection: RestaurantStartMode) => {
    setRestaurantStartMode(selection);
    if (selection === 'random') {
      setStarterRestaurantId(null);
    }
    setRestaurantStartLocked(true);
    setTimeout(() => {
      restaurantStartTopTranslate.setValue(0);
      restaurantStartBottomTranslate.setValue(0);
      setDismissedRestaurantStart(null);
      setRestaurantStartLocked(false);
      goToStep(selection === 'pick' ? 5 : 6);
    }, 240);
  }, [goToStep, restaurantStartBottomTranslate, restaurantStartTopTranslate]);

  const animateRestaurantStartDismiss = useCallback((removed: RestaurantStartMode, direction: number) => {
    if (restaurantStartLocked || currentStep !== 4) {
      return;
    }
    setRestaurantStartLocked(true);
    triggerPreBattleWin(removed === 'random' ? 'bottom' : 'top');
    const animatedValue = removed === 'random' ? restaurantStartTopTranslate : restaurantStartBottomTranslate;
    Animated.timing(animatedValue, {
      toValue: direction * (screenHeight + 160),
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(() => {
      setDismissedRestaurantStart(removed);
      completeRestaurantStartSelection(removed === 'random' ? 'pick' : 'random');
    });
  }, [completeRestaurantStartSelection, currentStep, restaurantStartBottomTranslate, restaurantStartLocked, restaurantStartTopTranslate, screenHeight, triggerPreBattleWin]);

  const restaurantStartPanEnabled = currentStep === 4 && domain === 'restaurants' && !restaurantStartLocked;
  const restaurantStartLastDirection = useRef<'up' | 'down' | null>(null);

  const restaurantStartStackPan = useMemo(() => {
    const resetTransforms = () => {
      Animated.spring(restaurantStartTopTranslate, {
        toValue: 0,
        useNativeDriver: true,
        bounciness: 12,
      }).start();
      Animated.spring(restaurantStartBottomTranslate, {
        toValue: 0,
        useNativeDriver: true,
        bounciness: 12,
      }).start();
      restaurantStartLastDirection.current = null;
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, gesture) => restaurantStartPanEnabled && Math.abs(gesture.dy) > 6,
      onPanResponderMove: (_, { dy }) => {
        if (dy < -1) {
          restaurantStartTopTranslate.setValue(Math.min(0, dy));
          restaurantStartBottomTranslate.setValue(0);
          restaurantStartLastDirection.current = 'up';
        } else if (dy > 1) {
          restaurantStartBottomTranslate.setValue(Math.max(0, dy));
          restaurantStartTopTranslate.setValue(0);
          restaurantStartLastDirection.current = 'down';
        }
      },
      onPanResponderRelease: (_, { dy, vy }) => {
        const direction = restaurantStartLastDirection.current;
        if (direction === 'up') {
          const shouldDismiss = dy <= -VERTICAL_SWIPE_THRESHOLD || vy <= -0.9;
          if (shouldDismiss) {
            animateRestaurantStartDismiss('random', -1);
            return;
          }
        } else if (direction === 'down') {
          const shouldDismiss = dy >= VERTICAL_SWIPE_THRESHOLD || vy >= 0.9;
          if (shouldDismiss) {
            animateRestaurantStartDismiss('pick', 1);
            return;
          }
        }
        resetTransforms();
      },
      onPanResponderTerminate: resetTransforms,
    });
  }, [VERTICAL_SWIPE_THRESHOLD, animateRestaurantStartDismiss, restaurantStartBottomTranslate, restaurantStartPanEnabled, restaurantStartTopTranslate]);

  useEffect(() => {
    if (currentStep === 0) {
      resetEntryState();
    }
  }, [currentStep, resetEntryState]);

  useEffect(() => {
    if (currentStep === 1 && !setupLocked) {
      resetSetupState();
    }
  }, [currentStep, setupLocked, resetSetupState]);

  useEffect(() => {
    if (currentStep === 2) {
      setDismissedDomain(null);
      setDomainLocked(false);
      restaurantTranslate.setValue(0);
      movieTranslate.setValue(0);
    }
  }, [currentStep, movieTranslate, restaurantTranslate, setDismissedDomain, setDomainLocked]);

  useEffect(() => {
    if (currentStep === 3) {
      setDismissedRestaurantCategory(null);
      setRestaurantCategoryLocked(false);
      restaurantCategoryTopTranslate.setValue(0);
      restaurantCategoryBottomTranslate.setValue(0);
    }
  }, [currentStep, restaurantCategoryBottomTranslate, restaurantCategoryTopTranslate]);

  useEffect(() => {
    if (currentStep === 4) {
      setDismissedRestaurantStart(null);
      setRestaurantStartLocked(false);
      restaurantStartTopTranslate.setValue(0);
      restaurantStartBottomTranslate.setValue(0);
    }
  }, [currentStep, restaurantStartBottomTranslate, restaurantStartTopTranslate]);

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
    if (currentStep === 8) {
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
      modeTopTranslate.setValue(0);
      modeBottomTranslate.setValue(0);
      setDismissedMode(null);
      setModeLocked(false);
      goToStep(TOTAL_STEPS - 1);
    }, 240);
  }, [goToStep, modeBottomTranslate, modeTopTranslate, setGroupMode]);

  const animateModeDismiss = useCallback((removed: 'group' | 'solo', direction: number) => {
    if (modeLocked || currentStep !== 8) {
      return;
    }
    setModeLocked(true);
    triggerPreBattleWin(removed === 'group' ? 'bottom' : 'top');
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
  }, [completeModeSelection, currentStep, modeBottomTranslate, modeLocked, modeTopTranslate, screenHeight, setDismissedMode, setModeLocked, triggerPreBattleWin]);

  const modePanEnabled = currentStep === 8 && !modeLocked;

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
      onStartShouldSetPanResponder: () => false,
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
        restaurantCategory: domain === 'restaurants' ? restaurantCategory : undefined,
        starterRestaurantId: domain === 'restaurants' && restaurantStartMode === 'pick' ? starterRestaurantId : null,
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
          timer: String(numericTimer),
          questionCount: String(questionCount),
          restaurantCategory,
          starterRestaurantId: domain === 'restaurants' && restaurantStartMode === 'pick' ? starterRestaurantId ?? undefined : undefined,
        },
      });
    } catch (err) {
      const message = err instanceof ApiError || err instanceof Error
        ? err.message
        : 'Unable to start a Swipeoff.';
      setError(message);
    } finally {
      setIsStarting(false);
    }
  }, [domain, groupMode, isStarting, questionCount, restaurantCategory, restaurantStartMode, router, starterRestaurantId, timer]);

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
          timer: String(joined.timerSeconds ?? DEFAULT_TIMER),
          isGroup: 'true',
          questionCount: joined.maxBattles ? String(joined.maxBattles) : undefined,
        },
      });
    } catch (err) {
      const message = err instanceof ApiError || err instanceof Error
        ? err.message
        : 'Unable to join the shared Swipeoff.';
      setJoinError(message);
    } finally {
      setIsJoiningExisting(false);
    }
  }, [isJoiningExisting, joinCode, joinDisplayName, router]);

  const handleEntryCardPress = useCallback((choice: 'create' | 'join') => {
    if (!entryPanEnabled) return;
    const target = choice === 'create' ? 'bottom' : 'top';
    cueSwipeOff('entry', target, target === 'top' ? entryTopTranslate : entryBottomTranslate);
  }, [cueSwipeOff, entryBottomTranslate, entryPanEnabled, entryTopTranslate]);

  const handleSetupCardPress = useCallback((choice: 'default' | 'custom') => {
    if (!setupPanEnabled) return;
    const target = choice === 'default' ? 'bottom' : 'top';
    cueSwipeOff('setup', target, target === 'top' ? setupTopTranslate : setupBottomTranslate);
  }, [cueSwipeOff, setupBottomTranslate, setupPanEnabled, setupTopTranslate]);

  const handleDomainCardPress = useCallback((choice: Domain) => {
    if (!domainPanEnabled) return;
    const target = choice === 'restaurants' ? 'bottom' : 'top';
    cueSwipeOff('domain', target, target === 'top' ? restaurantTranslate : movieTranslate);
  }, [cueSwipeOff, domainPanEnabled, movieTranslate, restaurantTranslate]);

  const handleRestaurantCategoryCardPress = useCallback((choice: RestaurantCategory) => {
    if (!restaurantCategoryPanEnabled) return;
    const target = choice === 'all' ? 'bottom' : 'top';
    cueSwipeOff('restaurantCategory', target, target === 'top' ? restaurantCategoryTopTranslate : restaurantCategoryBottomTranslate);
  }, [cueSwipeOff, restaurantCategoryBottomTranslate, restaurantCategoryPanEnabled, restaurantCategoryTopTranslate]);

  const handleRestaurantStartCardPress = useCallback((choice: RestaurantStartMode) => {
    if (!restaurantStartPanEnabled) return;
    const target = choice === 'random' ? 'bottom' : 'top';
    cueSwipeOff('restaurantStart', target, target === 'top' ? restaurantStartTopTranslate : restaurantStartBottomTranslate);
  }, [cueSwipeOff, restaurantStartBottomTranslate, restaurantStartPanEnabled, restaurantStartTopTranslate]);

  // Up and down arrow keys swipe the top or bottom card of whichever step is
  // showing a pair, like the swipe does.
  const arrowKeyStack: [() => void, () => void] | null = entryPanEnabled
    ? [() => animateEntryDismiss('create', -1), () => animateEntryDismiss('join', 1)]
    : setupPanEnabled
      ? [() => animateSetupDismiss('default', -1), () => animateSetupDismiss('custom', 1)]
      : domainPanEnabled
        ? [() => animateDismiss('restaurants', -1), () => animateDismiss('movies', 1)]
        : restaurantCategoryPanEnabled
          ? [() => animateRestaurantCategoryDismiss('all', -1), () => animateRestaurantCategoryDismiss('dessert', 1)]
          : restaurantStartPanEnabled
            ? [() => animateRestaurantStartDismiss('random', -1), () => animateRestaurantStartDismiss('pick', 1)]
            : modePanEnabled
              ? [() => animateModeDismiss('group', -1), () => animateModeDismiss('solo', 1)]
              : null;
  useArrowKeyPick(arrowKeyStack !== null, () => arrowKeyStack?.[0](), () => arrowKeyStack?.[1]());

  const handleModeCardPress = useCallback((choice: 'group' | 'solo') => {
    if (!modePanEnabled) return;
    const target = choice === 'group' ? 'bottom' : 'top';
    cueSwipeOff('mode', target, target === 'top' ? modeTopTranslate : modeBottomTranslate);
  }, [cueSwipeOff, modeBottomTranslate, modePanEnabled, modeTopTranslate]);

  const renderEntryStep = () => (
    <View style={styles.selectionContainer}>
      <View style={styles.selectionStack} {...entryStackPan.panHandlers}>
        <SelectionDragReveal position="top" translate={entryTopTranslate} />
        <SelectionDragReveal position="bottom" translate={entryBottomTranslate} />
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
          <PreBattleWinBurst side="top" activeSide={preBattleWinSide} progress={preBattleWinProgress} />
          <SelectionCard
            option={ENTRY_CHOICES[0]}
            disabled={!entryPanEnabled}
            hint={entryPanEnabled ? 'Swipe up to remove this card' : 'Release to reset'}
            position="top"
            onPress={() => handleEntryCardPress('create')}
            showInfo={activeInfoCard === ENTRY_CHOICES[0].key}
            anyInfoVisible={Boolean(activeInfoCard)}
            onToggleInfo={() => setActiveInfoCard((current) => (current === ENTRY_CHOICES[0].key ? null : ENTRY_CHOICES[0].key))}
            onDismissInfo={() => setActiveInfoCard(null)}
          />
          {entryPanEnabled && (
            <PickButton title={ENTRY_CHOICES[0].title} onPick={() => animateEntryDismiss(ENTRY_CHOICES[1].key, 1)} />
          )}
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
          <PreBattleWinBurst side="bottom" activeSide={preBattleWinSide} progress={preBattleWinProgress} />
          <SelectionCard
            option={ENTRY_CHOICES[1]}
            disabled={!entryPanEnabled}
            hint={entryPanEnabled ? 'Swipe down to remove this card' : 'Release to reset'}
            position="bottom"
            onPress={() => handleEntryCardPress('join')}
            showInfo={activeInfoCard === ENTRY_CHOICES[1].key}
            anyInfoVisible={Boolean(activeInfoCard)}
            onToggleInfo={() => setActiveInfoCard((current) => (current === ENTRY_CHOICES[1].key ? null : ENTRY_CHOICES[1].key))}
            onDismissInfo={() => setActiveInfoCard(null)}
          />
          {entryPanEnabled && (
            <PickButton title={ENTRY_CHOICES[1].title} onPick={() => animateEntryDismiss(ENTRY_CHOICES[0].key, -1)} />
          )}
        </Animated.View>
        {swipeCue?.step === 'entry' ? (
          <SwipeCueOverlay
            direction={swipeCue.target === 'top' ? 'up' : 'down'}
            progress={swipeCueProgress}
          />
        ) : null}
      </View>
    </View>
  );

  const renderSetupStep = () => (
    <View style={styles.selectionContainer}>
      <View style={styles.selectionStack} {...setupStackPan.panHandlers}>
        <SelectionDragReveal position="top" translate={setupTopTranslate} />
        <SelectionDragReveal position="bottom" translate={setupBottomTranslate} />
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
          <PreBattleWinBurst side="top" activeSide={preBattleWinSide} progress={preBattleWinProgress} />
          <SelectionCard
            option={SETUP_CHOICES[0]}
            disabled={!setupPanEnabled}
            hint={setupPanEnabled ? 'Swipe up to remove this card' : 'Release to reset'}
            position="top"
            onPress={() => handleSetupCardPress('default')}
            showInfo={activeInfoCard === SETUP_CHOICES[0].key}
            anyInfoVisible={Boolean(activeInfoCard)}
            onToggleInfo={() => setActiveInfoCard((current) => (current === SETUP_CHOICES[0].key ? null : SETUP_CHOICES[0].key))}
            onDismissInfo={() => setActiveInfoCard(null)}
          />
          {setupPanEnabled && (
            <PickButton title={SETUP_CHOICES[0].title} onPick={() => animateSetupDismiss(SETUP_CHOICES[1].key, 1)} />
          )}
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
          <PreBattleWinBurst side="bottom" activeSide={preBattleWinSide} progress={preBattleWinProgress} />
          <SelectionCard
            option={SETUP_CHOICES[1]}
            disabled={!setupPanEnabled}
            hint={setupPanEnabled ? 'Swipe down to remove this card' : 'Release to reset'}
            position="bottom"
            onPress={() => handleSetupCardPress('custom')}
            showInfo={activeInfoCard === SETUP_CHOICES[1].key}
            anyInfoVisible={Boolean(activeInfoCard)}
            onToggleInfo={() => setActiveInfoCard((current) => (current === SETUP_CHOICES[1].key ? null : SETUP_CHOICES[1].key))}
            onDismissInfo={() => setActiveInfoCard(null)}
          />
          {setupPanEnabled && (
            <PickButton title={SETUP_CHOICES[1].title} onPick={() => animateSetupDismiss(SETUP_CHOICES[0].key, -1)} />
          )}
        </Animated.View>
        {swipeCue?.step === 'setup' ? (
          <SwipeCueOverlay
            direction={swipeCue.target === 'top' ? 'up' : 'down'}
            progress={swipeCueProgress}
          />
        ) : null}
      </View>
    </View>
  );

  const renderDomainStep = () => (
    <View style={styles.selectionContainer}>
      <View style={styles.selectionStack} {...domainStackPan.panHandlers}>
        <SelectionDragReveal position="top" translate={restaurantTranslate} />
        <SelectionDragReveal position="bottom" translate={movieTranslate} />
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
          <PreBattleWinBurst side="top" activeSide={preBattleWinSide} progress={preBattleWinProgress} />
          <SelectionCard
            option={DOMAIN_CHOICES[0]}
            disabled={!domainPanEnabled}
            hint={domainPanEnabled ? 'Swipe up to remove this card' : 'Release to reset'}
            position="top"
            onPress={() => handleDomainCardPress('restaurants')}
            showInfo={activeInfoCard === DOMAIN_CHOICES[0].key}
            anyInfoVisible={Boolean(activeInfoCard)}
            onToggleInfo={() => setActiveInfoCard((current) => (current === DOMAIN_CHOICES[0].key ? null : DOMAIN_CHOICES[0].key))}
            onDismissInfo={() => setActiveInfoCard(null)}
          />
          {domainPanEnabled && (
            <PickButton title={DOMAIN_CHOICES[0].title} onPick={() => animateDismiss(DOMAIN_CHOICES[1].key, 1)} />
          )}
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
          <PreBattleWinBurst side="bottom" activeSide={preBattleWinSide} progress={preBattleWinProgress} />
          <SelectionCard
            option={DOMAIN_CHOICES[1]}
            disabled={!domainPanEnabled}
            hint={domainPanEnabled ? 'Swipe down to remove this card' : 'Release to reset'}
            position="bottom"
            onPress={() => handleDomainCardPress('movies')}
            showInfo={activeInfoCard === DOMAIN_CHOICES[1].key}
            anyInfoVisible={Boolean(activeInfoCard)}
            onToggleInfo={() => setActiveInfoCard((current) => (current === DOMAIN_CHOICES[1].key ? null : DOMAIN_CHOICES[1].key))}
            onDismissInfo={() => setActiveInfoCard(null)}
          />
          {domainPanEnabled && (
            <PickButton title={DOMAIN_CHOICES[1].title} onPick={() => animateDismiss(DOMAIN_CHOICES[0].key, -1)} />
          )}
        </Animated.View>
        {swipeCue?.step === 'domain' ? (
          <SwipeCueOverlay
            direction={swipeCue.target === 'top' ? 'up' : 'down'}
            progress={swipeCueProgress}
          />
        ) : null}
      </View>
    </View>
  );

  const renderRestaurantCategoryStep = () => {
    if (domain !== 'restaurants') {
      return renderTimerStep();
    }

    return (
      <View style={styles.selectionContainer}>
        <View style={styles.selectionStack} {...restaurantCategoryStackPan.panHandlers}>
          <SelectionDragReveal position="top" translate={restaurantCategoryTopTranslate} />
          <SelectionDragReveal position="bottom" translate={restaurantCategoryBottomTranslate} />
          <Animated.View
            style={[
              styles.domainCardWrapper,
              styles.domainCardTop,
              dismissedRestaurantCategory === 'all' ? styles.domainCardHidden : null,
              {
                transform: [
                  { translateY: restaurantCategoryTopTranslate },
                  {
                    rotate: restaurantCategoryTopTranslate.interpolate({
                      inputRange: [-240, 0, 240],
                      outputRange: ['-3deg', '0deg', '3deg'],
                    }),
                  },
                ],
              },
            ]}
          >
            <PreBattleWinBurst side="top" activeSide={preBattleWinSide} progress={preBattleWinProgress} />
            <SelectionCard
              option={RESTAURANT_CATEGORY_CHOICES[0]}
              disabled={!restaurantCategoryPanEnabled}
              position="top"
              onPress={() => handleRestaurantCategoryCardPress('all')}
              showInfo={activeInfoCard === RESTAURANT_CATEGORY_CHOICES[0].key}
              anyInfoVisible={Boolean(activeInfoCard)}
              onToggleInfo={() => setActiveInfoCard((current) => (current === RESTAURANT_CATEGORY_CHOICES[0].key ? null : RESTAURANT_CATEGORY_CHOICES[0].key))}
              onDismissInfo={() => setActiveInfoCard(null)}
            />
            {restaurantCategoryPanEnabled && (
              <PickButton title={RESTAURANT_CATEGORY_CHOICES[0].title} onPick={() => animateRestaurantCategoryDismiss(RESTAURANT_CATEGORY_CHOICES[1].key, 1)} />
            )}
          </Animated.View>
          <Animated.View
            style={[
              styles.domainCardWrapper,
              styles.domainCardBottom,
              dismissedRestaurantCategory === 'dessert' ? styles.domainCardHidden : null,
              {
                transform: [
                  { translateY: restaurantCategoryBottomTranslate },
                  {
                    rotate: restaurantCategoryBottomTranslate.interpolate({
                      inputRange: [-240, 0, 240],
                      outputRange: ['-3deg', '0deg', '3deg'],
                    }),
                  },
                ],
              },
            ]}
          >
            <PreBattleWinBurst side="bottom" activeSide={preBattleWinSide} progress={preBattleWinProgress} />
            <SelectionCard
              option={RESTAURANT_CATEGORY_CHOICES[1]}
              disabled={!restaurantCategoryPanEnabled}
              position="bottom"
              onPress={() => handleRestaurantCategoryCardPress('dessert')}
              showInfo={activeInfoCard === RESTAURANT_CATEGORY_CHOICES[1].key}
              anyInfoVisible={Boolean(activeInfoCard)}
              onToggleInfo={() => setActiveInfoCard((current) => (current === RESTAURANT_CATEGORY_CHOICES[1].key ? null : RESTAURANT_CATEGORY_CHOICES[1].key))}
              onDismissInfo={() => setActiveInfoCard(null)}
            />
            {restaurantCategoryPanEnabled && (
              <PickButton title={RESTAURANT_CATEGORY_CHOICES[1].title} onPick={() => animateRestaurantCategoryDismiss(RESTAURANT_CATEGORY_CHOICES[0].key, -1)} />
            )}
          </Animated.View>
          {swipeCue?.step === 'restaurantCategory' ? (
            <SwipeCueOverlay
              direction={swipeCue.target === 'top' ? 'up' : 'down'}
              progress={swipeCueProgress}
            />
          ) : null}
        </View>
      </View>
    );
  };

  const renderRestaurantStartModeStep = () => {
    if (domain !== 'restaurants') {
      return renderTimerStep();
    }

    return (
      <View style={styles.selectionContainer}>
        <View style={styles.selectionStack} {...restaurantStartStackPan.panHandlers}>
          <SelectionDragReveal position="top" translate={restaurantStartTopTranslate} />
          <SelectionDragReveal position="bottom" translate={restaurantStartBottomTranslate} />
          <Animated.View
            style={[
              styles.domainCardWrapper,
              styles.domainCardTop,
              dismissedRestaurantStart === 'random' ? styles.domainCardHidden : null,
              {
                transform: [
                  { translateY: restaurantStartTopTranslate },
                  {
                    rotate: restaurantStartTopTranslate.interpolate({
                      inputRange: [-240, 0, 240],
                      outputRange: ['-3deg', '0deg', '3deg'],
                    }),
                  },
                ],
              },
            ]}
          >
            <PreBattleWinBurst side="top" activeSide={preBattleWinSide} progress={preBattleWinProgress} />
            <SelectionCard
              option={RESTAURANT_START_CHOICES[0]}
              disabled={!restaurantStartPanEnabled}
              position="top"
              onPress={() => handleRestaurantStartCardPress('random')}
              showInfo={activeInfoCard === RESTAURANT_START_CHOICES[0].key}
              anyInfoVisible={Boolean(activeInfoCard)}
              onToggleInfo={() => setActiveInfoCard((current) => (current === RESTAURANT_START_CHOICES[0].key ? null : RESTAURANT_START_CHOICES[0].key))}
              onDismissInfo={() => setActiveInfoCard(null)}
            />
            {restaurantStartPanEnabled && (
              <PickButton title={RESTAURANT_START_CHOICES[0].title} onPick={() => animateRestaurantStartDismiss(RESTAURANT_START_CHOICES[1].key, 1)} />
            )}
          </Animated.View>
          <Animated.View
            style={[
              styles.domainCardWrapper,
              styles.domainCardBottom,
              dismissedRestaurantStart === 'pick' ? styles.domainCardHidden : null,
              {
                transform: [
                  { translateY: restaurantStartBottomTranslate },
                  {
                    rotate: restaurantStartBottomTranslate.interpolate({
                      inputRange: [-240, 0, 240],
                      outputRange: ['-3deg', '0deg', '3deg'],
                    }),
                  },
                ],
              },
            ]}
          >
            <PreBattleWinBurst side="bottom" activeSide={preBattleWinSide} progress={preBattleWinProgress} />
            <SelectionCard
              option={RESTAURANT_START_CHOICES[1]}
              disabled={!restaurantStartPanEnabled}
              position="bottom"
              onPress={() => handleRestaurantStartCardPress('pick')}
              showInfo={activeInfoCard === RESTAURANT_START_CHOICES[1].key}
              anyInfoVisible={Boolean(activeInfoCard)}
              onToggleInfo={() => setActiveInfoCard((current) => (current === RESTAURANT_START_CHOICES[1].key ? null : RESTAURANT_START_CHOICES[1].key))}
              onDismissInfo={() => setActiveInfoCard(null)}
            />
            {restaurantStartPanEnabled && (
              <PickButton title={RESTAURANT_START_CHOICES[1].title} onPick={() => animateRestaurantStartDismiss(RESTAURANT_START_CHOICES[0].key, -1)} />
            )}
          </Animated.View>
          {swipeCue?.step === 'restaurantStart' ? (
            <SwipeCueOverlay
              direction={swipeCue.target === 'top' ? 'up' : 'down'}
              progress={swipeCueProgress}
            />
          ) : null}
        </View>
      </View>
    );
  };

  const renderRestaurantStarterStep = () => {
    if (domain !== 'restaurants') {
      return renderTimerStep();
    }

    return (
      <View style={styles.restaurantPickerStage}>
        {restaurantsLoading ? (
          <View style={styles.restaurantLoading}>
            <ActivityIndicator color={ICE_ACCENT} />
          </View>
        ) : restaurantsError ? (
          <Text style={sharedStyles.errorText}>{restaurantsError}</Text>
        ) : (
          <RestaurantPicker
            items={restaurantOptions}
            value={starterRestaurantId}
            onChange={setStarterRestaurantId}
            active={currentStep === 5}
          />
        )}
      </View>
    );
  };

  const renderTimerStep = () => (
    <View style={styles.pickerStage}>
      <NumberPicker
        label="Seconds"
        min={MIN_TIMER}
        max={MAX_TIMER}
        value={timer}
        onChange={setTimer}
        suffix="s"
        active={currentStep === 6}
        variant="neutral"
      />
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
        active={currentStep === 7}
        variant="neutral"
      />
    </View>
  );

  const renderModeStep = () => (
    <View style={styles.selectionContainer}>
      <View style={styles.selectionStack} {...modeStackPan.panHandlers}>
        <SelectionDragReveal position="top" translate={modeTopTranslate} />
        <SelectionDragReveal position="bottom" translate={modeBottomTranslate} />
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
          <PreBattleWinBurst side="top" activeSide={preBattleWinSide} progress={preBattleWinProgress} />
          <SelectionCard
            option={MODE_CHOICES[0]}
            disabled={!modePanEnabled}
            hint={modePanEnabled ? 'Swipe up to remove this card' : 'Release to reset'}
            position="top"
            onPress={() => handleModeCardPress('group')}
            showInfo={activeInfoCard === MODE_CHOICES[0].key}
            anyInfoVisible={Boolean(activeInfoCard)}
            onToggleInfo={() => setActiveInfoCard((current) => (current === MODE_CHOICES[0].key ? null : MODE_CHOICES[0].key))}
            onDismissInfo={() => setActiveInfoCard(null)}
          />
          {modePanEnabled && (
            <PickButton title={MODE_CHOICES[0].title} onPick={() => animateModeDismiss(MODE_CHOICES[1].key, 1)} />
          )}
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
          <PreBattleWinBurst side="bottom" activeSide={preBattleWinSide} progress={preBattleWinProgress} />
          <SelectionCard
            option={MODE_CHOICES[1]}
            disabled={!modePanEnabled}
            hint={modePanEnabled ? 'Swipe down to remove this card' : 'Release to reset'}
            position="bottom"
            onPress={() => handleModeCardPress('solo')}
            showInfo={activeInfoCard === MODE_CHOICES[1].key}
            anyInfoVisible={Boolean(activeInfoCard)}
            onToggleInfo={() => setActiveInfoCard((current) => (current === MODE_CHOICES[1].key ? null : MODE_CHOICES[1].key))}
            onDismissInfo={() => setActiveInfoCard(null)}
          />
          {modePanEnabled && (
            <PickButton title={MODE_CHOICES[1].title} onPick={() => animateModeDismiss(MODE_CHOICES[0].key, -1)} />
          )}
        </Animated.View>
        {swipeCue?.step === 'mode' ? (
          <SwipeCueOverlay
            direction={swipeCue.target === 'top' ? 'up' : 'down'}
            progress={swipeCueProgress}
          />
        ) : null}
      </View>
    </View>
  );

  const renderSummaryStep = () => (
    <View style={styles.summaryContainer}>
      <View style={styles.summaryCard}>
        <LinearGradient
          pointerEvents="none"
          colors={['rgba(168, 246, 255, 0.16)', 'rgba(18, 18, 18, 0.88)', 'rgba(239, 85, 68, 0.14)']}
          locations={[0, 0.48, 1]}
          style={StyleSheet.absoluteFillObject}
        />
        <View style={styles.summaryTopEdge} />
        <View style={styles.summaryBottomEdge} />
        <Text style={styles.summaryEyebrow}>Ready</Text>
        <Text style={styles.summaryHeading}>Swipeoff setup</Text>
        <View style={styles.summaryRows}>
          <SummaryRow icon={domain === 'movies' ? 'movie-open' : 'silverware-fork-knife'} label="Category" value={domain === 'movies' ? 'Movies' : 'Restaurants'} accent={ICE_ACCENT} />
          {domain === 'restaurants' ? (
            <SummaryRow icon={restaurantCategory === 'dessert' ? 'cupcake' : 'silverware'} label="Restaurant type" value={restaurantCategory === 'dessert' ? 'Dessert' : 'All restaurants'} accent={ICE_ACCENT} />
          ) : null}
          {domain === 'restaurants' ? (
            <SummaryRow icon={restaurantStartMode === 'pick' ? 'map-marker-radius-outline' : 'shuffle-variant'} label="Start mode" value={restaurantStartMode === 'pick' ? 'Pick start' : 'Random start'} accent={FIRE_ACCENT} />
          ) : null}
          {domain === 'restaurants' && restaurantStartMode === 'pick' && starterRestaurantId ? (
            <SummaryRow icon="map-marker-radius-outline" label="Starting point" value={restaurantOptions.find((item) => item.id === starterRestaurantId)?.name ?? 'Selected restaurant'} accent={FIRE_ACCENT} />
          ) : null}
          <SummaryRow icon="timer-outline" label="Timer" value={`${timer} seconds`} accent={ICE_ACCENT} />
          <SummaryRow icon="format-list-numbered" label="Rounds" value={`${questionCount} matchups`} accent={FIRE_ACCENT} />
          <SummaryRow icon={groupMode ? 'account-group' : 'account'} label="Mode" value={groupMode ? 'Group Swipeoff' : 'Solo Swipeoff'} accent={FIRE_ACCENT} />
        </View>
      </View>

      {error && <Text style={sharedStyles.errorText}>{error}</Text>}

      <TouchableOpacity
        style={[styles.primaryButton, isStarting && styles.primaryButtonDisabled]}
        activeOpacity={0.8}
        disabled={isStarting}
        onPress={handleStart}
      >
        {isStarting ? (
          <ActivityIndicator color={SCREEN_BACKGROUND} />
        ) : (
          <View style={styles.primaryButtonContent}>
            <MaterialCommunityIcons name="sword-cross" size={20} color={SCREEN_BACKGROUND} />
            <Text style={styles.primaryButtonText}>Start Swipeoff</Text>
          </View>
        )}
      </TouchableOpacity>
    </View>
  );

  const stepContent = (() => {
    if (currentStep === 0) return renderEntryStep();
    if (currentStep === 1) return renderSetupStep();
    if (currentStep === 2) return renderDomainStep();
    if (currentStep === 3) return renderRestaurantCategoryStep();
    if (currentStep === 4) return renderRestaurantStartModeStep();
    if (currentStep === 5) return renderRestaurantStarterStep();
    if (currentStep === 6) return renderTimerStep();
    if (currentStep === 7) return renderQuestionStep();
    if (currentStep === 8) return renderModeStep();
    return renderSummaryStep();
  })();

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.outer}
    >
      <View style={styles.screen}>
        <LinearGradient
          pointerEvents="none"
          colors={[
            'rgba(216, 251, 255, 0.72)',
            'rgba(93, 176, 204, 0.5)',
            'rgba(42, 58, 58, 0.78)',
            'rgba(112, 52, 42, 0.64)',
            'rgba(239, 85, 68, 0.68)',
          ]}
          locations={[0, 0.24, 0.5, 0.76, 1]}
          style={styles.screenAmbient}
        />
        {showScreenDivider ? <View pointerEvents="none" style={styles.screenDividerGlow} /> : null}
        <View style={styles.stepHeader}>
          <View style={styles.stepTitleRow}>
            <Text style={styles.stepTitle}>{STEP_TITLES[currentStep]}</Text>
            <Text style={styles.stepCounter}>{currentStep + 1} / {TOTAL_STEPS}</Text>
          </View>
          <View style={styles.stepProgressTrack}>
            <LinearGradient
              colors={['#D8FBFF', ICE_ACCENT]}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={[styles.stepProgressFill, { width: progressFillPercent }]}
            />
          </View>
        </View>
        <Animated.View
          style={[styles.stageContainer, { opacity: stepFadeAnim }]}
        >
          <View
            key={currentStep}
            style={styles.stage}
            {...(horizontalSwipeEnabled ? horizontalSwipePan.panHandlers : {})}
          >
            {stepContent}
          </View>
        </Animated.View>
        {showNavigationArrows ? (
          <View style={styles.bottomNavigation}>
            <TouchableOpacity
              style={[styles.footerButton, !canGoBack && styles.footerButtonDisabled]}
              onPress={goBack}
              disabled={!canGoBack}
              activeOpacity={0.82}
            >
              <View style={styles.footerButtonContent}>
                <MaterialCommunityIcons name="chevron-left" size={18} color={!canGoBack ? TEXT_SUBTLE : TEXT_PRIMARY} />
                <Text style={[styles.footerButtonText, !canGoBack && styles.footerButtonTextDisabled]}>Back</Text>
              </View>
            </TouchableOpacity>
            <View style={styles.footerHint}>
              <Text style={styles.footerHintArrows}>{footerNavigationArrows}</Text>
              <Text style={styles.footerHintText}>{footerNavigationHint}</Text>
            </View>
            <TouchableOpacity
              style={[styles.footerButton, !canGoForward && styles.footerButtonDisabled]}
              onPress={goNext}
              disabled={!canGoForward}
              activeOpacity={0.82}
            >
              <View style={styles.footerButtonContent}>
                <Text style={[styles.footerButtonText, !canGoForward && styles.footerButtonTextDisabled]}>Next</Text>
                <MaterialCommunityIcons name="chevron-right" size={18} color={!canGoForward ? TEXT_SUBTLE : TEXT_PRIMARY} />
              </View>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>

      <InviteModal
        visible={showInviteModal}
        sessionId={inviteDetails?.sessionId ?? ''}
        onRequestClose={() => {
          if (!joiningRoom) {
            setShowInviteModal(false);
          }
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
        onEnterRoom={async () => {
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
                timer: String(clampTimer(timer)),
                questionCount: joined.maxBattles ? String(joined.maxBattles) : String(questionCount),
                isGroup: 'true',
              },
            });
          } catch (err) {
            const message = err instanceof ApiError || err instanceof Error
              ? err.message
              : 'Unable to join the shared Swipeoff.';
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
    backgroundColor: '#06080D',
  },
  screen: {
    flex: 1,
    position: 'relative',
    overflow: 'hidden',
    paddingHorizontal: 24,
    paddingTop: Platform.select({ ios: 48, default: 20 }),
    paddingBottom: 18,
  },
  screenAmbient: {
    ...StyleSheet.absoluteFillObject,
  },
  screenDividerGlow: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '50%',
    height: 2,
    backgroundColor: 'rgba(255,255,255,0.2)',
    shadowColor: '#FFFFFF',
    shadowOpacity: 0.56,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 0 },
    zIndex: 1,
  },
  stepHeader: {
    marginBottom: 12,
    zIndex: 2,
  },
  stepTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  stepTitle: {
    color: TEXT_PRIMARY,
    fontSize: 18,
    fontFamily: 'FredokaOne_400Regular',
    flex: 1,
  },
  stepCounter: {
    color: ICE_ACCENT,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 13,
    opacity: 0.9,
  },
  stepProgressTrack: {
    height: 6,
    width: '100%',
    borderRadius: 999,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  stepProgressFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    height: '100%',
    borderRadius: 999,
    shadowColor: ICE_ACCENT,
    shadowOpacity: 0.5,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 0 },
  },
  stageContainer: {
    flex: 1,
    width: '100%',
    position: 'relative',
    zIndex: 2,
  },
  stage: {
    flex: 1,
    justifyContent: 'center',
  },
  bottomNavigation: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 10,
    zIndex: 2,
  },
  footerButton: {
    width: 76,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(239,110,95,0.8)',
    backgroundColor: 'rgba(239,85,68,0.22)',
    shadowColor: FIRE_ACCENT,
    shadowOpacity: 0.38,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 0 },
  },
  footerButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  footerButtonDisabled: {
    opacity: 0.38,
  },
  footerButtonText: {
    color: TEXT_PRIMARY,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
  },
  footerButtonTextDisabled: {
    color: TEXT_SUBTLE,
  },
  footerHint: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  footerHintArrows: {
    color: '#F47666',
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 18,
    lineHeight: 22,
  },
  footerHintText: {
    color: TEXT_SUBTLE,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 11,
    textAlign: 'center',
    marginTop: 2,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  selectionContainer: {
    flex: 1,
  },
  selectionStack: {
    flex: 1,
    marginHorizontal: -24,
    borderRadius: 0,
    overflow: 'hidden',
    backgroundColor: 'rgba(18, 18, 18, 0.76)',
    position: 'relative',
    // A mouse drag on web selected text instead of moving the card.
    userSelect: 'none',
  },
  domainCardWrapper: {
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
    zIndex: 2,
  },
  domainCardTop: {
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(168,246,255,0.62)',
  },
  domainCardBottom: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(239,85,68,0.62)',
  },
  domainCardHidden: {
    opacity: 0,
  },
  pickerStage: {
    flex: 1,
    justifyContent: 'flex-start',
    alignItems: 'center',
    paddingTop: 0,
    paddingBottom: 24,
  },
  restaurantPickerStage: {
    flex: 1,
    paddingHorizontal: 2,
    paddingTop: 8,
    justifyContent: 'flex-start',
    alignItems: 'center',
  },
  restaurantLoading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButton: {
    marginTop: 14,
    backgroundColor: FIRE_ACCENT,
    paddingVertical: 15,
    borderRadius: 999,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: 'rgba(244, 118, 102, 0.9)',
    shadowColor: FIRE_ACCENT,
    shadowOpacity: 0.34,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 0 },
  },
  primaryButtonDisabled: {
    opacity: 0.7,
  },
  primaryButtonText: {
    color: '#000',
    fontSize: 18,
    fontFamily: 'FredokaOne_400Regular',
    marginLeft: 8,
  },
  primaryButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryContainer: {
    flex: 1,
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  summaryCard: {
    flex: 1,
    maxHeight: 430,
    backgroundColor: 'rgba(18, 18, 18, 0.82)',
    paddingVertical: 22,
    paddingHorizontal: 18,
    borderWidth: 3,
    borderColor: 'rgba(168,246,255,0.5)',
    overflow: 'hidden',
    justifyContent: 'center',
    shadowColor: ICE_ACCENT,
    shadowOpacity: 0.24,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 0 },
  },
  summaryTopEdge: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 4,
    backgroundColor: ICE_ACCENT,
  },
  summaryBottomEdge: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 4,
    backgroundColor: FIRE_ACCENT,
  },
  summaryEyebrow: {
    color: ICE_ACCENT,
    fontSize: 12,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    letterSpacing: 2,
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  summaryHeading: {
    color: TEXT_PRIMARY,
    fontSize: 28,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginBottom: 20,
  },
  summaryRows: {
    width: '100%',
  },
});
