import type { BattleCandidates } from '@/lib/api';

// What the screen that joins or starts a session hands to the battle screen,
// kept per session instead of in the battle URL.
//
// The member ID is what lets a socket vote as that player: in the URL it ended
// up in browser history, shared links and screenshots, and anyone holding it
// could vote in your place. The first battle is up to ~20 KB of JSON, which
// pushed the URL past the server's header limit (HTTP 431) for some pairs.
//
// Both are kept in memory, and on web also in sessionStorage so a reload of
// the same tab still finds them without other tabs or later visits seeing them.

export type Membership = { memberId: string; isHost: boolean };

const memory = new Map<string, unknown>();

function storageKey(kind: string, sessionId: string): string {
  return `lor.${kind}.${sessionId}`;
}

function webStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function remember(kind: string, sessionId: string, value: unknown): void {
  const key = storageKey(kind, sessionId);
  memory.set(key, value);
  try {
    webStorage()?.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the in-memory copy still covers this visit.
  }
}

function recall(kind: string, sessionId: string): unknown {
  const key = storageKey(kind, sessionId);
  if (memory.has(key)) return memory.get(key);
  try {
    const raw = webStorage()?.getItem(key);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    memory.set(key, value);
    return value;
  } catch {
    return null;
  }
}

export function rememberMembership(sessionId: string, membership: Membership): void {
  remember('membership', sessionId, membership);
}

export function recallMembership(sessionId: string): Membership | null {
  const value = recall('membership', sessionId) as Partial<Membership> | null;
  if (!value || typeof value.memberId !== 'string' || !value.memberId) return null;
  return { memberId: value.memberId, isHost: value.isHost === true };
}

export function rememberInitialBattle(sessionId: string, battle: BattleCandidates | null | undefined): void {
  if (battle) remember('battle', sessionId, battle);
}

export function recallInitialBattle(sessionId: string): BattleCandidates | null {
  const value = recall('battle', sessionId) as Partial<BattleCandidates> | null;
  if (!value || typeof value !== 'object' || !value.left || !value.right) return null;
  return value as BattleCandidates;
}
