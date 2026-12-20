import type { Drill } from './types';

// Spec B3/B4 outcome selection. RNG is injectable so tests are repeatable.

export type SelectionMode = 'shuffled' | 'weighted' | 'balanced' | 'fixed';
export type Rng = () => number;

export interface Selector {
  next(): string;
}

export function enabledBranches(drill: Drill): string[] {
  return drill.branches.filter((b) => b.weight > 0).map((b) => b.id);
}

function shuffle<T>(arr: T[], rng: Rng): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Spec default: each enabled outcome once per round, no immediate repeat across
 * rounds when possible. Note: with exactly two outcomes this rule forces strict
 * alternation (ABABAB), so after rep 1 every outcome is predictable.
 */
export function shuffledRounds(ids: string[], rng: Rng = Math.random): Selector {
  let round: string[] = [];
  let last: string | null = null;
  return {
    next() {
      if (!round.length) {
        round = shuffle(ids, rng);
        if (round.length > 1 && round[0] === last) {
          const j = 1 + Math.floor(rng() * (round.length - 1));
          [round[0], round[j]] = [round[j], round[0]];
        }
      }
      last = round.shift()!;
      return last;
    },
  };
}

/** Spec B4: probability = weight / sum of positive weights. */
export function weighted(drill: Drill, rng: Rng = Math.random): Selector {
  const bs = drill.branches.filter((b) => b.weight > 0);
  const total = bs.reduce((s, b) => s + b.weight, 0);
  return {
    next() {
      let r = rng() * total;
      for (const b of bs) {
        r -= b.weight;
        if (r < 0) return b.id;
      }
      return bs[bs.length - 1].id;
    },
  };
}

/**
 * Trial alternative to the spec default: a block with each outcome `perBlock`
 * times, shuffled, rejecting orders with a run longer than `maxRun`. Six reps of
 * two outcomes still gives three of each (T04) without forced alternation.
 */
export function balancedBlocks(ids: string[], perBlock = 3, maxRun = 2, rng: Rng = Math.random): Selector {
  let block: string[] = [];
  let last: string | null = null;
  let run = 0;
  const ok = (seq: string[]) => {
    let prev = last;
    let r = run;
    for (const s of seq) {
      r = s === prev ? r + 1 : 1;
      if (r > maxRun) return false;
      prev = s;
    }
    return true;
  };
  return {
    next() {
      if (!block.length) {
        const base = ids.flatMap((id) => Array(perBlock).fill(id) as string[]);
        let cand = shuffle(base, rng);
        for (let i = 0; i < 200 && !ok(cand); i++) cand = shuffle(base, rng);
        block = cand;
      }
      const n = block.shift()!;
      run = n === last ? run + 1 : 1;
      last = n;
      return n;
    },
  };
}

export function fixed(id: string): Selector {
  return { next: () => id };
}

export function makeSelector(drill: Drill, mode: SelectionMode, fixedId?: string, rng: Rng = Math.random): Selector {
  const ids = enabledBranches(drill);
  if (!ids.length) throw new Error('No enabled outcomes');
  switch (mode) {
    case 'fixed':
      return fixed(fixedId && ids.includes(fixedId) ? fixedId : ids[0]);
    case 'weighted':
      return weighted(drill, rng);
    case 'balanced':
      return balancedBlocks(ids, 3, 2, rng);
    default:
      return shuffledRounds(ids, rng);
  }
}
