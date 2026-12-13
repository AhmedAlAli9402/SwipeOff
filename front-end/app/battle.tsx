import { useLocalSearchParams, useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import {
  ActivityIndicator,
  Animated,
  Easing,
  LayoutChangeEvent,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  PanResponder,
  useWindowDimensions,
} from 'react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useContentWidth } from '@/theme/layout';
import {
  ApiError,
  BattleCandidates,
  BattleResponse,
  ChoiceItem,
  Domain,
  SessionMember,
  buildWsUrl,
  finishBattle,
  previewNextBattles,
} from '@/lib/api';
import { recallInitialBattle, recallMembership } from '@/lib/session-handoff';
import { PickButton } from '@/components/PickButton';
import { useArrowKeyPick } from '@/hooks/useArrowKeyPick';
import { ChoiceCard } from '@/components/battle/ChoiceCard';
import { ConnectionBanner } from '@/components/battle/ConnectionBanner';
import { GroupVoteScorePanel } from '@/components/battle/GroupVoteScorePanel';
import { ScreenAmbient } from '@/components/battle/ScreenAmbient';
import { WinnerScreenShell } from '@/components/battle/WinnerScreenShell';
import { preloadRestaurantChoiceImages } from '@/components/battle/media';
import {
  ICE_ACCENT,
  FIRE_ACCENT,
  SCREEN_BACKGROUND,
  BattleSide,
  sideAccent,
  winnerTitleColor,
} from '@/components/battle/theme';

// Multiplayer socket reconnects: the delay doubles from the base up to the cap.
const WS_RECONNECT_BASE_MS = 500;
const WS_RECONNECT_MAX_MS = 10_000;

// Close code the server sends when the session or member does not exist, so
// retrying is pointless. Matches wsCloseRoomGone in the backend.
const WS_CLOSE_ROOM_GONE = 4404;
const FALLBACK_TIMER = 10;
const MIN_TIMER = 3;
const MAX_TIMER = 60;
const CARD_DEFAULT_RATIO = 0.5;
const CARD_MIN_RATIO = 0;
const CARD_MAX_RATIO = 1 - CARD_MIN_RATIO;
const RESTAURANT_PRELOAD_TIMEOUT_MS = 650;

type BattleParams = {
  sessionId?: string | string[];
  domain?: string | string[];
  timer?: string | string[];
  questionCount?: string | string[];
  isGroup?: string | string[];
};

function toSingle(value: string | string[] | undefined): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.length > 0) return value[0];
  return undefined;
}

function clampTimerValue(raw: string | undefined): number {
  const parsed = raw ? Number(raw) : NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) return FALLBACK_TIMER;
  return Math.min(MAX_TIMER, Math.max(MIN_TIMER, Math.round(parsed)));
}

function clampQuestionValue(raw: string | undefined): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.max(1, Math.round(parsed));
}

