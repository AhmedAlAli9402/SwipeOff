import { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

type Props = {
  title: string;
  onPick: () => void;
  hint?: string;
};

// Chooses a swipe card without swiping, for keyboard and screen-reader users.
// It takes no space and is not drawn until it has keyboard focus, so the screen
// looks the same; screen readers announce it as a button. This is the web
// "visually hidden until focused" pattern. Render it inside the card's
// wrapper, which positions it.
export function PickButton({ title, onPick, hint }: Props) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Choose ${title}`}
      accessibilityHint={hint}
      onPress={onPick}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={focused ? styles.focused : styles.hidden}
    >
      <Text style={focused ? styles.text : styles.textHidden} numberOfLines={1}>{`Choose ${title}`}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hidden: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
  },
  focused: {
    position: 'absolute',
    top: 12,
    right: 12,
    zIndex: 10,
    maxWidth: '70%',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: '#A8F6FF',
  },
  text: {
    color: '#06080D',
    fontWeight: '700',
  },
  textHidden: {
    color: 'transparent',
  },
});
