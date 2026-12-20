import { RINK_PRESETS } from './rink';
import { actorIds, buildTrack, durationForSpeed, pathLength, sampleActors, samplePuck } from './timeline';
import type { Branch, CircleArea, Drill, Frame, PuckState, RinkView, XY, Zone } from './types';

// Pure editing operations for coach mode (spec sections 04 to 06). Every call
// returns a new drill; callers keep the old one for undo. Time decides which
// part of the file an edit lands in, so the editor never has to ask.

export const GRID_MS = 100;
export const snapMs = (t: number) => Math.max(0, Math.round(t / GRID_MS) * GRID_MS);

export type ReviewLane = 'model' | 'contrast';
export interface Lane {
  branchId: string | null; // null = shared start
  review: ReviewLane;
}
export type Part = 'shared' | 'frames' | 'model' | 'contrast';
export type Target = { ok: true; part: Part; branchId: string | null } | { ok: false; error: string };
export type EditResult = { ok: true; drill: Drill } | { ok: false; error: string };

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const fail = (error: string): EditResult => ({ ok: false, error });

/** An outcome with no movement or review of its own yet; its pause slides with the split. */
const isBlank = (b: Branch) => !b.frames.length && !b.review.model.length && !b.review.contrast;
const ownsTime = (b: Branch, t: number) => !isBlank(b) && ((b.frames[0]?.ms ?? Infinity) <= t || b.read.ms <= t);

export const splitMs = (d: Drill) => d.shared[d.shared.length - 1].ms;
export const branchOf = (d: Drill, id: string) => d.branches.find((b) => b.id === id);

/** Where an edit at time t goes. Inside an outcome, times up to the split edit the shared entry (all outcomes). */
export function targetAt(d: Drill, lane: Lane, t: number): Target {
  const split = splitMs(d);
  if (lane.branchId === null) {
    if (t <= split) return { ok: true, part: 'shared', branchId: null };
    const clash = d.branches.find((b) => ownsTime(b, t));
    if (clash) return { ok: false, error: `Outcome "${clash.id}" already has its own movement or pause by ${t / 1000} s. Edit it there, or split earlier.` };
    return { ok: true, part: 'shared', branchId: null };
  }
  const b = branchOf(d, lane.branchId);
  if (!b) return { ok: false, error: 'Unknown outcome.' };
  if (t <= split) return { ok: true, part: 'shared', branchId: null };
  if (t <= b.read.ms) return { ok: true, part: 'frames', branchId: b.id };
  if (lane.review === 'contrast') {
    if (!b.review.contrast) return { ok: false, error: 'This outcome has no contrast replay yet.' };
    return { ok: true, part: 'contrast', branchId: b.id };
  }
  return { ok: true, part: 'model', branchId: b.id };
}

function listOf(d: Drill, part: Part, branchId: string | null): Frame[] {
  if (part === 'shared') return d.shared;
  const b = branchOf(d, branchId!)!;
  if (part === 'frames') return b.frames;
  if (part === 'model') return b.review.model;
  return b.review.contrast!.frames;
}

/** The track an outcome lane plays: shared, outcome, then the review lane being edited. */
export function laneTrack(d: Drill, lane: Lane): Frame[] {
  if (lane.branchId === null) return d.shared;
  const b = branchOf(d, lane.branchId);
  if (!b) return d.shared;
  return buildTrack(d, b.id, lane.review === 'contrast' && b.review.contrast ? 'contrast' : 'model');
}

function upsertFrame(list: Frame[], t: number): Frame {
  let f = list.find((x) => x.ms === t);
  if (!f) {
    f = { ms: t, xy: {} };
    list.push(f);
    list.sort((a, b) => a.ms - b.ms);
  }
  return f;
}

const isEmpty = (f: Frame) => !Object.keys(f.xy).length && !f.puck && !f.caption && !f.highlight?.length;

