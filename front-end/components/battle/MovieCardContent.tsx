import { Image } from 'expo-image';
import { ActivityIndicator, Linking, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import {
  WebView,
  type WebView as WebViewType,
  type WebViewMessageEvent,
} from 'react-native-webview';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { InlineTrailerVideo, type InlineTrailerHandle } from '@/components/InlineTrailerVideo';
import { resolveMediaUrl } from '@/components/battle/media';
import { makeResultCardStyles } from '@/components/battle/styles';
import { useThemedStyles } from '@/theme/ThemeProvider';
import { SECONDARY_ACCENT } from '@/components/battle/theme';
import {
  resolveTrailerSource,
  YOUTUBE_BRIDGE_GLOBAL,
  getExternalTrailerUri,
  buildYouTubePlayerHtml,
  buildGenericVideoCommandScript,
} from '@/components/battle/trailer';
import { CardContentProps } from '@/components/battle/types';

export function MovieCardContent({ choice, details, highlight }: CardContentProps) {
  const cardStyles = useThemedStyles(makeResultCardStyles);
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
        <View style={cardStyles.cardFallbackSurface}>
          <Text style={[cardStyles.cardTitle, cardStyles.cardFallbackTitle]} numberOfLines={2}>{choice.title}</Text>
          {details.map((line) => (
            <Text key={line} style={[cardStyles.cardDetail, cardStyles.cardFallbackDetail]} numberOfLines={1}>{line}</Text>
          ))}
        </View>
      );
    }

    return (
      <Image
        key={imageKey}
        source={{ uri: mediaPrimary }}
        style={cardStyles.cardImage}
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
      <View style={cardStyles.cardImageWrapper}>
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
      <View style={cardStyles.cardMeta}>
        <Text style={cardStyles.cardTitle} numberOfLines={2}>{choice.title}</Text>
        {details.length > 0 ? (
          <View style={cardStyles.cardDetailGroup}>
            {details.map((line) => (
              <Text key={line} style={cardStyles.cardDetail} numberOfLines={1}>{line}</Text>
            ))}
          </View>
        ) : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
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
});
