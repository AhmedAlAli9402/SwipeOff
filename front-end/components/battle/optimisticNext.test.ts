import type { BattleCandidates, ChoiceItem } from '@/lib/api';
import {
  createSerialQueue,
  orientNextBattle,
  predictNextBattle,
  sameBattle,
  StoredPreview,
  SupersededError,
} from '@/components/battle/optimisticNext';

const item = (id: string, title = id): ChoiceItem => ({ domain: 'restaurants', itemId: id, title });
const battle: BattleCandidates = { left: item('A'), right: item('B') };
const stored: StoredPreview = {
  leftId: 'A',
  rightId: 'B',
  preview: {
    ifLeftWins: { left: item('A', 'server copy'), right: item('C') },
    ifRightWins: { left: item('B'), right: item('D') },
  },
};

describe('orientNextBattle', () => {
  it('keeps the winner on the side it won on', () => {
    const next = { left: item('B'), right: item('D') };
    expect(orientNextBattle(next, battle, 'B')).toEqual({ left: item('D'), right: item('B') });
    expect(orientNextBattle({ left: item('A'), right: item('C') }, battle, 'A')).toEqual({ left: item('A'), right: item('C') });
  });
});

describe('predictNextBattle', () => {
  it('uses the prediction for the winner, laid out as shown', () => {
    expect(predictNextBattle(stored, battle, 'A')).toEqual({ left: battle.left, right: item('C') });
    expect(predictNextBattle(stored, battle, 'B')).toEqual({ left: item('D'), right: battle.right });
  });

  it('keeps the winner card from the screen, not the preview copy', () => {
    expect(predictNextBattle(stored, battle, 'A')?.left).toBe(battle.left);
  });

  it('has nothing without a preview for this pair', () => {
    expect(predictNextBattle(null, battle, 'A')).toBeNull();
    expect(predictNextBattle({ ...stored, leftId: 'X' }, battle, 'A')).toBeNull();
    // The same two items the other way round are a different battle on screen.
    expect(predictNextBattle(stored, { left: item('B'), right: item('A') }, 'A')).toBeNull();
  });

  it('has nothing for a winner not in the battle or without a prediction', () => {
    expect(predictNextBattle(stored, battle, 'Z')).toBeNull();
    expect(predictNextBattle({ ...stored, preview: { ifLeftWins: stored.preview.ifLeftWins } }, battle, 'B')).toBeNull();
  });

  it('refuses a challenger that is one of the pair, or a prediction for another winner', () => {
    const selfMatch = { ...stored, preview: { ifLeftWins: { left: item('A'), right: item('B') } } };
    expect(predictNextBattle(selfMatch, battle, 'A')).toBeNull();
    const wrongWinner = { ...stored, preview: { ifLeftWins: { left: item('Q'), right: item('C') } } };
    expect(predictNextBattle(wrongWinner, battle, 'A')).toBeNull();
  });
});

describe('sameBattle', () => {
  it('compares items and places', () => {
    expect(sameBattle(battle, { left: item('A', 'other'), right: item('B') })).toBe(true);
    expect(sameBattle(battle, { left: item('B'), right: item('A') })).toBe(false);
    expect(sameBattle(battle, null)).toBe(false);
    expect(sameBattle(null, null)).toBe(true);
  });
});

describe('createSerialQueue', () => {
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };

  it('runs tasks one at a time, in order', async () => {
    const queue = createSerialQueue();
    const first = deferred<string>();
    const started: string[] = [];
    const a = queue.run(() => { started.push('a'); return first.promise; });
    const b = queue.run(async () => { started.push('b'); return 'b'; });
    await Promise.resolve();
    expect(started).toEqual(['a']);
    first.resolve('a');
    await expect(a).resolves.toBe('a');
    await expect(b).resolves.toBe('b');
    expect(started).toEqual(['a', 'b']);
  });

  it('drops what was queued behind a failure, then carries on', async () => {
    const queue = createSerialQueue();
    const first = deferred<string>();
    const ran: string[] = [];
    const a = queue.run(() => first.promise);
    const b = queue.run(async () => { ran.push('b'); return 'b'; });
    const c = queue.run(async () => { ran.push('c'); return 'c'; });
    first.reject(new Error('offline'));
    await expect(a).rejects.toThrow('offline');
    await expect(b).rejects.toBeInstanceOf(SupersededError);
    await expect(c).rejects.toBeInstanceOf(SupersededError);
    expect(ran).toEqual([]);

    await expect(queue.run(async () => 'retry')).resolves.toBe('retry');
  });

  it('settles idle after everything queued, failures included', async () => {
    const queue = createSerialQueue();
    const first = deferred<string>();
    void queue.run(() => first.promise).catch(() => {});
    let idle = false;
    const waiting = queue.idle().then(() => { idle = true; });
    await Promise.resolve();
    expect(idle).toBe(false);
    first.reject(new Error('x'));
    await waiting;
    expect(idle).toBe(true);
  });
});
