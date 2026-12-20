import { describe, expect, it } from 'vitest';
import sample from '../src/drills/corner-read.json';
import { gradeMove } from '../src/core/grade';
import { CORNER_REFERENCE } from '../src/core/reference';
import { mirrorDrill, mirrorPoint } from '../src/core/mirror';
import { insideBoards } from '../src/core/rink';
import { balancedBlocks, makeSelector, shuffledRounds, weighted } from '../src/core/selection';
import { buildTrack, durationForSpeed, pathLength, pointAlong, sampleActors, samplePuck } from '../src/core/timeline';
import type { Drill, Frame, XY } from '../src/core/types';
import { parseDrillText, validateDrill } from '../src/core/validate';

const drill = sample as unknown as Drill;
const clone = (): Drill => JSON.parse(JSON.stringify(drill));
const seeded = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

const REFERENCE = CORNER_REFERENCE;

const grade = (d: Drill, branch: string, p: XY) => {
  const r = gradeMove(d, d.branches.find((b) => b.id === branch)!.read, p);
  return r.valid ? r.grade : null;
};

describe('sample drill', () => {
  it('passes validation', () => {
    const v = validateDrill(drill);
    expect(v.errors).toEqual([]);
    expect(v.ok).toBe(true);
  });
});

describe('T05 grading, page 8 reference cases', () => {
  const m = mirrorDrill(drill);
  for (const c of REFERENCE) {
    it(`${c.reason} (${c.tap}) normal orientation`, () => {
      expect(grade(drill, 'win', c.tap)).toBe(c.win);
      expect(grade(drill, 'loss', c.tap)).toBe(c.loss);
    });
    it(`${c.reason} (${c.tap}) mirrored x -> 85 - x`, () => {
      const p = mirrorPoint(drill, c.tap);
      expect(grade(m, 'win', p)).toBe(c.win);
      expect(grade(m, 'loss', p)).toBe(c.loss);
    });
  }
  it('rejects taps outside the boards without a grade', () => {
    for (const p of [[-1, 50], [86, 50], [42, 101], [1, 1], [84, 1]] as XY[]) {
      expect(gradeMove(drill, drill.branches[0].read, p)).toEqual({ valid: false, reason: 'outside-boards' });
    }
  });
  it('half rink has rounded corners at the defended end only', () => {
    expect(insideBoards(drill.rink, [1, 1])).toBe(false);
    expect(insideBoards(drill.rink, [1, 99])).toBe(true);
    expect(insideBoards(drill.rink, [42.5, 0])).toBe(true);
  });
  it('mirror twice returns the original drill', () => {
    expect(mirrorDrill(mirrorDrill(drill))).toEqual(drill);
  });
});

describe('motion', () => {
  it('spec 05 example: 12 ft route at 8 ft/s takes 1.5 s; halfway is 6 ft along the bend', () => {
    const route: XY[] = [[0, 0], [8, 0], [8, 4]]; // 8 ft then 4 ft around a corner
    expect(pathLength(route)).toBe(12);
    expect(durationForSpeed(route, 8)).toBe(1500);
    expect(pointAlong(route, 0.5)).toEqual([6, 0]);
    expect(pointAlong(route, 0.75)).toEqual([8, 1]);
  });
  it('samples drawn routes stored on the arrival frame', () => {
    const track: Frame[] = [
      { ms: 0, xy: { C: [0, 0] } },
      { ms: 1500, xy: { C: [8, 4] }, routes: { C: [[8, 0]] } },
    ];
    expect(sampleActors(track, ['C'], 750).C).toEqual([6, 0]);
    expect(sampleActors(track, ['C'], 2000).C).toEqual([8, 4]); // hold after last
  });
  it('C reaches (56, 32) at 1.4 s and holds to the pause', () => {
    for (const b of ['win', 'loss']) {
      const t = buildTrack(drill, b);
      expect(sampleActors(t, ['C'], 1400).C).toEqual([56, 32]);
      expect(sampleActors(t, ['C'], 2400).C).toEqual([56, 32]);
    }
  });
  it('loose puck moves in a straight line to the carrier at pickup', () => {
    const t = buildTrack(drill, 'win');
    expect(samplePuck(t, 1400)).toEqual({ xy: [75, 16], holder: null });
    expect(samplePuck(t, 1900)).toEqual({ xy: [74.5, 17.5], holder: null }); // halfway to D at (74, 19)
    expect(samplePuck(t, 2400)).toEqual({ xy: [74, 19], holder: 'D' });
    const l = buildTrack(drill, 'loss');
    expect(samplePuck(l, 2400)).toEqual({ xy: [71, 18], holder: 'F1' });
  });
  it('held puck follows the carrier during review', () => {
    const t = buildTrack(drill, 'win', 'model');
    expect(samplePuck(t, 3000)).toEqual({ xy: [74, 20.5], holder: 'D' });
  });
});

