import { describe, expect, it } from 'vitest';
import { addStepAfter, boardActors, boardDrill, boardPuck, carrierOf, puckNote, holdMs, newBoard, passLine, PUCK_FT_PER_S, setStep, snapToBoards, stepTimes, type Step } from '../src/core/board';
import type { XY } from '../src/core/types';

const two = (edit: (a: Step, b: Step) => [Step, Step]) => {
  let b = addStepAfter(newBoard('t'), 'play', 0);
  const [s0, s1] = edit(b.play[0], b.play[1]);
  b = setStep(b, 'play', 0, s0);
  b = setStep(b, 'play', 1, s1);
  return b.play;
};

describe('board motion', () => {
  it('a pass travels at puck speed and meets the receiver as the step ends', () => {
    const steps = two((a, b) => [{ ...a, puck: { holder: 'D1' } }, { ...b, puck: { holder: 'D2' } }]);
    const times = stepTimes(steps);
    // D1 (60,55) to D2 (25,55) is 35 ft: 35 ft / 35 ft/s = 1000 ms, plus 300 ms = 1300 ms.
    expect(PUCK_FT_PER_S).toBe(35);
    expect(times[1]).toBe(1300);
    // Release at 1300 ms - 1000 ms = 300 ms, so D1 still has it at 200 ms.
    expect(boardPuck(steps, times, 200)?.holder).toBe('D1');
    const mid = boardPuck(steps, times, 800);
    expect(mid?.holder).toBeNull();
    expect(mid!.xy[0]).toBeCloseTo(42.5, 0);
    expect(boardPuck(steps, times, 1300)?.holder).toBe('D2');
  });

  it('a pass to a moving player lands where they end the step', () => {
    const steps = two((a, b) => [
      { ...a, puck: { holder: 'D1' } },
      { ...b, pos: { ...b.pos, C: [42.5, 100] }, puck: { holder: 'C' } },
    ]);
    const times = stepTimes(steps);
    const end = times[1];
    const before = boardPuck(steps, times, end - 30)!;
    expect(before.holder).toBeNull();
    expect(Math.hypot(before.xy[0] - 42.5, before.xy[1] - 100)).toBeLessThan(2);
  });

  it('a bank pass goes off the boards and meets the receiver in one step', () => {
    const via: XY = [1, 60];
    const steps = two((a, b) => [
      { ...a, puck: { holder: 'D2' } },
      { ...b, pos: { ...b.pos, C: [20, 90] }, puck: { holder: 'C' }, puckVia: via },
    ]);
    const times = stepTimes(steps);
    // D2 (25,55) to (1,60) is 24.5 ft, then to C (20,90) is 35.5 ft: 60.0 ft / 35 ft/s = 1714 ms of flight.
    const line = passLine(steps, 1)!;
    expect(line.kind).toBe('pass');
    expect(line.via).toEqual(via);
    let near = Infinity;
    for (let ms = 0; ms <= times[1]; ms += 10) {
      const q = boardPuck(steps, times, ms)!;
      near = Math.min(near, Math.hypot(q.xy[0] - via[0], q.xy[1] - via[1]));
    }
    expect(near).toBeLessThan(1);
    expect(boardPuck(steps, times, times[1])?.holder).toBe('C');
    const late = boardPuck(steps, times, times[1] - 20)!;
    expect(Math.hypot(late.xy[0] - 20, late.xy[1] - 90)).toBeLessThan(1.5);
  });

  it('a puck left on the boards then passed on flies to the receiver, not waits', () => {
    const steps = two((a, b) => [
      { ...a, puck: { xy: [1, 60] } },
      { ...b, pos: { ...b.pos, C: [20, 90] }, puck: { holder: 'C' } },
    ]);
    const times = stepTimes(steps);
    expect(passLine(steps, 1)?.kind).toBe('pass');
    const end = boardPuck(steps, times, times[1] - 20)!;
    expect(Math.hypot(end.xy[0] - 20, end.xy[1] - 90)).toBeLessThan(1.5);
  });

  it('snaps a bend point onto real boards only', () => {
    const half = boardDrill(newBoard('t')).rink;
    expect(snapToBoards(half, [3, 50])).toEqual({ xy: [1, 50], boards: true });
    expect(snapToBoards(half, [42.5, 3]).boards).toBe(true);
    expect(snapToBoards(half, [42.5, 3]).xy[1]).toBeCloseTo(1, 5);
    expect(snapToBoards(half, [30, 50]).boards).toBe(false);
    // The bottom edge of the half view is the red line, not boards.
    expect(snapToBoards(half, [42.5, 98]).boards).toBe(false);
    // A corner point lands on the curve, 1 ft inside it.
    const c = snapToBoards(half, [4, 4]);
    expect(c.boards).toBe(true);
    expect(c.xy[0]).toBeLessThan(10);
  });

  it('skaters get going right away instead of saving it for the end of the step', () => {
    const steps = two((a, b) => [a, { ...b, pos: { ...b.pos, C: [42.5, 24] } }]);
    const times = stepTimes(steps);
    const at = (f: number) => boardActors(steps, times, ['C'], times[1] * f).C;
    // C (42.5,64) to (42.5,24) is 40 ft from a stop to a stop.
    expect(64 - at(0.25)[1]).toBeGreaterThan(40 * 0.18);
    expect(64 - at(0.5)[1]).toBeCloseTo(20, 0);
    expect(at(1)).toEqual([42.5, 24]);
  });

  it('a loose puck left on a skater\'s stick rides with them', () => {
    // C at (42.5,64) with the puck loose 2 ft away; C skates to (30,100) and the puck is left loose 2 ft from there.
    const steps = two((a, b) => [
      { ...a, puck: { xy: [44, 63] } },
      { ...b, pos: { ...b.pos, C: [30, 100] }, puck: { xy: [31, 98] } },
    ]);
    const times = stepTimes(steps);
    expect(carrierOf(steps[0], steps[1])).toBe('C');
    expect(passLine(steps, 1)).toBeNull();
    expect(puckNote(steps, 1, (id) => id)).toBe('C skates it');
    for (const f of [0.25, 0.5, 0.75]) {
      const ms = times[1] * f;
      const c = boardActors(steps, times, ['C'], ms).C;
      const q = boardPuck(steps, times, ms)!;
      expect(Math.hypot(q.xy[0] - c[0], q.xy[1] - c[1])).toBeLessThan(2.5);
    }
    expect(boardPuck(steps, times, times[1])?.xy).toEqual([31, 98]);
  });

  it('counts a puck dropped just past the stick as on the skater', () => {
    // Puck 4.6 ft from C at the end, as when it is dropped a little past the stick.
    const steps = two((a, b) => [
      { ...a, puck: { xy: [44, 67] } },
      { ...b, pos: { ...b.pos, C: [30, 100] }, puck: { xy: [31, 104.5] } },
    ]);
    expect(carrierOf(steps[0], steps[1])).toBe('C');
  });

  it('a skater already on a loose puck takes it at once when they skate off with it', () => {
    const steps = two((a, b) => [
      { ...a, puck: { xy: [44, 68] } },
      { ...b, pos: { ...b.pos, C: [60, 100] }, puck: { holder: 'C' } },
    ]);
    const times = stepTimes(steps);
    expect(puckNote(steps, 1, (id) => id)).toBe('C skates it');
    const ms = times[1] * 0.3;
    const c = boardActors(steps, times, ['C'], ms).C;
    const q = boardPuck(steps, times, ms)!;
    expect(q.holder).toBe('C');
    expect(Math.hypot(q.xy[0] - c[0], q.xy[1] - c[1])).toBeLessThan(0.5);
  });

  it('a dump lands as the step ends, with the skaters', () => {
    const steps = two((a, b) => [
      { ...a, puck: { holder: 'C' } },
      { ...b, pos: { ...b.pos, D1: [70, 20] }, puck: { xy: [74, 8] } },
    ]);
    const times = stepTimes(steps);
    // D1 (60,55) to (70,20) is 36.4 ft at 12 ft/s, about 3.0 s; C (42.5,64) to (74,8) is 64.3 ft / 35 ft/s, about 1.84 s of flight.
    expect(times[1]).toBeGreaterThan(2900);
    const end = times[1];
    expect(boardPuck(steps, times, end - 2000)?.holder).toBe('C');
    const mid = boardPuck(steps, times, end - 900)!;
    expect(mid.holder).toBeNull();
    expect(Math.hypot(mid.xy[0] - 74, mid.xy[1] - 8)).toBeGreaterThan(20);
    expect(boardPuck(steps, times, end)?.xy).toEqual([74, 8]);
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
    expect(holdMs({ ...newBoard('t').play[0], caption: '' })).toBe(0);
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
