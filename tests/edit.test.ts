import { describe, expect, it } from 'vitest';
import sample from '../src/drills/corner-read.json';
import {
  addActor,
  addBranch,
  addTarget,
  applyRoute,
  blankDrill,
  buildContrast,
  moveSplit,
  patchBranch,
  removeActor,
  removeActorKey,
  renameActor,
  renameBranch,
  setActorAt,
  setPause,
  setPuckAt,
  type EditResult,
  type Lane,
} from '../src/core/edit';
import { actorIds, buildTrack, sampleActors } from '../src/core/timeline';
import type { Drill, XY } from '../src/core/types';
import { validateDrill } from '../src/core/validate';

const ref = sample as unknown as Drill;
const ok = (r: EditResult): Drill => {
  if (!r.ok) throw new Error(r.error);
  return r.drill;
};
const SHARED: Lane = { branchId: null, review: 'model' };
const lane = (id: string): Lane => ({ branchId: id, review: 'model' });

function placeAll(d: Drill, l: Lane, t: number, xy: Record<string, XY>) {
  for (const [id, p] of Object.entries(xy)) d = ok(setActorAt(d, l, id, t, p));
  return d;
}

describe('spec 15 milestone: the editor reproduces Corner-Read.json', () => {
  it('builds the reference file from a blank board with editor operations only', () => {
    let d = blankDrill('half');
    d = { ...d, id: 'corner-read', title: ref.title, objective: ref.objective, setup: ref.setup, mirrorAllowed: true };
    d = ok(addActor(d, 'home', 'D', [60, 20]));
    d = ok(addActor(d, 'away', 'F1', [70, 30]));
    d = ok(addActor(d, 'away', 'F2', [40, 40]));
    d = placeAll(d, SHARED, 0, ref.shared[0].xy);
    d = ok(setPuckAt(d, SHARED, 0, { xy: [68, 9] }));
    d = ok(moveSplit(d, 1400));
    d = placeAll(d, SHARED, 1400, ref.shared[1].xy);
    d = ok(setPuckAt(d, SHARED, 1400, { xy: [75, 16] }));

    // Outcome A: our D wins. Blank outcome pauses 1.0 s after the split = 2.4 s.
    d = ok(renameBranch(d, d.branches[0].id, 'win'));
    expect(d.branches[0].read.ms).toBe(2400);
    const win = ref.branches[0];
    d = placeAll(d, lane('win'), 2400, win.frames[0].xy);
    d = ok(setPuckAt(d, lane('win'), 2400, { holder: 'D' }));
    d = patchBranch(d, 'win', (b) => Object.assign(b.read, { cue: 'D', prompt: win.read.prompt, fallback: win.read.fallback }));
    const a = addTarget(d, 'win', [64, 41]);
    d = patchBranch(a.drill, 'win', (b) => b.read.zones!.forEach((z, i) => (z.text = win.read.zones![i].text)));
    d = placeAll(d, lane('win'), 3600, win.review.model[0].xy);
    d = ok(setPuckAt(d, lane('win'), 3600, { holder: 'D' }));

    // Outcome B: copy A, then change who wins.
    const c = addBranch(d, 'win');
    d = ok(renameBranch(c.drill, c.id, 'loss'));
    const loss = ref.branches[1];
    d = placeAll(d, lane('loss'), 2400, loss.frames[0].xy);
    d = ok(setPuckAt(d, lane('loss'), 2400, { holder: 'F1' }));
    d = patchBranch(d, 'loss', (b) => {
      b.read.cue = 'F1';
      b.read.fallback = loss.read.fallback;
      b.read.zones = [];
    });
    const l = addTarget(d, 'loss', [45, 21]);
    d = patchBranch(l.drill, 'loss', (b) => b.read.zones!.forEach((z, i) => (z.text = loss.read.zones![i].text)));
    d = placeAll(d, lane('loss'), 3600, loss.review.model[0].xy);
    d = ok(setPuckAt(d, lane('loss'), 3600, { holder: 'F1' }));

    // Contrasts: each built from the other outcome's target.
    d = ok(buildContrast(d, 'win', 'loss'));
    d = ok(buildContrast(d, 'loss', 'win'));
    d = patchBranch(d, 'win', (b) => (b.review.contrast!.frames[0].caption = win.review.contrast!.frames[0].caption));
    d = patchBranch(d, 'loss', (b) => (b.review.contrast!.frames[0].caption = loss.review.contrast!.frames[0].caption));

    expect(validateDrill(d).errors).toEqual([]);
    expect([...d.teams.home].sort()).toEqual([...ref.teams.home].sort());
    expect([...d.teams.away].sort()).toEqual([...ref.teams.away].sort());
    const strip = (x: Drill) => ({ ...JSON.parse(JSON.stringify(x)), teams: null });
    expect(strip(d)).toEqual(strip(ref));
  });
});

