import { useLocalSearchParams, useRouter } from 'expo-router';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import {
  ActivityIndicator,
  Animated,
  Easing,
  LayoutChangeEvent,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  PanResponder,
  useWindowDimensions,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { WebView } from 'react-native-webview';
import type { WebView as WebViewType, WebViewMessageEvent } from 'react-native-webview';
import { type ReactNode, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  API_BASE_URL,
  ApiError,
  BattleCandidates,
  BattleResponse,
  ChoiceItem,
  Domain,
  SessionMember,
  buildWsUrl,
  finishBattle,
  getRestaurantImages,
  previewNextBattles,
} from '@/lib/api';
import { recallInitialBattle, recallMembership } from '@/lib/session-handoff';
import { InlineTrailerVideo, type InlineTrailerHandle } from '@/components/InlineTrailerVideo';
import { PickButton } from '@/components/PickButton';
import { useArrowKeyPick } from '@/hooks/useArrowKeyPick';

// Multiplayer socket reconnects: the delay doubles from the base up to the cap.
const WS_RECONNECT_BASE_MS = 500;
const WS_RECONNECT_MAX_MS = 10_000;
// Close code the server sends when the session or member does not exist, so
// retrying is pointless. Matches wsCloseRoomGone in the backend.
const WS_CLOSE_ROOM_GONE = 4404;

const FALLBACK_TIMER = 10;
const MIN_TIMER = 3;
const MAX_TIMER = 60;
const DISH_CARD_WIDTH = 86;
const DISH_CARD_GAP = 8;
const ICE_ACCENT = '#A8F6FF';
const FIRE_ACCENT = '#EF5544';
const ICE_GLOW = 'rgba(168, 246, 255, 0.58)';
const FIRE_GLOW = 'rgba(239, 85, 68, 0.55)';
const SECONDARY_ACCENT = ICE_ACCENT;
const SCREEN_BACKGROUND = '#0A0A0A';
const PANEL_BASE = '#1A1A1A';
const PANEL_ALT = '#121212';
const SURFACE_GLOW = ICE_GLOW;
const MOVIE_TRAILER_ASPECT = 16 / 9;
const CARD_DEFAULT_RATIO = 0.5;
const CARD_MIN_RATIO = 0;
const CARD_MAX_RATIO = 1 - CARD_MIN_RATIO;
type BattleSide = 'left' | 'right';

const RESTAURANT_GALLERY_CACHE: Record<string, string[]> = {};
const RESTAURANT_GALLERY_PENDING_CACHE: Record<string, Promise<string[]>> = {};
const RESTAURANT_PRELOAD_TIMEOUT_MS = 650;
const WINNER_ICE_DEEP = 'rgba(14, 67, 94, 0.96)';
const WINNER_FIRE_DEEP = 'rgba(86, 14, 16, 0.95)';
const WINNER_ICE_SOFT = 'rgba(168, 246, 255, 0.58)';
const WINNER_FIRE_SOFT = 'rgba(239, 85, 68, 0.58)';

function sideAccent(side?: BattleSide | null) {
  return side === 'right' ? FIRE_ACCENT : ICE_ACCENT;
}

function winnerTitleColor(side?: BattleSide | null) {
  return side === 'right' ? '#FFF3EA' : '#EAFBFF';
}

function winnerBackgroundColors(side?: BattleSide | null): readonly [string, string] {
  return side === 'right'
    ? [WINNER_FIRE_DEEP, WINNER_FIRE_SOFT]
    : [WINNER_ICE_SOFT, WINNER_ICE_DEEP];
}

async function loadRestaurantGalleryUris(restaurantId: string): Promise<string[]> {
  const cached = RESTAURANT_GALLERY_CACHE[restaurantId];
  if (cached) {
    return cached;
  }
  const pending = RESTAURANT_GALLERY_PENDING_CACHE[restaurantId];
  if (pending) {
    return pending;
  }

  const request = getRestaurantImages(restaurantId)
    .then((images) => {
      const uris = images
        .map((image) => resolveMediaUrl(image.url))
        .filter((uri): uri is string => Boolean(uri));
      RESTAURANT_GALLERY_CACHE[restaurantId] = uris;
      return uris;
    })
    .catch(() => {
      RESTAURANT_GALLERY_CACHE[restaurantId] = [];
      return [];
    })
    .finally(() => {
      delete RESTAURANT_GALLERY_PENDING_CACHE[restaurantId];
    });

  RESTAURANT_GALLERY_PENDING_CACHE[restaurantId] = request;
  return request;
}

async function preloadRestaurantChoiceImages(choice: ChoiceItem): Promise<void> {
  const primary = resolveMediaUrl(choice.mediaPrimary);
  const galleryUris = await loadRestaurantGalleryUris(choice.itemId);
  const uris = Array.from(new Set([
    primary,
    ...galleryUris,
  ].filter((uri): uri is string => Boolean(uri)))).slice(0, 7);

  if (uris.length > 0) {
    await Image.prefetch(uris, { cachePolicy: 'memory-disk' }).catch(() => false);
  }
}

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

const ScreenAmbient = memo(() => (
  <>
    <LinearGradient
      pointerEvents="none"
      colors={['rgba(168, 246, 255, 0.62)', 'rgba(35, 120, 160, 0.28)', 'rgba(6, 8, 13, 0.92)']}
      locations={[0, 0.42, 1]}
      style={[styles.screenAmbientHalf, styles.screenAmbientTop]}
    />
    <LinearGradient
      pointerEvents="none"
      colors={['rgba(6, 8, 13, 0.92)', 'rgba(120, 30, 22, 0.32)', 'rgba(239, 85, 68, 0.48)']}
      locations={[0, 0.58, 1]}
      style={[styles.screenAmbientHalf, styles.screenAmbientBottom]}
    />
  </>
));
ScreenAmbient.displayName = 'ScreenAmbient';

export default function BattleScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<BattleParams>();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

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
                  setBattlesPlayed(Math.max(0, battleIndex - 1));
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

// Tells a group player their room connection dropped, or that the room is
// gone for good, on whichever screen they are on.
function ConnectionBanner({ state, onLeave }: { state: 'open' | 'reconnecting' | 'gone'; onLeave: () => void }) {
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

type ChoiceCardLayout = 'battleTop' | 'battleBottom' | 'result';

type ChoiceCardProps = {
  choice: ChoiceItem;
  domain?: Domain;
  highlight?: boolean;
  highlightSide?: BattleSide | null;
  layout?: ChoiceCardLayout;
};

type BattleCardLayout = 'battleTop' | 'battleBottom';

type CardContentProps = {
  choice: ChoiceItem;
  details: string[];
  highlight?: boolean;
};

type BattleCardProps = {
  choice: ChoiceItem;
  details: string[];
  layout: BattleCardLayout;
};

type DishPreview = {
  name: string;
  image?: string | null;
};

type TrailerSource =
  | { type: 'web'; uri: string; provider?: 'youtube' | 'generic'; videoId?: string }
  | { type: 'video'; uri: string };

function GroupVoteScorePanel({
  leftTitle,
  rightTitle,
  tally,
  userVoteSide,
}: {
  leftTitle: string;
  rightTitle: string;
  tally: { leftVotes: number; rightVotes: number; total: number };
  userVoteSide: BattleSide | null;
}) {
  const userPickedLeft = userVoteSide === 'left';
  const userPickedRight = userVoteSide === 'right';
  return (
    <View style={styles.groupVotePanel}>
      <Text style={styles.groupVotePanelLabel}>Score</Text>
      <View style={styles.groupVoteEntry}>
        <Text
          style={[
            styles.groupVoteRestName,
            styles.groupVoteRestIce,
            userPickedLeft ? null : styles.groupVoteRestDim,
          ]}
          numberOfLines={2}
        >
          {leftTitle}{userPickedLeft ? ' ✓' : ''}
        </Text>
        <Text style={[styles.groupVoteCount, styles.groupVoteCountIce]}>{tally.leftVotes}</Text>
      </View>
      <View style={styles.groupVoteDivider} />
      <View style={styles.groupVoteEntry}>
        <Text
          style={[
            styles.groupVoteRestName,
            styles.groupVoteRestFire,
            userPickedRight ? null : styles.groupVoteRestDim,
          ]}
          numberOfLines={2}
        >
          {rightTitle}{userPickedRight ? ' ✓' : ''}
        </Text>
        <Text style={[styles.groupVoteCount, styles.groupVoteCountFire]}>{tally.rightVotes}</Text>
      </View>
      <Text style={styles.groupVoteHint}>{tally.total > 0 ? `${tally.total} voted` : 'Waiting for votes…'}</Text>
    </View>
  );
}

function WinnerScreenShell({
  side,
  children,
}: {
  side: BattleSide | null;
  children: ReactNode;
}) {
  const accent = sideAccent(side);
  const isFire = side === 'right';
  return (
    <View style={styles.winnerShell}>
      <LinearGradient
        pointerEvents="none"
        colors={winnerBackgroundColors(side)}
        start={{ x: 0.5, y: isFire ? 1 : 0 }}
        end={{ x: 0.5, y: isFire ? 0 : 1 }}
        style={styles.winnerBackground}
      />
      <View
        pointerEvents="none"
        style={[
          styles.winnerAmbientGlow,
          isFire ? styles.winnerAmbientGlowFire : styles.winnerAmbientGlowIce,
        ]}
      />
      <View pointerEvents="none" style={[styles.winnerEdgeGlow, { borderColor: accent, shadowColor: accent }]} />
      {children}
    </View>
  );
}

function ChoiceCard({ choice, domain, highlight, highlightSide, layout = 'result' }: ChoiceCardProps) {
  const details = useMemo(() => describeChoice(choice), [choice]);
  const effectiveDomain: Domain = (domain ?? choice.domain) as Domain;

  if (layout === 'battleTop' || layout === 'battleBottom') {
    if (effectiveDomain === 'movies') {
      return (
        <MovieBattleCard
          choice={choice}
          details={details}
          layout={layout}
        />
      );
    }

    return (
      <RestaurantBattleCard
        choice={choice}
        details={details}
        layout={layout}
      />
    );
  }

  if (effectiveDomain === 'movies') {
    return (
      <View style={[
        styles.cardContainer,
        styles.cardContainerMovie,
        highlight && styles.cardHighlight,
        highlight && highlightSide ? {
          borderColor: sideAccent(highlightSide),
          shadowColor: highlightSide === 'right' ? FIRE_GLOW : ICE_GLOW,
        } : null,
      ]}
      >
        <MovieCardContent
          choice={choice}
          details={details}
          highlight={highlight}
        />
      </View>
    );
  }

  return (
    <View style={[
      styles.cardContainer,
      highlight && styles.cardHighlight,
      highlight && highlightSide ? {
        borderColor: sideAccent(highlightSide),
        shadowColor: highlightSide === 'right' ? FIRE_GLOW : ICE_GLOW,
      } : null,
    ]}>
      <RestaurantCardContent
        choice={choice}
        details={details}
      />
    </View>
  );
}


function RestaurantBattleCard({ choice, layout }: BattleCardProps) {
  const isTop = layout === 'battleTop';
  const attrs = useMemo<Record<string, unknown>>(
    () => (choice.attributes ?? {}) as Record<string, unknown>,
    [choice.attributes],
  );
  const cuisines = useMemo(() => {
    const raw = attrs['cuisines'];
    if (!Array.isArray(raw)) return [];
    return raw.filter((item): item is string => typeof item === 'string');
  }, [attrs]);

  const price = typeof attrs['price'] === 'string' ? attrs['price'] : null;
  const ratingAttr = typeof attrs['rating'] === 'number' ? attrs['rating'] : null;
  const descriptionLines = useMemo(
    () => buildRestaurantDescriptions(cuisines, attrs, ratingAttr),
    [attrs, cuisines, ratingAttr],
  );
  const heroImage = useMemo(() => resolveMediaUrl(choice.mediaPrimary), [choice.mediaPrimary]);
  const [galleryUris, setGalleryUris] = useState<string[]>([]);

  useEffect(() => {
    if (!choice.itemId) {
      setGalleryUris([]);
      return;
    }
    let active = true;
    loadRestaurantGalleryUris(choice.itemId)
      .then((uris) => {
        if (active) {
          setGalleryUris(uris);
        }
      })
      .catch(() => {
        if (active) {
          setGalleryUris([]);
        }
      });
    return () => {
      active = false;
    };
  }, [choice.itemId]);

  const extractedDishes = useMemo(() => {
    const potentials = attrs['popular_dishes'] ?? attrs['popularDishes'];
    if (!Array.isArray(potentials)) {
      return [];
    }
    return potentials
      .map((entry): DishPreview | null => {
        if (typeof entry === 'string') {
          return {
            name: entry,
            image: resolveMediaUrl(choice.mediaPrimary),
          };
        }
        if (entry && typeof entry === 'object') {
          const maybeRecord = entry as Record<string, unknown>;
          const name = typeof maybeRecord['name'] === 'string' ? maybeRecord['name'] : 'Dish';
          const image = typeof maybeRecord['image'] === 'string'
            ? resolveMediaUrl(maybeRecord['image'])
            : resolveMediaUrl(choice.mediaPrimary);
          return {
            name,
            image,
          };
        }
        return null;
      })
      .filter((item): item is DishPreview => Boolean(item));
  }, [attrs, choice.mediaPrimary]);

  const galleryPreviews = useMemo<DishPreview[]>(() => (
    galleryUris.map((uri, index) => ({
      name: `Dish ${index + 1}`,
      image: uri,
    }))
  ), [galleryUris]);

  const fallbackDishes = useMemo<DishPreview[]>(() => {
    const primaryImage = resolveMediaUrl(choice.mediaPrimary);
    return primaryImage ? [
      { name: 'Featured dish', image: primaryImage },
      { name: 'Popular dish', image: primaryImage },
      { name: 'Signature dish', image: primaryImage },
    ] : [];
  }, [choice.mediaPrimary]);

  const dishes = galleryPreviews.length > 0
    ? galleryPreviews
    : extractedDishes.length > 0
      ? extractedDishes
      : fallbackDishes;

  return (
    <View style={[styles.optionSurface, isTop ? styles.optionSurfaceTop : styles.optionSurfaceBottom]}>
      {heroImage ? (
        <Image
          source={{ uri: heroImage }}
          style={styles.restaurantBattleBackground}
          contentFit="cover"
          blurRadius={isTop ? 5 : 4}
        />
      ) : null}
      <LinearGradient
        colors={isTop
          ? ['rgba(168, 246, 255, 0.18)', 'rgba(4, 18, 28, 0.94)']
          : ['rgba(50, 9, 10, 0.93)', 'rgba(239, 85, 68, 0.2)']}
        start={{ x: 0.5, y: isTop ? 0 : 1 }}
        end={{ x: 0.5, y: isTop ? 1 : 0 }}
        style={styles.restaurantBattleOverlay}
      />
      <View style={[
        styles.optionContent,
        isTop ? styles.optionContentTop : styles.optionContentBottom,
      ]}
      >
        <View style={styles.restaurantInfoBlock}>
          <View style={[
            styles.optionBadge,
            styles.restaurantNameBadge,
            isTop ? styles.optionBadgePrimary : styles.optionBadgeSecondary,
          ]}>
            <Text
              style={[styles.optionBadgeText, styles.restaurantNameText]}
              numberOfLines={2}
              adjustsFontSizeToFit
            >
              {choice.title}
            </Text>
          </View>
          <View style={styles.restaurantDescriptionGroup}>
            <Text style={styles.restaurantDescriptionText} numberOfLines={1}>{descriptionLines.join(' · ')}</Text>
          </View>
          <PriceMeter price={price} />
          <RestaurantDishesTicker dishes={dishes} reverse={!isTop} />
        </View>
      </View>
      <View style={[
        styles.optionDivider,
        isTop ? styles.optionDividerPrimary : styles.optionDividerAccent,
        isTop ? styles.optionDividerBottom : styles.optionDividerTop,
      ]}
      />
    </View>
  );
}

const GENERIC_RESTAURANT_TAGS = new Set([
  'Establishment',
  'Food',
  'Point Of Interest',
  'Restaurant',
]);

function formatRestaurantDescriptor(value: string): string | null {
  const spaced = value
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  if (!spaced) return null;

  const withoutRestaurantSuffix = spaced.endsWith(' Restaurant')
    ? spaced.replace(/ Restaurant$/, '')
    : spaced;
  if (GENERIC_RESTAURANT_TAGS.has(withoutRestaurantSuffix)) {
    return null;
  }
  return withoutRestaurantSuffix;
}

function buildRestaurantDescriptions(
  cuisines: string[],
  attrs: Record<string, unknown>,
  rating: number | null,
): string[] {
  const descriptors: string[] = [];
  const addDescriptor = (value: string | null) => {
    if (!value || descriptors.length >= 3) return;
    const duplicate = descriptors.some((existing) => existing.toLowerCase() === value.toLowerCase());
    if (!duplicate) {
      descriptors.push(value);
    }
  };

  cuisines.forEach((cuisine) => addDescriptor(formatRestaurantDescriptor(cuisine)));

  const primaryTypeDisplay = attrs['google_primary_type_display_name'];
  if (typeof primaryTypeDisplay === 'string') {
    addDescriptor(formatRestaurantDescriptor(primaryTypeDisplay));
  }

  const primaryType = attrs['google_primary_type'];
  if (typeof primaryType === 'string') {
    addDescriptor(formatRestaurantDescriptor(primaryType));
  }

  if (rating !== null && descriptors.length < 3) {
    addDescriptor(`${rating.toFixed(1)} rating`);
  }

  while (descriptors.length < 3) {
    addDescriptor(['Local pick', 'Bahrain dining', 'Food spot'][descriptors.length]);
  }

  return descriptors.slice(0, 3);
}

function PriceMeter({ price }: { price: string | null }) {
  const activeCount = price ? Math.min(4, Math.max(0, price.replace(/[^$]/g, '').length)) : 0;
  return (
    <View style={styles.priceMeter}>
      {[0, 1, 2, 3].map((index) => (
        <Text
          key={index}
          style={[
            styles.priceMeterSymbol,
            index < activeCount ? styles.priceMeterSymbolActive : styles.priceMeterSymbolInactive,
          ]}
        >
          $
        </Text>
      ))}
    </View>
  );
}

type DishesTickerProps = {
  dishes: DishPreview[];
  reverse?: boolean;
};

function RestaurantDishesTicker({ dishes, reverse = false }: DishesTickerProps) {
  const animation = useRef(new Animated.Value(0)).current;
  const visibleDishes = useMemo(() => dishes.filter((dish) => Boolean(dish.image)), [dishes]);
  const itemCount = visibleDishes.length;
  const travelDistance = itemCount > 0 ? itemCount * (DISH_CARD_WIDTH + DISH_CARD_GAP) : 0;

  useEffect(() => {
    if (travelDistance === 0) {
      return;
    }
    animation.stopAnimation();
    animation.setValue(0);
    const loopAnimation = Animated.loop(
      Animated.timing(animation, {
        toValue: 1,
        duration: Math.max(7000, itemCount * 2200),
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loopAnimation.start();
    return () => {
      loopAnimation.stop();
    };
  }, [animation, itemCount, reverse, travelDistance]);

  if (itemCount === 0) {
    return null;
  }

  const duplicated = Array.from({ length: 6 }, () => visibleDishes).flat();
  const animatedStyle = {
    transform: [
      {
        translateX: animation.interpolate({
          inputRange: [0, 1],
          outputRange: reverse ? [-travelDistance, 0] : [0, -travelDistance],
        }),
      },
    ],
  };

  return (
    <View style={styles.tickerContainer}>
      <Animated.View style={[styles.tickerRow, animatedStyle]}>
        {duplicated.map((dish, index) => {
          const imageUri = dish.image ? resolveMediaUrl(dish.image) : null;
          const isLast = index === duplicated.length - 1;
          return (
            <View
              key={`${dish.name}-${index}`}
              style={[
                styles.tickerCard,
                !isLast ? { marginRight: DISH_CARD_GAP } : null,
              ]}
            >
              {imageUri ? (
                <Image
                  source={{ uri: imageUri }}
                  style={styles.tickerCardImage}
                  contentFit="cover"
                />
              ) : (
                <View style={styles.tickerCardFallback}>
                  <MaterialCommunityIcons name="silverware-fork-knife" size={24} color="rgba(255,255,255,0.62)" />
                </View>
              )}
            </View>
          );
        })}
      </Animated.View>
    </View>
  );
}

function MovieBattleCard({ choice, details, layout }: BattleCardProps) {
  const isTop = layout === 'battleTop';
  const attrs = useMemo<Record<string, unknown>>(
    () => (choice.attributes ?? {}) as Record<string, unknown>,
    [choice.attributes],
  );
  const posterUri = useMemo(() => resolveMediaUrl(choice.mediaPrimary), [choice.mediaPrimary]);
  const ratingAttr = typeof attrs['rating'] === 'number' ? attrs['rating'] : null;
  const genres = useMemo(() => {
    const raw = attrs['genres'];
    if (!Array.isArray(raw)) return [];
    return raw.filter((item): item is string => typeof item === 'string');
  }, [attrs]);
  const year = typeof attrs['year'] === 'number' ? attrs['year'] : null;
  const runtime = typeof attrs['runtime_min'] === 'number' ? attrs['runtime_min'] : null;

  const genreDisplay = genres.length > 0 ? genres.join(' • ') : null;
  const infoLine = [
    genreDisplay ?? undefined,
    year ? String(year) : undefined,
  ].filter(Boolean).join(' • ');
  const secondaryDetail = runtime ? `${runtime} min` : details.find((line) => line.includes('min')) ?? null;
  const displayRating = ratingAttr ? ratingAttr.toFixed(1) : '8.7'; // TODO replace fallback rating once API exposes movie scores
  const description = infoLine || secondaryDetail || 'Feature film'; // TODO replace fallback description with richer synopsis
  const trailerHint = null;
  const ratingColor = isTop ? ICE_ACCENT : FIRE_ACCENT;
  const trailerSource = useMemo(
    () => resolveTrailerSource(choice.mediaTrailer ?? undefined),
    [choice.mediaTrailer],
  );
  const externalTrailerUri = useMemo(() => getExternalTrailerUri(trailerSource), [trailerSource]);
  const externalTrailerLabel = useMemo(() => {
    if (!trailerSource) {
      return 'Open trailer';
    }
    if (trailerSource.type === 'web' && trailerSource.provider === 'youtube') {
      return 'Open on YouTube';
    }
    return 'Open trailer in browser';
  }, [trailerSource]);
  const [trailerActive, setTrailerActive] = useState(false);
  const [trailerPaused, setTrailerPaused] = useState(false);
  const [trailerLoading, setTrailerLoading] = useState(false);
  const [trailerError, setTrailerError] = useState<string | null>(null);
  const inlineTrailerRef = useRef<InlineTrailerHandle | null>(null);
  const webViewRef = useRef<WebViewType | null>(null);
  const trailerErrorTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const youtubeHtml = useMemo(() => {
    if (trailerSource?.type === 'web' && trailerSource.provider === 'youtube' && trailerSource.videoId) {
      return buildYouTubePlayerHtml(trailerSource.videoId);
    }
    return null;
  }, [trailerSource]);
  const trailerFrameStyle = useMemo(() => {
    const sideMargin = Math.max(12, Math.round(screenWidth * 0.03));
    const horizontalPadding = sideMargin * 2;
    const availableWidth = Math.max(screenWidth - horizontalPadding, 0);
    if (availableWidth <= 0) {
      return null;
    }

    const isLandscape = screenWidth > screenHeight;
    const maxVideoHeight = Math.max(320, isLandscape ? screenHeight * 0.9 : screenHeight * 0.86);
    const maxVideoWidth = isLandscape
      ? Math.min(availableWidth, screenWidth * 0.92)
      : Math.min(availableWidth, screenWidth * 0.98);

    let width = maxVideoWidth;
    let height = width / MOVIE_TRAILER_ASPECT;

    if (height > maxVideoHeight) {
      height = maxVideoHeight;
      width = height * MOVIE_TRAILER_ASPECT;
    }

    if (width > availableWidth) {
      width = availableWidth;
      height = width / MOVIE_TRAILER_ASPECT;
    }

    return { width, height };
  }, [screenHeight, screenWidth]);
  const contentPlacementStyle = styles.movieBattleContentBottom;
  const surfaceStacked = trailerActive && trailerSource;

  const sendWebCommand = useCallback((command: 'pause' | 'play' | 'stop') => {
    if (trailerSource?.type !== 'web') {
      return;
    }
    if (trailerSource.provider === 'youtube') {
      webViewRef.current?.injectJavaScript(`window.${YOUTUBE_BRIDGE_GLOBAL} && window.${YOUTUBE_BRIDGE_GLOBAL}('${command}'); true;`);
      return;
    }
    const script = buildGenericVideoCommandScript(command);
    webViewRef.current?.injectJavaScript(script);
  }, [trailerSource]);
  const stopTrailer = useCallback(() => {
    if (trailerSource?.type === 'video' && inlineTrailerRef.current) {
      inlineTrailerRef.current.stop();
    } else if (trailerSource?.type === 'web') {
      sendWebCommand('stop');
    }
    if (trailerErrorTimeout.current) {
      clearTimeout(trailerErrorTimeout.current);
      trailerErrorTimeout.current = null;
    }
    setTrailerActive(false);
    setTrailerPaused(false);
    setTrailerLoading(false);
    setTrailerError(null);
  }, [sendWebCommand, trailerSource]);
  const handleWebMessage = useCallback((event: WebViewMessageEvent) => {
    const { data } = event.nativeEvent;
    if (!data) {
      return;
    }
    try {
      const payload = JSON.parse(data);
      if (payload.type === 'ready') {
        setTrailerLoading(false);
        setTrailerPaused(false);
      } else if (payload.type === 'state') {
        if (payload.state === 1) {
          setTrailerPaused(false);
          setTrailerLoading(false);
        } else if (payload.state === 2) {
          setTrailerPaused(true);
        } else if (payload.state === 0) {
          setTrailerPaused(false);
          setTrailerLoading(false);
        }
      }
    } catch {
      if (data === 'ready') {
        setTrailerLoading(false);
        setTrailerPaused(false);
      }
    }
  }, []);

  const startTrailer = useCallback(() => {
    if (!trailerSource) {
      return;
    }
    if (trailerErrorTimeout.current) {
      clearTimeout(trailerErrorTimeout.current);
      trailerErrorTimeout.current = null;
    }
    setTrailerError(null);
    setTrailerPaused(false);
    setTrailerLoading(true);
    setTrailerActive(true);
  }, [trailerSource]);

  const pauseTrailer = useCallback(() => {
    if (!trailerSource || !trailerActive || trailerPaused) {
      return;
    }
    if (trailerSource.type === 'video' && inlineTrailerRef.current) {
      inlineTrailerRef.current.pause();
    } else if (trailerSource.type === 'web') {
      sendWebCommand('pause');
    }
    setTrailerPaused(true);
  }, [trailerActive, trailerPaused, sendWebCommand, trailerSource]);

  const resumeTrailer = useCallback(() => {
    if (!trailerSource || !trailerActive || !trailerPaused) {
      return;
    }
    if (trailerSource.type === 'video' && inlineTrailerRef.current) {
      inlineTrailerRef.current.play();
    } else if (trailerSource.type === 'web') {
      sendWebCommand('play');
    }
    setTrailerPaused(false);
    setTrailerLoading(false);
  }, [trailerActive, trailerPaused, sendWebCommand, trailerSource]);

  const openExternalTrailer = useCallback(() => {
    if (!externalTrailerUri) {
      return;
    }
    Linking.openURL(externalTrailerUri)
      .then(() => {
        stopTrailer();
      })
      .catch(() => {
        setTrailerError('Unable to open trailer externally');
      });
  }, [externalTrailerUri, stopTrailer]);

  const togglePause = useCallback(() => {
    if (trailerPaused) {
      resumeTrailer();
    } else {
      pauseTrailer();
    }
  }, [pauseTrailer, resumeTrailer, trailerPaused]);

  useEffect(() => {
    stopTrailer();
  }, [choice.itemId, trailerSource?.uri, stopTrailer]);

  useEffect(() => () => {
    stopTrailer();
  }, [stopTrailer]);

  return (
    <View style={styles.movieBattleSurface}>
      {posterUri && !trailerActive ? (
        <Image
          source={{ uri: posterUri }}
          style={styles.movieBattleBackground}
          contentFit="cover"
          blurRadius={isTop ? 8 : 6}
        />
      ) : null}
      {trailerActive && trailerSource ? (
        <View style={[styles.movieBattleVideoFrame, trailerFrameStyle]}>
          {trailerSource.type === 'video' ? (
            <InlineTrailerVideo
              ref={inlineTrailerRef}
              style={styles.movieBattleVideo}
              uri={trailerSource.uri}
              paused={trailerPaused}
              onReady={() => {
                setTrailerLoading(false);
                setTrailerPaused(false);
              }}
              onError={() => {
                stopTrailer();
                setTrailerError('Unable to load trailer');
                if (trailerErrorTimeout.current) {
                  clearTimeout(trailerErrorTimeout.current);
                }
                if (!externalTrailerUri) {
                  trailerErrorTimeout.current = setTimeout(() => {
                    setTrailerError(null);
                    trailerErrorTimeout.current = null;
                  }, 1600);
                }
              }}
            />
          ) : (
            <WebView
              ref={webViewRef}
              style={styles.movieBattleVideo}
              source={youtubeHtml ? { html: youtubeHtml, baseUrl: 'https://www.youtube.com' } : { uri: trailerSource.uri }}
              originWhitelist={['*']}
              allowsFullscreenVideo
              allowsInlineMediaPlayback
              javaScriptEnabled
              mediaPlaybackRequiresUserAction={false}
              onLoadEnd={() => setTrailerLoading(false)}
              onMessage={youtubeHtml ? handleWebMessage : undefined}
              onError={() => {
                stopTrailer();
                setTrailerError('Unable to load trailer');
                if (trailerErrorTimeout.current) {
                  clearTimeout(trailerErrorTimeout.current);
                }
                if (!externalTrailerUri) {
                  trailerErrorTimeout.current = setTimeout(() => {
                    setTrailerError(null);
                    trailerErrorTimeout.current = null;
                  }, 1600);
                }
              }}
            />
          )}
        </View>
      ) : null}
      <LinearGradient
        colors={trailerActive
          ? (isTop
            ? ['rgba(168, 246, 255, 0.12)', 'rgba(4, 18, 28, 0.72)']
            : ['rgba(50, 9, 10, 0.72)', 'rgba(239, 85, 68, 0.15)'])
          : (isTop
            ? ['rgba(168, 246, 255, 0.16)', 'rgba(4, 18, 28, 0.95)']
            : ['rgba(50, 9, 10, 0.94)', 'rgba(239, 85, 68, 0.18)'])}
        start={{ x: 0.5, y: isTop ? 0 : 1 }}
        end={{ x: 0.5, y: isTop ? 1 : 0 }}
        style={styles.movieBattleOverlay}
      />
      <View
        style={[
          styles.movieBattleContent,
          contentPlacementStyle,
          trailerActive ? styles.movieBattleContentActive : null,
        ]}
      >
        <View style={[styles.optionBadge, isTop ? styles.optionBadgePrimary : styles.optionBadgeSecondary, styles.movieBattleBadge]}>
          <MaterialCommunityIcons
            name={isTop ? 'snowflake' : 'fire'}
            size={14}
            color={SCREEN_BACKGROUND}
            style={styles.optionBadgeIcon}
          />
          <Text style={styles.optionBadgeText}>{isTop ? 'ICE' : 'FIRE'}</Text>
        </View>
        <Text style={[
          styles.movieBattleTitle,
          surfaceStacked ? styles.movieBattleTitleFloating : styles.movieBattleTitleDefault,
        ]}
        numberOfLines={1}
        ellipsizeMode="tail"
        >
          {choice.title}
        </Text>
        <View style={[
          styles.movieBattleMetaRow,
          surfaceStacked ? styles.movieBattleMetaFloating : styles.movieBattleMetaDefault,
        ]}
        >
          {description ? (
            <Text style={styles.movieBattleInfo} numberOfLines={1}>{description}</Text>
          ) : null}
          <View style={[
            styles.ratingChip,
            styles.movieBattleMetaRating,
            description ? null : styles.movieBattleMetaRatingSolo,
          ]}
          >
            <MaterialCommunityIcons name="star" size={16} color={ratingColor} style={styles.ratingIcon} />
            <Text style={[styles.ratingChipText, { color: ratingColor }]}>{displayRating}</Text>
          </View>
        </View>
        {trailerHint ? <Text style={styles.movieBattleHint}>{trailerHint}</Text> : null}
        {trailerSource ? (
          trailerActive ? (
            <View style={styles.movieBattleTrailerControls}>
              <TouchableOpacity
                style={[styles.movieBattleTrailerButton, styles.movieBattleTrailerInlineButton]}
                onPress={togglePause}
                activeOpacity={0.85}
              >
                <MaterialCommunityIcons
                  name={trailerPaused ? 'play-circle' : 'pause-circle'}
                  size={18}
                  color="#FFFFFF"
                />
                <Text style={styles.movieBattleTrailerText}>
                  {trailerPaused ? 'Resume trailer' : 'Pause trailer'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.movieBattleTrailerButton,
                  styles.movieBattleTrailerInlineButton,
                  styles.movieBattleTrailerStopButton,
                ]}
                onPress={stopTrailer}
                activeOpacity={0.85}
              >
                <MaterialCommunityIcons name="stop-circle" size={18} color="#FFFFFF" />
                <Text style={styles.movieBattleTrailerText}>Stop trailer</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity
              style={styles.movieBattleTrailerButton}
              onPress={startTrailer}
              activeOpacity={0.85}
            >
              <MaterialCommunityIcons name="play-circle" size={18} color="#FFFFFF" />
              <Text style={styles.movieBattleTrailerText}>Watch trailer</Text>
            </TouchableOpacity>
          )
        ) : null}
      </View>
      <View style={[
        styles.optionDivider,
        isTop ? styles.optionDividerPrimary : styles.optionDividerAccent,
        isTop ? styles.optionDividerBottom : styles.optionDividerTop,
      ]}
      />
      {trailerLoading ? (
        <View style={styles.movieBattleTrailerOverlay}>
          <ActivityIndicator color={SECONDARY_ACCENT} />
        </View>
      ) : null}
      {trailerError ? (
        <View style={styles.movieBattleTrailerOverlay}>
          <Text style={styles.movieBattleTrailerError}>{trailerError}</Text>
          {externalTrailerUri ? (
            <TouchableOpacity
              style={styles.movieBattleTrailerExternalButton}
              onPress={openExternalTrailer}
              activeOpacity={0.85}
            >
              <Text style={styles.movieBattleTrailerExternalText}>{externalTrailerLabel}</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function resolveMediaUrl(value?: string | null): string | null {
  if (!value) {
    return null;
  }
  if (/^https?:/i.test(value)) {
    return value;
  }
  if (value.startsWith('/')) {
    return `${API_BASE_URL}${value}`;
  }
  return `${API_BASE_URL}/${value}`;
}

const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function toYouTubeEmbed(url: string): { uri: string; provider: 'youtube'; videoId: string } | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    let videoId: string | null = null;

    if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
      if (parsed.pathname === '/watch') {
        videoId = parsed.searchParams.get('v');
      } else {
        const parts = parsed.pathname.split('/').filter(Boolean);
        if (parts.length >= 2 && (parts[0] === 'embed' || parts[0] === 'shorts')) {
          videoId = parts[1];
        } else if (parts.length >= 1) {
          videoId = parts[parts.length - 1];
        }
      }
    } else if (host === 'youtu.be') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length > 0) {
        videoId = parts[0];
      }
    }

    // The ID is written into the player page's script, so anything but a real
    // YouTube ID (11 URL-safe base64 characters) is refused: a trailer URL like
    // youtu.be/');alert(1)// ran its own code inside the WebView.
    if (!videoId || !YOUTUBE_VIDEO_ID.test(videoId)) {
      return null;
    }

    const base = `https://www.youtube.com/embed/${videoId}`;
    const separator = base.includes('?') ? '&' : '?';
    return {
      uri: `${base}${separator}autoplay=1&playsinline=1&rel=0`,
      provider: 'youtube',
      videoId,
    };
  } catch {
    return null;
  }
}

function resolveTrailerSource(value?: string | null): TrailerSource | null {
  if (!value) {
    return null;
  }

  const youtubeEmbed = toYouTubeEmbed(value);
  if (youtubeEmbed) {
    return {
      type: 'web',
      uri: youtubeEmbed.uri,
      provider: youtubeEmbed.provider,
      videoId: youtubeEmbed.videoId,
    };
  }

  const resolved = resolveMediaUrl(value);
  if (!resolved) {
    return null;
  }

  if (/\.(mp4|mov|m4v|webm|ogg)$/i.test(resolved)) {
    return { type: 'video', uri: resolved };
  }

  const autoPlayUri = resolved.includes('?') ? `${resolved}&autoplay=1` : `${resolved}?autoplay=1`;
  return { type: 'web', uri: autoPlayUri, provider: 'generic' };
}

const YOUTUBE_BRIDGE_GLOBAL = '__lorTrailerBridge';

function getExternalTrailerUri(source: TrailerSource | null): string | null {
  if (!source) {
    return null;
  }
  if (source.type === 'web' && source.provider === 'youtube' && source.videoId) {
    return `https://www.youtube.com/watch?v=${source.videoId}`;
  }
  return source.uri;
}

function buildYouTubePlayerHtml(videoId: string): string {
  return `
<!DOCTYPE html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
    <style>
      html, body {
        margin: 0;
        padding: 0;
        background-color: #000;
        height: 100%;
        overflow: hidden;
      }
      #player {
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        bottom: 0;
        width: 100%;
        height: 100%;
      }
      #player iframe {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        border: 0;
      }
    </style>
  </head>
  <body>
    <div id="player"></div>
    <script>
      var tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      var firstScript = document.getElementsByTagName('script')[0];
      firstScript.parentNode.insertBefore(tag, firstScript);
      var player;
      function onYouTubeIframeAPIReady() {
        player = new YT.Player('player', {
          videoId: ${JSON.stringify(videoId)},
          height: '100%',
          width: '100%',
          playerVars: {
            autoplay: 1,
            controls: 0,
            rel: 0,
            playsinline: 1,
            modestbranding: 1
          },
          events: {
            onReady: function() {
              window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'ready' }));
            },
            onStateChange: function(event) {
              window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'state', state: event.data }));
            }
          }
        });
      }
      window.${YOUTUBE_BRIDGE_GLOBAL} = function(command) {
        if (!player) { return; }
        if (command === 'pause') {
          player.pauseVideo();
        } else if (command === 'play') {
          player.playVideo();
        } else if (command === 'stop') {
          player.stopVideo();
          player.seekTo(0, true);
        }
      };
    </script>
  </body>
</html>
  `.trim();
}

function buildGenericVideoCommandScript(command: 'pause' | 'play' | 'stop'): string {
  return `
    (function() {
      var video = document.querySelector('video');
      if (!video) { return; }
      var cmd = "${command}";
      if (cmd === 'pause') {
        video.pause();
      } else if (cmd === 'play') {
        if (video.play) { video.play(); }
      } else if (cmd === 'stop') {
        video.pause();
        try { video.currentTime = 0; } catch (_) {}
      }
    })();
    true;
  `;
}

function MovieCardContent({ choice, details, highlight }: CardContentProps) {
  const mediaPrimary = useMemo(() => resolveMediaUrl(choice.mediaPrimary), [choice.mediaPrimary]);
  const [imageFailed, setImageFailed] = useState(false);
  const trailerSource = useMemo(() => resolveTrailerSource(choice.mediaTrailer ?? undefined), [choice.mediaTrailer]);
  const externalTrailerUri = useMemo(() => getExternalTrailerUri(trailerSource), [trailerSource]);
  const externalTrailerLabel = useMemo(() => {
    if (!trailerSource) {
      return 'Open trailer';
    }
    if (trailerSource.type === 'web' && trailerSource.provider === 'youtube') {
      return 'Open on YouTube';
    }
    return 'Open trailer in browser';
  }, [trailerSource]);
  const [trailerActive, setTrailerActive] = useState(false);
  const [trailerPaused, setTrailerPaused] = useState(false);
  const [trailerLoading, setTrailerLoading] = useState(false);
  const [trailerError, setTrailerError] = useState<string | null>(null);
  const inlineTrailerRef = useRef<InlineTrailerHandle | null>(null);
  const webViewRef = useRef<WebViewType | null>(null);
  const trailerErrorTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const youtubeHtml = useMemo(() => {
    if (trailerSource?.type === 'web' && trailerSource.provider === 'youtube' && trailerSource.videoId) {
      return buildYouTubePlayerHtml(trailerSource.videoId);
    }
    return null;
  }, [trailerSource]);

  const sendWebCommand = useCallback((command: 'pause' | 'play' | 'stop') => {
    if (trailerSource?.type !== 'web') {
      return;
    }
    if (trailerSource.provider === 'youtube') {
      webViewRef.current?.injectJavaScript(`window.${YOUTUBE_BRIDGE_GLOBAL} && window.${YOUTUBE_BRIDGE_GLOBAL}('${command}'); true;`);
      return;
    }
    const script = buildGenericVideoCommandScript(command);
    webViewRef.current?.injectJavaScript(script);
  }, [trailerSource]);

  const stopTrailer = useCallback(() => {
    if (trailerSource?.type === 'video' && inlineTrailerRef.current) {
      inlineTrailerRef.current.stop();
    } else if (trailerSource?.type === 'web') {
      sendWebCommand('stop');
    }
    if (trailerErrorTimeout.current) {
      clearTimeout(trailerErrorTimeout.current);
      trailerErrorTimeout.current = null;
    }
    setTrailerActive(false);
    setTrailerPaused(false);
    setTrailerLoading(false);
    setTrailerError(null);
  }, [sendWebCommand, trailerSource]);

  const handleWebMessage = useCallback((event: WebViewMessageEvent) => {
    const { data } = event.nativeEvent;
    if (!data) {
      return;
    }
    try {
      const payload = JSON.parse(data);
      if (payload.type === 'ready') {
        setTrailerLoading(false);
        setTrailerPaused(false);
      } else if (payload.type === 'state') {
        if (payload.state === 1) {
          setTrailerPaused(false);
          setTrailerLoading(false);
        } else if (payload.state === 2) {
          setTrailerPaused(true);
        } else if (payload.state === 0) {
          setTrailerPaused(false);
          setTrailerLoading(false);
        }
      }
    } catch {
      if (data === 'ready') {
        setTrailerLoading(false);
        setTrailerPaused(false);
      }
    }
  }, []);

  const imageKey = useMemo(() => (
    mediaPrimary ? `${choice.itemId}:${mediaPrimary}` : `${choice.itemId}:fallback`
  ), [choice.itemId, mediaPrimary]);

  useEffect(() => {
    setImageFailed(false);
  }, [imageKey]);

  const startTrailer = useCallback(() => {
    if (!trailerSource) {
      return;
    }
    if (trailerErrorTimeout.current) {
      clearTimeout(trailerErrorTimeout.current);
      trailerErrorTimeout.current = null;
    }
    setTrailerError(null);
    setTrailerPaused(false);
    setTrailerLoading(true);
    setTrailerActive(true);
  }, [trailerSource]);

  const pauseTrailer = useCallback(() => {
    if (!trailerSource || !trailerActive || trailerPaused) {
      return;
    }
    if (trailerSource.type === 'video' && inlineTrailerRef.current) {
      inlineTrailerRef.current.pause();
    } else if (trailerSource.type === 'web') {
      sendWebCommand('pause');
    }
    setTrailerPaused(true);
  }, [trailerActive, trailerPaused, sendWebCommand, trailerSource]);

  const resumeTrailer = useCallback(() => {
    if (!trailerSource || !trailerActive || !trailerPaused) {
      return;
    }
    if (trailerSource.type === 'video' && inlineTrailerRef.current) {
      inlineTrailerRef.current.play();
    } else if (trailerSource.type === 'web') {
      sendWebCommand('play');
    }
    setTrailerPaused(false);
    setTrailerLoading(false);
  }, [trailerActive, trailerPaused, sendWebCommand, trailerSource]);

  const openExternalTrailer = useCallback(() => {
    if (!externalTrailerUri) {
      return;
    }
    Linking.openURL(externalTrailerUri)
      .then(() => {
        stopTrailer();
      })
      .catch(() => {
        setTrailerError('Unable to open trailer externally');
      });
  }, [externalTrailerUri, stopTrailer]);

  const togglePause = useCallback(() => {
    if (trailerPaused) {
      resumeTrailer();
    } else {
      pauseTrailer();
    }
  }, [pauseTrailer, resumeTrailer, trailerPaused]);

  const showFallback = !mediaPrimary || imageFailed;

  useEffect(() => {
    stopTrailer();
  }, [choice.itemId, trailerSource?.uri, stopTrailer]);

  useEffect(() => () => {
    stopTrailer();
  }, [stopTrailer]);

  const renderPosterContent = () => {
    if (trailerActive && trailerSource) {
      const player = trailerSource.type === 'video'
        ? (
          <InlineTrailerVideo
            ref={inlineTrailerRef}
            style={styles.cardVideo}
            uri={trailerSource.uri}
            paused={trailerPaused}
            onReady={() => {
              setTrailerLoading(false);
              setTrailerPaused(false);
            }}
            onError={() => {
              stopTrailer();
              setTrailerError('Unable to load trailer');
              if (trailerErrorTimeout.current) {
                clearTimeout(trailerErrorTimeout.current);
              }
              if (!externalTrailerUri) {
                trailerErrorTimeout.current = setTimeout(() => {
                  setTrailerError(null);
                  trailerErrorTimeout.current = null;
                }, 1600);
              }
            }}
          />
        ) : (
          <WebView
            ref={webViewRef}
            style={styles.cardVideo}
            source={youtubeHtml ? { html: youtubeHtml, baseUrl: 'https://www.youtube.com' } : { uri: trailerSource.uri }}
            originWhitelist={['*']}
            allowsFullscreenVideo
            allowsInlineMediaPlayback
            javaScriptEnabled
            mediaPlaybackRequiresUserAction={false}
            onLoadEnd={() => setTrailerLoading(false)}
            onMessage={youtubeHtml ? handleWebMessage : undefined}
            onError={() => {
              stopTrailer();
              setTrailerError('Unable to load trailer');
              if (trailerErrorTimeout.current) {
                clearTimeout(trailerErrorTimeout.current);
              }
              if (!externalTrailerUri) {
                trailerErrorTimeout.current = setTimeout(() => {
                  setTrailerError(null);
                  trailerErrorTimeout.current = null;
                }, 1600);
              }
            }}
          />
        );

      return (
        <View style={styles.cardVideoFrame}>
          {player}
        </View>
      );
    }

    if (showFallback) {
      return (
        <View style={styles.cardFallbackSurface}>
          <Text style={[styles.cardTitle, styles.cardFallbackTitle]} numberOfLines={2}>{choice.title}</Text>
          {details.map((line) => (
            <Text key={line} style={[styles.cardDetail, styles.cardFallbackDetail]} numberOfLines={1}>{line}</Text>
          ))}
        </View>
      );
    }

    return (
      <Image
        key={imageKey}
        source={{ uri: mediaPrimary }}
        style={styles.cardImage}
        contentFit="contain"
        // Matches the memory-disk prefetch above. "none" made every render
        // refetch, discarding the preload and paying Google for each view.
        cachePolicy="memory-disk"
        recyclingKey={imageKey}
        transition={0}
        priority="high"
        onError={() => setImageFailed(true)}
      />
    );
  };

  return (
    <>
      <View style={styles.cardImageWrapper}>
        {renderPosterContent()}
        {trailerSource ? (
          trailerActive ? (
            <View style={styles.cardTrailerControlRow}>
              <TouchableOpacity
                style={styles.cardTrailerIconButton}
                onPress={togglePause}
                activeOpacity={0.8}
              >
                <MaterialCommunityIcons
                  name={trailerPaused ? 'play-circle' : 'pause-circle'}
                  size={30}
                  color="#FFFFFF"
                />
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.cardTrailerIconButton, styles.cardTrailerStopButton]}
                onPress={stopTrailer}
                activeOpacity={0.8}
              >
                <MaterialCommunityIcons name="stop-circle" size={30} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity style={styles.cardTrailerPlayButton} onPress={startTrailer} activeOpacity={0.85}>
              <MaterialCommunityIcons name="play-circle" size={36} color="#FFFFFF" />
              <Text style={styles.cardTrailerPlayLabel}>Watch trailer</Text>
            </TouchableOpacity>
          )
        ) : null}
        {trailerLoading ? (
          <View style={styles.cardTrailerOverlay}>
            <ActivityIndicator color={SECONDARY_ACCENT} />
          </View>
        ) : null}
        {trailerError ? (
          <View style={styles.cardTrailerOverlay}>
            <Text style={styles.cardTrailerError}>{trailerError}</Text>
            {externalTrailerUri ? (
              <TouchableOpacity
                style={styles.cardTrailerExternalButton}
                onPress={openExternalTrailer}
                activeOpacity={0.85}
              >
                <Text style={styles.cardTrailerExternalText}>{externalTrailerLabel}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
      </View>
      <View style={styles.cardMeta}>
        <Text style={styles.cardTitle} numberOfLines={2}>{choice.title}</Text>
        {details.length > 0 ? (
          <View style={styles.cardDetailGroup}>
            {details.map((line) => (
              <Text key={line} style={styles.cardDetail} numberOfLines={1}>{line}</Text>
            ))}
          </View>
        ) : null}
      </View>
    </>
  );
}

function RestaurantCardContent({ choice, details }: CardContentProps) {
  const mediaPrimary = useMemo(() => resolveMediaUrl(choice.mediaPrimary), [choice.mediaPrimary]);
  const [imageFailed, setImageFailed] = useState(false);

  const imageKey = useMemo(() => (
    mediaPrimary ? `${choice.itemId}:${mediaPrimary}` : `${choice.itemId}:fallback`
  ), [choice.itemId, mediaPrimary]);

  useEffect(() => {
    setImageFailed(false);
  }, [imageKey]);

  const showFallback = !mediaPrimary || imageFailed;

  if (showFallback) {
    return (
      <View style={styles.cardFallbackSurface}>
        <Text style={[styles.cardTitle, styles.cardFallbackTitle]} numberOfLines={2}>{choice.title}</Text>
        {details.map((line) => (
          <Text key={line} style={[styles.cardDetail, styles.cardFallbackDetail]} numberOfLines={1}>{line}</Text>
        ))}
      </View>
    );
  }

  return (
    <>
      <View style={styles.cardImageWrapper}>
        <Image
          key={imageKey}
          source={{ uri: mediaPrimary }}
          style={styles.cardImage}
          contentFit="contain"
          // Matches the memory-disk prefetch above. "none" made every render
          // refetch, discarding the preload and paying Google for each view.
          cachePolicy="memory-disk"
          recyclingKey={imageKey}
          transition={0}
          priority="high"
          onError={() => setImageFailed(true)}
        />
      </View>
      <View style={styles.cardMeta}>
        <Text style={styles.cardTitle} numberOfLines={2}>{choice.title}</Text>
        {details.length > 0 ? (
          <View style={styles.cardDetailGroup}>
            {details.map((line) => (
              <Text key={line} style={styles.cardDetail} numberOfLines={1}>{line}</Text>
            ))}
          </View>
        ) : null}
      </View>
    </>
  );
}

function describeChoice(choice: ChoiceItem): string[] {
  const attrs = (choice.attributes ?? {}) as Record<string, unknown>;
  const details: string[] = [];

  if (choice.domain === 'restaurants') {
    const price = attrs['price'];
    const cuisines = attrs['cuisines'];
    if (typeof price === 'string' && price.length > 0) {
      details.push(`Price: ${price}`);
    }
    if (Array.isArray(cuisines)) {
      const normalized = cuisines.filter((item): item is string => typeof item === 'string');
      if (normalized.length > 0) {
        details.push(normalized.join(' · '));
      }
    }
  }

  if (choice.domain === 'movies') {
    const year = attrs['year'];
    const rating = attrs['rating'];
    const runtime = attrs['runtime_min'];
    const genres = attrs['genres'];

    if (typeof year === 'number') {
      details.push(`Year: ${year}`);
    }
    if (typeof rating === 'number') {
      details.push(`Rating: ${rating.toFixed(1)}`);
    }
    if (typeof runtime === 'number') {
      details.push(`${runtime} min`);
    }
    if (Array.isArray(genres)) {
      const normalized = genres.filter((item): item is string => typeof item === 'string');
      if (normalized.length > 0) {
        details.push(normalized.join(' · '));
      }
    }
  }

  return details;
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
  screenAmbientHalf: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: '50%',
  },
  screenAmbientTop: {
    top: 0,
  },
  screenAmbientBottom: {
    bottom: 0,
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
  choiceDismissed: {
    opacity: 0,
  },
  choiceWrapperRaised: {
    zIndex: 6,
    elevation: 12,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 12 },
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
  progressSummary: {
    fontSize: 16,
    color: '#FFFFFF',
    fontFamily: 'FredokaOne_400Regular',
    marginTop: 12,
    textAlign: 'center',
  },
  optionSurface: {
    flex: 1,
    position: 'relative',
    overflow: 'hidden',
  },
  optionSurfaceTop: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(168, 246, 255, 0.5)',
  },
  optionSurfaceBottom: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(239, 85, 68, 0.5)',
  },
  restaurantBattleBackground: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.65,
  },
  restaurantBattleOverlay: {
    ...StyleSheet.absoluteFillObject,
  },
  optionContent: {
    flex: 1,
    paddingHorizontal: 24,
  },
  optionContentTop: {
    paddingTop: 32,
    paddingBottom: 28,
    justifyContent: 'flex-end',
  },
  optionContentBottom: {
    paddingTop: 28,
    paddingBottom: 32,
    justifyContent: 'flex-end',
  },
  optionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  optionBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  optionBadgePrimary: {
    backgroundColor: ICE_ACCENT,
  },
  optionBadgeSecondary: {
    backgroundColor: FIRE_ACCENT,
  },
  optionBadgeIcon: {
    marginRight: 5,
  },
  optionBadgeText: {
    fontSize: 12,
    fontFamily: 'FredokaOne_400Regular',
    color: SCREEN_BACKGROUND,
    letterSpacing: 1,
  },
  restaurantNameBadge: {
    alignSelf: 'flex-start',
    maxWidth: '92%',
    minHeight: 46,
    paddingHorizontal: 18,
    paddingVertical: 9,
  },
  restaurantNameText: {
    fontSize: 18,
    letterSpacing: 0.5,
  },
  restaurantInfoBlock: {
    alignItems: 'flex-start',
  },
  restaurantDescriptionGroup: {
    marginTop: 12,
    maxWidth: '100%',
  },
  restaurantDescriptionText: {
    fontSize: 18,
    color: '#FFFFFF',
    fontFamily: 'FredokaOne_400Regular',
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowRadius: 8,
    textShadowOffset: { width: 0, height: 1 },
  },
  priceMeter: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  priceMeterSymbol: {
    fontSize: 22,
    fontFamily: 'FredokaOne_400Regular',
    marginRight: 4,
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowRadius: 6,
    textShadowOffset: { width: 0, height: 1 },
  },
  priceMeterSymbolActive: {
    color: '#81D98A',
  },
  priceMeterSymbolInactive: {
    color: 'rgba(255,255,255,0.38)',
  },
  tickerContainer: {
    height: DISH_CARD_WIDTH,
    marginTop: 12,
    marginHorizontal: -24,
    overflow: 'hidden',
  },
  tickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tickerCard: {
    width: DISH_CARD_WIDTH,
    height: DISH_CARD_WIDTH,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  tickerCardImage: {
    width: '100%',
    height: '100%',
  },
  tickerCardFallback: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  optionDivider: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 3,
    shadowOpacity: 0.8,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 0 },
    elevation: 6,
  },
  optionDividerPrimary: {
    backgroundColor: ICE_ACCENT,
    shadowColor: ICE_ACCENT,
  },
  optionDividerAccent: {
    backgroundColor: FIRE_ACCENT,
    shadowColor: FIRE_ACCENT,
  },
  optionDividerTop: {
    top: 0,
  },
  optionDividerBottom: {
    bottom: 0,
  },
  movieBattleSurface: {
    flex: 1,
    position: 'relative',
    backgroundColor: PANEL_ALT,
  },
  movieBattleBackground: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.7,
  },
  movieBattleOverlay: {
    ...StyleSheet.absoluteFillObject,
  },
  movieBattleContent: {
    flex: 1,
    paddingHorizontal: 24,
  },
  movieBattleContentTop: {
    paddingTop: 42,
    paddingBottom: 24,
    alignItems: 'flex-start',
    justifyContent: 'flex-start',
  },
  movieBattleContentBottom: {
    paddingTop: 24,
    paddingBottom: 42,
    alignItems: 'flex-start',
    justifyContent: 'flex-end',
  },
  movieBattleContentActive: {
    backgroundColor: 'rgba(10, 10, 10, 0.15)',
    paddingTop: 18,
    paddingBottom: 20,
    justifyContent: 'flex-start',
    alignItems: 'flex-start',
  },
  movieBattleTitle: {
    fontSize: 34,
    color: '#FFFFFF',
    fontFamily: 'FredokaOne_400Regular',
    marginTop: 0,
  },
  movieBattleTitleDefault: {
    marginBottom: 14,
  },
  movieBattleTitleFloating: {
    marginBottom: 6,
  },
  movieBattleBadge: {
    marginBottom: 12,
  },
  movieBattleMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  movieBattleMetaDefault: {
    marginBottom: 12,
  },
  movieBattleMetaFloating: {
    marginBottom: 8,
  },
  movieBattleInfo: {
    fontSize: 14,
    color: 'rgba(255, 255, 255, 0.78)',
    fontFamily: 'FredokaOne_400Regular',
    flexShrink: 1,
    flexGrow: 1,
    marginRight: 12,
  },
  movieBattleMetaRating: {
    marginLeft: 12,
    flexShrink: 0,
  },
  movieBattleMetaRatingSolo: {
    marginLeft: 0,
  },
  ratingChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  ratingIcon: {
    marginRight: 2,
  },
  ratingChipText: {
    fontSize: 13,
    fontFamily: 'FredokaOne_400Regular',
  },
  movieBattleHint: {
    fontSize: 12,
    color: 'rgba(255, 255, 255, 0.6)',
    fontFamily: 'FredokaOne_400Regular',
    marginTop: 14,
    letterSpacing: 1,
  },
  movieBattleTrailerControls: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
  },
  movieBattleVideoFrame: {
    borderRadius: 18,
    overflow: 'hidden',
    marginTop: 12,
    marginBottom: 10,
    alignSelf: 'center',
    backgroundColor: '#000',
  },
  movieBattleVideo: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000',
  },
  movieBattleTrailerOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  movieBattleTrailerError: {
    color: '#FFFFFF',
    fontSize: 13,
    fontFamily: 'FredokaOne_400Regular',
    letterSpacing: 0.5,
    textAlign: 'center',
    paddingHorizontal: 18,
  },
  movieBattleTrailerExternalButton: {
    marginTop: 16,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  movieBattleTrailerExternalText: {
    color: SECONDARY_ACCENT,
    fontSize: 12,
    fontFamily: 'FredokaOne_400Regular',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  movieBattleTrailerButton: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(0,0,0,0.45)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
  },
  movieBattleTrailerInlineButton: {
    marginTop: 0,
    alignSelf: 'auto',
  },
  movieBattleTrailerStopButton: {
    marginLeft: 12,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  movieBattleTrailerText: {
    marginLeft: 6,
    color: '#FFFFFF',
    fontSize: 12,
    letterSpacing: 1,
    fontFamily: 'FredokaOne_400Regular',
    textTransform: 'uppercase',
  },
  cardContainer: {
    flex: 1,
    width: '100%',
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: PANEL_BASE,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 18,
  },
  cardContainerMovie: {
    alignSelf: 'stretch',
    justifyContent: 'center',
  },
  cardHighlight: {
    borderWidth: 2,
    borderColor: ICE_ACCENT,
    borderRadius: 20,
    shadowColor: SURFACE_GLOW,
    shadowOpacity: 0.6,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 10 },
    elevation: 14,
  },
  cardImageWrapper: {
    width: '100%',
    maxWidth: 320,
    aspectRatio: 1,
    backgroundColor: '#111',
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 18,
    marginTop: 12,
  },
  cardImage: {
    width: '92%',
    height: '92%',
  },
  cardVideoFrame: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: '#000',
  },
  cardVideo: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000',
  },
  cardTrailerOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  cardTrailerPlayButton: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    transform: [{ translateX: -52 }, { translateY: -52 }],
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: 22,
    paddingVertical: 18,
    borderRadius: 999,
    alignItems: 'center',
  },
  cardTrailerPlayLabel: {
    marginTop: 6,
    fontSize: 12,
    color: '#FFFFFF',
    fontFamily: 'FredokaOne_400Regular',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  cardTrailerControlRow: {
    position: 'absolute',
    top: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
  },
  cardTrailerIconButton: {
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 999,
    padding: 6,
  },
  cardTrailerStopButton: {
    marginLeft: 10,
  },
  cardTrailerError: {
    fontSize: 13,
    color: '#FFFFFF',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    paddingHorizontal: 18,
  },
  cardTrailerExternalButton: {
    marginTop: 16,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  cardTrailerExternalText: {
    color: SECONDARY_ACCENT,
    fontSize: 12,
    fontFamily: 'FredokaOne_400Regular',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  cardMeta: {
    flex: 0,
    paddingHorizontal: 16,
    paddingVertical: 18,
    width: '100%',
    alignItems: 'center',
  },
  cardTitle: {
    fontSize: 24,
    color: '#FFF',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
  },
  cardDetailGroup: {
    width: '100%',
    marginTop: 8,
  },
  cardDetail: {
    fontSize: 14,
    color: 'rgba(224, 224, 224, 0.9)',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginTop: 6,
  },
  cardFallbackSurface: {
    padding: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardFallbackTitle: {
    color: '#FFF',
  },
  cardFallbackDetail: {
    color: 'rgba(255,255,255,0.7)',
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
  transitionTitle: {
    fontSize: 24,
    color: ICE_ACCENT,
    fontFamily: 'FredokaOne_400Regular',
    marginBottom: 14,
  },
  waitingHint: {
    marginTop: 12,
    fontSize: 16,
    color: 'rgba(168,246,255,0.75)',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
  },
  finalContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: SCREEN_BACKGROUND,
  },
  finalContainerIce: {
    borderTopWidth: 4,
    borderTopColor: ICE_ACCENT,
  },
  finalContainerFire: {
    borderTopWidth: 4,
    borderTopColor: FIRE_ACCENT,
  },
  winnerShell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    overflow: 'hidden',
  },
  winnerBackground: {
    ...StyleSheet.absoluteFillObject,
  },
  winnerAmbientGlow: {
    position: 'absolute',
    width: 360,
    height: 360,
    borderRadius: 180,
    opacity: 0.55,
    transform: [{ scaleX: 1.35 }],
  },
  winnerAmbientGlowIce: {
    top: -80,
    backgroundColor: WINNER_ICE_SOFT,
    shadowColor: ICE_ACCENT,
    shadowOpacity: 0.9,
    shadowRadius: 44,
    shadowOffset: { width: 0, height: 0 },
  },
  winnerAmbientGlowFire: {
    bottom: -90,
    backgroundColor: WINNER_FIRE_SOFT,
    shadowColor: FIRE_ACCENT,
    shadowOpacity: 0.9,
    shadowRadius: 44,
    shadowOffset: { width: 0, height: 0 },
  },
  winnerEdgeGlow: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: 4,
    opacity: 0.55,
    shadowOpacity: 0.85,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 0 },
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
  sideRuleText: {
    fontSize: 13,
    fontFamily: 'FredokaOne_400Regular',
    letterSpacing: 2,
    textTransform: 'uppercase',
    marginBottom: 8,
    textAlign: 'center',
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
  winnerPanel: {
    width: '100%',
    maxWidth: 420,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: 20,
    borderRadius: 18,
    backgroundColor: 'rgba(10,10,10,0.58)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.24)',
    shadowOpacity: 0.42,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 12 },
    elevation: 18,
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
  waitingForTeamOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(10, 10, 10, 0.68)',
  },
  waitingForTeamText: {
    fontSize: 16,
    color: ICE_ACCENT,
    fontFamily: 'FredokaOne_400Regular',
    letterSpacing: 0.8,
    textAlign: 'center',
    paddingHorizontal: 24,
  },
  loadingOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(10, 10, 10, 0.55)',
  },
  movieCardSurface: {
    backgroundColor: PANEL_BASE,
    borderRadius: 20,
    overflow: 'hidden',
    marginHorizontal: 12,
    marginBottom: 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  movieTrailerContainer: {
    height: 220,
    backgroundColor: '#111111',
  },
  movieTrailerFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  movieTrailerFallbackText: {
    color: '#FFF',
    fontFamily: 'FredokaOne_400Regular',
  },
  movieTrailerWeb: {
    flex: 1,
  },
  movieTrailerVideo: {
    width: '100%',
    height: '100%',
  },
  moviePosterWrapper: {
    width: 120,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#111111',
  },
  moviePosterImage: {
    width: '100%',
    height: 180,
  },
  moviePosterFallback: {
    height: 180,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  moviePosterFallbackText: {
    color: '#FFF',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
  },
  movieInfoSection: {
    flexDirection: 'row',
    padding: 16,
  },
  movieInfoContent: {
    flex: 1,
    justifyContent: 'center',
  },
  movieInfoTitle: {
    fontSize: 20,
    color: '#FFF',
    fontFamily: 'FredokaOne_400Regular',
    marginBottom: 8,
  },
  movieDetailText: {
    fontSize: 14,
    color: '#EEE',
    fontFamily: 'FredokaOne_400Regular',
    marginTop: 6,
    textAlign: 'left',
  },
  movieTrailerHint: {
    marginTop: 10,
    fontSize: 14,
    color: '#FFF',
    fontFamily: 'FredokaOne_400Regular',
  },
  groupVotePanel: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 22,
    gap: 8,
  },
  groupVotePanelLabel: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 12,
    color: 'rgba(255,255,255,0.45)',
    letterSpacing: 2,
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  groupVoteEntry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '100%',
  },
  groupVoteRestName: {
    flex: 1,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 15,
  },
  groupVoteRestIce: {
    color: ICE_ACCENT,
    textShadowColor: 'rgba(168,246,255,0.35)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 6,
  },
  groupVoteRestFire: {
    color: FIRE_ACCENT,
    textShadowColor: 'rgba(239,85,68,0.35)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 6,
  },
  groupVoteRestDim: {
    opacity: 0.45,
  },
  groupVoteCount: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 30,
    minWidth: 36,
    textAlign: 'right',
  },
  groupVoteCountIce: {
    color: ICE_ACCENT,
  },
  groupVoteCountFire: {
    color: FIRE_ACCENT,
  },
  groupVoteDivider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.1)',
    width: '100%',
  },
  groupVoteHint: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 12,
    color: 'rgba(255,255,255,0.4)',
    marginTop: 4,
    letterSpacing: 0.5,
  },
});
