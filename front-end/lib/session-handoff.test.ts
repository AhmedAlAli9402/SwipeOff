import type { BattleCandidates } from '@/lib/api';

type Handoff = typeof import('@/lib/session-handoff');

const battle = {
  left: { domain: 'restaurants', itemId: 'a', title: 'A', attributes: {} },
  right: { domain: 'restaurants', itemId: 'b', title: 'B', attributes: {} },
} as unknown as BattleCandidates;

// A fresh copy of the module, as after a page reload: its in-memory map is
// empty and only sessionStorage survives.
function load(): Handoff {
  let mod: Handoff | undefined;
  jest.isolateModules(() => {
    mod = jest.requireActual<Handoff>('@/lib/session-handoff');
  });
  return mod!;
}

function fakeSessionStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (k: string) => items.get(k) ?? null,
    key: (i: number) => Array.from(items.keys())[i] ?? null,
    removeItem: (k: string) => void items.delete(k),
    setItem: (k: string, v: string) => void items.set(k, String(v)),
  };
}

const win = globalThis as unknown as { window?: { sessionStorage?: Storage } };
let savedWindow: typeof win.window;

beforeEach(() => {
  savedWindow = win.window;
  win.window = { sessionStorage: fakeSessionStorage() };
});

afterEach(() => {
  win.window = savedWindow;
});

describe('membership', () => {
  it('is recalled in the same visit and after a reload', () => {
    const first = load();
    first.rememberMembership('s1', { memberId: 'm1', isHost: true });
    expect(first.recallMembership('s1')).toEqual({ memberId: 'm1', isHost: true });
    expect(load().recallMembership('s1')).toEqual({ memberId: 'm1', isHost: true });
  });

  it('is kept per session', () => {
    const mod = load();
    mod.rememberMembership('s1', { memberId: 'm1', isHost: true });
    expect(mod.recallMembership('s2')).toBeNull();
  });

  it('rejects stored values that are not a membership', () => {
    const storage = win.window!.sessionStorage!;
    storage.setItem('lor.membership.bad', JSON.stringify({ memberId: '', isHost: true }));
    storage.setItem('lor.membership.junk', '{not json');
    storage.setItem('lor.membership.loose', JSON.stringify({ memberId: 'm2', isHost: 'yes' }));
    const mod = load();
    expect(mod.recallMembership('bad')).toBeNull();
    expect(mod.recallMembership('junk')).toBeNull();
    // Only a real `true` makes someone the host.
    expect(mod.recallMembership('loose')).toEqual({ memberId: 'm2', isHost: false });
  });

  it('still works in memory when storage throws', () => {
    win.window = {
      get sessionStorage(): Storage {
        throw new Error('blocked');
      },
    };
    const mod = load();
    mod.rememberMembership('s1', { memberId: 'm1', isHost: false });
    expect(mod.recallMembership('s1')).toEqual({ memberId: 'm1', isHost: false });
  });
});

describe('initial battle', () => {
  it('survives a reload', () => {
    load().rememberInitialBattle('s1', battle);
    expect(load().recallInitialBattle('s1')).toEqual(battle);
  });

  it('ignores a missing battle and an incomplete stored one', () => {
    const mod = load();
    mod.rememberInitialBattle('s1', null);
    expect(mod.recallInitialBattle('s1')).toBeNull();
    win.window!.sessionStorage!.setItem('lor.battle.s2', JSON.stringify({ left: battle.left }));
    expect(load().recallInitialBattle('s2')).toBeNull();
  });
});