export default function BattleScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<BattleParams>();
  const { height: screenHeight } = useWindowDimensions();
  // The capped column's width on wide web windows, not the window's.
  const screenWidth = useContentWidth();

  const sessionId = toSingle(params.sessionId);
  const domainParam = toSingle(params.domain);
  const domain: Domain | undefined = domainParam === 'restaurants' || domainParam === 'movies' ? domainParam : undefined;
  const isMovieDomain = domain === 'movies';
  const maxTime = clampTimerValue(toSingle(params.timer));
  const initialQuestionTarget = clampQuestionValue(toSingle(params.questionCount));
  const membership = useMemo(() => (sessionId ? recallMembership(sessionId) : null), [sessionId]);
  const memberId = membership?.memberId;
  const isGroupParam = toSingle(params.isGroup);
  const isGroupMode = Boolean(memberId || (isGroupParam && isGroupParam !== 'false'));
  const isHostMember = membership?.isHost ?? false;
  const resultCardHeight = Math.min(390, Math.max(280, screenHeight * 0.42));

  const initialBattle = useMemo(() => (sessionId ? recallInitialBattle(sessionId) : null), [sessionId]);

  const [currentBattle, setCurrentBattle] = useState<BattleCandidates | null>(initialBattle);
  const [finalChoice, setFinalChoice] = useState<ChoiceItem | null>(null);
  const [resolvedWinner, setResolvedWinner] = useState<ChoiceItem | null>(null);
  const [winnerSide, setWinnerSide] = useState<BattleSide | null>(null);
  const [countdown, setCountdown] = useState(maxTime);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastWinnerId, setLastWinnerId] = useState<string | null>(null);
  const [questionLimit, setQuestionLimit] = useState<number | null>(initialQuestionTarget);
  const [battlesPlayed, setBattlesPlayed] = useState(0);
  const [members, setMembers] = useState<SessionMember[]>([]);
  const [tally, setTally] = useState({ leftVotes: 0, rightVotes: 0, total: 0 });
  const [phase, setPhase] = useState('idle');
  const [hasVoted, setHasVoted] = useState(false);
  const [hasBattleBegun, setHasBattleBegun] = useState(Boolean(initialBattle));
  const [waitingForHost, setWaitingForHost] = useState(() => Boolean(!initialBattle && isGroupMode && memberId && !isHostMember));
  const [dismissedCard, setDismissedCard] = useState<'top' | 'bottom' | null>(null);
  const [failedPick, setFailedPick] = useState<{ winner: ChoiceItem; autoTimeout: boolean } | null>(null);
  // The group socket: shown as a banner, since the waiting screen has no
  // error text and the player otherwise could not tell a dead room from a
  // quiet one.
  const [connection, setConnection] = useState<'open' | 'reconnecting' | 'gone'>('open');
  const SWIPE_THRESHOLD = 80;

  const pulseAnim = useRef(new Animated.Value(1)).current;
  const roundStartRef = useRef(Date.now());
  const autoPickTriggeredRef = useRef(false);
  const selectionInFlightRef = useRef(false);
  const timerResetPendingRef = useRef(false);
  const autoPickTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const deadlineRef = useRef<number | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastWinnerIdRef = useRef<string | null>(lastWinnerId);
  const lastRemovedCardRef = useRef<'top' | 'bottom' | null>(null);
  const stickyWinnerRef = useRef<{ id: string; side: BattleSide } | null>(null);
  const currentBattleRef = useRef<BattleCandidates | null>(initialBattle);
  const lastBattleRef = useRef<BattleCandidates | null>(initialBattle);
  const choiceCacheRef = useRef<Record<string, ChoiceItem>>({});
  const waitingForHostRef = useRef(waitingForHost);
  const isHostMemberRef = useRef(isHostMember);
  const hasBattleBegunRef = useRef(hasBattleBegun);
  const topCardTranslate = useRef(new Animated.Value(0)).current;
  const bottomCardTranslate = useRef(new Animated.Value(0)).current;
  const topCardRotate = useRef(new Animated.Value(0)).current;
  const bottomCardRotate = useRef(new Animated.Value(0)).current;
  const topCardHeight = useRef(new Animated.Value(0)).current;
  const bottomCardHeight = useRef(new Animated.Value(0)).current;
  const topRoundEntranceAnim = useRef(new Animated.Value(1)).current;
  const bottomRoundEntranceAnim = useRef(new Animated.Value(1)).current;
  const [splitHeight, setSplitHeight] = useState(0);
  const setCardHeightsImmediate = useCallback((topRatio: number) => {
    if (!splitHeight) return;
    const clampedTop = Math.min(CARD_MAX_RATIO, Math.max(CARD_MIN_RATIO, topRatio));
    const clampedBottom = 1 - clampedTop;
    topCardHeight.setValue(splitHeight * clampedTop);
    bottomCardHeight.setValue(splitHeight * clampedBottom);
  }, [splitHeight, topCardHeight, bottomCardHeight]);
  const handleSplitLayout = useCallback((event: LayoutChangeEvent) => {
    const nextHeight = event.nativeEvent.layout.height;
    setSplitHeight((prev) => {
      if (Math.abs(prev - nextHeight) < 1) {
        return prev;
      }
      topCardHeight.setValue(nextHeight * CARD_DEFAULT_RATIO);
      bottomCardHeight.setValue(nextHeight * CARD_DEFAULT_RATIO);
      return nextHeight;
    });
  }, [topCardHeight, bottomCardHeight]);

  const updateCountdownFromDeadline = useCallback((deadlineMs: number | null) => {
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    deadlineRef.current = deadlineMs;
    if (!deadlineMs) return;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000));
      setCountdown(remaining);
      if (remaining <= 0 && countdownTimerRef.current) {
        clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }
    };
    tick();
    countdownTimerRef.current = setInterval(tick, 1000);
  }, []);

  const resetCardTransformsImmediate = useCallback(() => {
    topCardTranslate.stopAnimation();
    bottomCardTranslate.stopAnimation();
    topCardRotate.stopAnimation();
    bottomCardRotate.stopAnimation();
    topCardTranslate.setValue(0);
    bottomCardTranslate.setValue(0);
    topCardRotate.setValue(0);
    bottomCardRotate.setValue(0);
  }, [topCardTranslate, bottomCardTranslate, topCardRotate, bottomCardRotate]);

  useEffect(() => {
    if (!currentBattle) return;
    setWinnerSide(null);
    autoPickTriggeredRef.current = false;
    selectionInFlightRef.current = false;
    if (autoPickTimeoutRef.current) {
      clearTimeout(autoPickTimeoutRef.current);
      autoPickTimeoutRef.current = null;
    }
    setDismissedCard(null);
    resetCardTransformsImmediate();
    setCardHeightsImmediate(CARD_DEFAULT_RATIO);
    const stickyWinnerId = stickyWinnerRef.current?.id ?? lastWinnerIdRef.current;
    const winnerInTop = Boolean(stickyWinnerId && currentBattle.left.itemId === stickyWinnerId);
    const winnerInBottom = Boolean(stickyWinnerId && currentBattle.right.itemId === stickyWinnerId);
    const shouldTopEnter = winnerInBottom || (!winnerInTop && !winnerInBottom);
    const shouldBottomEnter = winnerInTop || (!winnerInTop && !winnerInBottom);
    const entranceAnimations = [
      { anim: topRoundEntranceAnim, shouldEnter: shouldTopEnter },
      { anim: bottomRoundEntranceAnim, shouldEnter: shouldBottomEnter },
    ];
    let cancelled = false;
    entranceAnimations.forEach(({ anim, shouldEnter }) => {
      anim.stopAnimation();
      anim.setValue(shouldEnter ? 0 : 1);
    });
    const startEntranceAnimations = () => {
      if (cancelled) return;
      entranceAnimations.forEach(({ anim, shouldEnter }) => {
        if (!shouldEnter) return;
        Animated.timing(anim, {
          toValue: 1,
          duration: 900,
          easing: Easing.bezier(0.22, 1, 0.36, 1),
          useNativeDriver: true,
        }).start();
      });
    };

    const incomingChoices = [
      shouldTopEnter ? currentBattle.left : null,
      shouldBottomEnter ? currentBattle.right : null,
    ].filter((choice): choice is ChoiceItem => Boolean(choice));
    const preloadPromise = domain === 'restaurants' && incomingChoices.length > 0
      ? Promise.all(incomingChoices.map((choice) => preloadRestaurantChoiceImages(choice))).then(() => undefined)
      : Promise.resolve();
    const timeoutPromise = new Promise<void>((resolve) => setTimeout(resolve, RESTAURANT_PRELOAD_TIMEOUT_MS));
    void Promise.race([preloadPromise, timeoutPromise]).then(startEntranceAnimations);

    setHasVoted(false);
    if (!isGroupMode) {
      timerResetPendingRef.current = true;
      setCountdown(maxTime);
      roundStartRef.current = Date.now();
    }

    return () => {
      cancelled = true;
    };
  }, [currentBattle, domain, maxTime, isGroupMode, resetCardTransformsImmediate, topRoundEntranceAnim, bottomRoundEntranceAnim, setCardHeightsImmediate]);

  useEffect(() => {
    if (!isGroupMode || !memberId || isHostMember || hasBattleBegun) {
      setWaitingForHost(false);
    }
  }, [isGroupMode, memberId, isHostMember, hasBattleBegun]);

  useEffect(() => {
    if (!splitHeight) return;
    topCardHeight.setValue(splitHeight * CARD_DEFAULT_RATIO);
    bottomCardHeight.setValue(splitHeight * CARD_DEFAULT_RATIO);
  }, [splitHeight, topCardHeight, bottomCardHeight]);

  useEffect(() => {
    setBattlesPlayed(0);
    setQuestionLimit(initialQuestionTarget);
    setResolvedWinner(null);
  }, [sessionId, initialQuestionTarget]);

  useEffect(() => {
    lastWinnerIdRef.current = lastWinnerId;
  }, [lastWinnerId]);

  useEffect(() => {
    waitingForHostRef.current = waitingForHost;
  }, [waitingForHost]);

  useEffect(() => {
    isHostMemberRef.current = isHostMember;
  }, [isHostMember]);

  useEffect(() => {
    hasBattleBegunRef.current = hasBattleBegun;
  }, [hasBattleBegun]);

  useEffect(() => {
    currentBattleRef.current = currentBattle;
    if (currentBattle) {
      lastBattleRef.current = currentBattle;
      if (currentBattle.left) {
        choiceCacheRef.current[currentBattle.left.itemId] = currentBattle.left;
      }
      if (currentBattle.right) {
        choiceCacheRef.current[currentBattle.right.itemId] = currentBattle.right;
      }
    }
  }, [currentBattle]);

  useEffect(() => {
    if (!currentBattle || domain !== 'restaurants') {
      return;
    }
    let cancelled = false;

    const preloadChoices = (choices: ChoiceItem[]) => {
      choices.forEach((choice) => {
        void preloadRestaurantChoiceImages(choice);
      });
    };

    preloadChoices([currentBattle.left, currentBattle.right]);

    if (!sessionId) {
      return () => {
        cancelled = true;
      };
    }

    previewNextBattles(sessionId, currentBattle.left.itemId, currentBattle.right.itemId)
      .then((preview) => {
        if (cancelled) return;
        const nextChoices = [
          preview.ifLeftWins?.right,
          preview.ifRightWins?.right,
        ].filter((choice): choice is ChoiceItem => Boolean(choice));
        nextChoices.forEach((choice) => {
          choiceCacheRef.current[choice.itemId] = choice;
        });
        preloadChoices(nextChoices);
      })
      .catch(() => {
        // Preview prefetch is best-effort; the real next battle still loads normally.
      });

    return () => {
      cancelled = true;
    };
  }, [currentBattle, domain, sessionId]);

  useEffect(() => {
    if (finalChoice) {
      choiceCacheRef.current[finalChoice.itemId] = finalChoice;
    }
  }, [finalChoice]);

  useEffect(() => {
    if (resolvedWinner) {
      choiceCacheRef.current[resolvedWinner.itemId] = resolvedWinner;
    }
  }, [resolvedWinner]);

  const mergeChoiceDetails = useCallback((choice: ChoiceItem | null): ChoiceItem | null => {
    if (!choice) return null;

    const mergeFrom = (base: ChoiceItem, override: ChoiceItem): ChoiceItem => ({
      ...base,
      ...override,
      attributes: override.attributes ?? base.attributes,
      mediaPrimary: override.mediaPrimary ?? base.mediaPrimary,
      mediaTrailer: override.mediaTrailer ?? base.mediaTrailer,
      title: override.title ?? base.title,
      domain: override.domain ?? base.domain,
    });

    let enriched = choice;

    const cacheCandidate = choiceCacheRef.current[choice.itemId];
    if (cacheCandidate) {
      enriched = mergeFrom(cacheCandidate, enriched);
    }

    const candidates: (BattleCandidates | null)[] = [currentBattleRef.current, lastBattleRef.current];
    for (const snapshot of candidates) {
      if (!snapshot) continue;
      if (snapshot.left.itemId === choice.itemId) {
        enriched = mergeFrom(snapshot.left, enriched);
      }
      if (snapshot.right.itemId === choice.itemId) {
        enriched = mergeFrom(snapshot.right, enriched);
      }
    }

    choiceCacheRef.current[choice.itemId] = enriched;
    return enriched;
  }, []);

  useEffect(() => () => {
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    if (autoPickTimeoutRef.current) {
      clearTimeout(autoPickTimeoutRef.current);
      autoPickTimeoutRef.current = null;
    }
  }, []);

  const releaseSelectionLock = useCallback(() => {
    selectionInFlightRef.current = false;
    autoPickTriggeredRef.current = false;
  }, []);

  const submitSelection = useCallback(async (winner: ChoiceItem, autoTimeout: boolean) => {
    if (!currentBattle || !sessionId || !domain) {
      releaseSelectionLock();
      return;
    }
    if (waitingForHost && !isHostMember) {
      releaseSelectionLock();
      return;
    }

    if (isGroupMode) {
      if (hasVoted) {
        releaseSelectionLock();
        return;
      }
      const ws = wsRef.current;
      // Also check readyState: a CLOSING/CLOSED socket that has not been nulled
      // yet would otherwise swallow the vote, so the card flies off screen and
      // nothing happens with no explanation.
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        setError('Not connected to the room. Your vote was not sent.');
        stickyWinnerRef.current = null;
        resetCardTransformsImmediate();
        setDismissedCard(null);
        releaseSelectionLock();
        return;
      }
      const choice: BattleSide = winner.itemId === currentBattle.left.itemId ? 'left' : 'right';
      stickyWinnerRef.current = { id: winner.itemId, side: choice };
      try {
        ws.send(JSON.stringify({ type: 'vote.cast', data: { choice } }));
        setHasVoted(true);
        setLastWinnerId(winner.itemId);
        lastWinnerIdRef.current = winner.itemId;
      } catch (error) {
        console.warn('vote error', error);
        setError('Unable to send your vote.');
        stickyWinnerRef.current = null;
        resetCardTransformsImmediate();
        setDismissedCard(null);
        releaseSelectionLock();
      }
      return;
    }

    setLastWinnerId(winner.itemId);
    lastWinnerIdRef.current = winner.itemId;
    setError(null);
    setIsLoading(true);
    const selectedSide: BattleSide = winner.itemId === currentBattle.left.itemId ? 'left' : 'right';
    setWinnerSide(selectedSide);
    stickyWinnerRef.current = {
      id: winner.itemId,
      side: selectedSide,
    };

    pulseAnim.setValue(1);
    Animated.sequence([
      Animated.timing(pulseAnim, {
        toValue: 1.15,
        duration: 160,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(pulseAnim, {
        toValue: 1,
        duration: 140,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start();

    const snapshot = currentBattle;

    try {
      const forceDone = Boolean(questionLimit && battlesPlayed + 1 >= questionLimit);

      const response = await finishBattle({
        sessionId,
        domain,
        leftId: snapshot.left.itemId,
        rightId: snapshot.right.itemId,
        winnerId: winner.itemId,
        timeMs: Math.max(0, Math.round(Date.now() - roundStartRef.current)),
        autoTimeout,
        forceDone,
      });

      const finalCandidate = mergeChoiceDetails(response.winner ?? winner);
      setResolvedWinner(finalCandidate);
      const reachedLimit = forceDone;
      setBattlesPlayed((prev) => prev + 1);

      if (reachedLimit) {
        setFinalChoice(finalCandidate);
        resetCardTransformsImmediate();
        setCurrentBattle(null);
        setPhase('completed');
        stickyWinnerRef.current = null;
        updateCountdownFromDeadline(null);
        return;
      }

      if (response.done && response.winner) {
        setFinalChoice(mergeChoiceDetails(response.winner));
        resetCardTransformsImmediate();
        setCurrentBattle(null);
      } else if (response.nextBattle) {
        const next = response.nextBattle;
        const incomingWinnerId = response.winner?.itemId ?? winner.itemId;
        const preserveWinnerOnRight = snapshot.right.itemId === incomingWinnerId;

        if (domain === 'restaurants') {
          void preloadRestaurantChoiceImages(next.left).catch(() => {});
          void preloadRestaurantChoiceImages(next.right).catch(() => {});
        }

        if (preserveWinnerOnRight) {
          setCurrentBattle({ left: next.right, right: next.left });
        } else {
          setCurrentBattle(next);
        }
      } else {
        setFinalChoice(mergeChoiceDetails(winner));
        resetCardTransformsImmediate();
        setCurrentBattle(null);
      }
    } catch (error) {
      // fetch rejects with a TypeError when the request never got an answer;
      // its message ("Failed to fetch", "Network request failed") means
      // nothing to a player.
      const message = error instanceof TypeError
        ? "Couldn't reach the server. Check your connection."
        : error instanceof ApiError || error instanceof Error
          ? error.message
          : 'Failed to submit your choice.';
      setError(message);
      // The chosen card has already flown off. Keep the selection lock so the
      // round timer cannot auto-pick behind the error; the player either
      // resends this pick or puts both cards back.
      setFailedPick({ winner, autoTimeout });
    } finally {
      setIsLoading(false);
    }
  }, [currentBattle, sessionId, domain, pulseAnim, isGroupMode, hasVoted, questionLimit, updateCountdownFromDeadline, waitingForHost, isHostMember, battlesPlayed, mergeChoiceDetails, resetCardTransformsImmediate, releaseSelectionLock]);

  const resetCardTransforms = useCallback(() => {
    Animated.parallel([
      Animated.spring(topCardTranslate, {
        toValue: 0,
        useNativeDriver: true,
        tension: 120,
        friction: 14,
      }),
      Animated.spring(bottomCardTranslate, {
        toValue: 0,
        useNativeDriver: true,
        tension: 120,
        friction: 14,
      }),
      Animated.spring(topCardRotate, {
        toValue: 0,
        useNativeDriver: true,
        tension: 120,
        friction: 14,
      }),
      Animated.spring(bottomCardRotate, {
        toValue: 0,
        useNativeDriver: true,
        tension: 120,
        friction: 14,
      }),
    ]).start();
  }, [topCardTranslate, bottomCardTranslate, topCardRotate, bottomCardRotate]);

  const removeCardAndSubmit = useCallback((removed: 'top' | 'bottom', autoTimeout: boolean) => {
    if (autoPickTriggeredRef.current || selectionInFlightRef.current) return;
    const snapshot = currentBattleRef.current;
    if (!snapshot) return;
    const winner = removed === 'top' ? snapshot.right : snapshot.left;
    const fallbackWinner = winner ?? (removed === 'top' ? snapshot.left : snapshot.right);
    if (!fallbackWinner) {
      resetCardTransformsImmediate();
      return;
    }
    autoPickTriggeredRef.current = true;
    selectionInFlightRef.current = true;
    lastRemovedCardRef.current = removed;
    setDismissedCard(removed);
    const translate = removed === 'top' ? topCardTranslate : bottomCardTranslate;
    const rotate = removed === 'top' ? topCardRotate : bottomCardRotate;

    Animated.parallel([
      Animated.timing(translate, {
        toValue: removed === 'top' ? -600 : 600,
        duration: 260,
        useNativeDriver: true,
      }),
      Animated.timing(rotate, {
        toValue: removed === 'top' ? -0.4 : 0.4,
        duration: 260,
        useNativeDriver: true,
      }),
    ]).start(() => {
      void submitSelection(fallbackWinner, autoTimeout);
    });
  }, [resetCardTransformsImmediate, submitSelection, topCardTranslate, bottomCardTranslate, topCardRotate, bottomCardRotate]);

  const retryFailedPick = useCallback(() => {
    if (!failedPick) return;
    setFailedPick(null);
    void submitSelection(failedPick.winner, failedPick.autoTimeout);
  }, [failedPick, submitSelection]);

  const pickAgain = useCallback(() => {
    setFailedPick(null);
    setError(null);
    setDismissedCard(null);
    stickyWinnerRef.current = null;
    resetCardTransformsImmediate();
    releaseSelectionLock();
  }, [releaseSelectionLock, resetCardTransformsImmediate]);

  const panResponder = useMemo(() => {
    if (!currentBattle || isLoading || (isGroupMode && hasVoted)) {
      return null;
    }
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, gestureState) => Math.abs(gestureState.dy) > Math.abs(gestureState.dx) && Math.abs(gestureState.dy) > 6,
      onPanResponderMove: (_, gestureState) => {
        const { dy } = gestureState;
        const clamped = Math.max(-160, Math.min(160, dy));
        topCardTranslate.setValue(Math.min(0, clamped));
        bottomCardTranslate.setValue(Math.max(0, clamped));
        topCardRotate.setValue(Math.min(0, clamped / 120));
        bottomCardRotate.setValue(Math.max(0, clamped / 120));
      },
      onPanResponderTerminate: () => {
        if (!selectionInFlightRef.current) {
          autoPickTriggeredRef.current = false;
        }
        resetCardTransforms();
      },
      onPanResponderRelease: (_, gestureState) => {
        if (!currentBattleRef.current || autoPickTriggeredRef.current || isLoading || (isGroupMode && hasVoted)) {
          resetCardTransforms();
          return;
        }
        const { dy } = gestureState;
        if (dy < -SWIPE_THRESHOLD) {
          removeCardAndSubmit('top', false);
        } else if (dy > SWIPE_THRESHOLD) {
          removeCardAndSubmit('bottom', false);
        } else {
          resetCardTransforms();
        }
      },
    });
  }, [currentBattle, isLoading, isGroupMode, hasVoted, removeCardAndSubmit, resetCardTransforms, topCardTranslate, bottomCardTranslate, topCardRotate, bottomCardRotate]);

  const panHandlers = panResponder ? panResponder.panHandlers : undefined;
  // Swiping was the only way to choose, so mouse, keyboard and screen-reader
  // users could not play. Everything below offers the same choice another way.
  const canPick = panResponder !== null && dismissedCard === null;
  useArrowKeyPick(canPick, () => removeCardAndSubmit('top', false), () => removeCardAndSubmit('bottom', false));
  const cardEntranceDistance = splitHeight > 0 ? splitHeight * 0.55 : 420;
  const topEntranceStart = -cardEntranceDistance;
  const bottomEntranceStart = cardEntranceDistance;

  const renderGroupScoreboard = useCallback(() => {
    if (!isGroupMode || tally.total === 0) {
      return null;
    }
    const snap = lastBattleRef.current;
    const iceLabel = snap?.left.title ?? 'Top';
    const fireLabel = snap?.right.title ?? 'Bottom';
    return (
      <View style={styles.tallyRow}>
        <Text style={[styles.tallyText, styles.tallyTextIce]} numberOfLines={1}>{iceLabel}: {tally.leftVotes}</Text>
        <Text style={[styles.tallyText, styles.tallyTextFire]} numberOfLines={1}>{fireLabel}: {tally.rightVotes}</Text>
      </View>
    );
  }, [isGroupMode, tally.leftVotes, tally.rightVotes, tally.total]);

  const applyIncomingLimit = useCallback((value: unknown) => {
    if (typeof value === 'number') {
      setQuestionLimit(value > 0 ? value : null);
    } else if (value === null) {
      setQuestionLimit(null);
    }
  }, []);

  // Reads isHostMember/hasBattleBegun from refs rather than closing over the
  // state values. This callback is a dependency of the WebSocket effect below,
  // so if its identity changed the socket would be torn down and reopened —
  // which is exactly what used to happen on the first `battle.started` message,
  // since that sets hasBattleBegun. See the effect for details.
  const evaluateWaiting = useCallback((list: SessionMember[]): boolean => {
    if (!isGroupMode || !memberId || isHostMemberRef.current || hasBattleBegunRef.current) {
      setWaitingForHost(false);
      return false;
    }
    const shouldWait = !list.some((m) => m.id !== memberId);
    setWaitingForHost(shouldWait);
    return shouldWait;
  }, [isGroupMode, memberId]);

  // One socket per session. Every callback in this effect's dependency list must
  // be identity-stable for the life of the session: anything that changes will
  // close the live socket and open a new one, silently dropping whatever
  // tally/deadline/resolved messages arrive in the gap, and leaving wsRef.current
  // momentarily null so a vote becomes a no-op. If you add a dependency here,
  // make sure it is a `useCallback` with stable deps (use a ref otherwise).
  useEffect(() => {
    if (!isGroupMode || !sessionId || !memberId) {
      return undefined;
    }
    const wsUrl = buildWsUrl(`/ws?sessionId=${encodeURIComponent(sessionId)}&memberId=${encodeURIComponent(memberId)}`);
    // The socket used to be opened once: when it dropped (a phone sleeping, a
    // network change, a server restart) the player silently stopped receiving
    // rounds and every vote failed. It now reconnects with backoff; the server
    // replays room.state on attach, so nothing else needs resyncing.
    let disposed = false;
    let attempt = 0;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      const ws = new WebSocket(wsUrl);
      socket = ws;
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        setConnection('open');
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          const payload = msg.payload ?? {};
          switch (msg.type) {
            case 'room.state': {
              const membersList = Array.isArray(payload.members) ? payload.members : [];
              setMembers(membersList);
              const willWait = evaluateWaiting(membersList);
              const incomingPhase = payload.phase ? String(payload.phase) : undefined;
              applyIncomingLimit(payload.maxBattles);
              if (payload.left) {
                const incomingLeft = payload.left as ChoiceItem;
                choiceCacheRef.current[incomingLeft.itemId] = incomingLeft;
              }
              if (payload.right) {
                const incomingRight = payload.right as ChoiceItem;
                choiceCacheRef.current[incomingRight.itemId] = incomingRight;
              }
              if (incomingPhase) {
                setPhase(incomingPhase);
              }
              let deadlineMs: number | null = null;
              if (payload.deadline) {
                const parsed = new Date(payload.deadline).getTime();
                deadlineMs = Number.isNaN(parsed) ? null : parsed;
              }
              if (typeof payload.timeLeft === 'number') {
                setCountdown(Math.max(0, payload.timeLeft));
              }
              updateCountdownFromDeadline(deadlineMs);
              if (payload.battle) {
                const battleIndex = Number(payload.battle);
                if (!Number.isNaN(battleIndex)) {
                  // The room's battle number is the one in play; once the room
                  // is completed it is the last one, which was played too.
                  setBattlesPlayed(Math.max(0, incomingPhase === 'completed' ? battleIndex : battleIndex - 1));
                }
              }
              if (willWait) {
                resetCardTransformsImmediate();
                setCurrentBattle(null);
              } else if (incomingPhase === 'voting' && payload.left && payload.right) {
                const baseBattle = {
                  left: payload.left as ChoiceItem,
                  right: payload.right as ChoiceItem,
                };
                resetCardTransformsImmediate();
                setCurrentBattle(orientBattleWithSticky(baseBattle, stickyWinnerRef.current));
              } else if (incomingPhase && incomingPhase !== 'voting') {
                resetCardTransformsImmediate();
                setCurrentBattle(null);
              }
              break;
            }
            case 'room.member_joined': {
              if (payload.member) {
                setMembers((prev) => {
                  const existing = prev.find((m) => m.id === payload.member.id);
                  let updated: SessionMember[];
                  if (existing) {
                    updated = prev.map((m) => (m.id === payload.member.id ? payload.member : m));
                  } else {
                    updated = [...prev, payload.member];
                  }
                  const becameWaiting = evaluateWaiting(updated);
                  if (becameWaiting) {
                    resetCardTransformsImmediate();
                    setCurrentBattle(null);
                  }
                  return updated;
                });
              }
              break;
            }
            case 'room.member_left': {
              if (payload.memberId) {
                setMembers((prev) => {
                  const updated = prev.filter((m) => m.id !== payload.memberId);
                  const becameWaiting = evaluateWaiting(updated);
                  if (becameWaiting) {
                    resetCardTransformsImmediate();
                    setCurrentBattle(null);
                  }
                  return updated;
                });
              }
              break;
            }
            case 'battle.started': {
              setWinnerSide(null);
              applyIncomingLimit(payload.maxBattles);
              const previousWinnerPayload = payload.previousWinner as ChoiceItem | undefined;
              if (previousWinnerPayload) {
                const prevWinner = mergeChoiceDetails(previousWinnerPayload);
                if (prevWinner) {
                  choiceCacheRef.current[prevWinner.itemId] = prevWinner;
                  setResolvedWinner(prevWinner);
                  setLastWinnerId(prevWinner.itemId);
                  lastWinnerIdRef.current = prevWinner.itemId;
                  if (payload.previousWinnerSide === 'right' || payload.previousWinnerSide === 'left') {
                    const normalizedSide: BattleSide = payload.previousWinnerSide === 'right' ? 'right' : 'left';
                    stickyWinnerRef.current = { id: prevWinner.itemId, side: normalizedSide };
                  }
                } else {
                  setResolvedWinner(null);
                  setLastWinnerId(null);
                  lastWinnerIdRef.current = null;
                }
              } else {
                setResolvedWinner(null);
                setLastWinnerId(null);
                lastWinnerIdRef.current = null;
              }
              if (payload.left) {
                const incomingLeft = payload.left as ChoiceItem;
                choiceCacheRef.current[incomingLeft.itemId] = incomingLeft;
              }
              if (payload.right) {
                const incomingRight = payload.right as ChoiceItem;
                choiceCacheRef.current[incomingRight.itemId] = incomingRight;
              }
              if (payload.left && payload.right) {
                const baseBattle: BattleCandidates = {
                  left: payload.left as ChoiceItem,
                  right: payload.right as ChoiceItem,
                };
                if (waitingForHostRef.current && !isHostMemberRef.current) {
                  resetCardTransformsImmediate();
                  setCurrentBattle(null);
                } else {
                  const oriented = orientBattleWithSticky(baseBattle, stickyWinnerRef.current);
                  resetCardTransformsImmediate();
                  setCurrentBattle(oriented);
                }
              } else {
                resetCardTransformsImmediate();
                setCurrentBattle(null);
              }
              // Update the ref synchronously: evaluateWaiting reads it, and it may
              // run again from a later message before React flushes this setState.
              hasBattleBegunRef.current = true;
              setHasBattleBegun(true);
              setPhase('voting');
              setTally({ leftVotes: 0, rightVotes: 0, total: 0 });
              setHasVoted(false);
              if (payload.deadline) {
                const deadline = new Date(payload.deadline).getTime();
                updateCountdownFromDeadline(Number.isNaN(deadline) ? null : deadline);
              }
              if (payload.battleNumber) {
                const index = Number(payload.battleNumber);
                if (!Number.isNaN(index)) {
                  setBattlesPlayed(Math.max(0, index - 1));
                }
              }
              stickyWinnerRef.current = null;
              break;
            }
            case 'battle.tally': {
              setTally({
                leftVotes: payload.leftVotes ?? 0,
                rightVotes: payload.rightVotes ?? 0,
                total: payload.total ?? 0,
              });
              break;
            }
            case 'battle.resolved': {
              applyIncomingLimit(payload.maxBattles);
              updateCountdownFromDeadline(null);
              setTally({
                leftVotes: payload.leftVotes ?? 0,
                rightVotes: payload.rightVotes ?? 0,
                total: payload.total ?? 0,
              });
              setPhase('resolving');

              const result = payload.result as BattleResponse | undefined;
              let resolvedSide: BattleSide | null = payload.winnerChoice === 'right'
                ? 'right'
                : payload.winnerChoice === 'left'
                  ? 'left'
                  : null;
              const snapshot = currentBattleRef.current ?? lastBattleRef.current;

              if (result?.winner) {
                choiceCacheRef.current[result.winner.itemId] = result.winner;
                setLastWinnerId(result.winner.itemId);
                lastWinnerIdRef.current = result.winner.itemId;
              }

              if (resolvedSide) {
                setWinnerSide(resolvedSide);
              }

              if (result?.winner && resolvedSide) {
                stickyWinnerRef.current = { id: result.winner.itemId, side: resolvedSide };
              } else if (resolvedSide && stickyWinnerRef.current) {
                stickyWinnerRef.current = { id: stickyWinnerRef.current.id, side: resolvedSide };
              }

              const winnerItem = mergeChoiceDetails(
                result?.winner
                  ?? (snapshot
                    ? resolvedSide === 'right'
                      ? snapshot.right
                      : resolvedSide === 'left'
                        ? snapshot.left
                        : null
                    : null),
              );
              if (winnerItem) {
                setResolvedWinner(winnerItem);
              }

              if (result) {
                if (result.done && result.winner) {
                  setFinalChoice(mergeChoiceDetails(result.winner));
                  resetCardTransformsImmediate();
                  setCurrentBattle(null);
                  setPhase('completed');
                  stickyWinnerRef.current = null;
                } else if (result.nextBattle) {
                  choiceCacheRef.current[result.nextBattle.left.itemId] = result.nextBattle.left;
                  choiceCacheRef.current[result.nextBattle.right.itemId] = result.nextBattle.right;
                  setPhase('transition');
                } else {
                  stickyWinnerRef.current = null;
                }
              } else {
                setPhase('transition');
                stickyWinnerRef.current = null;
              }
              break;
            }
            case 'room.deadline': {
              if (payload.deadline) {
                const deadline = new Date(payload.deadline).getTime();
                updateCountdownFromDeadline(Number.isNaN(deadline) ? null : deadline);
              }
              break;
            }
          }
        } catch (error) {
          console.warn('WS message parse failed', error);
        }
      };

      ws.onclose = (event) => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        if (disposed) return;
        if (event.code === WS_CLOSE_ROOM_GONE) {
          updateCountdownFromDeadline(null);
          setConnection('gone');
          return;
        }
        setConnection('reconnecting');
        // Full jitter, so a server restart is not met by every player at once.
        const ceiling = Math.min(WS_RECONNECT_MAX_MS, WS_RECONNECT_BASE_MS * 2 ** attempt);
        attempt += 1;
        retryTimer = setTimeout(connect, ceiling / 2 + Math.random() * (ceiling / 2));
      };
    };

    connect();

    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (wsRef.current === socket) {
        wsRef.current = null;
      }
      setConnection('open');
      // Stop the round countdown too; its interval is owned by the socket's
      // deadline messages, so leaving it running lets two intervals race on
      // setCountdown if this effect ever does re-run.
      updateCountdownFromDeadline(null);
      socket?.close();
    };
  }, [isGroupMode, sessionId, memberId, updateCountdownFromDeadline, evaluateWaiting, applyIncomingLimit, mergeChoiceDetails, resetCardTransformsImmediate]);

  useEffect(() => {
    if (!currentBattle || isLoading) return;
    if (isGroupMode) {
      return;
    }

    if (timerResetPendingRef.current) {
      if (countdown === maxTime) {
        timerResetPendingRef.current = false;
      } else {
        return;
      }
    }

    if (countdown <= 0) {
      if (autoPickTriggeredRef.current) {
        return;
      }
      const triggerAutoPick = () => {
        if (autoPickTriggeredRef.current) return;
        const snapshot = currentBattleRef.current;
        if (!snapshot) return;
        const removeTop = Math.random() < 0.5;
        removeCardAndSubmit(removeTop ? 'top' : 'bottom', true);
      };

      if (isMovieDomain) {
        if (!autoPickTimeoutRef.current) {
          autoPickTimeoutRef.current = setTimeout(() => {
            autoPickTimeoutRef.current = null;
            triggerAutoPick();
          }, 1200);
        }
      } else {
        triggerAutoPick();
      }
      return;
    }

    timerResetPendingRef.current = false;
    autoPickTriggeredRef.current = false;
    if (autoPickTimeoutRef.current) {
      clearTimeout(autoPickTimeoutRef.current);
      autoPickTimeoutRef.current = null;
    }
    const timeout = setTimeout(() => {
      setCountdown((prev) => Math.max(prev - 1, 0));
    }, 1000);

    return () => clearTimeout(timeout);
  }, [countdown, currentBattle, isLoading, isGroupMode, isMovieDomain, maxTime, removeCardAndSubmit]);

  if (!sessionId || !domain) {
    return (
      <View style={styles.centeredContainer}>
        <Text style={styles.fallbackText}>Battle session is missing required parameters.</Text>
        <TouchableOpacity style={styles.backButton} onPress={() => router.replace('/') }>
          <Text style={styles.backButtonText}>Back to start</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // A group battle opened without joining on this device, e.g. a link copied
  // from another tab or person: there is no member to vote as.
  if (isGroupMode && !memberId) {
    return (
      <View style={styles.centeredContainer}>
        <Text style={styles.fallbackText}>You haven&apos;t joined this room on this device. Use the invite link to join.</Text>
        <TouchableOpacity style={styles.backButton} onPress={() => router.replace('/') }>
          <Text style={styles.backButtonText}>Back to start</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (finalChoice) {
    const accent = sideAccent(winnerSide);
    const titleColor = winnerTitleColor(winnerSide);
    return (
      <WinnerScreenShell side={winnerSide}>
        <ScrollView
          style={{ width: '100%', flex: 1 }}
          contentContainerStyle={styles.winnerContent}
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <Text style={[styles.winnerEyebrow, { color: accent, borderColor: accent }]}>
            WINNER
          </Text>
          <Text
            style={[styles.finalTitle, { color: titleColor, textShadowColor: accent }]}
            numberOfLines={2}
          >
            {finalChoice.title}
          </Text>
          <View style={[styles.resultCardFrame, { height: resultCardHeight, shadowColor: accent }]}>
            <ChoiceCard
              key={finalChoice.itemId}
              choice={finalChoice}
              domain={domain}
              highlight
              highlightSide={winnerSide}
              layout="result"
            />
          </View>
          {renderGroupScoreboard()}
          {battlesPlayed > 0 ? (
            <View style={styles.statsRow}>
              <Text style={styles.statPill}>
                {questionLimit
                  ? `${Math.min(battlesPlayed, questionLimit)} / ${questionLimit} rounds`
                  : `${battlesPlayed} rounds`}
              </Text>
            </View>
          ) : null}
          <TouchableOpacity
            style={[styles.backButton, { backgroundColor: accent, shadowColor: accent }]}
            onPress={() => router.replace('/')}
            activeOpacity={0.82}
          >
            <Text style={styles.backButtonText}>Start a new battle</Text>
          </TouchableOpacity>
        </ScrollView>
      </WinnerScreenShell>
    );
  }

  if (!currentBattle && resolvedWinner) {
    const accent = sideAccent(winnerSide);
    const titleColor = winnerTitleColor(winnerSide);
    return (
      <WinnerScreenShell side={winnerSide}>
        <ScrollView
          style={{ width: '100%', flex: 1 }}
          contentContainerStyle={styles.winnerContent}
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <Text style={[styles.winnerEyebrow, { color: accent, borderColor: accent }]}>
            LEADING
          </Text>
          <Text
            style={[styles.finalTitle, { color: titleColor, textShadowColor: accent }]}
            numberOfLines={2}
          >
            {resolvedWinner.title}
          </Text>
          <View style={[styles.resultCardFrame, { height: resultCardHeight, shadowColor: accent }]}>
            <ChoiceCard
              key={resolvedWinner.itemId}
              choice={resolvedWinner}
              domain={domain}
              highlight
              highlightSide={winnerSide}
              layout="result"
            />
          </View>
          {renderGroupScoreboard()}
          <View style={styles.statsRow}>
            <Text style={styles.statPill}>
              {phase === 'completed' ? 'Session wrapping up…' : 'Loading next matchup…'}
            </Text>
          </View>
          <ActivityIndicator size="large" color={accent} style={{ marginTop: 16 }} />
        </ScrollView>
        <ConnectionBanner state={isGroupMode ? connection : 'open'} onLeave={() => router.replace('/')} />
      </WinnerScreenShell>
    );
  }

  if (!currentBattle) {
    if (isGroupMode && memberId) {
      const domainLabel = domain === 'movies' ? 'Movies' : 'Restaurants';
      const roundsLabel = questionLimit ? `${questionLimit} rounds` : 'Unlimited';
      return (
        <View style={styles.centeredContainer}>
          <LinearGradient
            colors={['rgba(12,52,84,0.8)', 'rgba(10,10,10,0.96)', 'rgba(72,12,12,0.72)']}
            style={StyleSheet.absoluteFill}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
          />
          <Text style={styles.fallbackTitle}>Waiting for the host…</Text>
          <Text style={styles.waitingHint}>The battle starts once everyone&apos;s in the room.</Text>

          <View style={styles.waitingInfoBlock}>
            <Text style={styles.waitingBlockLabel}>Settings</Text>
            <View style={styles.waitingChipRow}>
              <View style={styles.waitingChip}><Text style={styles.waitingChipText}>{domainLabel}</Text></View>
              <View style={styles.waitingChip}><Text style={styles.waitingChipText}>{maxTime}s timer</Text></View>
              <View style={styles.waitingChip}><Text style={styles.waitingChipText}>{roundsLabel}</Text></View>
            </View>
          </View>

          {members.length > 0 && (
            <View style={styles.waitingInfoBlock}>
              <Text style={styles.waitingBlockLabel}>In the room · {members.length}</Text>
              <View style={styles.waitingChipRow}>
                {members.map((m, i) => (
                  <View key={m.id ?? i} style={styles.waitingPlayerChip}>
                    <Text style={styles.waitingPlayerChipText}>{m.displayName ?? ''}</Text>
                  </View>
                ))}
              </View>
            </View>
          )}

          <ActivityIndicator size="large" color={ICE_ACCENT} style={{ marginTop: 28 }} />
          <TouchableOpacity style={[styles.backButton, { marginTop: 24 }]} onPress={() => router.replace('/')}>
            <Text style={styles.backButtonText}>Leave session</Text>
          </TouchableOpacity>
          {error && <Text style={[styles.fallbackText, { marginTop: 18 }]}>{error}</Text>}
          <ConnectionBanner state={connection} onLeave={() => router.replace('/')} />
        </View>
      );
    }

    return (
      <View style={styles.centeredContainer}>
        <Text style={styles.fallbackText}>Waiting for the next battle to load…</Text>
        <ActivityIndicator size="large" color={ICE_ACCENT} style={{ marginTop: 18 }} />
        {error && <Text style={[styles.fallbackText, { marginTop: 24 }]}>{error}</Text>}
      </View>
    );
  }

  const userVoteSide: BattleSide | null = dismissedCard === 'top' ? 'right' : dismissedCard === 'bottom' ? 'left' : null;

  const barWidth = screenWidth - 48;
  const timerFillScale = Math.min(1, Math.max(0, (maxTime - Math.max(countdown, 0)) / maxTime));
  const roundFillScale = questionLimit
    ? Math.min(1, Math.max(0, (battlesPlayed + 1) / questionLimit))
    : 0;
  const roundLabel = questionLimit
    ? `${Math.min(battlesPlayed + 1, questionLimit)} / ${questionLimit}`
    : `Battle ${battlesPlayed + 1}`;

  return (
    <View style={styles.screen}>
      <ScreenAmbient />
      <View pointerEvents="none" style={styles.arenaDividerGlow} />
      <View style={styles.roundHeader}>
        <View style={[styles.roundHeaderFill, { width: barWidth * roundFillScale }]} />
        <Text style={styles.roundHeaderText}>{roundLabel}</Text>
      </View>

      <View
        style={styles.splitContainer}
        {...(panHandlers ?? {})}
        onLayout={handleSplitLayout}
      >
        <Animated.View
          pointerEvents={dismissedCard === 'top' ? 'none' : 'auto'}
          style={[
            styles.choiceWrapper,
            styles.choiceWrapperVertical,
            styles.topChoice,
            splitHeight > 0 ? { height: topCardHeight } : styles.choiceWrapperHalf,
          ]}
        >
          {dismissedCard === 'top' && (
            <View pointerEvents="none" style={[StyleSheet.absoluteFillObject, styles.topChoiceDismissed]} />
          )}
          {dismissedCard !== 'top' && (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.dragReveal,
                styles.dragRevealFire,
                {
                  opacity: topCardTranslate.interpolate({
                    inputRange: [-180, -70, 0],
                    outputRange: [1, 0.45, 0],
                    extrapolate: 'clamp',
                  }),
                },
              ]}
            />
          )}
          {dismissedCard === 'top' && isGroupMode ? (
            <GroupVoteScorePanel
              leftTitle={currentBattle.left.title}
              rightTitle={currentBattle.right.title}
              tally={tally}
              userVoteSide={userVoteSide}
            />
          ) : (
            <Animated.View
              style={[
                styles.choiceContent,
                styles.choiceContentCard,
                styles.choiceContentCardIce,
                {
                  transform: [
                    {
                      translateY: topRoundEntranceAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [topEntranceStart, 0],
                      }),
                    },
                    { translateY: topCardTranslate },
                    {
                      rotate: topCardRotate.interpolate({
                        inputRange: [-1, 1],
                        outputRange: ['-8deg', '8deg'],
                      }),
                    },
                    {
                      scale: topRoundEntranceAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0.975, 1],
                      }),
                    },
                  ],
                },
              ]}
            >
              <ChoiceCard
                key={`left-${currentBattle.left.itemId}`}
                choice={currentBattle.left}
                domain={domain}
                layout="battleTop"
              />
            </Animated.View>
          )}
          {canPick && (
            <PickButton title={currentBattle.left.title} onPick={() => removeCardAndSubmit('bottom', false)} hint="Picks this one and moves on to the next battle" />
          )}
        </Animated.View>

        <Animated.View
          pointerEvents={dismissedCard === 'bottom' ? 'none' : 'auto'}
          style={[
            styles.choiceWrapper,
            styles.choiceWrapperVertical,
            styles.bottomChoice,
            splitHeight > 0 ? { height: bottomCardHeight } : styles.choiceWrapperHalf,
          ]}
        >
          {dismissedCard === 'bottom' && (
            <View pointerEvents="none" style={[StyleSheet.absoluteFillObject, styles.bottomChoiceDismissed]} />
          )}
          {dismissedCard !== 'bottom' && (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.dragReveal,
                styles.dragRevealIce,
                {
                  opacity: bottomCardTranslate.interpolate({
                    inputRange: [0, 70, 180],
                    outputRange: [0, 0.45, 1],
                    extrapolate: 'clamp',
                  }),
                },
              ]}
            />
          )}
          {dismissedCard === 'bottom' && isGroupMode ? (
            <GroupVoteScorePanel
              leftTitle={currentBattle.left.title}
              rightTitle={currentBattle.right.title}
              tally={tally}
              userVoteSide={userVoteSide}
            />
          ) : (
            <Animated.View
              style={[
                styles.choiceContent,
                styles.choiceContentCard,
                styles.choiceContentCardFire,
                {
                  transform: [
                    {
                      translateY: bottomRoundEntranceAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [bottomEntranceStart, 0],
                      }),
                    },
                    { translateY: bottomCardTranslate },
                    {
                      rotate: bottomCardRotate.interpolate({
                        inputRange: [-1, 1],
                        outputRange: ['-8deg', '8deg'],
                      }),
                    },
                    {
                      scale: bottomRoundEntranceAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0.975, 1],
                      }),
                    },
                  ],
                },
              ]}
            >
              <ChoiceCard
                key={`right-${currentBattle.right.itemId}`}
                choice={currentBattle.right}
                domain={domain}
                layout="battleBottom"
              />
            </Animated.View>
          )}
          {canPick && (
            <PickButton title={currentBattle.right.title} onPick={() => removeCardAndSubmit('top', false)} hint="Picks this one and moves on to the next battle" />
          )}
        </Animated.View>
      </View>

      <View
        pointerEvents="none"
        style={styles.timerFillShell}
      >
        <View style={[styles.timerFill, { width: barWidth * timerFillScale }]} />
      </View>


      {error && <Text style={styles.errorText}>{error}</Text>}
      {failedPick && (
        <View style={styles.retryRow}>
          <TouchableOpacity style={styles.retryButton} onPress={retryFailedPick} accessibilityRole="button">
            <Text style={styles.retryButtonText}>Try again</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.retryButton, styles.retryButtonSecondary]} onPress={pickAgain} accessibilityRole="button">
            <Text style={styles.retryButtonText}>Pick again</Text>
          </TouchableOpacity>
        </View>
      )}
      <ConnectionBanner state={isGroupMode ? connection : 'open'} onLeave={() => router.replace('/')} />
    </View>
  );
}