/**
 * Keep the file in a shape every outcome agrees on: sorted frames, no empty
 * frames, every actor placed at 0 s, and the last shared frame sealed with every
 * actor and the puck so the common entry is identical in all outcomes (spec B1).
 */
export function normalize(d: Drill): Drill {
  const ids = actorIds(d);
  const tidy = (list: Frame[], keepFirst: boolean) => {
    list.sort((a, b) => a.ms - b.ms);
    for (const f of list) {
      for (const k of Object.keys(f.xy)) if (!ids.includes(k)) delete f.xy[k];
      if (f.routes) {
        for (const k of Object.keys(f.routes)) if (!f.xy[k] || !f.routes[k].length) delete f.routes[k];
        if (!Object.keys(f.routes).length) delete f.routes;
      }
    }
    return list.filter((f, i) => (keepFirst && i === 0) || !isEmpty(f));
  };
  d.shared = tidy(d.shared, true);
  for (const b of d.branches) {
    b.frames = tidy(b.frames, false);
    b.review.model = tidy(b.review.model, false);
    if (b.review.contrast) b.review.contrast.frames = tidy(b.review.contrast.frames, false);
  }
  const first = d.shared[0];
  const last = d.shared[d.shared.length - 1];
  for (const b of d.branches) if (isBlank(b) && b.read.ms <= last.ms) b.read.ms = last.ms + 1000;
  const at = sampleActors(d.shared, ids, last.ms);
  for (const id of ids) {
    if (!first.xy[id]) first.xy[id] = [d.rink.widthFt / 2, d.rink.lengthFt / 2];
    if (!last.xy[id]) last.xy[id] = at[id] ?? first.xy[id];
  }
  if (!last.puck && d.shared.some((f) => f.puck)) {
    const p = samplePuck(d.shared, last.ms);
    if (p) last.puck = p.holder ? { holder: p.holder } : { xy: [round1(p.xy[0]), round1(p.xy[1])] };
  }
  return d;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const roundXY = (p: XY): XY => [round1(p[0]), round1(p[1])];

/** Spec M1/M6: set an actor's position at t. A new key inside a drawn route splits the route and keeps both halves. */
export function setActorAt(d: Drill, lane: Lane, id: string, t: number, xy: XY, route?: XY[]): EditResult {
  const tg = targetAt(d, lane, t);
  if (!tg.ok) return tg;
  const n = clone(d);
  const list = listOf(n, tg.part, tg.branchId);
  const existing = list.find((f) => f.ms === t && f.xy[id]);
  if (!existing && route === undefined) splitRouteAt(n, lane, id, t);
  const f = upsertFrame(listOf(n, tg.part, tg.branchId), t);
  f.xy[id] = roundXY(xy);
  if (route !== undefined) {
    f.routes ??= {};
    if (route.length) f.routes[id] = route.map(roundXY);
    else delete f.routes[id];
  }
  return { ok: true, drill: normalize(n) };
}

function splitRouteAt(n: Drill, lane: Lane, id: string, t: number) {
  const track = laneTrack(n, lane);
  const anchors = track.filter((f) => f.xy[id]);
  const next = anchors.find((f) => f.ms > t);
  const prev = [...anchors].reverse().find((f) => f.ms < t);
  const interior = next?.routes?.[id];
  if (!next || !prev || !interior?.length) return;
  const pts: XY[] = [prev.xy[id], ...interior, next.xy[id]];
  const total = pathLength(pts);
  const target = ((t - prev.ms) / (next.ms - prev.ms)) * total;
  const before: XY[] = [];
  const after: XY[] = [];
  let cum = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    cum += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    (cum < target ? before : after).push(pts[i]);
  }
  next.routes![id] = after; // next is a reference into n through laneTrack
  if (before.length) {
    const tg = targetAt(n, lane, t);
    if (tg.ok) {
      const f = upsertFrame(listOf(n, tg.part, tg.branchId), t);
      f.routes = { ...(f.routes ?? {}), [id]: before };
    }
  }
}

