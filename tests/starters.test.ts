import { describe, expect, it } from 'vitest';
import { STARTERS } from '../src/drills';
import { gradeMove, inArea } from '../src/core/grade';
import { mirrorDrill, mirrorPoint } from '../src/core/mirror';
import type { Drill, XY } from '../src/core/types';
import { validateDrill } from '../src/core/validate';

const byId = (id: string) => STARTERS.find((d) => d.id === id)!;
const g = (d: Drill, p: XY) => {
  const r = gradeMove(d, d.branches[0].read, p);
  return r.valid ? r.grade : null;
};

// [tap, expected grade, contrast plays]
const CASES: Record<string, [XY, number, boolean][]> = {
  'angle-wall': [
    [[74, 50], 2, false], // inside and ahead at the meeting point
    [[68, 54], 1, false], // inside but early
    [[79.5, 70], 0, true], // straight at the carrier
    [[45, 20], 0, false], // back to the net
  ],
  'support-carrier': [
    [[54, 56], 2, false], // beside and a little inside
    [[50, 64], 1, false], // a bit far
    [[67, 46], 0, true], // on top of the carrier
    [[45, 85], 0, false], // far up ice
  ],
};

describe('starter drills', () => {
  for (const d of STARTERS)
    it(`${d.id} passes import checks`, () => {
      expect(validateDrill(d).errors).toEqual([]);
    });
  for (const [id, cases] of Object.entries(CASES))
    for (const [tap, grade, contrast] of cases)
      it(`${id} tap (${tap}) grades ${grade} in both orientations`, () => {
        const d = byId(id);
        const m = mirrorDrill(d);
        expect(g(d, tap)).toBe(grade);
        expect(g(m, mirrorPoint(d, tap))).toBe(grade);
        expect(inArea(d.branches[0].review.contrast!.ifWithin, tap)).toBe(contrast);
      });
});

describe('breakout example', () => {
  const d = byId('breakout-read');
  const branch = (id: string) => d.branches.find((b) => b.id === id)!;
  it('is valid, 5 on 5 plus our goalie, every spot inside the boards', () => {
    expect(validateDrill(d).ok).toBe(true);
    expect(d.teams.home).toHaveLength(6);
    expect(d.teams.away).toHaveLength(5);
  });
  it('grades the center by version: low right when D1 beats F1, low left when the puck goes D to D', () => {
    const a = branch('d1-beats-f1');
    const b = branch('f1-pins-d1');
    const grade = (br: typeof a, p: XY) => {
      const r = gradeMove(d, br.read, p);
      return r.valid ? r.grade : null;
    };
    expect(grade(a, [60, 28])).toBe(2);
    expect(grade(a, [28, 24])).toBe(0);
    expect(grade(b, [28, 24])).toBe(2);
    expect(grade(b, [60, 28])).toBe(0);
    expect(inArea(b.review.contrast!.ifWithin, [60, 28])).toBe(true);
    expect(a.read.cue).toBe('D1');
    expect(b.read.cue).toBe('D2');
  });
});
