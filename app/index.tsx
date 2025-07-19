import { useRouter } from 'expo-router';
import { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  Animated,
  TouchableOpacity,
  LayoutAnimation,
  UIManager,
} from 'react-native';

export default function HomeScreen() {
  const [option, setOption] = useState('');
  const [options, setOptions] = useState<string[]>([]);
  const [timer, setTimer] = useState('3');
  const [showOptions, setShowOptions] = useState(false);
  const router = useRouter();

  const animatedHeight = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(animatedHeight, {
      toValue: showOptions ? 150 : 0,
      duration: 300,
      useNativeDriver: false,
    }).start();
  }, [showOptions]);

  if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
    UIManager.setLayoutAnimationEnabledExperimental(true);
  }

  const addOption = () => {
    if (option.trim()) {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      setOptions([...options, option.trim()]);
      setOption('');
    }
  };

  const removeOption = (index: number) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    const updated = [...options];
    updated.splice(index, 1);
    setOptions(updated);
  };

  const startDecision = () => {
    const numericTimer = Math.max(3, Math.min(60, parseInt(timer) || 3));
    if (options.length >= 2) {
      router.push({
        pathname: '/battle',
        params: {
          options: JSON.stringify(options),
          timer: numericTimer.toString(),
        },
      });
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.outer}
    >
      <View style={styles.container}>
        <Text style={styles.title}>Left or Right</Text>

        <View style={styles.content}>
          <TextInput
            style={styles.input}
            placeholder="Enter an option"
            value={option}
            onChangeText={setOption}
            placeholderTextColor="#888"
          />

          <CustomButton title="Add Option" onPress={addOption} />
          <CustomButton
            title={showOptions ? 'Hide Options' : 'Show Options'}
            onPress={() => setShowOptions(!showOptions)}
          />

          <Animated.View style={[styles.animatedList, { height: animatedHeight }]}>
            {showOptions && (
              <FlatList
                data={options}
                keyExtractor={(item, index) => `${item}-${index}`}
                renderItem={({ item, index }) => (
                  <View style={styles.optionRow}>
                    <Text style={styles.item}>• {item}</Text>
                    <TouchableOpacity onPress={() => removeOption(index)}>
                      <Text style={styles.remove}>🗑</Text>
                    </TouchableOpacity>
                  </View>
                )}
              />
            )}
          </Animated.View>

          <Text style={styles.label}>⏱ Decision Time (3–60s):</Text>

          <TextInput
            style={styles.input}
            keyboardType="numeric"
            value={timer}
            onChangeText={setTimer}
            placeholder="Enter seconds"
            placeholderTextColor="#888"
          />

          <CustomButton
            title="Start Battle"
            onPress={startDecision}
            disabled={options.length < 2}
          />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

function CustomButton({
  title,
  onPress,
  disabled = false,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.7}
      style={[
        styles.customButton,
        disabled && styles.disabledButton,
      ]}
    >
      <Text style={styles.buttonText}>{title}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  outer: {
    flex: 1,
    backgroundColor: '#FCEEE9',
  },
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 30,
  },
  content: {
    width: '100%',
    maxWidth: 300,
    alignItems: 'center',
  },
  title: {
    fontSize: 32,
    fontWeight: 'bold',
    fontFamily: 'FredokaOne_400Regular',
    color: '#333',
    textAlign: 'center',
    marginBottom: 30,
  },
  input: {
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#DDD',
    padding: 12,
    borderRadius: 10,
    marginBottom: 12,
    fontSize: 16,
    fontFamily: 'FredokaOne_400Regular',
    width: '100%',
  },
  label: {
    fontSize: 16,
    fontWeight: '600',
    marginTop: 20,
    marginBottom: 5,
    fontFamily: 'FredokaOne_400Regular',
    color: '#333',
    textAlign: 'center',
  },
  animatedList: {
    overflow: 'hidden',
    width: '100%',
    marginVertical: 10,
  },
  optionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    alignItems: 'center',
    paddingVertical: 6,
  },
  item: {
    fontSize: 18,
    fontFamily: 'FredokaOne_400Regular',
    color: '#444',
  },
  remove: {
    fontSize: 18,
    paddingHorizontal: 8,
  },
  customButton: {
    backgroundColor: '#8B0000',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 10,
    marginBottom: 15,
    width: '100%',
    alignItems: 'center',
  },
  disabledButton: {
    backgroundColor: '#B22222',
    opacity: 0.6,
  },
  buttonText: {
    color: 'white',
    fontSize: 16,
    fontFamily: 'FredokaOne_400Regular',
  },
});
