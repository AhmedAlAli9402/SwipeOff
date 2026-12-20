import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import {
  ActivityIndicator,
  Linking,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import {
  WebView,
  type WebView as WebViewType,
  type WebViewMessageEvent,
} from 'react-native-webview';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useContentWidth } from '@/theme/layout';
import { InlineTrailerVideo, type InlineTrailerHandle } from '@/components/InlineTrailerVideo';
import { resolveMediaUrl } from '@/components/battle/media';
import { sharedStyles } from '@/components/battle/styles';
import {
  ICE_ACCENT,
  FIRE_ACCENT,
  SECONDARY_ACCENT,
  SCREEN_BACKGROUND,
  PANEL_ALT,
} from '@/components/battle/theme';
import {
  resolveTrailerSource,
  YOUTUBE_BRIDGE_GLOBAL,
  getExternalTrailerUri,
  buildYouTubePlayerHtml,
  buildGenericVideoCommandScript,
} from '@/components/battle/trailer';
import { BattleCardProps } from '@/components/battle/types';

const MOVIE_TRAILER_ASPECT = 16 / 9;

export function MovieBattleCard({ choice, details, layout }: BattleCardProps) {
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
  const { height: screenHeight } = useWindowDimensions();
  // The capped column's width on wide web windows, not the window's.
  const screenWidth = useContentWidth();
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
        <View style={[sharedStyles.optionBadge, isTop ? sharedStyles.optionBadgePrimary : sharedStyles.optionBadgeSecondary, styles.movieBattleBadge]}>
          <MaterialCommunityIcons
            name={isTop ? 'snowflake' : 'fire'}
            size={14}
            color={SCREEN_BACKGROUND}
            style={styles.optionBadgeIcon}
          />
          <Text style={sharedStyles.optionBadgeText}>{isTop ? 'ICE' : 'FIRE'}</Text>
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
        sharedStyles.optionDivider,
        isTop ? sharedStyles.optionDividerPrimary : sharedStyles.optionDividerAccent,
        isTop ? sharedStyles.optionDividerBottom : sharedStyles.optionDividerTop,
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

const styles = StyleSheet.create({
  optionBadgeIcon: {
    marginRight: 5,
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
});
