import { resolveMediaUrl } from '@/components/battle/media';

type TrailerSource =
  | { type: 'web'; uri: string; provider?: 'youtube' | 'generic'; videoId?: string }
  | { type: 'video'; uri: string };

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

export function resolveTrailerSource(value?: string | null): TrailerSource | null {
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

export const YOUTUBE_BRIDGE_GLOBAL = '__lorTrailerBridge';

export function getExternalTrailerUri(source: TrailerSource | null): string | null {
  if (!source) {
    return null;
  }
  if (source.type === 'web' && source.provider === 'youtube' && source.videoId) {
    return `https://www.youtube.com/watch?v=${source.videoId}`;
  }
  return source.uri;
}

export function buildYouTubePlayerHtml(videoId: string): string {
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

export function buildGenericVideoCommandScript(command: 'pause' | 'play' | 'stop'): string {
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
