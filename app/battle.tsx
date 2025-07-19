// app/battle.tsx
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Dimensions,
  Vibration,
  Animated,
  Easing,
} from 'react-native';
import { useEffect, useRef, useState } from 'react';

export default function BattleScreen() {
  const router = useRouter();
  const { options, timer } = useLocalSearchParams();
  const maxTime = Math.min(60, Math.max(3, Number(timer) || 3));
  const initialCandidates = options ? JSON.parse(options as string) : [];

  const [queue, setQueue] = useState<string[]>([]);
  const [left, setLeft] = useState<string | null>(null);
  const [right, setRight] = useState<string | null>(null);
  const [lastWinner, setLastWinner] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(maxTime);

  // Animations
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const flashOpacity = useRef(new Animated.Value(0)).current;

  // Timer & flash logic
  useEffect(() => {
    if (countdown <= 0 && left && right) {
      const fallback = Math.random() < 0.5 ? left : right;
      handleSelection(fallback);
      return;
    }

    const intensity = 0.1 + (1 - countdown / maxTime) * 0.9;
    flashOpacity.setValue(0);
    Animated.timing(flashOpacity, {
      toValue: intensity,
      duration: 300,
      useNativeDriver: true,
    }).start(() => {
      Animated.timing(flashOpacity, {
        toValue: 0,
        duration: 300,
        useNativeDriver: true,
      }).start();
    });

    const interval = setTimeout(() => {
      setCountdown((prev) => prev - 1);
    }, 1000);

    return () => clearTimeout(interval);
  }, [countdown]);

  // Setup first round on mount
  useEffect(() => {
    if (initialCandidates.length < 2) return;
    const [first, second, ...rest] = initialCandidates;
    setLeft(first);
    setRight(second);
    setQueue(rest);
  }, []);

  const nextBattle = (winner: string) => {
    // If no more options, winner is the final choice
    if (queue.length === 0) {
      alert(`🎉 Final Choice: ${winner}`);
      router.back();
      return;
    }

    const [next, ...rest] = queue;

    // Preserve side of winner
    if (winner === left) {
      setLeft(winner);
      setRight(next);
    } else {
      setLeft(next);
      setRight(winner);
    }

    setQueue(rest);
    setCountdown(maxTime);
  };

  const handleSelection = (winner: string) => {
    Vibration.vibrate(100);
    setLastWinner(winner);

    // Pulse animation
    pulseAnim.setValue(1);
    Animated.sequence([
      Animated.timing(pulseAnim, {
        toValue: 1.2,
        duration: 150,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(pulseAnim, {
        toValue: 1,
        duration: 150,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start();

    // Fade to next round
    Animated.timing(fadeAnim, {
      toValue: 0,
      duration: 250,
      useNativeDriver: true,
    }).start(() => {
      nextBattle(winner);

      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 250,
        useNativeDriver: true,
      }).start();
    });
  };

  if (!left || !right) {
    return (
      <View style={styles.container}>
        <Text style={styles.fallbackText}>Not enough candidates</Text>
      </View>
    );
  }

  return (
    <Animated.View style={{ flex: 1, opacity: fadeAnim }}>
      <View style={styles.splitContainer}>
        <TouchableOpacity style={[styles.half, styles.left]} onPress={() => handleSelection(left)}>
          <Animated.Text
            style={[
              styles.leftText,
              lastWinner === left && { transform: [{ scale: pulseAnim }] },
            ]}
          >
            {left}
          </Animated.Text>
        </TouchableOpacity>

        <TouchableOpacity style={[styles.half, styles.right]} onPress={() => handleSelection(right)}>
          <Animated.Text
            style={[
              styles.rightText,
              lastWinner === right && { transform: [{ scale: pulseAnim }] },
            ]}
          >
            {right}
          </Animated.Text>
        </TouchableOpacity>

        {/* Flash Overlay */}
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFillObject,
            { backgroundColor: 'white', opacity: flashOpacity },
          ]}
        />
      </View>
    </Animated.View>
  );
}

const { width } = Dimensions.get('window');

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  fallbackText: {
    fontSize: 20,
    color: '#555',
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
  },
  splitContainer: {
    flex: 1,
    flexDirection: 'row',
  },
  half: {
    width: width / 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  left: {
    backgroundColor: '#B22222',
  },
  right: {
    backgroundColor: '#00008B',
  },
  leftText: {
    color: 'white',
    fontSize: 24,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    padding: 20,
  },
  rightText: {
    color: 'white',
    fontSize: 24,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    padding: 20,
  },
});