/** Remove an actor's key at exactly t. The 0 s start position cannot be removed. */
export function removeActorKey(d: Drill, lane: Lane, id: string, t: number): EditResult {
  if (t === 0) return fail('Every player needs a start position at 0.0 s. Drag it instead.');
  const tg = targetAt(d, lane, t);
  if (!tg.ok) return tg;
  const n = clone(d);
  const f = listOf(n, tg.part, tg.branchId).find((x) => x.ms === t);
  if (!f?.xy[id]) return fail(`${id} has no key at ${t / 1000} s.`);
  if (tg.part === 'shared' && f === n.shared[n.shared.length - 1] && n.shared.length > 1)
    return fail('This is the split frame, where outcomes start. Move the split instead.');
  delete f.xy[id];
  if (f.routes) delete f.routes[id];
  return { ok: true, drill: normalize(n) };
}

export function setPuckAt(d: Drill, lane: Lane, t: number, puck: PuckState | null): EditResult {
  const tg = targetAt(d, lane, t);
  if (!tg.ok) return tg;
  const n = clone(d);
  const f = upsertFrame(listOf(n, tg.part, tg.branchId), t);
  if (puck) f.puck = puck.holder ? { holder: puck.holder } : { xy: roundXY(puck.xy!) };
  else delete f.puck;
  return { ok: true, drill: normalize(n) };
}

/** Move the split between the shared entry and the outcomes to t. */
export function moveSplit(d: Drill, t: number): EditResult {
  const split = splitMs(d);
  if (t === split) return { ok: true, drill: d };
  if (t <= 0) return fail('The split must come after 0.0 s.');
  const n = clone(d);
  if (t > split) {
    const clash = n.branches.find((b) => ownsTime(b, t));
    if (clash) return fail(`Outcome "${clash.id}" has its own movement or pause by ${t / 1000} s, so it cannot become shared.`);
    const at = sampleActors(n.shared, actorIds(n), t);
    n.shared.push({ ms: t, xy: Object.fromEntries(Object.entries(at).map(([k, v]) => [k, roundXY(v)])) });
    return { ok: true, drill: normalize(n) };
  }
  // Earlier split: shared frames after t are copied into every outcome (spec B1: each outcome then owns them).
  const ids = actorIds(n);
  const at = sampleActors(n.shared, ids, t);
  const moved = n.shared.filter((f) => f.ms > t);
  const p = samplePuck(n.shared, t);
  n.shared = n.shared.filter((f) => f.ms <= t);
  const seal = upsertFrame(n.shared, t);
  for (const id of ids) seal.xy[id] ??= roundXY(at[id]);
  if (p && !seal.puck) seal.puck = p.holder ? { holder: p.holder } : { xy: roundXY(p.xy) };
  for (const b of n.branches) b.frames = [...clone(moved), ...b.frames];
  return { ok: true, drill: normalize(n) };
}

/** Spec C4: the pause sits after the split; outcome movement ends there and review frames follow it. */
export function setPause(d: Drill, branchId: string, t: number): EditResult {
  const b = branchOf(d, branchId);
  if (!b) return fail('Unknown outcome.');
  if (t <= splitMs(d)) return fail('The pause must come after the split, once the outcomes differ.');
  const after = b.frames.filter((f) => f.ms > t);
  if (after.length) return fail(`"${b.id}" has movement after ${t / 1000} s. Delete those keys first or pause later.`);
  const early = [...b.review.model, ...(b.review.contrast?.frames ?? [])].find((f) => f.ms <= t);
  if (early) return fail(`Review keys start at ${early.ms / 1000} s. The pause must come before them.`);
  const n = clone(d);
  branchOf(n, branchId)!.read.ms = t;
  return { ok: true, drill: n };
}

// ---------- roster ----------

