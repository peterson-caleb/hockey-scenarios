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
