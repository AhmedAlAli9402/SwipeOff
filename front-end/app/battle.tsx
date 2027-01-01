import { useLocalSearchParams, useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import {
  ActivityIndicator,
  Animated,
  Easing,
  LayoutChangeEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  PanResponder,
  useWindowDimensions,
} from 'react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { lightCardShadow, ThemeTokens } from '@/theme/tokens';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { CountdownBadge } from '@/components/battle/CountdownBadge';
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
import { SwipeHintToast } from '@/components/SwipeHintToast';
import { useArrowKeyPick } from '@/hooks/useArrowKeyPick';
import { nudgeCard, useSwipeHint } from '@/hooks/useSwipeHint';
import { ChoiceCard } from '@/components/battle/ChoiceCard';
import { ConnectionBanner } from '@/components/battle/ConnectionBanner';
import { GroupVoteScorePanel } from '@/components/battle/GroupVoteScorePanel';
import { WinnerScreenShell } from '@/components/battle/WinnerScreenShell';
import { preloadRestaurantChoiceImages } from '@/components/battle/media';
import {
  createSerialQueue,
  orientNextBattle,
  predictNextBattle,
  sameBattle,
  StoredPreview,
  SupersededError,
} from '@/components/battle/optimisticNext';
import {
  BattleSide,
  onSideAccent,
  sideAccent,
  sideText,
  winnerTitleColor,
} from '@/components/battle/theme';

// What to tell the player when a choice could not be saved. fetch rejects
// with a TypeError when the request never got an answer; its message ("Failed
// to fetch", "Network request failed") means nothing to a player.
function pickErrorMessage(error: unknown): string {
  if (error instanceof TypeError) return "Couldn't reach the server. Check your connection.";
  if (error instanceof ApiError || error instanceof Error) return error.message;
  return 'Failed to submit your choice.';
}

// Multiplayer socket reconnects: the delay doubles from the base up to the cap.
const WS_RECONNECT_BASE_MS = 500;
const WS_RECONNECT_MAX_MS = 10_000;

// Close code the server sends when the session or member does not exist, so
// retrying is pointless. Matches wsCloseRoomGone in the backend.
const WS_CLOSE_ROOM_GONE = 4404;
const FALLBACK_TIMER = 10;
const MIN_TIMER = 3;
const MAX_TIMER = 60;
const RESTAURANT_PRELOAD_TIMEOUT_MS = 650;

type BattleParams = {
  sessionId?: string | string[];
  domain?: string | string[];
  restaurantCategory?: string | string[];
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
  const theme = useTheme();
  const styles = useThemedStyles(makeStyles);
  const roundStyles = useThemedStyles(makeRoundStyles);
  const reduceMotion = useReducedMotion();
  // Read when a round starts, so toggling it does not restart the round.
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;
  const { height: screenHeight } = useWindowDimensions();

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
  // The latest /preview-next answer, with the pair it was for: the next
  // battle shown straight after a swipe in solo play.
  const previewRef = useRef<StoredPreview | null>(null);
  // Saves solo battles one at a time, in order, for as long as this screen
  // is open.
  const [finishQueue] = useState(createSerialQueue);
  const waitingForHostRef = useRef(waitingForHost);
  const isHostMemberRef = useRef(isHostMember);
  const hasBattleBegunRef = useRef(hasBattleBegun);
  const topCardTranslate = useRef(new Animated.Value(0)).current;
  const bottomCardTranslate = useRef(new Animated.Value(0)).current;
  const topCardRotate = useRef(new Animated.Value(0)).current;
  const bottomCardRotate = useRef(new Animated.Value(0)).current;
  const topRoundEntranceAnim = useRef(new Animated.Value(1)).current;
  const bottomRoundEntranceAnim = useRef(new Animated.Value(1)).current;
  // The cards' area height, for how far a new card slides in from.
  const [splitHeight, setSplitHeight] = useState(0);
  const handleSplitLayout = useCallback((event: LayoutChangeEvent) => {
    const nextHeight = event.nativeEvent.layout.height;
    setSplitHeight((prev) => (Math.abs(prev - nextHeight) < 1 ? prev : nextHeight));
  }, []);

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
          duration: reduceMotionRef.current ? 0 : 900,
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
  }, [currentBattle, domain, maxTime, isGroupMode, resetCardTransformsImmediate, topRoundEntranceAnim, bottomRoundEntranceAnim]);

  useEffect(() => {
    if (!isGroupMode || !memberId || isHostMember || hasBattleBegun) {
      setWaitingForHost(false);
    }
  }, [isGroupMode, memberId, isHostMember, hasBattleBegun]);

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

    const { itemId: leftId } = currentBattle.left;
    const { itemId: rightId } = currentBattle.right;
    // After any battle still being saved: the preview reads the session's
    // battle count and history, which must include it, and the server keys
    // the prediction it remembers on that count.
    // Not once this battle has been swiped: the preview could no longer be
    // used, and asking for it only spends requests.
    finishQueue.idle()
      .then(() => (cancelled || selectionInFlightRef.current ? null : previewNextBattles(sessionId, leftId, rightId)))
      .then((preview) => {
        if (cancelled || !preview) return;
        previewRef.current = { leftId, rightId, preview };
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
  }, [currentBattle, domain, sessionId, finishQueue]);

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
    setFailedPick(null);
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
    const playedBefore = battlesPlayed;
    const forceDone = Boolean(questionLimit && playedBefore + 1 >= questionLimit);
    const payload = {
      sessionId,
      domain,
      leftId: snapshot.left.itemId,
      rightId: snapshot.right.itemId,
      winnerId: winner.itemId,
      timeMs: Math.max(0, Math.round(Date.now() - roundStartRef.current)),
      autoTimeout,
      forceDone,
    };
    // Battles are saved one at a time and in order, since each next pick
    // depends on the last; a swipe can now come before the previous one is
    // saved.
    const send = () => finishQueue.run(() => finishBattle(payload));

    const showNext = (next: BattleCandidates, winnerId: string) => {
      if (domain === 'restaurants') {
        void preloadRestaurantChoiceImages(next.left).catch(() => {});
        void preloadRestaurantChoiceImages(next.right).catch(() => {});
      }
      setCurrentBattle(orientNextBattle(next, snapshot, winnerId));
    };

    // The battle /preview-next predicted, whose photos are already loaded. Not
    // on the last battle, which ends the session instead.
    const predicted = forceDone ? null : predictNextBattle(previewRef.current, snapshot, winner.itemId);
    if (predicted) {
      // Show it now and save this battle in the background. The server serves
      // the same challenger, so this is normally all that happens; otherwise
      // its answer corrects the screen, or a failure puts this battle back.
      setResolvedWinner(mergeChoiceDetails(winner));
      setBattlesPlayed(playedBefore + 1);
      setCurrentBattle(predicted);
      send().then((response) => {
        // Only correct the battle still showing: a later swipe has its own
        // answer coming.
        if (currentBattleRef.current !== predicted) return;
        if (response.winner) {
          setResolvedWinner(mergeChoiceDetails(response.winner));
        }
        if (response.done && response.winner) {
          setFinalChoice(mergeChoiceDetails(response.winner));
          resetCardTransformsImmediate();
          setCurrentBattle(null);
        } else if (response.nextBattle) {
          const served = orientNextBattle(response.nextBattle, snapshot, winner.itemId);
          if (!sameBattle(served, predicted)) {
            showNext(response.nextBattle, response.winner?.itemId ?? winner.itemId);
          }
        }
      }, (error) => {
        // Swipes made after this one went nowhere either; they were dropped.
        if (error instanceof SupersededError) return;
        // Back to the battle that was not saved, as a fresh round: a new
        // object, so the round starts over (timer, cards, selection lock)
        // even when the failure arrives before the predicted battle was
        // drawn. Try again resends the same choice; a swipe makes a new one.
        setBattlesPlayed(playedBefore);
        setCurrentBattle({ left: snapshot.left, right: snapshot.right });
        setError(pickErrorMessage(error));
        setFailedPick({ winner, autoTimeout });
      });
      return;
    }

    setIsLoading(true);
    try {
      const response = await send();

      const finalCandidate = mergeChoiceDetails(response.winner ?? winner);
      setResolvedWinner(finalCandidate);
      setBattlesPlayed(playedBefore + 1);

      if (forceDone) {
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
        showNext(response.nextBattle, response.winner?.itemId ?? winner.itemId);
      } else {
        setFinalChoice(mergeChoiceDetails(winner));
        resetCardTransformsImmediate();
        setCurrentBattle(null);
      }
    } catch (error) {
      // An earlier swipe failed and has already put its battle back.
      if (error instanceof SupersededError) return;
      setError(pickErrorMessage(error));
      // The chosen card has already flown off. Keep the selection lock so the
      // round timer cannot auto-pick behind the error; the player either
      // resends this pick or puts both cards back.
      setFailedPick({ winner, autoTimeout });
    } finally {
      setIsLoading(false);
    }
  }, [currentBattle, sessionId, domain, pulseAnim, isGroupMode, hasVoted, questionLimit, updateCountdownFromDeadline, waitingForHost, isHostMember, battlesPlayed, mergeChoiceDetails, resetCardTransformsImmediate, releaseSelectionLock, finishQueue]);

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
      // Not on touch start, so a tap reaches the card (and picks it); a
      // vertical drag takes over once it moves.
      onStartShouldSetPanResponder: () => false,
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
  // Cards are chosen by swiping. A tap shakes the other card the way it would
  // be swiped away and says so in the middle of the screen.
  const [swipeHintVisible, showSwipeHint] = useSwipeHint();
  const handleCardTap = (side: 'top' | 'bottom') => {
    if (!canPick) return;
    showSwipeHint();
    if (side === 'top') nudgeCard(bottomCardTranslate, 1, reduceMotionRef.current);
    else nudgeCard(topCardTranslate, -1, reduceMotionRef.current);
  };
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
  }, [isGroupMode, styles, tally.leftVotes, tally.rightVotes, tally.total]);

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
    const accent = sideAccent(winnerSide, theme);
    const accentText = sideText(winnerSide, theme);
    const titleColor = winnerTitleColor(winnerSide, theme);
    return (
      <WinnerScreenShell side={winnerSide}>
        <ScrollView
          style={{ width: '100%', flex: 1 }}
          contentContainerStyle={styles.winnerContent}
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <Text style={[styles.winnerEyebrow, { color: accentText, borderColor: accent }]}>
            WINNER
          </Text>
          <Text
            style={[styles.finalTitle, { color: titleColor, textShadowColor: theme.scheme === 'dark' ? accent : 'transparent' }]}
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
            <Text style={[styles.backButtonText, { color: onSideAccent(winnerSide, theme) }]}>Start a new battle</Text>
          </TouchableOpacity>
        </ScrollView>
      </WinnerScreenShell>
    );
  }

  if (!currentBattle && resolvedWinner) {
    const accent = sideAccent(winnerSide, theme);
    const accentText = sideText(winnerSide, theme);
    const titleColor = winnerTitleColor(winnerSide, theme);
    return (
      <WinnerScreenShell side={winnerSide}>
        <ScrollView
          style={{ width: '100%', flex: 1 }}
          contentContainerStyle={styles.winnerContent}
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <Text style={[styles.winnerEyebrow, { color: accentText, borderColor: accent }]}>
            LEADING
          </Text>
          <Text
            style={[styles.finalTitle, { color: titleColor, textShadowColor: theme.scheme === 'dark' ? accent : 'transparent' }]}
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
            colors={theme.scheme === 'dark'
              ? ['rgba(12,52,84,0.8)', 'rgba(10,10,10,0.96)', 'rgba(72,12,12,0.72)']
              : [theme.iceTint, theme.bg, theme.fireTint]}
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

          <ActivityIndicator size="large" color={theme.ice} style={{ marginTop: 28 }} />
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
        <ActivityIndicator size="large" color={theme.ice} style={{ marginTop: 18 }} />
        {error && <Text style={[styles.fallbackText, { marginTop: 24 }]}>{error}</Text>}
      </View>
    );
  }

  const userVoteSide: BattleSide | null = dismissedCard === 'top' ? 'right' : dismissedCard === 'bottom' ? 'left' : null;

  const roundNumber = questionLimit ? Math.min(battlesPlayed + 1, questionLimit) : battlesPlayed + 1;
  const roundLabel = questionLimit ? `Round ${roundNumber} of ${questionLimit}` : `Round ${roundNumber}`;
  const restaurantCategoryParam = toSingle(params.restaurantCategory);
  const categoryLabel = isMovieDomain ? 'Movies' : restaurantCategoryParam === 'dessert' ? 'Dessert' : 'Restaurants';
  const segmentCount = questionLimit ? Math.min(questionLimit, 30) : 0;
  const tilt = (value: Animated.Value) => (reduceMotion
    ? '0deg'
    : value.interpolate({ inputRange: [-1, 1], outputRange: ['-8deg', '8deg'] }));

  const renderSide = (side: 'top' | 'bottom') => {
    const isTop = side === 'top';
    const choice = isTop ? currentBattle.left : currentBattle.right;
    const translate = isTop ? topCardTranslate : bottomCardTranslate;
    const rotate = isTop ? topCardRotate : bottomCardRotate;
    const entrance = isTop ? topRoundEntranceAnim : bottomRoundEntranceAnim;
    const entranceStart = isTop ? topEntranceStart : bottomEntranceStart;
    // Picking this card throws the other one away.
    const pick = () => removeCardAndSubmit(isTop ? 'bottom' : 'top', false);
    return (
      <View
        pointerEvents={dismissedCard === side ? 'none' : 'auto'}
        style={roundStyles.slot}
      >
        {dismissedCard === side && isGroupMode ? (
          <GroupVoteScorePanel
            leftTitle={currentBattle.left.title}
            rightTitle={currentBattle.right.title}
            tally={tally}
            userVoteSide={userVoteSide}
          />
        ) : (
          <Animated.View
            style={[
              roundStyles.card,
              isTop ? roundStyles.cardIce : roundStyles.cardFire,
              {
                transform: [
                  { translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [entranceStart, 0] }) },
                  { translateY: translate },
                  { rotate: tilt(rotate) },
                  { scale: entrance.interpolate({ inputRange: [0, 1], outputRange: [0.975, 1] }) },
                ],
              },
            ]}
          >
            <Pressable
              onPress={() => handleCardTap(side)}
              disabled={!canPick}
              // The hidden PickButton below is the accessible control; this
              // is the pointer target, and a tap only shows the swipe hint.
              accessible={false}
              style={[roundStyles.cardPressable, isMovieDomain && roundStyles.movieInner]}
            >
              <ChoiceCard
                key={`${isTop ? 'left' : 'right'}-${choice.itemId}`}
                choice={choice}
                domain={domain}
                layout={isTop ? 'battleTop' : 'battleBottom'}
              />
            </Pressable>
          </Animated.View>
        )}
        {canPick && (
          <PickButton title={choice.title} onPick={pick} hint="Picks this one and moves on to the next battle" />
        )}
      </View>
    );
  };

  return (
    <View style={roundStyles.screen}>
      <View style={roundStyles.header}>
        <Pressable
          onPress={() => router.replace('/')}
          accessibilityRole="button"
          accessibilityLabel="Leave SwipeOff"
          style={({ pressed }) => [roundStyles.close, pressed && roundStyles.pressed]}
        >
          <MaterialCommunityIcons name="close" size={22} color={theme.ink} />
        </Pressable>
        <View style={roundStyles.headerText}>
          <View style={roundStyles.headerLabels}>
            <Text style={roundStyles.roundLabel} accessibilityRole="header">{roundLabel}</Text>
            <Text style={roundStyles.category}>{categoryLabel}</Text>
          </View>
          {segmentCount > 0 ? (
            <View
              style={roundStyles.segments}
              accessible
              accessibilityRole="progressbar"
              accessibilityValue={{ min: 0, max: segmentCount, now: roundNumber }}
            >
              {Array.from({ length: segmentCount }, (_, i) => (
                <View
                  key={i}
                  style={[roundStyles.segment, i < roundNumber && roundStyles.segmentReached]}
                />
              ))}
            </View>
          ) : null}
        </View>
      </View>

      <View
        style={roundStyles.split}
        {...(panHandlers ?? {})}
        onLayout={handleSplitLayout}
      >
        {renderSide('top')}
        {renderSide('bottom')}
        <View pointerEvents="none" style={roundStyles.badgeSlot}>
          <CountdownBadge secondsLeft={countdown} totalSeconds={maxTime} />
        </View>
        <SwipeHintToast visible={swipeHintVisible} />
      </View>

      {error && <Text style={roundStyles.errorText}>{error}</Text>}
      {failedPick ? (
        <View style={styles.retryRow}>
          <TouchableOpacity style={styles.retryButton} onPress={retryFailedPick} accessibilityRole="button">
            <Text style={styles.retryButtonText}>Try again</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.retryButton, styles.retryButtonSecondary]} onPress={pickAgain} accessibilityRole="button">
            <Text style={styles.retryButtonText}>Pick again</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      <ConnectionBanner state={isGroupMode ? connection : 'open'} onLeave={() => router.replace('/')} />
    </View>
  );
}