function walkFrames(d: Drill, fn: (f: Frame) => void) {
  d.shared.forEach(fn);
  for (const b of d.branches) {
    b.frames.forEach(fn);
    b.review.model.forEach(fn);
    b.review.contrast?.frames.forEach(fn);
  }
}

export function addActor(d: Drill, team: 'home' | 'away', id: string, xy: XY): EditResult {
  const name = id.trim();
  if (!name) return fail('Give the player a label.');
  if (actorIds(d).includes(name)) return fail(`"${name}" is already on the ice.`);
  if (actorIds(d).length >= 12) return fail('The pilot supports up to 12 players including goalies.');
  const n = clone(d);
  n.teams[team].push(name);
  n.shared[0].xy[name] = roundXY(xy);
  return { ok: true, drill: normalize(n) };
}

export function nextLabel(d: Drill, prefix: string): string {
  const ids = actorIds(d);
  for (let i = 1; ; i++) if (!ids.includes(`${prefix}${i}`)) return `${prefix}${i}`;
}

export function renameActor(d: Drill, from: string, to: string): EditResult {
  const name = to.trim();
  if (!name) return fail('Label cannot be empty.');
  if (name === from) return { ok: true, drill: d };
  if (actorIds(d).includes(name)) return fail(`"${name}" is already used.`);
  const n = clone(d);
  for (const side of ['home', 'away'] as const) n.teams[side] = n.teams[side].map((x) => (x === from ? name : x));
  if (n.role === from) n.role = name;
  const swap = <T>(rec: Record<string, T> | undefined) => {
    if (rec && from in rec) {
      rec[name] = rec[from];
      delete rec[from];
    }
  };
  walkFrames(n, (f) => {
    swap(f.xy);
    swap(f.routes);
    if (f.puck?.holder === from) f.puck.holder = name;
    if (f.highlight) f.highlight = f.highlight.map((x) => (x === from ? name : x));
  });
  for (const b of n.branches) {
    if (b.read.cue === from) b.read.cue = name;
    b.read.options?.forEach((o) => o.id === from && (o.id = name));
  }
  return { ok: true, drill: n };
}

/** Spec C2: warn before deleting a referenced player. This blocks until the references are changed. */
export function removeActor(d: Drill, id: string): EditResult {
  if (d.role === id) return fail(`${id} wears the ring. Give the ring to another player first.`);
  const refs: string[] = [];
  for (const b of d.branches) if (b.read.cue === id) refs.push(`cue in "${b.id}"`);
  walkFrames(d, (f) => f.puck?.holder === id && refs.push(`puck carrier at ${f.ms / 1000} s`));
  if (refs.length) return fail(`${id} is still used: ${[...new Set(refs)].join(', ')}. Change those first.`);
  const n = clone(d);
  for (const side of ['home', 'away'] as const) n.teams[side] = n.teams[side].filter((x) => x !== id);
  walkFrames(n, (f) => {
    delete f.xy[id];
    if (f.routes) delete f.routes[id];
    if (f.highlight) f.highlight = f.highlight.filter((x) => x !== id);
  });
  return { ok: true, drill: normalize(n) };
}

// ---------- outcomes ----------

function uniqueBranchId(d: Drill, base: string) {
  const ids = d.branches.map((b) => b.id);
  if (!ids.includes(base)) return base;
  for (let i = 2; ; i++) if (!ids.includes(`${base}-${i}`)) return `${base}-${i}`;
}

/** Spec C4: add an outcome, blank (everyone holds at the split for 1 s) or copied from another. */
export function addBranch(d: Drill, copyFrom?: string): { drill: Drill; id: string } {
  const n = clone(d);
  const src = copyFrom ? branchOf(n, copyFrom) : undefined;
  let b: Branch;
  if (src) {
    b = clone(src);
    b.id = uniqueBranchId(n, `${src.id}-copy`);
  } else {
    const split = splitMs(n);
    const first = n.branches[0];
    b = {
      id: uniqueBranchId(n, `outcome-${n.branches.length + 1}`),
      weight: 1,
      frames: [],
      read: {
        ms: split + 1000,
        cue: first?.read.cue ?? n.role,
        type: 'move',
        prompt: first?.read.prompt ?? '',
        zones: [],
        fallback: { grade: 0, text: '' },
      },
      review: { model: [] },
    };
  }
  n.branches.push(b);
  return { drill: normalize(n), id: b.id };
}

