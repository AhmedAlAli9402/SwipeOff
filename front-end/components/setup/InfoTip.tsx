import { MaterialCommunityIcons } from '@expo/vector-icons';
import {
  createContext,
  ReactNode,
  RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { fonts, ThemeTokens } from '@/theme/tokens';

export const TIP_WIDTH = 250;
/** The bubble stays at least this far inside each edge of the host. */
export const TIP_EDGE = 16;
/** Gap between the bubble and the icon's 44px touch box. */
const TIP_GAP = -4;

/**
 * Left edge of a bubble centred on the anchor, kept TIP_EDGE inside the host.
 * When the host is too narrow it sits at the left edge.
 */
export function tipLeft(anchorCenterX: number, hostWidth: number, width = TIP_WIDTH, edge = TIP_EDGE): number {
  const max = hostWidth - edge - width;
  return Math.max(edge, Math.min(anchorCenterX - width / 2, max));
}

type Shown = {
  text: string;
  left: number;
  bottom: number;
  /** Opened by a press: a tap anywhere else closes it. */
  sticky: boolean;
  onDismiss: () => void;
};

type HostApi = {
  show: (anchor: RefObject<View | null>, text: string, sticky: boolean, onDismiss: () => void) => void;
  hide: () => void;
  /** Moves an open bubble back over its icon, e.g. after content scrolled. */
  reposition: () => void;
};

const HostContext = createContext<HostApi | null>(null);

/** Keeps an open bubble over its icon; call it when the content scrolls. */
export function useRepositionInfoTips(): () => void {
  const host = useContext(HostContext);
  return host?.reposition ?? noop;
}

function noop() {}

/**
 * The layer InfoTip bubbles are drawn in. Wrap the whole screen in it, so a
 * card or a ScrollView cannot clip a bubble.
 */
export function InfoTipHost({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const hostRef = useRef<View>(null);
  const size = useRef({ width: 0, height: 0 });
  const [shown, setShown] = useState<Shown | null>(null);
  const last = useRef<Parameters<HostApi['show']> | null>(null);

  const hide = useCallback(() => {
    last.current = null;
    setShown(null);
  }, []);

  const show = useCallback<HostApi['show']>((anchor, text, sticky, onDismiss) => {
    last.current = [anchor, text, sticky, onDismiss];
    const host = hostRef.current;
    const icon = anchor.current;
    if (!host || !icon) return;
    host.measureInWindow((hx, hy) => {
      icon.measureInWindow((ix, iy, iw) => {
        // Closed while measuring.
        if (!last.current) return;
        setShown({
          text,
          sticky,
          onDismiss,
          left: tipLeft(ix - hx + iw / 2, size.current.width),
          bottom: size.current.height - (iy - hy) + TIP_GAP,
        });
      });
    });
  }, []);

  const reposition = useCallback(() => {
    if (last.current) show(...last.current);
  }, [show]);

  const api = useMemo(() => ({ show, hide, reposition }), [hide, reposition, show]);

  return (
    <HostContext.Provider value={api}>
      <View
        ref={hostRef}
        style={styles.host}
        onLayout={(e: LayoutChangeEvent) => {
          size.current = { width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height };
        }}
      >
        {children}
        {shown?.sticky ? (
          // Catches the next tap anywhere, including on the icon again.
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => {
              shown.onDismiss();
              hide();
            }}
            accessible={false}
            testID="info-tip-dismiss"
          />
        ) : null}
        {shown ? (
          <View
            pointerEvents="none"
            role="tooltip"
            testID="info-tip-bubble"
            style={[styles.bubble, { left: shown.left, bottom: shown.bottom }]}
          >
            <Text style={styles.bubbleText}>{shown.text}</Text>
          </View>
        ) : null}
      </View>
    </HostContext.Provider>
  );
}

/**
 * An ⓘ button that explains something. It opens on hover and keyboard focus
 * (web) and toggles on press; a tap anywhere else closes it. The bubble is
 * drawn by the nearest InfoTipHost.
 */
export function InfoTip({ label, text }: { label: string; text: string }) {
  const theme = useTheme();
  const styles = useThemedStyles(makeStyles);
  const host = useContext(HostContext);
  const anchor = useRef<View>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pressed, setPressed] = useState(false);
  const open = hovered || focused || pressed;

  useEffect(() => {
    if (!host) return;
    // A dismissing tap also ends the hover, so clicking the icon again closes it.
    if (open) host.show(anchor, text, pressed, () => {
      setPressed(false);
      setHovered(false);
    });
    else host.hide();
  }, [host, open, pressed, text]);

  return (
    <View ref={anchor} collapsable={false} style={styles.anchor}>
      <Pressable
        onPress={() => setPressed((p) => !p)}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={text}
        accessibilityState={{ expanded: open }}
        testID="info-tip"
        style={styles.trigger}
      >
        <MaterialCommunityIcons name="information-outline" size={20} color={theme.inkMuted} />
      </Pressable>
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
  host: {
    flex: 1,
    minHeight: 0,
  },
  // A 44px target that does not make its row taller.
  anchor: {
    marginVertical: -12,
  },
  trigger: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bubble: {
    position: 'absolute',
    width: TIP_WIDTH,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: t.tipBg,
    shadowColor: '#000000',
    shadowOpacity: 0.28,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 8 },
    elevation: 12,
    zIndex: 50,
  },
  bubbleText: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 19,
    color: t.tipInk,
  },
});
