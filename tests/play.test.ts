import { describe, expect, it } from 'vitest';
import { gradeMove, inArea } from '../src/core/grade';
import { insideBoards } from '../src/core/rink';
import { autoDuration, cloneMoment, compilePlay, cueFor, missing, lineup5v5, newPlay, setMoment, tidyPlay, type Play } from '../src/core/play';
import { validateDrill } from '../src/core/validate';

/** The corner battle, built the way a coach would in the guided builder. */
function cornerPlay(): Play {
  const p = newPlay('test-corner');
  p.home = ['G', 'D', 'C'];
  p.away = ['F1', 'F2'];
  p.moments[0] = { pos: { G: [42.5, 13], D: [62, 19], C: [51, 40], F1: [72, 27], F2: [44, 42] }, puck: { xy: [68, 9] }, durMs: null };
  const m2 = cloneMoment(p.moments[0]);
  m2.pos = { G: [42.5, 13], D: [72, 14], C: [56, 32], F1: [77, 19], F2: [49, 35] };
  m2.puck = { xy: [75, 16] };
  p.moments.push(m2);
  const a = cloneMoment(m2);
  a.pos = { ...a.pos, D: [74, 19], F1: [78, 13], F2: [46, 36] };
  a.puck = { holder: 'D' };
  const b = cloneMoment(m2);
  b.pos = { ...b.pos, D: [77, 13], F1: [71, 18], F2: [46, 27] };
  b.puck = { holder: 'F1' };
  p.versions = [
    { key: 'a', name: 'We win', moment: a, answer: [64, 41], good: 'Our D has it. Give them a short pass.', close: 'That works.', wrong: 'Our D won it.' },
    { key: 'b', name: 'They win', moment: b, answer: [45, 21], good: 'They have it. Stay between their player and our net.', close: 'Close.', wrong: 'They won it.' },
  ];
  p.title = 'Corner battle';
  p.setup = 'You are the center. Watch who wins the puck.';
  return p;
}

describe('guided builder', () => {
  it('times moments from the longest move at 12 ft/s', () => {
    expect(autoDuration({ C: [0, 0] }, { C: [12, 0] })).toBe(1000);
    expect(autoDuration({ C: [0, 0] }, { C: [3, 0] })).toBe(500); // floor
    expect(autoDuration({ C: [0, 0] }, { C: [0, 0] })).toBe(1000); // nobody moved
    expect(autoDuration({ C: [0, 0] }, { C: [80, 0] })).toBe(4000); // cap
  });

  it('compiles the corner battle into a valid drill that grades the page 8 taps', () => {
    const p = cornerPlay();
    expect(missing(p)).toEqual([]);
    const d = compilePlay(p);
    expect(validateDrill(d).errors).toEqual([]);
    expect(d.branches.map((b) => b.id)).toEqual(['we-win', 'they-win']);
    const g = (i: number, x: number, y: number) => {
      const r = gradeMove(d, d.branches[i].read, [x, y]);
      return r.valid ? r.grade : null;
    };
    expect([g(0, 64, 41), g(0, 70, 41), g(0, 74, 41), g(0, 75, 41), g(0, 45, 21)]).toEqual([2, 2, 1, 0, 0]);
    expect([g(1, 64, 41), g(1, 45, 21)]).toEqual([0, 2]);
    // Contrast plays when the tap lands on the other version's target.
    expect(inArea(d.branches[1].review.contrast!.ifWithin, [64, 41])).toBe(true);
  });

  it('picks the new puck carrier as the cue', () => {
    const p = cornerPlay();
    expect(cueFor(p, p.versions[0])).toBe('D');
    expect(cueFor(p, p.versions[1])).toBe('F1');
  });

  it('lists what is missing in plain words', () => {
    const p = newPlay('x');
    expect(missing(p)[0]).toMatch(/Step 2/);
  });
});

describe('tidyPlay', () => {
  it('removes players on the ice that are not on the roster', () => {
    const p = newPlay('t');
    p.home.push('D1');
    p.moments[0].pos.D1 = [30, 40];
    p.moments[0].pos.D = [26, 33]; // orphan left behind by a rename
    p.moments[0].puck = { holder: 'D' };
    p.moments.push({ pos: { ...p.moments[0].pos }, puck: null, durMs: null });
    const t = tidyPlay(p);
    expect(t.moments.every((m) => !('D' in m.pos))).toBe(true);
    expect(t.moments[0].puck).toBeNull();
    expect(t.moments[0].pos.D1).toEqual([30, 40]);
    expect(Object.keys(compilePlay(p).shared[0].xy).sort()).toEqual(['C', 'D1', 'G']);
  });
  it('returns the same object when nothing is stray', () => {
    const p = newPlay('t');
    expect(tidyPlay(p)).toBe(p);
  });
});

describe('lineup5v5', () => {
  it('puts 5 skaters a side plus our goalie inside the boards and keeps the kid on C', () => {
    const p = lineup5v5(newPlay('t'));
    expect(p.home).toEqual(['G', 'D1', 'D2', 'LW', 'C', 'RW']);
    expect(p.away).toHaveLength(5);
    expect(p.role).toBe('C');
    const d = compilePlay(p);
    for (const xy of Object.values(d.shared[0].xy)) expect(insideBoards(d.rink, xy)).toBe(true);
  });
});

describe('setMoment carries edits forward', () => {
  const base = () => {
    const p = lineup5v5(newPlay('c'));
    p.moments.push(cloneMoment(p.moments[0]), cloneMoment(p.moments[0]));
    p.versions.push({ key: 'a', name: 'A', moment: cloneMoment(p.moments[2]), answer: null, good: '', close: '', wrong: '' });
    return p;
  };
  it('moves a player in every later move and version that still had the old spot', () => {
    const p = base();
    const next = { ...p.moments[0], pos: { ...p.moments[0].pos, F2: [62, 78] as [number, number] } };
    const q = setMoment(p, 0, next);
    expect(q.moments[1].pos.F2).toEqual([62, 78]);
    expect(q.moments[2].pos.F2).toEqual([62, 78]);
    expect(q.versions[0].moment.pos.F2).toEqual([62, 78]);
  });
  it('stops at the first move where the coach put the player somewhere else', () => {
    const p = base();
    p.moments[2].pos.F2 = [70, 30];
    p.versions[0].moment.pos.F2 = [70, 30];
    const q = setMoment(p, 0, { ...p.moments[0], pos: { ...p.moments[0].pos, F2: [62, 78] } });
    expect(q.moments[1].pos.F2).toEqual([62, 78]);
    expect(q.moments[2].pos.F2).toEqual([70, 30]);
    expect(q.versions[0].moment.pos.F2).toEqual([70, 30]);
  });
  it('carries who has the puck and where players look', () => {
    const p = base();
    const q = setMoment(p, 0, { ...p.moments[0], puck: { holder: 'F2' }, face: { D1: 45 } });
    expect(q.moments[2].puck).toEqual({ holder: 'F2' });
    expect(q.versions[0].moment.puck).toEqual({ holder: 'F2' });
    expect(q.moments[1].face).toEqual({ D1: 45 });
    const r = setMoment(q, 0, { ...q.moments[0], face: {} });
    expect(r.moments[2].face).toBeUndefined();
  });
  it('leaves earlier moves alone', () => {
    const p = base();
    const q = setMoment(p, 1, { ...p.moments[1], pos: { ...p.moments[1].pos, C: [50, 40] } });
    expect(q.moments[0].pos.C).toEqual(p.moments[0].pos.C);
    expect(q.moments[2].pos.C).toEqual([50, 40]);
  });
});
