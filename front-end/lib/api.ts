import Constants from 'expo-constants';

export type Domain = 'restaurants' | 'movies';

export interface ChoiceItem {
  domain: Domain;
  itemId: string;
  title: string;
  attributes?: Record<string, unknown>;
  mediaPrimary?: string | null;
  mediaTrailer?: string | null;
}

export interface BattleCandidates {
  left: ChoiceItem;
  right: ChoiceItem;
}

export interface SessionResponse {
  sessionId: string;
  inviteCode: string;
  inviteUrl: string;
  nextBattle: BattleCandidates;
  timerSeconds: number;
  maxBattles?: number;
}

export interface JoinSessionResponse {
  sessionId: string;
  memberId: string;
  domain: Domain;
  members: SessionMember[];
  currentBattle?: BattleCandidates | null;
  phase: string;
  timeLeft: number;
  timerSeconds: number;
  isHost?: boolean;
  maxBattles?: number;
}

export interface SessionMember {
  id: string;
  sessionId: string;
  displayName: string;
  joinedAt: string;
}

export interface BattleResponse {
  done: boolean;
  winner?: ChoiceItem;
  nextBattle?: BattleCandidates;
}

export interface PreviewNextResponse {
  ifLeftWins?: BattleCandidates;
  ifRightWins?: BattleCandidates;
}

export interface FinishBattlePayload {
  sessionId: string;
  domain: Domain;
  leftId: string;
  rightId: string;
  winnerId: string;
  timeMs: number;
  autoTimeout: boolean;
  forceDone?: boolean;
}

export interface RestaurantImage {
  id: string;
  url: string;
  isPrimary: boolean;
  isSelected?: boolean;
  order: number;
  sortOrder?: number;
  restaurantId?: string;
  /** Dish name, when known. Absent rather than empty. */
  caption?: string;
}

export interface RestaurantListItem {
  id: string;
  name: string;
  cuisines: string[];
  primaryImageUrl?: string | null;
}

// EXPO_PUBLIC_API_URL is inlined at build time. The fallback used to be one
// developer's LAN address, so a build without it pointed every user at a
// machine they could not reach. Without it we now assume the API runs on the
// same host as the dev server (Metro on native, the page itself on web), on the
// backend's default port, and say so.
const DEFAULT_API_PORT = 8081;

function fallbackBaseUrl(): string {
  const devHost = Constants.expoConfig?.hostUri?.split(':')[0];
  const webHost = typeof window !== 'undefined' ? window.location?.hostname : undefined;
  const host = devHost || webHost || 'localhost';
  const url = `http://${host}:${DEFAULT_API_PORT}`;
  console.warn(`EXPO_PUBLIC_API_URL is not set; using ${url}`);
  return url;
}

export const API_BASE_URL = (process.env.EXPO_PUBLIC_API_URL || fallbackBaseUrl()).replace(/\/$/, '');

class ApiError extends Error {
  response?: Response;

  constructor(message: string, response?: Response) {
    super(message);
    this.name = 'ApiError';
    this.response = response;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
    ...init,
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const data = await res.json();
      if (typeof (data as Record<string, unknown>)?.error === 'string') {
        detail = (data as { error: string }).error;
      }
    } catch (error) {
      // ignore json errors; fall back to statusText
      void error;
    }
    throw new ApiError(`Request failed: ${detail}`, res);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return res.json() as Promise<T>;
}

export type CreateSessionOptions = {
  userId?: string;
  timerSeconds?: number;
  groupMode?: boolean;
  questionCount?: number;
  restaurantCategory?: 'all' | 'dessert';
  starterRestaurantId?: string | null;
};

export async function createSession(domain: Domain, options: CreateSessionOptions = {}): Promise<SessionResponse> {
  const payload: Record<string, unknown> = { domain };
  if (options.userId) {
    payload.userId = options.userId;
  }
  if (typeof options.timerSeconds === 'number') {
    payload.timerSeconds = options.timerSeconds;
  }
  if (typeof options.groupMode === 'boolean') {
    payload.groupMode = options.groupMode;
  }
  if (typeof options.questionCount === 'number') {
    payload.questionCount = options.questionCount;
  }
  if (options.restaurantCategory) {
    payload.restaurantCategory = options.restaurantCategory;
  }
  if (options.starterRestaurantId) {
    payload.starterRestaurantId = options.starterRestaurantId;
  }
  return request<SessionResponse>('/sessions', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function joinSession(inviteCode: string, displayName: string): Promise<JoinSessionResponse> {
  return request<JoinSessionResponse>('/sessions/join', {
    method: 'POST',
    body: JSON.stringify({ inviteCode, displayName }),
  });
}

export async function finishBattle(payload: FinishBattlePayload): Promise<BattleResponse> {
  return request<BattleResponse>('/battles/finish', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function previewNextBattles(sessionId: string, leftId: string, rightId: string): Promise<PreviewNextResponse> {
  const params = new URLSearchParams({ leftId, rightId });
  return request<PreviewNextResponse>(`/sessions/${sessionId}/preview-next?${params}`);
}

export async function listRestaurants(category: 'all' | 'dessert' = 'all'): Promise<RestaurantListItem[]> {
  const query = category === 'dessert' ? '?category=dessert' : '';
  return request<RestaurantListItem[]>(`/restaurants${query}`);
}

export async function getRestaurantImages(restaurantId: string): Promise<RestaurantImage[]> {
  return request<RestaurantImage[]>(`/restaurants/${restaurantId}/images`);
}

export async function getSessionMembers(sessionId: string): Promise<SessionMember[]> {
  try {
    const res = await fetch(`${API_BASE_URL}/sessions/${sessionId}/members`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.members) ? data.members : [];
  } catch {
    return [];
  }
}

export { ApiError };

export function buildWsUrl(path: string): string {
  const base = API_BASE_URL;
  const wsBase = base.startsWith('https')
    ? base.replace(/^https/, 'wss')
    : base.replace(/^http/, 'ws');
  if (path.startsWith('/')) {
    return `${wsBase}${path}`;
  }
  return `${wsBase}/${path}`;
}
