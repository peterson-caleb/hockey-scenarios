import { describe, expect, it } from 'vitest';
import { angleTo, facingKeys, lerpAngle, sampleFacing, stickOffset, upIce } from '../src/core/facing';
import { mirrorDrill } from '../src/core/mirror';
import { cloneMoment, compilePlay, lineup5v5, newPlay } from '../src/core/play';
import { samplePuck } from '../src/core/timeline';
import type { Frame } from '../src/core/types';
import { validateDrill } from '../src/core/validate';

describe('facing', () => {
  const drill = compilePlay(lineup5v5(newPlay('f')));
  it('uses screen angles: 0 right, 90 down the screen', () => {
    expect(angleTo([0, 0], [10, 0])).toBe(0);
    expect(angleTo([0, 0], [0, 10])).toBe(90);
    expect(angleTo([0, 0], [-10, 0])).toBe(180);
  });
  it('turns the short way round', () => {
    expect(lerpAngle(350, 10, 0.5)).toBeCloseTo(0);
    expect(lerpAngle(10, 350, 0.25)).toBeCloseTo(5);
  });
  it('faces our team up ice and theirs toward our net with no puck', () => {
    expect(upIce(drill, 'C')).toBe(90);
    expect(upIce(drill, 'F1')).toBe(270);
  });
  it('looks at the puck, and the carrier looks where they skate', () => {
    const track: Frame[] = [
      { ms: 0, xy: { C: [40, 40], D1: [60, 20] }, puck: { holder: 'D1' } },
      { ms: 1000, xy: { C: [40, 40], D1: [70, 20] }, puck: { holder: 'D1' } },
    ];
    const keys = facingKeys(drill, track, ['C', 'D1']);
    expect(keys[1].face.D1).toBe(0); // skated right
    expect(keys[1].face.C).toBeCloseTo(angleTo([40, 40], [70, 20]));
  });
  it('a skater who moved looks where they skated, a goalie always watches the puck', () => {
    const track: Frame[] = [
      { ms: 0, xy: { C: [40, 60], G: [42.5, 13], D1: [60, 20] }, puck: { holder: 'D1' } },
      { ms: 1000, xy: { C: [40, 40], G: [42.5, 13], D1: [60, 20] }, puck: { holder: 'D1' } },
    ];
    const keys = facingKeys(drill, track, ['C', 'G', 'D1']);
    expect(keys[1].face.C).toBe(270); // skated up the screen, so looks up the screen
    expect(keys[1].face.G).toBeCloseTo(angleTo([42.5, 13], [60, 20]));
    expect(keys[0].face.C).toBeCloseTo(angleTo([40, 60], [60, 20])); // standing at the start: watches the puck
  });
  it('a set facing wins over auto and blends between frames', () => {
    const track: Frame[] = [
      { ms: 0, xy: { C: [40, 40] }, face: { C: 0 } },
      { ms: 1000, xy: { C: [40, 40] }, face: { C: 90 } },
    ];
    const keys = facingKeys(drill, track, ['C']);
    expect(sampleFacing(keys, ['C'], 500).C).toBeCloseTo(45);
  });
  it('puts a carried puck on the stick in front of the carrier', () => {
    const track: Frame[] = [{ ms: 0, xy: { D1: [60, 20] }, puck: { holder: 'D1' }, face: { D1: 90 } }];
    const keys = facingKeys(drill, track, ['D1']);
    const o = stickOffset(90);
    const s = samplePuck(track, 0, (_p, id, ms) => stickOffset(sampleFacing(keys, [id], ms)[id]))!;
    expect(s.xy[0]).toBeCloseTo(60 + o[0]);
    expect(s.xy[1]).toBeCloseTo(20 + o[1]);
    expect(s.xy[1]).toBeGreaterThan(20); // in front when looking down the screen
  });
  it('mirrors facing with the rink', () => {
    const p = lineup5v5(newPlay('m'));
    p.moments[0].face = { C: 30 };
    p.moments.push(cloneMoment(p.moments[0]));
    const m = mirrorDrill(compilePlay(p));
    expect(m.shared[0].face!.C).toBe(150);
  });
  it('keeps set facing in the compiled drill and the drill stays valid', () => {
    const p = lineup5v5(newPlay('v'));
    p.moments[0].face = { D1: 120 };
    p.moments.push(cloneMoment(p.moments[0]));
    p.versions.push({ key: 'a', name: 'A', moment: cloneMoment(p.moments[1]), answer: [50, 40], good: 'g', close: 'c', wrong: 'w' });
    p.title = 't';
    p.setup = 's';
    const d = compilePlay(p);
    expect(d.shared[1].face).toEqual({ D1: 120 });
    expect(validateDrill(d).ok).toBe(true);
  });
});