export function removeBranch(d: Drill, id: string): EditResult {
  if (d.branches.length <= 1) return fail('A drill needs at least one outcome.');
  const n = clone(d);
  n.branches = n.branches.filter((b) => b.id !== id);
  return { ok: true, drill: n };
}

export function renameBranch(d: Drill, from: string, to: string): EditResult {
  const name = to.trim().replace(/\s+/g, '-');
  if (!name) return fail('Outcome ID cannot be empty.');
  if (name !== from && d.branches.some((b) => b.id === name)) return fail(`"${name}" is already used.`);
  const n = clone(d);
  branchOf(n, from)!.id = name;
  return { ok: true, drill: n };
}

export function patchBranch(d: Drill, id: string, fn: (b: Branch) => void): Drill {
  const n = clone(d);
  fn(branchOf(n, id)!);
  return n;
}

// ---------- teaching zones, model and contrast ----------

function uniqueZoneId(b: Branch, base: string) {
  const ids = (b.read.zones ?? []).map((z) => z.id);
  if (!ids.includes(base)) return base;
  for (let i = 2; ; i++) if (!ids.includes(`${base}${i}`)) return `${base}${i}`;
}

/** Spec page 2 default: preferred circle r 6 ft inside an acceptable circle r 10 ft, same center. */
export function addTarget(d: Drill, branchId: string, center: XY): { drill: Drill; index: number } {
  const n = clone(d);
  const b = branchOf(n, branchId)!;
  b.read.zones ??= [];
  const c = roundXY(center);
  const index = b.read.zones.length;
  b.read.zones.push(
    { id: uniqueZoneId(b, 'best'), center: c, r: 6, grade: 2, text: '' },
    { id: uniqueZoneId(b, 'near'), center: c, r: 10, grade: 1, text: '' },
  );
  return { drill: n, index };
}

export function moveZones(d: Drill, branchId: string, indexes: number[], center: XY): Drill {
  return patchBranch(d, branchId, (b) => indexes.forEach((i) => ((b.read.zones![i] as CircleArea).center = roundXY(center))));
}

/** Zones that share a center move together, so a preferred and acceptable pair stays concentric. */
export function linkedZones(b: Branch, index: number): number[] {
  const z = b.read.zones?.[index];
  if (!z || !('center' in z)) return [index];
  return (b.read.zones ?? [])
    .map((o, i) => ({ o, i }))
    .filter(({ o }) => 'center' in o && o.center[0] === z.center[0] && o.center[1] === z.center[1])
    .map(({ i }) => i);
}

export const MODEL_MS = 1200;

/** Send the ringed player to the first preferred zone center, MODEL_MS after the pause. */
export function modelToTarget(d: Drill, branchId: string): EditResult {
  const b = branchOf(d, branchId);
  const z = b?.read.zones?.find((x) => x.grade === 2 && 'center' in x) as (Zone & CircleArea) | undefined;
  if (!b || !z) return fail('Add a target first.');
  const t = b.review.model.length ? b.review.model[b.review.model.length - 1].ms : b.read.ms + MODEL_MS;
  return setActorAt(d, { branchId, review: 'model' }, d.role, t, z.center);
}

/**
 * Spec page 2 contrast: if the tap lands on another outcome's target, first replay
 * this outcome with the ringed player there. Built from this outcome's model.
 */
