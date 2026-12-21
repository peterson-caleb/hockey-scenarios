import { describe, expect, it } from 'vitest';
import {
  addPlayer,
  addStepAfter,
  boardDrill,
  labelsOf,
  lineTrack,
  mistakes,
  newBoard,
  relabel,
  removePlayer,
  removeStep,
  rightFrom,
  playFromRight,
  setStep,
  setView,
  stepTimes,
} from '../src/core/board';
import { facingKeys } from '../src/core/facing';
import { insideBoards, markings } from '../src/core/rink';
import { samplePuck } from '../src/core/timeline';
import { EXAMPLE_BOARDS } from '../src/drills/boards';

describe('coach board', () => {
  it('starts 5 on 5 with D1 and D2 on both teams', () => {
    const b = newBoard('t');
    expect(b.players).toHaveLength(11);
    const labels = b.players.map((p) => `${p.team}:${p.label}`);
    expect(labels).toContain('home:D1');
    expect(labels).toContain('away:D1');
    expect(new Set(b.players.map((p) => p.id)).size).toBe(11);
    const d = boardDrill(b);
    expect(d.teams.home).toHaveLength(6);
    expect(d.teams.away).toHaveLength(5);
  });

  it('labels only need to be unique within a team', () => {
    const b = newBoard('t');
    expect(relabel(b, 'C', 'D1')).toBeNull();
    const ok = relabel(b, 'xF1', 'c');
    expect(ok && labelsOf(ok).xF1).toBe('C');
    expect(relabel(b, 'C', '  ')).toBeNull();
  });

  it('a new step copies the picture without drawings or callout', () => {
    let b = newBoard('t');
    b = setStep(b, 'play', 0, { ...b.play[0], caption: 'hi', marks: [{ id: 'm', kind: 'x', color: 'red', pts: [[1, 1]] }] });
    b = addStepAfter(b, 'play', 0);
    expect(b.play).toHaveLength(2);
    expect(b.play[1].pos).toEqual(b.play[0].pos);
    expect(b.play[1].marks).toEqual([]);
    expect(b.play[1].caption).toBe('');
    expect(removeStep(removeStep(b, 'play', 0), 'play', 0).play).toHaveLength(1);
  });

  it('moving a player carries forward to later steps where they had not moved yet', () => {
    let b = addStepAfter(addStepAfter(newBoard('t'), 'play', 0), 'play', 1);
    b = setStep(b, 'play', 2, { ...b.play[2], pos: { ...b.play[2].pos, C: [10, 10] } });
    b = setStep(b, 'play', 0, { ...b.play[0], pos: { ...b.play[0].pos, C: [30, 30], D1: [70, 20] } });
    expect(b.play[1].pos.C).toEqual([30, 30]);
    expect(b.play[2].pos.C).toEqual([10, 10]);
    expect(b.play[2].pos.D1).toEqual([70, 20]);
  });

  it('a pass between steps moves the puck from passer to receiver', () => {
    let b = addStepAfter(newBoard('t'), 'play', 0);
    b = setStep(b, 'play', 0, { ...b.play[0], puck: { holder: 'D1' } });
    b = setStep(b, 'play', 1, { ...b.play[1], puck: { holder: 'D2' } });
    const tr = lineTrack(b.play);
    const [t0, t1] = stepTimes(b.play);
    const mid = samplePuck(tr, (t0 + t1) / 2);
    expect(mid?.holder).toBeNull();
    expect(mid!.xy[0]).toBeCloseTo((60 + 25) / 2, 0);
    expect(samplePuck(tr, t1)?.holder).toBe('D2');
  });

  it('the right way copies the play through a step and compare finds who was out of place', () => {
    const ex = EXAMPLE_BOARDS[0];
    const r = rightFrom({ ...ex, right: null }, 2);
    expect(r.right).toHaveLength(3);
    expect(mistakes(r, 2)).toEqual([]);
    const miss = mistakes(ex, 3);
    expect(miss.map((m) => m.id)).toEqual(['C']);
    expect(miss[0].wrong).toEqual([60, 28]);
    expect(miss[0].right).toEqual([28, 24]);
    expect(mistakes(ex, 4)).toEqual([]);
  });

  it('removing a player drops them everywhere and leaves a held puck loose where they stood', () => {
    let b = setStep(newBoard('t'), 'play', 0, { ...newBoard('t').play[0], puck: { holder: 'C' } });
    b = rightFrom(b, 0);
    b = removePlayer(b, 'C');
    expect(b.players.some((p) => p.id === 'C')).toBe(false);
    expect(b.play[0].pos.C).toBeUndefined();
    expect(b.right![0].pos.C).toBeUndefined();
    expect(b.play[0].puck).toEqual({ xy: [42.5, 64] });
  });

  it('adds players with team unique labels and internal ids', () => {
    const { board, id } = addPlayer(newBoard('t'), 'away', [40, 40]);
    const p = board.players.find((x) => x.id === id)!;
    expect(p.team).toBe('away');
    expect(board.players.filter((x) => x.team === 'away' && x.label === p.label)).toHaveLength(1);
    expect(board.play[0].pos[id]).toEqual([40, 40]);
  });

  it('half ice pulls players past center back to the red line', () => {
    let b = setView(newBoard('t'), 'full');
    b = setStep(b, 'play', 0, { ...b.play[0], pos: { ...b.play[0].pos, C: [40, 150] } });
    b = setView(b, 'half');
    expect(b.play[0].pos.C).toEqual([40, 99]);
  });

  it('facing works on board drills', () => {
    const ex = EXAMPLE_BOARDS[0];
    const d = boardDrill(ex);
    const keys = facingKeys(d, lineTrack(ex.play), ex.players.map((p) => p.id));
    expect(keys).toHaveLength(4);
    expect(keys[1].face.D1).toBe(70);
  });

  it('the 2nd blue view shows our end through their blue line', () => {
    const d = boardDrill({ ...newBoard('t'), view: 'breakout' });
    expect(d.rink.lengthFt).toBe(135);
    const m = markings(d.rink);
    expect(m.blueLines.sort((a, b) => a - b)).toEqual([75, 125]);
    expect(m.centerLine).toBe(100);
    expect(m.goalLines).toEqual([11]);
    expect(insideBoards(d.rink, [42.5, 134])).toBe(true);
    expect(insideBoards(d.rink, [2, 134])).toBe(true);
    expect(insideBoards(d.rink, [2, 2])).toBe(false);
  });

  it('switching to a smaller view pulls players back onto the ice', () => {
    let b = setView(newBoard('t'), 'full');
    b = setStep(b, 'play', 0, { ...b.play[0], pos: { ...b.play[0].pos, C: [40, 170] } });
    expect(setView(b, 'breakout').play[0].pos.C).toEqual([40, 134]);
    expect(setView(setView(b, 'breakout'), 'full').play[0].pos.C).toEqual([40, 134]);
  });

  it('the example right way reaches their blue line with everyone on the ice', () => {
    const ex = EXAMPLE_BOARDS[0];
    const d = boardDrill(ex);
    expect(ex.view).toBe('breakout');
    const last = ex.right![ex.right!.length - 1];
    expect(last.puck?.holder).toBe('LW');
    expect(last.pos.LW[1]).toBeGreaterThan(125);
    for (const s of [...ex.play, ...ex.right!]) for (const [id, p] of Object.entries(s.pos)) expect(insideBoards(d.rink, p), id).toBe(true);
  });
  it('copies the right way into what happened, as its own copy', () => {
    const ex = EXAMPLE_BOARDS[0];
    const b = playFromRight(ex);
    expect(b.play).toEqual(ex.right);
    expect(b.play).not.toBe(ex.right);
    b.play[0].pos.C = [1, 1];
    expect(b.right![0].pos.C).not.toEqual([1, 1]);
  });
});
