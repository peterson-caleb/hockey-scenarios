import { describe, expect, it } from 'vitest';
import { addStepAfter, boardActors, boardPuck, holdMs, newBoard, PUCK_FT_PER_S, setStep, stepTimes, type Step } from '../src/core/board';
import type { XY } from '../src/core/types';

const two = (edit: (a: Step, b: Step) => [Step, Step]) => {
  let b = addStepAfter(newBoard('t'), 'play', 0);
  const [s0, s1] = edit(b.play[0], b.play[1]);
  b = setStep(b, 'play', 0, s0);
  b = setStep(b, 'play', 1, s1);
  return b.play;
};

describe('board motion', () => {
  it('a pass travels at puck speed, not over the whole step', () => {
    const steps = two((a, b) => [{ ...a, puck: { holder: 'D1' } }, { ...b, puck: { holder: 'D2' } }]);
    const times = stepTimes(steps);
    // D1 (60,55) to D2 (25,55) is 35 ft: 35 ft / 35 ft/s = 1000 ms, plus 300 ms = 1300 ms.
    expect(PUCK_FT_PER_S).toBe(35);
    expect(times[1]).toBe(1300);
    const mid = boardPuck(steps, times, 500);
    expect(mid?.holder).toBeNull();
    expect(mid!.xy[0]).toBeCloseTo(42.5, 0);
    expect(boardPuck(steps, times, 1050)?.holder).toBe('D2');
  });

  it('a dump gets to its spot early and sits there', () => {
    const steps = two((a, b) => [
      { ...a, puck: { holder: 'C' } },
      { ...b, pos: { ...b.pos, D1: [70, 20] }, puck: { xy: [74, 8] } },
    ]);
    const times = stepTimes(steps);
    // C (42.5,64) to (74,8) is about 64.3 ft: 64.3 / 35 = about 1.84 s of flight inside a longer skating step.
    expect(times[1]).toBeGreaterThan(1900);
    expect(boardPuck(steps, times, 1900)?.xy).toEqual([74, 8]);
  });

  it('a loose puck waits until the skater reaches it', () => {
    const steps = two((a, b) => [
      { ...a, pos: { ...a.pos, D1: [60, 55] }, puck: { xy: [70, 12] } },
      { ...b, pos: { ...b.pos, D1: [71, 13] }, puck: { holder: 'D1' } },
    ]);
    const times = stepTimes(steps);
    expect(boardPuck(steps, times, times[1] * 0.5)?.xy).toEqual([70, 12]);
    expect(boardPuck(steps, times, times[1])?.holder).toBe('D1');
  });

  it('players hit every step exactly, keep moving through it, and do not overshoot', () => {
    let b = addStepAfter(addStepAfter(newBoard('t'), 'play', 0), 'play', 1);
    const path: XY[] = [[20, 20], [40, 20], [60, 20]];
    path.forEach((p, i) => (b = setStep(b, 'play', i, { ...b.play[i], pos: { ...b.play[i].pos, C: p } })));
    const steps = b.play;
    const times = stepTimes(steps);
    const at = (t: number) => boardActors(steps, times, ['C', 'G'], t);
    expect(at(times[1]).C).toEqual([40, 20]);
    expect(at(times[1] / 2).G).toEqual([42.5, 13]);
    // Moving through step 2: 100 ms either side covers about the same ground.
    const before = 40 - at(times[1] - 100).C[0];
    const after = at(times[1] + 100).C[0] - 40;
    expect(before).toBeGreaterThan(0.5);
    expect(Math.abs(before - after)).toBeLessThan(0.3);
    let lastX = 0;
    for (let t = 0; t <= times[2]; t += 50) {
      const x = at(t).C[0];
      expect(x).toBeGreaterThanOrEqual(lastX - 1e-9);
      expect(x).toBeLessThanOrEqual(60 + 1e-9);
      lastX = x;
    }
  });

  it('play holds on each step long enough to read its callout', () => {
    expect(holdMs({ ...newBoard('t').play[0], caption: '' })).toBe(400);
    expect(holdMs({ ...newBoard('t').play[0], caption: 'Go' })).toBe(1200);
    // 40 characters: 500 ms + 40 x 40 ms = 2100 ms.
    expect(holdMs({ ...newBoard('t').play[0], caption: 'x'.repeat(40) })).toBe(2100);
    expect(holdMs({ ...newBoard('t').play[0], caption: 'x'.repeat(200) })).toBe(4000);
  });

  it('a player who turns back stops at the turn', () => {
    let b = addStepAfter(addStepAfter(newBoard('t'), 'play', 0), 'play', 1);
    const path: XY[] = [[20, 20], [60, 20], [20, 22]];
    path.forEach((p, i) => (b = setStep(b, 'play', i, { ...b.play[i], pos: { ...b.play[i].pos, C: p } })));
    const times = stepTimes(b.play);
    for (let t = 0; t <= times[2]; t += 25) expect(boardActors(b.play, times, ['C'], t).C[0]).toBeLessThanOrEqual(60 + 1e-9);
  });
});
