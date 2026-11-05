import { useEventListener } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

export type InlineTrailerHandle = {
  stop: () => void;
  pause: () => void;
  play: () => void;
};

type Props = {
  uri: string;
  paused: boolean;
  style: StyleProp<ViewStyle>;
  onReady: () => void;
  onError: () => void;
  ref?: Ref<InlineTrailerHandle>;
};

// A directly hosted trailer file (YouTube trailers use the WebView instead).
// Replaces expo-av's Video, which is deprecated and gone from Expo SDK 55; the
// handle keeps the stop/pause/play calls the battle cards already make.
export function InlineTrailerVideo({ uri, paused, style, onReady, onError, ref }: Props) {
  const player = useVideoPlayer(uri);

  // Only the first readyToPlay counts as loaded, like expo-av's onLoad.
  const loadedRef = useRef(false);
  useEventListener(player, 'statusChange', ({ status }) => {
    if (status === 'readyToPlay' && !loadedRef.current) {
      loadedRef.current = true;
      onReady();
    } else if (status === 'error') {
      onError();
    }
  });

  useEffect(() => {
    if (paused) {
      player.pause();
    } else {
      player.play();
    }
  }, [player, paused]);

  useImperativeHandle(ref, () => ({
    stop: () => {
      player.pause();
      player.currentTime = 0;
    },
    pause: () => player.pause(),
    play: () => player.play(),
  }), [player]);

  return <VideoView player={player} style={[style, styles.fill]} contentFit="contain" nativeControls={false} />;
}

const styles = StyleSheet.create({
  // On web the style lands on a <video> element, which keeps its intrinsic
  // size under absolute positioning alone instead of stretching to the frame.
  fill: { width: '100%', height: '100%' },
});