describe('T04 outcome selection', () => {
  it('spec default (shuffled rounds) gives 3 A and 3 B over six reps', () => {
    for (let s = 1; s < 50; s++) {
      const sel = shuffledRounds(['win', 'loss'], seeded(s));
      const seq = Array.from({ length: 6 }, () => sel.next());
      expect(seq.filter((x) => x === 'win').length).toBe(3);
    }
  });
  it('documents that the spec default forces strict alternation with two outcomes', () => {
    for (let s = 1; s < 50; s++) {
      const sel = shuffledRounds(['win', 'loss'], seeded(s));
      const seq = Array.from({ length: 6 }, () => sel.next());
      for (let i = 1; i < 6; i++) expect(seq[i]).not.toBe(seq[i - 1]);
    }
  });
  it('balanced blocks give 3 A and 3 B with runs no longer than 2', () => {
    let alternatingOnly = true;
    for (let s = 1; s < 50; s++) {
      const sel = balancedBlocks(['win', 'loss'], 3, 2, seeded(s));
      const seq = Array.from({ length: 12 }, () => sel.next());
      expect(seq.slice(0, 6).filter((x) => x === 'win').length).toBe(3);
      expect(seq.slice(6).filter((x) => x === 'win').length).toBe(3);
      for (let i = 2; i < 12; i++) expect(seq[i] === seq[i - 1] && seq[i] === seq[i - 2]).toBe(false);
      if (seq.some((x, i) => i > 0 && x === seq[i - 1])) alternatingOnly = false;
    }
    expect(alternatingOnly).toBe(false);
  });
  it('weighted mode ignores zero weights', () => {
    const d = clone();
    d.branches[1].weight = 0;
    const sel = weighted(d, seeded(3));
    expect(new Set(Array.from({ length: 50 }, () => sel.next()))).toEqual(new Set(['win']));
  });
  it('fixed mode always returns the forced outcome', () => {
    const sel = makeSelector(drill, 'fixed', 'loss');
    expect([sel.next(), sel.next()]).toEqual(['loss', 'loss']);
  });
});

describe('T07 import validation', () => {
  const errs = (d: unknown) => validateDrill(d).errors.map((e) => `${e.path}: ${e.message}`).join('\n');
  it('explains a newer schema', () => {
    expect(errs({ ...clone(), schemaVersion: 2 })).toMatch(/schema 2/);
  });
  it('blocks a puck held by a deleted player and names the event', () => {
    const d = clone();
    d.branches[0].frames[0].puck = { holder: 'D9' };
    expect(errs(d)).toMatch(/branches\[0\] \(win\)\.frames\[0\]\.puck\.holder/);
  });
  it('blocks time inversions', () => {
    const d = clone();
    d.branches[1].frames[0].ms = 1000;
    expect(errs(d)).toMatch(/branches\[1\] \(loss\)\.frames: Times must increase/);
  });
  it('blocks a model destination outside every preferred zone', () => {
    const d = clone();
    d.branches[0].review.model[0].xy.C = [30, 60];
    expect(errs(d)).toMatch(/Model destination/);
  });
  it('blocks two owners on one puck', () => {
    const d = clone();
    d.shared[1].puck = { holder: 'D', xy: [1, 1] };
    expect(errs(d)).toMatch(/both holder and xy/);
  });
  it('rejects files over 2 MB and malformed JSON', () => {
    expect(parseDrillText('{}', 3 * 1024 * 1024).result.ok).toBe(false);
    expect(parseDrillText('{bad', 4).result.errors[0].message).toMatch(/Not valid JSON/);
  });
});
