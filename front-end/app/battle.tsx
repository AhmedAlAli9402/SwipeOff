import { useLocalSearchParams, useRouter } from 'expo-router';
import { Image } from 'expo-image';
import { ResizeMode, Video } from 'expo-av';
import { LinearGradient } from 'expo-linear-gradient';
import {
  ActivityIndicator,
  Animated,
  Easing,
  LayoutChangeEvent,
  Linking,
  StyleSheet,
  Text,
  TouchableOpacity,
  Vibration,
  View,
  PanResponder,
  useWindowDimensions,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { WebView } from 'react-native-webview';
import type { WebView as WebViewType, WebViewMessageEvent } from 'react-native-webview';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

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
} from '@/lib/api';

const FALLBACK_TIMER = 10;
const MIN_TIMER = 3;
const MAX_TIMER = 60;
const DISH_CARD_WIDTH = 112;
const DISH_CARD_GAP = 12;
const PRIMARY_ACCENT = '#FF6B35';
const SECONDARY_ACCENT = '#D4FF00';
const SCREEN_BACKGROUND = '#0A0A0A';
const PANEL_BASE = '#1A1A1A';
const PANEL_ALT = '#121212';
const BORDER_COLOR = '#2A2A2A';
const SURFACE_GLOW = 'rgba(255, 107, 53, 0.6)';
const MOVIE_TRAILER_ASPECT = 16 / 9;
const CARD_DEFAULT_RATIO = 0.5;
const CARD_MIN_RATIO = 0;
const CARD_MAX_RATIO = 1 - CARD_MIN_RATIO;

const RESTAURANT_GALLERY_CACHE: Record<string, string[]> = {};

