import type { Branch, Drill, Frame, XY } from './types';

// One clock, integer milliseconds. A track is the ordered list of frames that one
// rep plays: the shared prefix, then the branch frames, then optionally review frames.

export type ReviewKind = 'none' | 'model' | 'contrast';

export function branchById(drill: Drill, id: string): Branch {
  const b = drill.branches.find((x) => x.id === id);
  if (!b) throw new Error(`Unknown branch "${id}"`);
  return b;
}

export function buildTrack(drill: Drill, branchId: string, review: ReviewKind = 'none'): Frame[] {
  const b = branchById(drill, branchId);
  const track = [...drill.shared, ...b.frames];
  if (review === 'model') track.push(...b.review.model);
  if (review === 'contrast' && b.review.contrast) track.push(...b.review.contrast.frames);
  return track;
}

export function trackEnd(track: Frame[]): number {
  return track.length ? track[track.length - 1].ms : 0;
}

export function actorIds(drill: Drill): string[] {
  return [...drill.teams.home, ...drill.teams.away];
}

// ---------- path sampling ----------

export function pathLength(pts: XY[]): number {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return d;
}

/** Point at fraction f (0..1) of cumulative distance along a polyline (spec 05 "Predictable playback"). */
export function pointAlong(pts: XY[], f: number): XY {
  if (pts.length === 1) return pts[0];
  const total = pathLength(pts);
  if (total === 0) return pts[0];
  let target = Math.min(Math.max(f, 0), 1) * total;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (target <= seg || i === pts.length - 1) {
      const u = seg === 0 ? 0 : Math.min(target / seg, 1);
      return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
    }
    target -= seg;
  }
  return pts[pts.length - 1];
}

/** Spec M3: duration = path length / speed, rounded to 100 ms, minimum 100 ms. */
export function durationForSpeed(pts: XY[], ftPerS: number): number {
  const ms = (pathLength(pts) / ftPerS) * 1000;
  return Math.max(100, Math.round(ms / 100) * 100);
}

// ---------- actor and puck sampling ----------

interface Anchor {
  ms: number;
  pos: XY;
  route?: XY[];
}

function anchorsFor(track: Frame[], id: string): Anchor[] {
  const out: Anchor[] = [];
  for (const f of track) {
    const p = f.xy[id];
    if (p) out.push({ ms: f.ms, pos: p, route: f.routes?.[id] });
  }
  return out;
}

function sampleAnchors(anchors: Anchor[], t: number): XY | null {
  if (!anchors.length) return null;
  if (t <= anchors[0].ms) return anchors[0].pos; // M1: hold before first move
  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i - 1];
    const b = anchors[i];
    if (t <= b.ms) {
      const f = b.ms === a.ms ? 1 : (t - a.ms) / (b.ms - a.ms);
      return pointAlong([a.pos, ...(b.route ?? []), b.pos], f);
    }
  }
  return anchors[anchors.length - 1].pos; // M1: hold after last move
}

export function sampleActors(track: Frame[], ids: string[], t: number): Record<string, XY> {
  const out: Record<string, XY> = {};
  for (const id of ids) {
    const p = sampleAnchors(anchorsFor(track, id), t);
    if (p) out[id] = p;
  }
  return out;
}

export interface PuckSample {
  xy: XY;
  holder: string | null;
}

/**
 * Puck rule (spec 05 "Puck movement"): while held it follows the carrier with an
 * offset; between a loose state and a held state it moves in a straight line to
 * the carrier's position at the pickup frame. A pass (held by A, then held by B)
 * uses the same straight line from A at release to B at arrival.
 */
export function samplePuck(
  track: Frame[],
  t: number,
  offsetFor: (actorPos: XY, id: string, ms: number) => XY = () => [0, 0],
): PuckSample | null {
  const keys = track.filter((f) => f.puck && (f.puck.holder || f.puck.xy));
  if (!keys.length) return null;
  const holderPos = (id: string, ms: number): XY => {
    const p = sampleAnchors(anchorsFor(track, id), ms) ?? [0, 0];
    const o = offsetFor(p, id, ms);
    return [p[0] + o[0], p[1] + o[1]];
  };
  const resolve = (f: Frame, ms: number): XY => (f.puck!.holder ? holderPos(f.puck!.holder, ms) : f.puck!.xy!);
  if (t <= keys[0].ms) {
    const k = keys[0];
    return { xy: resolve(k, k.puck!.holder ? t : k.ms), holder: k.puck!.holder ?? null };
  }
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1];
    const b = keys[i];
    if (t <= b.ms) {
      if (a.puck!.holder && a.puck!.holder === b.puck!.holder) return { xy: holderPos(a.puck!.holder, t), holder: a.puck!.holder };
      if (t === b.ms) return { xy: resolve(b, b.ms), holder: b.puck!.holder ?? null };
      const p0 = resolve(a, a.ms);
      const p1 = resolve(b, b.ms);
      const f = (t - a.ms) / (b.ms - a.ms);
      return { xy: [p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f], holder: null };
    }
  }
  const last = keys[keys.length - 1];
  return { xy: resolve(last, last.puck!.holder ? t : last.ms), holder: last.puck!.holder ?? null };
}

/** Caption and highlight from the most recent frame at or before t that carries them. */
export function frameDecorations(track: Frame[], t: number, fromMs = 0): { caption?: string; highlight?: string[] } {
  let caption: string | undefined;
  let highlight: string[] | undefined;
  for (const f of track) {
    if (f.ms > t) break;
    if (f.ms < fromMs) continue;
    if (f.caption) caption = f.caption;
    if (f.highlight) highlight = f.highlight;
  }
  return { caption, highlight };
}
