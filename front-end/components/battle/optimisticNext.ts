import type { BattleCandidates, PreviewNextResponse } from '@/lib/api';

// Solo play shows the next battle as soon as a card is swiped away, instead of
// waiting for /battles/finish. The battle shown is the one /preview-next
// predicted, whose photos are already loaded; the server serves that same
// challenger when it resolves the battle, so the two normally agree. The
// battle screen confirms against the server's answer and corrects or rolls
// back when they do not.

/** A preview, remembered with the pair it was asked for. */
export type StoredPreview = {
  leftId: string;
  rightId: string;
  preview: PreviewNextResponse;
};

/**
 * Lays out the next battle as the screen shows it: the winner stays on the
 * side it won on and the challenger takes the other. The server always puts
 * the winner on the left.
 */
export function orientNextBattle(next: BattleCandidates, previous: BattleCandidates, winnerId: string): BattleCandidates {
  if (previous.right.itemId === winnerId) {
    return { left: next.right, right: next.left };
  }
  return next;
}

/**
 * The battle to show now that `winnerId` has won `battle`, from the stored
 * preview, or null when there is no usable prediction: no preview, one for a
 * different pair, none for this winner, or a challenger that is one of the
 * pair.
 */
export function predictNextBattle(
  stored: StoredPreview | null,
  battle: BattleCandidates,
  winnerId: string,
): BattleCandidates | null {
  if (!stored || stored.leftId !== battle.left.itemId || stored.rightId !== battle.right.itemId) {
    return null;
  }
  const leftWon = winnerId === battle.left.itemId;
  if (!leftWon && winnerId !== battle.right.itemId) {
    return null;
  }
  const predicted = leftWon ? stored.preview.ifLeftWins : stored.preview.ifRightWins;
  const challenger = predicted?.right;
  if (!predicted || predicted.left.itemId !== winnerId || !challenger?.itemId) {
    return null;
  }
  if (challenger.itemId === battle.left.itemId || challenger.itemId === battle.right.itemId) {
    return null;
  }
  // The winner's card stays as it is on screen rather than the preview's copy.
  const winner = leftWon ? battle.left : battle.right;
  return orientNextBattle({ left: winner, right: challenger }, battle, winnerId);
}

/** Whether two battles show the same two items in the same places. */
export function sameBattle(a: BattleCandidates | null, b: BattleCandidates | null): boolean {
  if (!a || !b) return a === b;
  return a.left.itemId === b.left.itemId && a.right.itemId === b.right.itemId;
}

/** Thrown for a queued task dropped because one before it failed. */
export class SupersededError extends Error {
  constructor() {
    super('superseded by an earlier failure');
    this.name = 'SupersededError';
  }
}

/**
 * Runs tasks one at a time, in the order given. A swipe can now be made before
 * the previous one is saved, and the server must record battles in order: each
 * one's next pick depends on the last. When a task fails, every task already
 * queued behind it is dropped with SupersededError, since it was made from a
 * battle that never got saved.
 */
export function createSerialQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  let generation = 0;
  return {
    run<T>(task: () => Promise<T>): Promise<T> {
      const queuedAt = generation;
      const result = tail.then(() => {
        if (queuedAt !== generation) {
          throw new SupersededError();
        }
        return task();
      });
      tail = result.catch((error) => {
        if (!(error instanceof SupersededError)) {
          generation += 1;
        }
      });
      return result;
    },
    /** Settles once everything queued so far has finished, failed or not. */
    idle(): Promise<void> {
      return tail.then(() => undefined);
    },
  };
}
