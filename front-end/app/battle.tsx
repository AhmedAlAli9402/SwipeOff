import { useLocalSearchParams, useRouter } from 'expo-router';
import { Image } from 'expo-image';
import { ResizeMode, Video } from 'expo-av';
import {
  ActivityIndicator,
  Animated,
  Easing,
  FlatList,
  Share,
  StyleSheet,
  Linking,
  Text,
  TouchableOpacity,
  Vibration,
  View,
  PanResponder,
} from 'react-native';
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
} from '@/lib/api';

const FALLBACK_TIMER = 10;
const MIN_TIMER = 3;
const MAX_TIMER = 60;

type BattleParams = {
  sessionId?: string | string[];
  domain?: string | string[];
  timer?: string | string[];
  initialBattle?: string | string[];
  questionCount?: string | string[];
  memberId?: string | string[];
  inviteUrl?: string | string[];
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
  const inviteUrl = toSingle(params.inviteUrl);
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
  const [members, setMembers] = useState<SessionMember[]>([]);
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
    setHasVoted(false);
    if (!isGroupMode) {
      setCountdown(maxTime);
      roundStartRef.current = Date.now();
    }
  }, [currentBattle, maxTime, isGroupMode, topCardTranslate, bottomCardTranslate, topCardRotate, bottomCardRotate]);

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
    ]).start(() => {
      void submitSelection(fallbackWinner, autoTimeout);
      resetCardTransforms();
    });
  }, [resetCardTransforms, submitSelection, topCardTranslate, bottomCardTranslate, topCardRotate, bottomCardRotate]);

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
  }, [currentBattle, isLoading, isGroupMode, hasVoted, removeCardAndSubmit, resetCardTransforms, topCardTranslate, bottomCardTranslate, topCardRotate, bottomCardRotate]);

  const panHandlers = panResponder ? panResponder.panHandlers : undefined;

  const handleOpenInvite = useCallback(() => {
    if (!inviteUrl) return;
    Linking.openURL(inviteUrl).catch(() => {
      setError('Unable to open invite link.');
    });
  }, [inviteUrl]);

  const handleShareInvite = useCallback(async () => {
    if (!inviteUrl) return;
    try {
      await Share.share({ message: inviteUrl });
    } catch (error) {
      console.warn('share invite error', error);
      setError('Sharing failed.');
    }
  }, [inviteUrl]);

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

  const renderMember = useCallback(({ item }: { item: SessionMember }) => (
    <View key={item.id} style={styles.memberChip}>
      <Text style={styles.memberChipText}>{item.displayName}</Text>
    </View>
  ), []);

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
        />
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
        />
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
      {isGroupMode ? (
        <View style={styles.groupActions}>
          <View style={styles.groupInviteRow}>
            <TouchableOpacity
              style={[styles.inviteControl, styles.inviteControlSecondary]}
              onPress={handleOpenInvite}
              disabled={!inviteUrl}
            >
              <Text style={styles.inviteControlTextSecondary}>Open link</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.inviteControl, styles.inviteControlPrimary]}
              onPress={handleShareInvite}
              disabled={!inviteUrl}
            >
              <Text style={styles.inviteControlText}>Share</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.membersSection}>
            <Text style={styles.membersTitle}>Players</Text>
            <FlatList
              horizontal
              data={members}
              keyExtractor={(item, index) => item.id ?? `${item.displayName}-${index}`}
              renderItem={renderMember}
              contentContainerStyle={styles.memberList}
              showsHorizontalScrollIndicator={false}
              ListEmptyComponent={<Text style={styles.memberEmpty}>Waiting for friends…</Text>}
            />
          </View>
        </View>
      ) : null}
      <View style={styles.progressRow}>
        <Text style={styles.progressText}>
          {questionLimit
            ? `${Math.min(battlesPlayed + 1, questionLimit)} / ${questionLimit}`
            : `Battle ${battlesPlayed + 1}`}
        </Text>
        {isGroupMode ? <Text style={styles.phaseText}>{phaseLabel}</Text> : null}
      </View>

      <View
        style={styles.splitContainer}
        {...(panHandlers ?? {})}
      >
        <Animated.View
          pointerEvents={dismissedCard === 'top' ? 'none' : 'auto'}
          style={[
            styles.choiceWrapper,
            styles.choiceWrapperVertical,
            styles.topChoice,
            dismissedCard === 'top' ? styles.choiceDismissed : null,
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
          />
        </Animated.View>

        <Animated.View
          pointerEvents={dismissedCard === 'bottom' ? 'none' : 'auto'}
          style={[
            styles.choiceWrapper,
            styles.choiceWrapperVertical,
            styles.bottomChoice,
            dismissedCard === 'bottom' ? styles.choiceDismissed : null,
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
          />
        </Animated.View>
      </View>

      {isGroupMode ? (
        <View style={styles.tallyRow}>
          <Text style={styles.tallyText}>Left votes: {tally.leftVotes}</Text>
          <Text style={styles.tallyText}>Right votes: {tally.rightVotes}</Text>
          <Text style={styles.tallyText}>Total: {tally.total}</Text>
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

type ChoiceCardProps = {
  choice: ChoiceItem;
  domain?: Domain;
  highlight?: boolean;
};

type CardContentProps = {
  choice: ChoiceItem;
  details: string[];
  highlight?: boolean;
};

type TrailerSource =
  | { type: 'web'; uri: string; provider?: 'youtube' | 'generic' }
  | { type: 'video'; uri: string };

function ChoiceCard({ choice, domain, highlight }: ChoiceCardProps) {
  const details = useMemo(() => describeChoice(choice), [choice]);
  const effectiveDomain: Domain = (domain ?? choice.domain) as Domain;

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

function toYouTubeEmbed(url: string): { uri: string; provider: 'youtube' } | null {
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

    return { uri: `https://www.youtube.com/embed/${videoId}`, provider: 'youtube' };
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
    return { type: 'web', uri: youtubeEmbed.uri, provider: youtubeEmbed.provider };
  }

  const resolved = resolveMediaUrl(value);
  if (!resolved) {
    return null;
  }

  if (/\.(mp4|mov|m4v|webm|ogg)$/i.test(resolved)) {
    return { type: 'video', uri: resolved };
  }

  return { type: 'web', uri: resolved, provider: 'generic' };
}

function MovieCardContent({ choice, details, highlight }: CardContentProps) {
  const posterUri = useMemo(() => resolveMediaUrl(choice.mediaPrimary), [choice.mediaPrimary]);
  const trailerSource = useMemo(() => resolveTrailerSource(choice.mediaTrailer), [choice.mediaTrailer]);
  const [posterFailed, setPosterFailed] = useState(false);
  const [trailerFailed, setTrailerFailed] = useState(false);
  const [webViewReady, setWebViewReady] = useState(false);
  const webViewRef = useRef<WebViewType | null>(null);

  const trailerUri = useMemo(() => {
    if (!trailerSource) {
      return null;
    }
    if (trailerSource.type === 'web') {
      try {
        const parsed = new URL(trailerSource.uri);
        parsed.searchParams.set('autoplay', '1');
        parsed.searchParams.set('playsinline', '1');
        parsed.searchParams.set('rel', '0');
        parsed.searchParams.set('mute', '1');
        parsed.searchParams.set('enablejsapi', '1');
        return parsed.toString();
      } catch {
        const separator = trailerSource.uri.includes('?') ? '&' : '?';
        return `${trailerSource.uri}${separator}autoplay=1&playsinline=1&rel=0&mute=1&enablejsapi=1`;
      }
    }
    return trailerSource.uri;
  }, [trailerSource]);

  const posterKey = useMemo(() => (
    posterUri ? `${choice.itemId}:poster:${posterUri}` : `${choice.itemId}:poster:fallback`
  ), [choice.itemId, posterUri]);

  const trailerKey = useMemo(() => (
    trailerUri ? `${choice.itemId}:trailer:${trailerUri}` : `${choice.itemId}:trailer:none`
  ), [choice.itemId, trailerUri]);

  const webBridgeScript = useMemo(() => `
    (function() {
      var applyCommand = function(cmd) {
        var video = document.querySelector('video');
        if (!video) { return; }
        if (cmd === 'unmute') {
          try { video.muted = false; } catch (err) {}
          var play = video.play && video.play();
          if (play && typeof play.catch === 'function') { play.catch(function() {}); }
        } else if (cmd === 'mute') {
          try { video.muted = true; } catch (err) {}
        }
      };
      var handleMessage = function(event) {
        var data = event && event.data;
        if (typeof data !== 'string') { return; }
        applyCommand(data);
      };
      document.addEventListener('message', handleMessage, false);
      window.addEventListener('message', handleMessage, false);
      setTimeout(function() {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage('bridge-ready');
        }
      }, 200);
    })();
    true;
  `, []);

  useEffect(() => {
    setWebViewReady(false);
  }, [trailerKey]);

  useEffect(() => {
    setPosterFailed(false);
  }, [posterKey]);

  useEffect(() => {
    setTrailerFailed(false);
  }, [trailerKey]);

  useEffect(() => {
    if (trailerSource?.type !== 'web') {
      return;
    }
    if (!webViewReady) {
      return;
    }
    const command = highlight ? 'unmute' : 'mute';
    const timeout = setTimeout(() => {
      webViewRef.current?.postMessage(command);
    }, 100);
    return () => clearTimeout(timeout);
  }, [highlight, trailerSource, webViewReady]);

  const handleWebViewMessage = useCallback((event: WebViewMessageEvent) => {
    const data = event.nativeEvent.data;
    if (typeof data !== 'string') {
      return;
    }
    if (data === 'bridge-ready') {
      setWebViewReady(true);
    }
  }, []);

  const showPosterFallback = !posterUri || posterFailed;
  const showTrailerFallback = !trailerSource || trailerFailed;

  return (
    <View style={styles.movieCardSurface}>
      <View style={styles.movieTrailerContainer}>
        {showTrailerFallback ? (
          <View style={styles.movieTrailerFallback}>
            <Text style={styles.movieTrailerFallbackText}>Trailer unavailable</Text>
          </View>
        ) : trailerSource?.type === 'web' && trailerUri ? (
          <WebView
            key={trailerKey}
            ref={webViewRef}
            source={{ uri: trailerUri }}
            style={styles.movieTrailerWeb}
            injectedJavaScript={webBridgeScript}
            allowsFullscreenVideo
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            onMessage={handleWebViewMessage}
            onLoadEnd={() => setWebViewReady(true)}
            onError={() => setTrailerFailed(true)}
          />
        ) : trailerSource?.type === 'video' ? (
          <Video
            key={trailerKey}
            style={styles.movieTrailerVideo}
            source={{ uri: trailerSource.uri }}
            useNativeControls
            resizeMode={ResizeMode.COVER}
            shouldPlay
            isLooping
            isMuted={!highlight}
            onError={() => setTrailerFailed(true)}
          />
        ) : null}
      </View>
      <View style={styles.movieInfoSection}>
        <View style={styles.moviePosterWrapper}>
          {showPosterFallback ? (
            <View style={styles.moviePosterFallback}>
              <Text style={styles.moviePosterFallbackText} numberOfLines={3}>{choice.title}</Text>
            </View>
          ) : (
            <Image
              key={posterKey}
              source={{ uri: posterUri }}
              style={styles.moviePosterImage}
              contentFit="cover"
              recyclingKey={posterKey}
              cachePolicy="none"
              transition={0}
              onError={() => setPosterFailed(true)}
            />
          )}
        </View>
        <View style={styles.movieInfoContent}>
          <Text style={styles.movieInfoTitle} numberOfLines={2}>{choice.title}</Text>
          {details.length > 0 ? details.map((line) => (
            <Text key={line} style={styles.movieDetailText} numberOfLines={1}>{line}</Text>
          )) : null}
          {choice.mediaTrailer && !showTrailerFallback ? (
            <Text style={styles.movieTrailerHint}>🎬 Trailer ready</Text>
          ) : null}
        </View>
      </View>
    </View>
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
    backgroundColor: '#FCEEE9',
  },
  splitContainer: {
    flex: 1,
    flexDirection: 'column',
  },
  choiceWrapper: {
    flex: 1,
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  choiceWrapperVertical: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 24,
    paddingHorizontal: 12,
    width: '100%',
    position: 'relative',
    overflow: 'visible',
  },
  topChoice: {
    backgroundColor: '#F36F6F',
  },
  bottomChoice: {
    backgroundColor: '#5A8DEE',
  },
  choiceDismissed: {
    opacity: 0,
  },
  choiceWrapperRaised: {
    zIndex: 6,
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  errorText: {
    textAlign: 'center',
    color: '#B00020',
    fontSize: 14,
    fontFamily: 'FredokaOne_400Regular',
    paddingBottom: 12,
  },
  countdownBadge: {
    position: 'absolute',
    top: 60,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 10,
    elevation: 4,
  },
  countdownText: {
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    color: 'white',
    fontSize: 36,
    fontFamily: 'FredokaOne_400Regular',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 32,
  },
  progressRow: {
    marginTop: 12,
    alignItems: 'center',
  },
  progressText: {
    fontSize: 16,
    color: '#333',
    fontFamily: 'FredokaOne_400Regular',
  },
  phaseText: {
    fontSize: 14,
    color: '#555',
    fontFamily: 'FredokaOne_400Regular',
  },
  cardContainer: {
    flex: 1,
    width: '100%',
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardContainerMovie: {
    alignSelf: 'stretch',
    justifyContent: 'flex-start',
  },
  cardHighlight: {
    borderWidth: 2,
    borderColor: '#FFD700',
    borderRadius: 18,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 12,
  },
  cardImageWrapper: {
    width: '100%',
    maxWidth: 320,
    aspectRatio: 1,
    backgroundColor: '#111',
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 18,
  },
  cardImage: {
    width: '92%',
    height: '92%',
  },
  cardMeta: {
    paddingHorizontal: 16,
    paddingVertical: 18,
    width: '100%',
    alignItems: 'center',
  },
  cardTitle: {
    fontSize: 22,
    color: '#FFF',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
  },
  cardDetailGroup: {
    marginTop: 8,
    width: '100%',
  },
  cardDetail: {
    fontSize: 14,
    color: '#EEE',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginTop: 4,
  },
  cardFallbackSurface: {
    flex: 1,
    width: '100%',
    padding: 20,
    backgroundColor: '#1f1f1f',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardFallbackTitle: {
    fontSize: 22,
    color: '#FFF',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginBottom: 8,
  },
  cardFallbackDetail: {
    fontSize: 14,
    color: '#DDD',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginTop: 4,
  },
  movieCardSurface: {
    flex: 1,
    width: '100%',
    alignSelf: 'stretch',
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: 'rgba(10,10,10,0.85)',
  },
  movieTrailerContainer: {
    flex: 5,
    width: '100%',
    backgroundColor: '#000',
    minHeight: 0,
  },
  movieTrailerWeb: {
    flex: 1,
  },
  movieTrailerVideo: {
    flex: 1,
  },
  movieTrailerFallback: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#111',
  },
  movieTrailerFallbackText: {
    fontSize: 14,
    color: '#CCC',
    fontFamily: 'FredokaOne_400Regular',
  },
  movieInfoSection: {
    flexDirection: 'row',
    flex: 3,
    paddingHorizontal: 16,
    paddingVertical: 18,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'stretch',
  },
  moviePosterWrapper: {
    width: 120,
    height: 180,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#1f1f1f',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 16,
  },
  moviePosterImage: {
    width: '100%',
    height: '100%',
  },
  moviePosterFallback: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  moviePosterFallbackText: {
    fontSize: 14,
    color: '#DDD',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
  },
  movieInfoContent: {
    flex: 1,
    justifyContent: 'center',
  },
  movieInfoTitle: {
    fontSize: 22,
    color: '#FFF',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'left',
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
  groupActions: {
    marginTop: 12,
    marginHorizontal: 16,
    backgroundColor: 'rgba(255,255,255,0.85)',
    borderRadius: 16,
    padding: 12,
  },
  groupInviteRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  inviteControl: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
  },
  inviteControlPrimary: {
    backgroundColor: '#8B0000',
    marginLeft: 10,
  },
  inviteControlSecondary: {
    backgroundColor: '#F3F3F3',
  },
  inviteControlText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: '#FFF',
  },
  inviteControlTextSecondary: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: '#333',
  },
  membersSection: {
    borderTopWidth: 1,
    borderTopColor: '#EAEAEA',
    paddingTop: 10,
  },
  membersTitle: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: '#555',
    marginBottom: 6,
  },
  memberList: {
    gap: 8,
  },
  memberChip: {
    backgroundColor: '#FDEDEC',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 14,
  },
  memberChipText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 13,
    color: '#8B0000',
  },
  memberEmpty: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 13,
    color: '#888',
  },
  choiceDisabled: {
    opacity: 0.6,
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
    color: '#222',
  },
  loadingOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.15)',
  },
  centeredContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    backgroundColor: '#FCEEE9',
  },
  fallbackTitle: {
    fontSize: 24,
    color: '#333',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
  },
  fallbackText: {
    fontSize: 18,
    color: '#444',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
  },
  transitionTitle: {
    fontSize: 24,
    color: '#333',
    fontFamily: 'FredokaOne_400Regular',
    marginBottom: 20,
  },
  waitingHint: {
    fontSize: 16,
    color: '#555',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginTop: 12,
  },
  backButton: {
    marginTop: 24,
    backgroundColor: '#8B0000',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 12,
  },
  backButtonText: {
    color: '#FFF',
    fontSize: 16,
    fontFamily: 'FredokaOne_400Regular',
  },
  finalContainer: {
    flex: 1,
    backgroundColor: '#FCEEE9',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  finalTitle: {
    fontSize: 28,
    fontFamily: 'FredokaOne_400Regular',
    color: '#333',
    marginBottom: 24,
  },
  progressSummary: {
    marginTop: 18,
    fontSize: 16,
    color: '#333',
    fontFamily: 'FredokaOne_400Regular',
  },
});
