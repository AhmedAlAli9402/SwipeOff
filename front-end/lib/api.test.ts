import { API_BASE_URL, buildWsUrl } from '@/lib/api';
import { resolveMediaUrl } from '@/components/battle/media';

describe('buildWsUrl', () => {
  it('uses the API host with the matching websocket scheme', () => {
    expect(API_BASE_URL).toBe('https://api.example.test');
    expect(buildWsUrl('/ws?sessionId=s')).toBe('wss://api.example.test/ws?sessionId=s');
    expect(buildWsUrl('ws')).toBe('wss://api.example.test/ws');
  });
});

describe('resolveMediaUrl', () => {
  it('keeps absolute URLs and resolves the rest against the API', () => {
    expect(resolveMediaUrl('https://cdn.example.com/a.jpg')).toBe('https://cdn.example.com/a.jpg');
    expect(resolveMediaUrl('/google-places/photo?name=x')).toBe(`${API_BASE_URL}/google-places/photo?name=x`);
    expect(resolveMediaUrl('assets/a.jpg')).toBe(`${API_BASE_URL}/assets/a.jpg`);
    expect(resolveMediaUrl(null)).toBeNull();
  });

  it('never returns a script URL', () => {
    expect(resolveMediaUrl('javascript:alert(1)')).toBe(`${API_BASE_URL}/javascript:alert(1)`);
  });
});
