import type { Grade, XY } from './types';

// Spec 12 session record. In memory only for the trial: no player identifier,
// never written into drill files.

export interface Attempt {
  key: string; // rep index + attempt number
  drillId: string;
  revision: number;
  rep: number;
  outcome: string;
  mirrored: boolean;
  /** Tap as displayed (oriented) and as canonical drill coordinates (mirror undone). */
  input: { shown: XY; canonical: XY } | null;
  grade: Grade | null; // null = unscored
  unscored?: 'skipped' | 'interrupted';
  attempt: number; // 1 = first answer
  firstAttemptKey: string | null; // retries link to the first attempt
  helpUsed: { replays: number; afterReveal: boolean; demo?: boolean };
  responseMs: number;
}

export interface SetSummary {
  reps: number;
  firstAttempts: Record<Grade, number>;
  byOutcome: Record<string, { reps: number; firstGood: number; firstAlso: number; firstLook: number }>;
  retries: number;
  unscored: { skipped: number; interrupted: number };
}

export function summarize(attempts: Attempt[]): SetSummary {
  const s: SetSummary = { reps: 0, firstAttempts: { 0: 0, 1: 0, 2: 0 }, byOutcome: {}, retries: 0, unscored: { skipped: 0, interrupted: 0 } };
  for (const a of attempts) {
    if (a.unscored) {
      s.unscored[a.unscored]++;
      continue;
    }
    if (a.attempt > 1) {
      s.retries++;
      continue;
    }
    s.reps++;
    s.firstAttempts[a.grade!]++;
    const o = (s.byOutcome[a.outcome] ??= { reps: 0, firstGood: 0, firstAlso: 0, firstLook: 0 });
    o.reps++;
    if (a.grade === 2) o.firstGood++;
    else if (a.grade === 1) o.firstAlso++;
    else o.firstLook++;
  }
  return s;
}