export function buildContrast(d: Drill, branchId: string, fromBranchId: string): EditResult {
  const b = branchOf(d, branchId);
  const other = branchOf(d, fromBranchId);
  if (!b || !other) return fail('Unknown outcome.');
  if (!b.review.model.length) return fail('Make the model replay first, then build the contrast from it.');
  const zones = (other.read.zones ?? []).filter((z) => z.grade > 0 && 'center' in z) as (Zone & CircleArea)[];
  if (!zones.length) return fail(`"${other.id}" has no target to contrast with.`);
  const outer = zones.reduce((a, z) => (z.r > a.r ? z : a));
  const pref = zones.find((z) => z.grade === 2) ?? outer;
  const n = clone(d);
  const nb = branchOf(n, branchId)!;
  const frames = clone(nb.review.model);
  const last = frames[frames.length - 1];
  last.xy[n.role] = [...pref.center];
  nb.review.contrast = {
    ifWithin: { center: [...outer.center], r: outer.r },
    frames: frames.map((f, i) => (i === frames.length - 1 ? { ...f, caption: f.caption ?? '' } : f)),
  };
  return { ok: true, drill: n };
}

// ---------- new drills ----------

export const newId = () => `drill-${Math.random().toString(36).slice(2, 8)}`;

/** Spec C1: start blank with a goalie and the ringed player, one outcome. */
export function blankDrill(view: RinkView = 'half'): Drill {
  const p = RINK_PRESETS[view];
  const cx = p.widthFt / 2;
  const d: Drill = {
    schemaVersion: 1,
    id: newId(),
    revision: 1,
    title: 'New drill',
    objective: '',
    role: 'C',
    rink: { view, widthFt: p.widthFt, lengthFt: p.lengthFt, defend: 'top' },
    teams: { home: ['G', 'C'], away: [] },
    setup: '',
    mirrorAllowed: false,
    speed: 1,
    timerMs: null,
    shared: [{ ms: 0, xy: { G: [cx, 13], C: [cx, 40] } }],
    branches: [],
  };
  return addBranch(d).drill;
}

/** Spec: a new copy gets a new ID and starts at revision 1. */
export function copyDrill(d: Drill): Drill {
  return { ...clone(d), id: newId(), revision: 1, title: `${d.title} (copy)` };
}

// ---------- drawing helpers ----------

/** Ramer-Douglas-Peucker simplification for freehand strokes (feet). */
export function simplify(pts: XY[], eps = 0.6): XY[] {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let max = 0;
  let idx = 0;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  for (let i = 1; i < pts.length - 1; i++) {
    const dist = Math.abs((b[0] - a[0]) * (a[1] - pts[i][1]) - (a[0] - pts[i][0]) * (b[1] - a[1])) / len;
    if (dist > max) {
      max = dist;
      idx = i;
    }
  }
  if (max <= eps) return [a, b];
  return [...simplify(pts.slice(0, idx + 1), eps).slice(0, -1), ...simplify(pts.slice(idx), eps)];
}

/**
 * Spec M2: a stroke from a player at t. If the player has a later key, the stroke
 * shapes the path to it and its end snaps to that key. If not, the stroke end
 * becomes a new key, timed by path length / speed (spec M3).
 */
export function applyRoute(d: Drill, lane: Lane, id: string, t: number, stroke: XY[], ftPerS: number): EditResult & { arrival?: number } {
  const pts = simplify(stroke);
  if (pts.length < 2 || pathLength(pts) < 1) return fail('Draw a longer route.');
  const track = laneTrack(d, lane);
  const next = track.find((f) => f.ms > t && f.xy[id]);
  if (next) {
    const r = setActorAt(d, lane, id, next.ms, next.xy[id], pts.slice(1, -1));
    return r.ok ? { ...r, arrival: next.ms } : r;
  }
  const arrival = t + durationForSpeed(pts, ftPerS);
  const r = setActorAt(d, lane, id, arrival, pts[pts.length - 1], pts.slice(1, -1));
  return r.ok ? { ...r, arrival } : r;
}