function orientBattleWithSticky(
  battle: BattleCandidates,
  sticky: { id: string; side: 'left' | 'right' } | null,
): BattleCandidates {
  if (!sticky) {
    return battle;
  }
  if (sticky.side === 'right' && battle.left.itemId === sticky.id) {
    return { left: battle.right, right: battle.left };
  }
  if (sticky.side === 'left' && battle.right.itemId === sticky.id) {
    return { left: battle.right, right: battle.left };
  }
  return battle;
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#06080D',
  },
  arenaDividerGlow: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '50%',
    height: 2,
    backgroundColor: 'rgba(255,255,255,0.22)',
    shadowColor: '#FFFFFF',
    shadowOpacity: 0.62,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 0 },
    zIndex: 1,
  },
  retryRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 12,
    paddingBottom: 14,
  },
  retryButton: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: ICE_ACCENT,
  },
  retryButtonSecondary: {
    backgroundColor: '#FFFFFF',
  },
  retryButtonText: {
    color: '#06080D',
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
  },
  splitContainer: {
    flex: 1,
    flexDirection: 'column',
    zIndex: 2,
    // A mouse drag on web selected text instead of moving the card.
    userSelect: 'none',
  },
  choiceWrapper: {
    width: '100%',
    overflow: 'hidden',
  },
  choiceWrapperVertical: {
    justifyContent: 'center',
  },
  choiceWrapperHalf: {
    flex: 1,
  },
  choiceContent: {
    flex: 1,
    justifyContent: 'center',
  },
  choiceContentCard: {
    borderWidth: 3,
    borderRadius: 0,
    overflow: 'hidden',
    zIndex: 3,
    elevation: 10,
    shadowOpacity: 0.42,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 0 },
  },
  choiceContentCardIce: {
    borderColor: 'rgba(168, 246, 255, 0.9)',
    shadowColor: ICE_ACCENT,
  },
  choiceContentCardFire: {
    borderColor: 'rgba(239, 85, 68, 0.86)',
    shadowColor: FIRE_ACCENT,
  },
  topChoice: {
    backgroundColor: 'rgba(8, 45, 64, 0.72)',
  },
  bottomChoice: {
    backgroundColor: 'rgba(60, 11, 12, 0.74)',
  },
  topChoiceDismissed: {
    backgroundColor: 'rgba(239, 85, 68, 0.22)',
  },
  bottomChoiceDismissed: {
    backgroundColor: 'rgba(168, 246, 255, 0.22)',
  },
  dragReveal: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 0,
  },
  dragRevealIce: {
    backgroundColor: 'rgba(168, 246, 255, 0.44)',
    borderTopWidth: 4,
    borderTopColor: ICE_ACCENT,
    shadowColor: ICE_ACCENT,
    shadowOpacity: 0.8,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 0 },
  },
  dragRevealFire: {
    backgroundColor: 'rgba(239, 85, 68, 0.34)',
    borderBottomWidth: 4,
    borderBottomColor: FIRE_ACCENT,
    shadowColor: FIRE_ACCENT,
    shadowOpacity: 0.8,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 0 },
  },
  errorText: {
    textAlign: 'center',
    color: '#FF7A7A',
    fontSize: 14,
    fontFamily: 'FredokaOne_400Regular',
    paddingBottom: 12,
  },
  roundHeader: {
    height: 34,
    marginTop: 8,
    marginHorizontal: 24,
    marginBottom: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(168, 246, 255, 0.16)',
    borderWidth: 2,
    borderColor: 'rgba(216,251,255,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: ICE_ACCENT,
    shadowOpacity: 0.46,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 0 },
    zIndex: 10,
  },
  roundHeaderFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    height: '100%',
    borderRadius: 999,
    backgroundColor: ICE_ACCENT,
    shadowColor: ICE_ACCENT,
    shadowOpacity: 0.5,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
  },
  roundHeaderText: {
    zIndex: 2,
    fontSize: 15,
    color: '#FFFFFF',
    fontFamily: 'FredokaOne_400Regular',
    letterSpacing: 1,
    textShadowColor: 'rgba(0,0,0,0.55)',
    textShadowRadius: 8,
    textShadowOffset: { width: 0, height: 1 },
  },
  timerFillShell: {
    height: 24,
    marginTop: 6,
    marginHorizontal: 24,
    marginBottom: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 107, 95, 0.1)',
    borderWidth: 2,
    borderColor: 'rgba(239,110,95,0.8)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: FIRE_ACCENT,
    shadowOpacity: 0.42,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 0 },
    zIndex: 10,
  },
  timerFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    height: '100%',
    borderRadius: 999,
    backgroundColor: FIRE_ACCENT,
    shadowColor: FIRE_ACCENT,
    shadowOpacity: 0.55,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
  },
  centeredContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    backgroundColor: SCREEN_BACKGROUND,
  },
  fallbackTitle: {
    fontSize: 26,
    color: ICE_ACCENT,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginBottom: 10,
    textShadowColor: 'rgba(168,246,255,0.5)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 12,
  },
  fallbackText: {
    fontSize: 18,
    color: 'rgba(255,255,255,0.8)',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
  },
  waitingInfoBlock: {
    marginTop: 28,
    width: '100%',
    alignItems: 'center',
  },
  waitingBlockLabel: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 11,
    color: 'rgba(168,246,255,0.65)',
    textTransform: 'uppercase',
    letterSpacing: 1.4,
    marginBottom: 10,
  },
  waitingChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
  },
  waitingChip: {
    backgroundColor: 'rgba(168,246,255,0.18)',
    borderWidth: 1,
    borderColor: 'rgba(168,246,255,0.45)',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  waitingChipText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: ICE_ACCENT,
  },
  waitingPlayerChip: {
    backgroundColor: 'rgba(239,85,68,0.22)',
    borderWidth: 1,
    borderColor: 'rgba(239,85,68,0.5)',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  waitingPlayerChipText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: FIRE_ACCENT,
  },
  waitingHint: {
    marginTop: 12,
    fontSize: 16,
    color: 'rgba(168,246,255,0.75)',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
  },
  winnerContent: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 28,
  },
  winnerEyebrow: {
    fontSize: 12,
    fontFamily: 'FredokaOne_400Regular',
    letterSpacing: 6,
    textTransform: 'uppercase',
    paddingHorizontal: 18,
    paddingVertical: 5,
    borderWidth: 1.5,
    borderRadius: 999,
    marginBottom: 14,
    overflow: 'hidden',
  },
  finalTitle: {
    fontSize: 34,
    color: '#FFFFFF',
    fontFamily: 'FredokaOne_400Regular',
    marginBottom: 18,
    textAlign: 'center',
    textShadowRadius: 18,
    textShadowOffset: { width: 0, height: 0 },
    lineHeight: 40,
  },
  resultCardFrame: {
    width: '100%',
    alignSelf: 'stretch',
    borderRadius: 18,
    overflow: 'hidden',
    shadowOpacity: 0.55,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 8 },
    elevation: 20,
  },
  statsRow: {
    marginTop: 16,
    flexDirection: 'row',
    justifyContent: 'center',
  },
  statPill: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 13,
    letterSpacing: 1.2,
    color: 'rgba(255,255,255,0.55)',
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.14)',
    overflow: 'hidden',
  },
  backButton: {
    marginTop: 22,
    width: '100%',
    paddingVertical: 16,
    paddingHorizontal: 28,
    borderRadius: 16,
    alignItems: 'center',
    shadowOpacity: 0.55,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
    elevation: 14,
  },
  backButtonText: {
    fontSize: 17,
    color: SCREEN_BACKGROUND,
    fontFamily: 'FredokaOne_400Regular',
    letterSpacing: 0.4,
  },
  tallyRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    gap: 16,
    marginTop: 12,
    paddingHorizontal: 16,
  },
  tallyText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: 'rgba(255,255,255,0.85)',
  },
  tallyTextIce: {
    color: ICE_ACCENT,
  },
  tallyTextFire: {
    color: FIRE_ACCENT,
  },
});