type BattleParams = {
  sessionId?: string | string[];
  domain?: string | string[];
  timer?: string | string[];
  initialBattle?: string | string[];
  questionCount?: string | string[];
  memberId?: string | string[];
  isGroup?: string | string[];
  isHost?: string | string[];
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

  const sessionId = toSingle(params.sessionId);
  const domainParam = toSingle(params.domain);
  const domain: Domain | undefined = domainParam === 'restaurants' || domainParam === 'movies' ? domainParam : undefined;
  const isMovieDomain = domain === 'movies';
  const maxTime = clampTimerValue(toSingle(params.timer));
  const initialQuestionTarget = clampQuestionValue(toSingle(params.questionCount));
  const initialBattleParam = toSingle(params.initialBattle);
  const memberId = toSingle(params.memberId);
  const isGroupParam = toSingle(params.isGroup);
  const isGroupMode = Boolean(memberId || (isGroupParam && isGroupParam !== 'false'));
  const isHostParam = toSingle(params.isHost);
  const isHostMember = isHostParam === 'true';

  const initialBattle = useMemo<BattleCandidates | null>(() => {
    if (!initialBattleParam) return null;
    try {
      return JSON.parse(initialBattleParam) as BattleCandidates;
    } catch (error) {
      console.warn('Unable to parse initial battle payload', error);
      return null;
    }
  }, [initialBattleParam]);

  const [currentBattle, setCurrentBattle] = useState<BattleCandidates | null>(initialBattle);
  const [finalChoice, setFinalChoice] = useState<ChoiceItem | null>(null);
  const [resolvedWinner, setResolvedWinner] = useState<ChoiceItem | null>(null);
  const [countdown, setCountdown] = useState(maxTime);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastWinnerId, setLastWinnerId] = useState<string | null>(null);
  const [questionLimit, setQuestionLimit] = useState<number | null>(initialQuestionTarget);
  const [battlesPlayed, setBattlesPlayed] = useState(0);
  const [, setMembers] = useState<SessionMember[]>([]);
  const [tally, setTally] = useState({ leftVotes: 0, rightVotes: 0, total: 0 });
  const [phase, setPhase] = useState('idle');
  const [hasVoted, setHasVoted] = useState(false);
  const [hasBattleBegun, setHasBattleBegun] = useState(Boolean(initialBattle));
  const [waitingForHost, setWaitingForHost] = useState(() => Boolean(!initialBattle && isGroupMode && memberId && !isHostMember));
  const [dismissedCard, setDismissedCard] = useState<'top' | 'bottom' | null>(null);
  const SWIPE_THRESHOLD = 80;

  const countdownAnim = useRef(new Animated.Value(1)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const roundStartRef = useRef(Date.now());
  const autoPickTriggeredRef = useRef(false);
  const autoPickTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const deadlineRef = useRef<number | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastWinnerIdRef = useRef<string | null>(lastWinnerId);
  const stickyWinnerRef = useRef<{ id: string; side: 'left' | 'right' } | null>(null);
  const currentBattleRef = useRef<BattleCandidates | null>(initialBattle);
  const lastBattleRef = useRef<BattleCandidates | null>(initialBattle);
  const choiceCacheRef = useRef<Record<string, ChoiceItem>>({});
  const waitingForHostRef = useRef(waitingForHost);
  const isHostMemberRef = useRef(isHostMember);
  const topCardTranslate = useRef(new Animated.Value(0)).current;
  const bottomCardTranslate = useRef(new Animated.Value(0)).current;
  const topCardRotate = useRef(new Animated.Value(0)).current;
  const bottomCardRotate = useRef(new Animated.Value(0)).current;
  const topCardHeight = useRef(new Animated.Value(0)).current;
  const bottomCardHeight = useRef(new Animated.Value(0)).current;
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

  useEffect(() => {
    if (!currentBattle) return;
    autoPickTriggeredRef.current = false;
    if (autoPickTimeoutRef.current) {
      clearTimeout(autoPickTimeoutRef.current);
      autoPickTimeoutRef.current = null;
    }
    setDismissedCard(null);
    topCardTranslate.setValue(0);
    bottomCardTranslate.setValue(0);
    topCardRotate.setValue(0);
    bottomCardRotate.setValue(0);
    setCardHeightsImmediate(CARD_DEFAULT_RATIO);
    setHasVoted(false);
    if (!isGroupMode) {
      setCountdown(maxTime);
      roundStartRef.current = Date.now();
    }
  }, [currentBattle, maxTime, isGroupMode, topCardTranslate, bottomCardTranslate, topCardRotate, bottomCardRotate, setCardHeightsImmediate]);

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

  const submitSelection = useCallback(async (winner: ChoiceItem, autoTimeout: boolean) => {
    if (!currentBattle || !sessionId || !domain) return;
    if (waitingForHost && !isHostMember) return;

    if (isGroupMode) {
      if (hasVoted) { return; }
      const ws = wsRef.current;
      if (!ws) { return; }
      const choice = winner.itemId === currentBattle.left.itemId ? 'left' : 'right';
      stickyWinnerRef.current = { id: winner.itemId, side: choice };
      try {
        ws.send(JSON.stringify({ type: 'vote.cast', data: { choice } }));
        setHasVoted(true);
        setLastWinnerId(winner.itemId);
        lastWinnerIdRef.current = winner.itemId;
        Vibration.vibrate(60);
      } catch (error) {
        console.warn('vote error', error);
        setError('Unable to send your vote.');
      }
      return;
    }

    Vibration.vibrate(80);
    setLastWinnerId(winner.itemId);
    lastWinnerIdRef.current = winner.itemId;
    setError(null);
    setIsLoading(true);
    stickyWinnerRef.current = {
      id: winner.itemId,
      side: winner.itemId === currentBattle.left.itemId ? 'left' : 'right',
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
        setCurrentBattle(null);
        setPhase('completed');
        stickyWinnerRef.current = null;
        updateCountdownFromDeadline(null);
        return;
      }

      if (response.done && response.winner) {
        setFinalChoice(mergeChoiceDetails(response.winner));
        setCurrentBattle(null);
      } else if (response.nextBattle) {
        const next = response.nextBattle;
        const incomingWinnerId = response.winner?.itemId ?? winner.itemId;
        const preserveWinnerOnRight = snapshot.right.itemId === incomingWinnerId;

        if (preserveWinnerOnRight) {
          setCurrentBattle({ left: next.right, right: next.left });
        } else {
          setCurrentBattle(next);
        }
      } else {
        setFinalChoice(mergeChoiceDetails(winner));
        setCurrentBattle(null);
      }
    } catch (error) {
      const message = error instanceof ApiError || error instanceof Error
        ? error.message
        : 'Failed to submit your choice.';
      setError(message);
    } finally {
      setIsLoading(false);
    }
  }, [currentBattle, sessionId, domain, pulseAnim, isGroupMode, hasVoted, questionLimit, updateCountdownFromDeadline, waitingForHost, isHostMember, battlesPlayed, mergeChoiceDetails]);

  const resetCardTransforms = useCallback((options?: { preserveHeights?: boolean }) => {
    const preserveHeights = options?.preserveHeights ?? false;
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

    if (!preserveHeights && splitHeight) {
      Animated.parallel([
        Animated.spring(topCardHeight, {
          toValue: splitHeight * CARD_DEFAULT_RATIO,
          useNativeDriver: false,
          tension: 140,
          friction: 18,
        }),
        Animated.spring(bottomCardHeight, {
          toValue: splitHeight * CARD_DEFAULT_RATIO,
          useNativeDriver: false,
          tension: 140,
          friction: 18,
        }),
      ]).start();
    }
  }, [topCardTranslate, bottomCardTranslate, topCardRotate, bottomCardRotate, splitHeight, topCardHeight, bottomCardHeight]);

  const removeCardAndSubmit = useCallback((removed: 'top' | 'bottom', autoTimeout: boolean) => {
    if (autoPickTriggeredRef.current) return;
    const snapshot = currentBattleRef.current;
    if (!snapshot) return;
    const winner = removed === 'top' ? snapshot.right : snapshot.left;
    const fallbackWinner = winner ?? (removed === 'top' ? snapshot.left : snapshot.right);
    if (!fallbackWinner) {
      resetCardTransforms();
      return;
    }
    autoPickTriggeredRef.current = true;
    setDismissedCard(removed);
    const translate = removed === 'top' ? topCardTranslate : bottomCardTranslate;
    const rotate = removed === 'top' ? topCardRotate : bottomCardRotate;
    const minimizedHeight = removed === 'top' ? topCardHeight : bottomCardHeight;
    const expandedHeight = removed === 'top' ? bottomCardHeight : topCardHeight;
    const minimizedTarget = splitHeight ? splitHeight * CARD_MIN_RATIO : null;
    const expandedTarget = splitHeight ? splitHeight * CARD_MAX_RATIO : null;

    let completed = 0;
    const expected = minimizedTarget !== null && expandedTarget !== null ? 2 : 1;
    const handleDone = () => {
      completed += 1;
      if (completed >= expected) {
        void submitSelection(fallbackWinner, autoTimeout);
        resetCardTransforms({ preserveHeights: true });
      }
    };

    Animated.parallel([
      Animated.timing(translate, {
        toValue: removed === 'top' ? -320 : 320,
        duration: 220,
        useNativeDriver: true,
      }),
      Animated.timing(rotate, {
        toValue: removed === 'top' ? -0.4 : 0.4,
        duration: 220,
        useNativeDriver: true,
      }),
    ]).start(handleDone);

    if (minimizedTarget !== null && expandedTarget !== null) {
      Animated.parallel([
        Animated.timing(minimizedHeight, {
          toValue: minimizedTarget,
          duration: 260,
          easing: Easing.out(Easing.quad),
          useNativeDriver: false,
        }),
        Animated.timing(expandedHeight, {
          toValue: expandedTarget,
          duration: 260,
          easing: Easing.out(Easing.quad),
          useNativeDriver: false,
        }),
      ]).start(handleDone);
    }
  }, [resetCardTransforms, submitSelection, topCardTranslate, bottomCardTranslate, topCardRotate, bottomCardRotate, topCardHeight, bottomCardHeight, splitHeight]);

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
        const upwardProgress = clamped < 0 ? Math.min(1, Math.abs(clamped) / 160) : 0;
        const downwardProgress = clamped > 0 ? Math.min(1, Math.abs(clamped) / 160) : 0;
        if (!splitHeight) {
          return;
        }
        if (upwardProgress > 0) {
          const topRatio = CARD_DEFAULT_RATIO - (CARD_DEFAULT_RATIO - CARD_MIN_RATIO) * upwardProgress;
          const bottomRatio = 1 - topRatio;
          topCardHeight.setValue(splitHeight * topRatio);
          bottomCardHeight.setValue(splitHeight * bottomRatio);
        } else if (downwardProgress > 0) {
          const bottomRatio = CARD_DEFAULT_RATIO - (CARD_DEFAULT_RATIO - CARD_MIN_RATIO) * downwardProgress;
          const topRatio = 1 - bottomRatio;
          topCardHeight.setValue(splitHeight * topRatio);
          bottomCardHeight.setValue(splitHeight * bottomRatio);
        } else {
          topCardHeight.setValue(splitHeight * CARD_DEFAULT_RATIO);
          bottomCardHeight.setValue(splitHeight * CARD_DEFAULT_RATIO);
        }
      },
      onPanResponderTerminate: () => {
        autoPickTriggeredRef.current = false;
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
  }, [currentBattle, isLoading, isGroupMode, hasVoted, removeCardAndSubmit, resetCardTransforms, topCardTranslate, bottomCardTranslate, topCardRotate, bottomCardRotate, topCardHeight, bottomCardHeight, splitHeight]);

  const panHandlers = panResponder ? panResponder.panHandlers : undefined;

  const renderGroupScoreboard = useCallback(() => {
    if (!isGroupMode || tally.total === 0) {
      return null;
    }
    return (
      <View style={styles.tallyRow}>
        <Text style={styles.tallyText}>Left votes: {tally.leftVotes}</Text>
        <Text style={styles.tallyText}>Right votes: {tally.rightVotes}</Text>
        <Text style={styles.tallyText}>Total: {tally.total}</Text>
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

  const evaluateWaiting = useCallback((list: SessionMember[]): boolean => {
    if (!isGroupMode || !memberId || isHostMember || hasBattleBegun) {
      setWaitingForHost(false);
      return false;
    }
    const shouldWait = !list.some((m) => m.id !== memberId);
    setWaitingForHost(shouldWait);
    return shouldWait;
  }, [isGroupMode, memberId, isHostMember, hasBattleBegun]);

  const phaseLabel = useMemo(() => {
    switch (phase) {
      case 'voting':
        return 'Voting in progress';
      case 'completed':
        return 'Session completed';
      case 'resolving':
        return 'Resolving…';
      case 'transition':
        return 'Next battle loading';
      default:
        return 'Waiting to start';
    }
  }, [phase]);

  useEffect(() => {
    if (!isGroupMode || !sessionId || !memberId) {
      return undefined;
    }
    const wsUrl = buildWsUrl(`/ws?sessionId=${sessionId}&memberId=${memberId}`);
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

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
              setCurrentBattle(null);
            } else if (incomingPhase === 'voting' && payload.left && payload.right) {
              const baseBattle = {
                left: payload.left as ChoiceItem,
                right: payload.right as ChoiceItem,
              };
              setCurrentBattle(orientBattleWithSticky(baseBattle, stickyWinnerRef.current));
            } else if (incomingPhase && incomingPhase !== 'voting') {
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
                  setCurrentBattle(null);
                }
                return updated;
              });
            }
            break;
          }
          case 'battle.started': {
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
                  const normalizedSide = payload.previousWinnerSide === 'right' ? 'right' : 'left';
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
                setCurrentBattle(null);
              } else {
                const oriented = orientBattleWithSticky(baseBattle, stickyWinnerRef.current);
                setCurrentBattle(oriented);
              }
            } else {
              setCurrentBattle(null);
            }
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
            let winnerSide: 'left' | 'right' | null = payload.winnerChoice === 'right'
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

            if (result?.winner && winnerSide) {
              stickyWinnerRef.current = { id: result.winner.itemId, side: winnerSide };
            } else if (winnerSide && stickyWinnerRef.current) {
              stickyWinnerRef.current = { id: stickyWinnerRef.current.id, side: winnerSide };
            }

            const winnerItem = mergeChoiceDetails(
              result?.winner
                ?? (snapshot
                  ? winnerSide === 'right'
                    ? snapshot.right
                    : winnerSide === 'left'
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

    ws.onclose = () => {
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
    };

    return () => {
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
      ws.close();
    };
  }, [isGroupMode, sessionId, memberId, updateCountdownFromDeadline, evaluateWaiting, applyIncomingLimit, mergeChoiceDetails]);

  useEffect(() => {
    if (!currentBattle || isLoading) return;
    if (isGroupMode) {
      return;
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

    autoPickTriggeredRef.current = false;
    if (autoPickTimeoutRef.current) {
      clearTimeout(autoPickTimeoutRef.current);
      autoPickTimeoutRef.current = null;
    }
    countdownAnim.setValue(1.25);
    Animated.spring(countdownAnim, {
      toValue: 1,
      friction: 6,
      useNativeDriver: true,
    }).start();

    const timeout = setTimeout(() => {
      setCountdown((prev) => Math.max(prev - 1, 0));
    }, 1000);

    return () => clearTimeout(timeout);
  }, [countdown, countdownAnim, currentBattle, isLoading, isGroupMode, isMovieDomain, removeCardAndSubmit]);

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

  if (finalChoice) {
    return (
      <View style={styles.finalContainer}>
        <Text style={styles.finalTitle}>We have a winner!</Text>
        <ChoiceCard
          key={finalChoice.itemId}
          choice={finalChoice}
          domain={domain}
          highlight
          layout="result"
        />
        {renderGroupScoreboard()}
        {battlesPlayed > 0 ? (
          <Text style={styles.progressSummary}>
            {questionLimit
              ? `Battles played: ${Math.min(battlesPlayed, questionLimit)} / ${questionLimit}`
              : `Battles played: ${battlesPlayed}`}
          </Text>
        ) : null}
        <TouchableOpacity style={styles.backButton} onPress={() => router.replace('/') }>
          <Text style={styles.backButtonText}>Start a new battle</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (!currentBattle && resolvedWinner) {
    return (
      <View style={styles.centeredContainer}>
        <Text style={styles.transitionTitle}>Winner selected</Text>
        <ChoiceCard
          key={resolvedWinner.itemId}
          choice={resolvedWinner}
          domain={domain}
          highlight
          layout="result"
        />
        {renderGroupScoreboard()}
        <Text style={styles.waitingHint}>
          {phase === 'completed' ? 'Session wrapping up…' : 'Loading the next matchup…'}
        </Text>
        <ActivityIndicator size="large" color="#8B0000" style={{ marginTop: 24 }} />
      </View>
    );
  }

  if (waitingForHost && !currentBattle) {
    return (
      <View style={styles.centeredContainer}>
        <Text style={styles.fallbackTitle}>Waiting for the host…</Text>
        <Text style={styles.waitingHint}>Hang tight! The battle will begin once the creator starts the first matchup.</Text>
        <ActivityIndicator size="large" color="#8B0000" style={{ marginTop: 24 }} />
        <TouchableOpacity style={[styles.backButton, { marginTop: 28 }]} onPress={() => router.replace('/') }>
          <Text style={styles.backButtonText}>Leave session</Text>
        </TouchableOpacity>
        {error && <Text style={[styles.fallbackText, { marginTop: 18 }]}>{error}</Text>}
      </View>
    );
  }

  if (!currentBattle) {
    if (isGroupMode && memberId) {
      return (
        <View style={styles.centeredContainer}>
          <Text style={styles.fallbackTitle}>Waiting for the host…</Text>
          <Text style={styles.waitingHint}>Hang tight! The battle will begin once the creator starts the first matchup.</Text>
          <Text style={[styles.waitingHint, { marginTop: 8 }]}>Status: {phaseLabel}</Text>
          <ActivityIndicator size="large" color="#8B0000" style={{ marginTop: 24 }} />
          <TouchableOpacity style={[styles.backButton, { marginTop: 28 }]} onPress={() => router.replace('/') }>
            <Text style={styles.backButtonText}>Leave session</Text>
          </TouchableOpacity>
          {error && <Text style={[styles.fallbackText, { marginTop: 18 }]}>{error}</Text>}
        </View>
      );
    }

    return (
      <View style={styles.centeredContainer}>
        <Text style={styles.fallbackText}>Waiting for the next battle to load…</Text>
        <ActivityIndicator size="large" color="#8B0000" style={{ marginTop: 18 }} />
        {error && <Text style={[styles.fallbackText, { marginTop: 24 }]}>{error}</Text>}
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <Animated.View
        pointerEvents="none"
        style={[
          styles.countdownBadge,
          { transform: [{ scale: countdownAnim }] },
        ]}
      >
        <Text style={styles.countdownText}>{Math.max(countdown, 0)}</Text>
      </Animated.View>
      <View style={styles.progressRow}>
        <Text style={styles.progressText}>
          {questionLimit
            ? `${Math.min(battlesPlayed + 1, questionLimit)} / ${questionLimit}`
            : `Battle ${battlesPlayed + 1}`}
        </Text>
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
            dismissedCard === 'top' ? styles.choiceDismissed : null,
            splitHeight > 0 ? { height: topCardHeight } : styles.choiceWrapperHalf,
          ]}
        >
          <Animated.View
            style={[
              styles.choiceContent,
              {
                transform: [
                  { translateY: topCardTranslate },
                  {
                    rotate: topCardRotate.interpolate({
                      inputRange: [-1, 1],
                      outputRange: ['-8deg', '8deg'],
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
        </Animated.View>

        <Animated.View
          pointerEvents={dismissedCard === 'bottom' ? 'none' : 'auto'}
          style={[
            styles.choiceWrapper,
            styles.choiceWrapperVertical,
            styles.bottomChoice,
            dismissedCard === 'bottom' ? styles.choiceDismissed : null,
            splitHeight > 0 ? { height: bottomCardHeight } : styles.choiceWrapperHalf,
          ]}
        >
          <Animated.View
            style={[
              styles.choiceContent,
              {
                transform: [
                  { translateY: bottomCardTranslate },
                  {
                    rotate: bottomCardRotate.interpolate({
                      inputRange: [-1, 1],
                      outputRange: ['-8deg', '8deg'],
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
        </Animated.View>
      </View>

      {isGroupMode && hasVoted ? (
        <View style={styles.waitingForTeamOverlay} pointerEvents="none">
          <Text style={styles.waitingForTeamText}>Choice locked in. Waiting for teammates…</Text>
        </View>
      ) : null}

      {error && <Text style={styles.errorText}>{error}</Text>}

      {isLoading && (
        <View style={styles.loadingOverlay} pointerEvents="none">
          <ActivityIndicator size="large" color="#FFF" />
        </View>
      )}
    </View>
  );
}

type ChoiceCardLayout = 'battleTop' | 'battleBottom' | 'result';

type ChoiceCardProps = {
  choice: ChoiceItem;
  domain?: Domain;
  highlight?: boolean;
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
  price?: string;
  image?: string | null;
};

type TrailerSource =
  | { type: 'web'; uri: string; provider?: 'youtube' | 'generic'; videoId?: string }
  | { type: 'video'; uri: string };

function ChoiceCard({ choice, domain, highlight, layout = 'result' }: ChoiceCardProps) {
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
    <View style={[styles.cardContainer, highlight && styles.cardHighlight]}>
      <RestaurantCardContent
        choice={choice}
        details={details}
      />
    </View>
  );
}


function RestaurantBattleCard({ choice, details, layout }: BattleCardProps) {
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
  const ratingColor = isTop ? SECONDARY_ACCENT : PRIMARY_ACCENT;
  const cuisineDisplay = cuisines.length > 0
    ? cuisines.join(' · ')
    : 'Chef\'s choice'; // TODO replace fallback cuisine label with API data
  const displayRating = ratingAttr ? ratingAttr.toFixed(1) : '4.8'; // TODO replace fallback rating once API exposes it
  const displayPrice = price ?? '$$';
  const heroImage = useMemo(() => resolveMediaUrl(choice.mediaPrimary), [choice.mediaPrimary]);
  const [galleryUris, setGalleryUris] = useState<string[]>([]);

  useEffect(() => {
    if (!choice.itemId) {
      setGalleryUris([]);
      return;
    }
    const cached = RESTAURANT_GALLERY_CACHE[choice.itemId];
    if (cached) {
      setGalleryUris(cached);
      return;
    }
    let active = true;
    getRestaurantImages(choice.itemId)
      .then((images) => {
        const uris = images
          .map((image) => resolveMediaUrl(image.url))
          .filter((uri): uri is string => Boolean(uri));
        RESTAURANT_GALLERY_CACHE[choice.itemId] = uris;
        if (active) {
          setGalleryUris(uris);
        }
      })
      .catch(() => {
        RESTAURANT_GALLERY_CACHE[choice.itemId] = [];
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
            price: price ?? undefined,
            image: resolveMediaUrl(choice.mediaPrimary),
          };
        }
        if (entry && typeof entry === 'object') {
          const maybeRecord = entry as Record<string, unknown>;
          const name = typeof maybeRecord['name'] === 'string' ? maybeRecord['name'] : null;
          if (!name) return null;
          const dishPrice = typeof maybeRecord['price'] === 'string' ? maybeRecord['price'] : price;
          const image = typeof maybeRecord['image'] === 'string'
            ? resolveMediaUrl(maybeRecord['image'])
            : resolveMediaUrl(choice.mediaPrimary);
          return {
            name,
            price: dishPrice ?? undefined,
            image,
          };
        }
        return null;
      })
      .filter((item): item is DishPreview => Boolean(item && item.name));
  }, [attrs, choice.mediaPrimary, price]);

  const fallbackDishes = useMemo<DishPreview[]>(() => {
    const primaryImage = resolveMediaUrl(choice.mediaPrimary);
    return [
      { name: `${choice.title} Special`, price: price ?? '$$', image: primaryImage },
      { name: 'Chef Tasting Menu', price: price ?? '$$', image: primaryImage },
      { name: 'Seasonal Favorite', price: price ?? '$$', image: primaryImage },
    ];
  }, [choice.mediaPrimary, choice.title, price]);

  const galleryPreviews = useMemo<DishPreview[]>(() => (
    galleryUris.map((uri) => {
      const url = new URL(uri, 'https://example.com');
      const filename = url.pathname.split('/').pop() ?? 'Image';
      const baseName = filename.replace(/\.[^.]+$/, '');
      const prettyName = baseName.replace(/--/g, ' ');
      return {
        name: prettyName,
        price: price ?? undefined,
        image: uri,
      };
    })
  ), [galleryUris, price]);

  const dishes = galleryPreviews.length > 0
    ? galleryPreviews
    : extractedDishes.length > 0
      ? extractedDishes
      : fallbackDishes; // TODO replace fallback dishes with real menu items from API

  return (
    <View style={[styles.optionSurface, isTop ? styles.optionSurfaceTop : styles.optionSurfaceBottom]}>
      {heroImage ? (
        <Image
          source={{ uri: heroImage }}
          style={styles.restaurantBattleBackground}
          contentFit="cover"
          blurRadius={isTop ? 12 : 10}
        />
      ) : null}
      <LinearGradient
        colors={isTop
          ? ['rgba(10, 10, 10, 0.25)', SCREEN_BACKGROUND]
          : [SCREEN_BACKGROUND, 'rgba(10, 10, 10, 0.25)']}
        start={{ x: 0.5, y: isTop ? 0 : 1 }}
        end={{ x: 0.5, y: isTop ? 1 : 0 }}
        style={styles.restaurantBattleOverlay}
      />
      <View style={[
        styles.optionContent,
        isTop ? styles.optionContentTop : styles.optionContentBottom,
      ]}
      >
        {isTop ? (
          <>
            <View style={styles.optionHeaderRow}>
              <View style={[styles.optionBadge, styles.optionBadgePrimary]}>
                <Text style={styles.optionBadgeText}>OPTION 1</Text>
              </View>
              <View style={styles.ratingChip}>
                <MaterialCommunityIcons name="star" size={16} color={ratingColor} style={styles.ratingIcon} />
                <Text style={[styles.ratingChipText, { color: ratingColor }]}>{displayRating}</Text>
              </View>
            </View>
            <Text style={styles.optionTitle} numberOfLines={2}>{choice.title}</Text>
            <View style={styles.optionMetaRow}>
              <View style={styles.optionMetaItem}>
                <MaterialCommunityIcons name="chef-hat" size={16} color="#FFFFFF" style={styles.ratingIcon} />
                <Text style={styles.optionMetaText} numberOfLines={1}>{cuisineDisplay}</Text>
              </View>
              <View style={styles.optionMetaItem}>
                <MaterialCommunityIcons name="cash-multiple" size={16} color="#FFFFFF" style={styles.ratingIcon} />
                <Text style={styles.optionMetaText}>{displayPrice}</Text>
              </View>
            </View>
            <View style={styles.tickerSection}>
              <Text style={styles.tickerLabel}>Popular Dishes</Text>
              <RestaurantDishesTicker dishes={dishes} />
            </View>
          </>
        ) : (
          <>
            <View style={[styles.tickerSection, styles.tickerSectionReverse]}>
              <Text style={styles.tickerLabel}>Popular Dishes</Text>
              <RestaurantDishesTicker dishes={dishes} reverse />
            </View>
            <View style={styles.optionHeaderRow}>
              <View style={[styles.optionBadge, styles.optionBadgeSecondary]}>
                <Text style={styles.optionBadgeText}>OPTION 2</Text>
              </View>
              <View style={styles.ratingChip}>
                <MaterialCommunityIcons name="star" size={16} color={ratingColor} style={styles.ratingIcon} />
                <Text style={[styles.ratingChipText, { color: ratingColor }]}>{displayRating}</Text>
              </View>
            </View>
            <Text style={styles.optionTitle} numberOfLines={2}>{choice.title}</Text>
            <View style={styles.optionMetaRow}>
              <View style={styles.optionMetaItem}>
                <MaterialCommunityIcons name="chef-hat" size={16} color="#FFFFFF" style={styles.ratingIcon} />
                <Text style={styles.optionMetaText} numberOfLines={1}>{cuisineDisplay}</Text>
              </View>
              <View style={styles.optionMetaItem}>
                <MaterialCommunityIcons name="cash-multiple" size={16} color="#FFFFFF" style={styles.ratingIcon} />
                <Text style={styles.optionMetaText}>{displayPrice}</Text>
              </View>
            </View>
          </>
        )}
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

type DishesTickerProps = {
  dishes: DishPreview[];
  reverse?: boolean;
};

function RestaurantDishesTicker({ dishes, reverse = false }: DishesTickerProps) {
  const animation = useRef(new Animated.Value(0)).current;
  const itemCount = dishes.length;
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
        duration: Math.max(8000, itemCount * 2600),
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loopAnimation.start();
    return () => {
      loopAnimation.stop();
    };
  }, [animation, itemCount, reverse, travelDistance]);

  const duplicated = itemCount > 0 ? [...dishes, ...dishes] : [];

  const animatedStyle = itemCount > 0
    ? {
      transform: [
        {
          translateX: animation.interpolate({
            inputRange: [0, 1],
            outputRange: reverse ? [-travelDistance, 0] : [0, -travelDistance],
          }),
        },
      ],
    }
    : undefined;

  if (itemCount === 0) {
    return null;
  }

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
              <View style={styles.tickerCardImageWrapper}>
                {imageUri ? (
                  <Image
                    source={{ uri: imageUri }}
                    style={styles.tickerCardImage}
                    contentFit="cover"
                  />
                ) : (
                  <View style={styles.tickerCardFallback}>
                    <Text style={styles.tickerCardFallbackText} numberOfLines={2}>{dish.name}</Text>
                  </View>
                )}
              </View>
              <View style={styles.tickerCardMeta}>
                <Text style={styles.tickerCardName} numberOfLines={1}>{dish.name}</Text>
                {dish.price ? (
                  <Text style={styles.tickerCardPrice}>{dish.price}</Text>
                ) : null}
              </View>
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
  const ratingColor = isTop ? PRIMARY_ACCENT : SECONDARY_ACCENT;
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
  const inlineTrailerRef = useRef<Video | null>(null);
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
      inlineTrailerRef.current.stopAsync().catch(() => undefined);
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
      } else if (payload.type === 'error') {
        const code = typeof payload.code === 'number' ? payload.code : Number(payload.code);
        let message = 'Trailer is unavailable right now.';
        if (code === 101 || code === 150) {
          message = 'Trailer playback is blocked by the publisher.';
        } else if (code === 5) {
          message = 'Trailer cannot play in this format.';
        }
        stopTrailer();
        setTrailerLoading(false);
        setTrailerPaused(false);
        setTrailerError(message);
      }
    } catch {
      if (data === 'ready') {
        setTrailerLoading(false);
        setTrailerPaused(false);
      }
    }
  }, [stopTrailer]);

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
      inlineTrailerRef.current.pauseAsync().catch(() => undefined);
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
      inlineTrailerRef.current.playAsync().catch(() => undefined);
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
            <Video
              ref={inlineTrailerRef}
              style={styles.movieBattleVideo}
              source={{ uri: trailerSource.uri }}
              resizeMode={ResizeMode.CONTAIN}
              shouldPlay={!trailerPaused}
              onLoad={() => {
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
            ? ['rgba(10, 10, 10, 0.1)', 'rgba(10, 10, 10, 0.4)']
            : ['rgba(10, 10, 10, 0.4)', 'rgba(10, 10, 10, 0.1)'])
          : (isTop
            ? ['rgba(10, 10, 10, 0.15)', SCREEN_BACKGROUND]
            : [SCREEN_BACKGROUND, 'rgba(10, 10, 10, 0.15)'])}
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

    if (!videoId) {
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
          videoId: '${videoId}',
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
            },
            onError: function(event) {
              window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'error', code: event.data }));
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
  const inlineTrailerRef = useRef<Video | null>(null);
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
      inlineTrailerRef.current.stopAsync().catch(() => undefined);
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
      } else if (payload.type === 'error') {
        const code = typeof payload.code === 'number' ? payload.code : Number(payload.code);
        let message = 'Trailer is unavailable right now.';
        if (code === 101 || code === 150) {
          message = 'Trailer playback is blocked by the publisher.';
        } else if (code === 5) {
          message = 'Trailer cannot play in this format.';
        }
        stopTrailer();
        setTrailerLoading(false);
        setTrailerPaused(false);
        setTrailerError(message);
      }
    } catch {
      if (data === 'ready') {
        setTrailerLoading(false);
        setTrailerPaused(false);
      }
    }
  }, [stopTrailer]);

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
      inlineTrailerRef.current.pauseAsync().catch(() => undefined);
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
      inlineTrailerRef.current.playAsync().catch(() => undefined);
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
          <Video
            ref={inlineTrailerRef}
            style={styles.cardVideo}
            source={{ uri: trailerSource.uri }}
            resizeMode={ResizeMode.CONTAIN}
            shouldPlay={!trailerPaused}
            onLoad={() => {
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
        cachePolicy="none"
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
          cachePolicy="none"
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
    backgroundColor: SCREEN_BACKGROUND,
  },
  splitContainer: {
    flex: 1,
    flexDirection: 'column',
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
  topChoice: {
    backgroundColor: PANEL_BASE,
  },
  bottomChoice: {
    backgroundColor: PANEL_BASE,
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
  errorText: {
    textAlign: 'center',
    color: '#FF7A7A',
    fontSize: 14,
    fontFamily: 'FredokaOne_400Regular',
    paddingBottom: 12,
  },
  countdownBadge: {
    position: 'absolute',
    top: 48,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 10,
  },
  countdownText: {
    backgroundColor: 'rgba(10, 10, 10, 0.85)',
    color: '#FFFFFF',
    fontSize: 34,
    fontFamily: 'FredokaOne_400Regular',
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 28,
    letterSpacing: 1,
  },
  progressRow: {
    marginTop: 14,
    alignItems: 'center',
  },
  progressText: {
    fontSize: 16,
    color: 'rgba(255, 255, 255, 0.9)',
    fontFamily: 'FredokaOne_400Regular',
  },
  progressSummary: {
    fontSize: 16,
    color: '#FFFFFF',
    fontFamily: 'FredokaOne_400Regular',
    marginTop: 16,
    textAlign: 'center',
  },
  optionSurface: {
    flex: 1,
    position: 'relative',
    overflow: 'hidden',
  },
  optionSurfaceTop: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
  },
  optionSurfaceBottom: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255, 255, 255, 0.08)',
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
    justifyContent: 'space-between',
  },
  optionContentBottom: {
    paddingTop: 28,
    paddingBottom: 32,
    justifyContent: 'space-between',
  },
  optionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  optionBadge: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  optionBadgePrimary: {
    backgroundColor: PRIMARY_ACCENT,
  },
  optionBadgeSecondary: {
    backgroundColor: SECONDARY_ACCENT,
  },
  optionBadgeText: {
    fontSize: 12,
    fontFamily: 'FredokaOne_400Regular',
    color: SCREEN_BACKGROUND,
    letterSpacing: 1,
  },
  ratingChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  ratingIcon: {
    marginRight: 4,
  },
  ratingChipText: {
    fontSize: 14,
    color: '#FFFFFF',
    fontFamily: 'FredokaOne_400Regular',
  },
  optionTitle: {
    fontSize: 32,
    color: '#FFFFFF',
    fontFamily: 'FredokaOne_400Regular',
    marginTop: 16,
    marginBottom: 10,
  },
  optionMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
  },
  optionMetaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 18,
  },
  optionMetaText: {
    fontSize: 14,
    color: 'rgba(255, 255, 255, 0.72)',
    fontFamily: 'FredokaOne_400Regular',
    marginLeft: 6,
  },
  tickerSection: {
    marginTop: 24,
  },
  tickerSectionReverse: {
    marginTop: 0,
    marginBottom: 24,
  },
  tickerLabel: {
    fontSize: 12,
    color: 'rgba(255, 255, 255, 0.6)',
    fontFamily: 'FredokaOne_400Regular',
    letterSpacing: 2,
    marginBottom: 10,
    textTransform: 'uppercase',
  },
  tickerContainer: {
    height: 132,
    overflow: 'hidden',
    marginHorizontal: -24,
  },
  tickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tickerCard: {
    width: DISH_CARD_WIDTH,
    backgroundColor: '#1F1F1F',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: BORDER_COLOR,
    overflow: 'hidden',
  },
  tickerCardImageWrapper: {
    width: '100%',
    aspectRatio: 1,
    backgroundColor: '#111111',
  },
  tickerCardImage: {
    width: '100%',
    height: '100%',
  },
  tickerCardFallback: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 6,
  },
  tickerCardFallbackText: {
    fontSize: 10,
    color: 'rgba(255, 255, 255, 0.7)',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
  },
  tickerCardMeta: {
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  tickerCardName: {
    fontSize: 12,
    color: '#FFFFFF',
    fontFamily: 'FredokaOne_400Regular',
  },
  tickerCardPrice: {
    fontSize: 11,
    color: SECONDARY_ACCENT,
    fontFamily: 'FredokaOne_400Regular',
    marginTop: 2,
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
    backgroundColor: PRIMARY_ACCENT,
    shadowColor: PRIMARY_ACCENT,
  },
  optionDividerAccent: {
    backgroundColor: SECONDARY_ACCENT,
    shadowColor: SECONDARY_ACCENT,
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
    backgroundColor: 'rgba(30, 30, 30, 0.92)',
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
    borderColor: SECONDARY_ACCENT,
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
    fontSize: 24,
    color: '#FFF',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginBottom: 10,
  },
  fallbackText: {
    fontSize: 18,
    color: 'rgba(255,255,255,0.8)',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
  },
  transitionTitle: {
    fontSize: 24,
    color: '#FFF',
    fontFamily: 'FredokaOne_400Regular',
    marginBottom: 20,
  },
  waitingHint: {
    marginTop: 12,
    fontSize: 16,
    color: 'rgba(255,255,255,0.7)',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
  },
  finalContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    backgroundColor: SCREEN_BACKGROUND,
  },
  finalTitle: {
    fontSize: 28,
    color: '#FFFFFF',
    fontFamily: 'FredokaOne_400Regular',
    marginBottom: 24,
  },
  backButton: {
    marginTop: 28,
    paddingVertical: 12,
    paddingHorizontal: 28,
    borderRadius: 18,
    backgroundColor: PRIMARY_ACCENT,
  },
  backButtonText: {
    fontSize: 16,
    color: SCREEN_BACKGROUND,
    fontFamily: 'FredokaOne_400Regular',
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
  waitingForTeamOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(10, 10, 10, 0.55)',
  },
  waitingForTeamText: {
    fontSize: 16,
    color: '#FFFFFF',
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
});
