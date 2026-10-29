// A member ID is what lets a socket vote as that player, so it no longer
// travels in the battle URL, where it ended up in browser history, in shared
// links and in screenshots, and anyone holding it could vote in your place.
//
// It is kept in memory, and on web also in sessionStorage so a reload of the
// same tab still finds it without other tabs or later visits seeing it.

export type Membership = { memberId: string; isHost: boolean };

const memberships = new Map<string, Membership>();

function storageKey(sessionId: string): string {
  return `lor.membership.${sessionId}`;
}

function webStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export function rememberMembership(sessionId: string, membership: Membership): void {
  memberships.set(sessionId, membership);
  try {
    webStorage()?.setItem(storageKey(sessionId), JSON.stringify(membership));
  } catch {
    // Storage full or blocked: the in-memory copy still covers this visit.
  }
}

export function recallMembership(sessionId: string): Membership | null {
  const known = memberships.get(sessionId);
  if (known) return known;
  try {
    const raw = webStorage()?.getItem(storageKey(sessionId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Membership>;
    if (typeof parsed.memberId !== 'string' || !parsed.memberId) return null;
    const membership = { memberId: parsed.memberId, isHost: parsed.isHost === true };
    memberships.set(sessionId, membership);
    return membership;
  } catch {
    return null;
  }
}
