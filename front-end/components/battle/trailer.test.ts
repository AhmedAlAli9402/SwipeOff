import { API_BASE_URL } from '@/lib/api';
import { buildYouTubePlayerHtml, getExternalTrailerUri, resolveTrailerSource } from '@/components/battle/trailer';

const ID = 'dQw4w9WgXcQ';

describe('resolveTrailerSource', () => {
  it.each([
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}&t=42`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://youtu.be/${ID}`,
  ])('turns %s into the embed player', (url) => {
    expect(resolveTrailerSource(url)).toEqual({
      type: 'web',
      provider: 'youtube',
      videoId: ID,
      uri: `https://www.youtube.com/embed/${ID}?autoplay=1&playsinline=1&rel=0`,
    });
  });

  // The video ID is written into the player page's script; a crafted URL
  // used to run its own code in the WebView.
  it.each([
    "https://youtu.be/');alert(1)//",
    'https://www.youtube.com/watch?v=%27%29%3Balert%281%29%2F%2F',
    'https://www.youtube.com/watch?v=short',
    `https://www.youtube.com/watch?v=${ID}x`,
  ])('does not treat %s as a YouTube video', (url) => {
    const source = resolveTrailerSource(url);
    const web = source?.type === 'web' ? source : undefined;
    expect(web?.provider).not.toBe('youtube');
    expect(web?.videoId).toBeUndefined();
  });

  it('plays video files directly', () => {
    expect(resolveTrailerSource('https://cdn.example.com/trailer.MP4')).toEqual({
      type: 'video',
      uri: 'https://cdn.example.com/trailer.MP4',
    });
  });

  it('resolves API-relative paths and asks other pages to autoplay', () => {
    expect(resolveTrailerSource('/trailers/1.mp4')).toEqual({ type: 'video', uri: `${API_BASE_URL}/trailers/1.mp4` });
    expect(resolveTrailerSource('https://vimeo.com/123?h=1')).toEqual({
      type: 'web',
      provider: 'generic',
      uri: 'https://vimeo.com/123?h=1&autoplay=1',
    });
  });

  it('returns null for nothing', () => {
    expect(resolveTrailerSource(null)).toBeNull();
    expect(resolveTrailerSource('')).toBeNull();
  });
});

describe('getExternalTrailerUri', () => {
  it('links YouTube trailers to the watch page and others to their own URL', () => {
    expect(getExternalTrailerUri(resolveTrailerSource(`https://youtu.be/${ID}`))).toBe(
      `https://www.youtube.com/watch?v=${ID}`,
    );
    expect(getExternalTrailerUri({ type: 'video', uri: 'https://cdn.example.com/a.mp4' })).toBe(
      'https://cdn.example.com/a.mp4',
    );
    expect(getExternalTrailerUri(null)).toBeNull();
  });
});

describe('buildYouTubePlayerHtml', () => {
  it('writes the video ID as a JSON string literal', () => {
    expect(buildYouTubePlayerHtml(ID)).toContain(`videoId: "${ID}",`);
    // Even an ID that slipped past validation stays inside its string.
    expect(buildYouTubePlayerHtml("');alert(1)//")).toContain(`videoId: "');alert(1)//",`);
  });
});