describe('motion edits', () => {
  it('M6: a key inside a drawn route splits it and keeps both halves', () => {
    let d = blankDrill();
    d = ok(setActorAt(d, SHARED, 'C', 0, [10, 50]));
    const r = applyRoute(d, SHARED, 'C', 0, [[10, 50], [20, 50], [30, 50], [30, 60], [30, 70], [40, 70], [50, 70]], 10);
    d = ok(r);
    expect(r.ok && r.arrival).toBe(6000); // 60 ft / 10 ft/s
    expect(d.shared.find((f) => f.ms === 6000)!.routes?.C).toEqual([[30, 50], [30, 70]]);
    const before = sampleActors(d.shared, ['C'], 1000).C;
    d = ok(setActorAt(d, SHARED, 'C', 3000, [30, 60]));
    expect(d.shared.find((f) => f.ms === 3000)!.routes?.C).toEqual([[30, 50]]);
    expect(d.shared.find((f) => f.ms === 6000)!.routes?.C).toEqual([[30, 70]]);
    expect(sampleActors(d.shared, ['C'], 1000).C).toEqual(before);
    expect(sampleActors(d.shared, ['C'], 4500).C).toEqual([35, 70]); // 15 ft along the 30 ft second half
  });

  it('M2: a stroke toward an existing key snaps to it and keeps its time', () => {
    let d = blankDrill();
    d = ok(moveSplit(d, 2000));
    d = ok(setActorAt(d, SHARED, 'C', 2000, [42.5, 60]));
    const r = applyRoute(d, SHARED, 'C', 0, [[42.5, 40], [50, 50], [43, 59]], 10);
    d = ok(r);
    expect(r.ok && r.arrival).toBe(2000);
    expect(d.shared.find((f) => f.ms === 2000)!.xy.C).toEqual([42.5, 60]);
  });

  it('moving the split earlier keeps every outcome playing the same motion', () => {
    const d = ok(moveSplit(ref, 1000));
    expect(validateDrill(d).errors).toEqual([]);
    for (const b of ['win', 'loss'])
      for (let t = 0; t <= 3600; t += 100) {
        const x = sampleActors(buildTrack(ref, b, 'model'), actorIds(ref), t);
        const y = sampleActors(buildTrack(d, b, 'model'), actorIds(ref), t);
        for (const id of actorIds(ref)) {
          expect(y[id][0]).toBeCloseTo(x[id][0], 1);
          expect(y[id][1]).toBeCloseTo(x[id][1], 1);
        }
      }
  });

  it('an edit before the split inside an outcome changes the shared entry for all outcomes', () => {
    const d = ok(setActorAt(ref, lane('win'), 'F2', 700, [30, 30]));
    expect(d.shared.some((f) => f.ms === 700)).toBe(true);
    expect(d.branches.every((b) => b.frames.every((f) => f.ms > 1400))).toBe(true);
  });

  it('blocks a shared edit past the split when an outcome owns that time', () => {
    expect(setActorAt(ref, SHARED, 'C', 2400, [50, 50]).ok).toBe(false);
    expect(setActorAt(ref, SHARED, 'C', 2000, [50, 50]).ok).toBe(true); // extends the shared entry
  });

  it('pause cannot move before outcome movement or after review keys', () => {
    expect(setPause(ref, 'win', 2000).ok).toBe(false);
    expect(setPause(ref, 'win', 3600).ok).toBe(false);
    expect(setPause(ref, 'win', 2500).ok).toBe(true);
  });

  it('cannot remove a start position', () => {
    expect(removeActorKey(ref, SHARED, 'C', 0).ok).toBe(false);
  });
});

describe('roster edits', () => {
  it('renaming a player updates every reference', () => {
    const d = ok(renameActor(ref, 'F1', 'X9'));
    const s = JSON.stringify(d);
    expect(s).not.toMatch(/"F1"/);
    expect(d.branches[1].read.cue).toBe('X9');
    expect(validateDrill(d).ok).toBe(true);
  });
  it('blocks deleting a player used as a cue or puck carrier', () => {
    const r = removeActor(ref, 'F1');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/cue in "loss"/);
    expect(removeActor(ref, 'C').ok).toBe(false);
    expect(ok(removeActor(ref, 'F2')).teams.away).toEqual(['F1']);
  });
  it('limits the roster to 12', () => {
    let d = blankDrill();
    for (let i = 0; i < 10; i++) d = ok(addActor(d, 'away', `X${i}`, [40, 40]));
    expect(addActor(d, 'away', 'X99', [40, 40]).ok).toBe(false);
  });
});