const BADGE_SIZE = 76;
const CARD_GAP = 12;

const makeRoundStyles = (t: ThemeTokens) => StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: t.bg,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 20,
    gap: 12,
  },
  header: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  close: {
    width: 44,
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: t.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
  headerText: {
    flex: 1,
    gap: 6,
  },
  headerLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  roundLabel: {
    fontSize: 12,
    color: t.inkMuted,
  },
  category: {
    fontSize: 12,
    color: t.inkMuted,
  },
  segments: {
    flexDirection: 'row',
    gap: 4,
  },
  segment: {
    flex: 1,
    height: 5,
    borderRadius: 3,
    backgroundColor: t.line,
  },
  // Rounds played and the current one.
  segmentReached: {
    backgroundColor: t.ink,
  },
  split: {
    flex: 1,
    minHeight: 0,
    gap: CARD_GAP,
    // A mouse drag on web selected text instead of moving the card.
    userSelect: 'none',
  },
  slot: {
    flex: 1,
    minHeight: 0,
  },
  card: {
    flex: 1,
    minHeight: 0,
    borderRadius: 24,
    borderWidth: 2,
    padding: 8,
    overflow: 'hidden',
    ...(t.battleCardShadow ? lightCardShadow : null),
  },
  cardIce: {
    borderColor: t.ice,
    backgroundColor: t.battleCardBg.ice,
  },
  cardFire: {
    borderColor: t.fire,
    backgroundColor: t.battleCardBg.fire,
  },
  cardPressable: {
    flex: 1,
    minHeight: 0,
  },
  // The movie card fills the frame edge to edge; round it like the
  // restaurant card's photo.
  movieInner: {
    borderRadius: 18,
    overflow: 'hidden',
  },
  badgeSlot: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    marginTop: -BADGE_SIZE / 2,
    marginLeft: -BADGE_SIZE / 2,
    zIndex: 10,
    elevation: 10,
  },
  errorText: {
    textAlign: 'center',
    color: t.fireText,
    fontSize: 14,
  },
});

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

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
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
    backgroundColor: t.fire,
  },
  retryButtonSecondary: {
    backgroundColor: t.surface,
    borderWidth: 1,
    borderColor: t.line,
  },
  retryButtonText: {
    color: t.onFire,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
  },
  centeredContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    backgroundColor: t.bg,
  },
  fallbackTitle: {
    fontSize: 26,
    color: t.ice,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginBottom: 10,
    textShadowColor: t.scheme === 'dark' ? 'rgba(168,246,255,0.5)' : 'transparent',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 12,
  },
  fallbackText: {
    fontSize: 18,
    color: t.inkMuted,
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
    color: t.inkMuted,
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
    backgroundColor: t.iceTint,
    borderWidth: 1,
    borderColor: t.ice,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  waitingChipText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    // Light ice on its own tint is 4.4:1; the darker title ice passes.
    color: t.scheme === 'light' ? t.iceTitle : t.ice,
  },
  waitingPlayerChip: {
    backgroundColor: t.fireTint,
    borderWidth: 1,
    borderColor: t.fire,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  waitingPlayerChipText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: t.fireText,
  },
  waitingHint: {
    marginTop: 12,
    fontSize: 16,
    color: t.inkMuted,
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
    color: t.ink,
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
    color: t.inkMuted,
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: t.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: t.line,
    overflow: 'hidden',
  },
  // Fire by default; the winner screen fills it with the winning side's
  // colour. (Without a fill its dark text could not be seen.)
  backButton: {
    marginTop: 22,
    width: '100%',
    paddingVertical: 16,
    paddingHorizontal: 28,
    borderRadius: 16,
    alignItems: 'center',
    backgroundColor: t.fire,
    shadowColor: t.fire,
    shadowOpacity: t.scheme === 'dark' ? 0.55 : 0.2,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
    elevation: 14,
  },
  backButtonText: {
    fontSize: 17,
    color: t.onFire,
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
    color: t.ink,
  },
  tallyTextIce: {
    color: t.ice,
  },
  tallyTextFire: {
    color: t.fireText,
  },
});
