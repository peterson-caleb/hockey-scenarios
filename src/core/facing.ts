import { sampleActors, samplePuck } from './timeline';
import type { Drill, Frame, XY } from './types';

// Trial extension: where each player is looking, in degrees on the rink
// (0 = toward the right boards, 90 = toward the bottom of the screen).
// A frame can set it per player in `face`. Anyone not set follows the auto
// rule: a skater who is moving looks where they skate, anyone standing still
// watches the puck, and the goalie always watches the puck. Facing turns smoothly between frames along the shorter way round.

export type Facing = Record<string, number>;
export interface FacingKey {
  ms: number;
  face: Facing;
}

const norm = (d: number) => ((d % 360) + 360) % 360;
const dist = (a: XY, b: XY) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const angleTo = (a: XY, b: XY) => norm((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI);
export function lerpAngle(a: number, b: number, f: number) {
  const d = ((b - a + 540) % 360) - 180;
  return norm(a + d * f);
}

/** Facing toward the far end: away from our net for our team, toward it for theirs. */
export function upIce(drill: Drill, id: string): number {
  const away = drill.rink.defend === 'bottom' ? 270 : 90;
  return drill.teams.home.includes(id) ? away : norm(away + 180);
}

export function autoFace(
  drill: Drill,
  id: string,
  pos: Record<string, XY>,
  prev: Record<string, XY> | null,
  next: Record<string, XY> | null,
  puck: { xy: XY; holder: string | null } | null,
): number {
  const here = pos[id];
  const moved = (a?: XY, b?: XY) => !!a && !!b && dist(a, b) > 3;
  const travel = prev && moved(prev[id], here) ? angleTo(prev[id], here) : null;
  const target = puck ? (puck.holder && pos[puck.holder] ? pos[puck.holder] : puck.xy) : null;
  const atPuck = target && dist(here, target) > 0.5 ? angleTo(here, target) : null;
  // The goalie always tracks the puck.
  if (id === 'G' && atPuck !== null) return atPuck;
  // A skater who just moved looks where they skated.
  if (travel !== null) return travel;
  // A carrier standing still looks where they are about to go, else up ice.
  if (puck?.holder === id) {
    if (next && moved(here, next[id])) return angleTo(here, next[id]);
    return upIce(drill, id);
  }
  // Anyone else standing still watches the puck.
  if (atPuck !== null) return atPuck;
  return upIce(drill, id);
}

/** Players whose facing the coach set anywhere in this track. */
export function turnedIds(track: Frame[]): string[] {
  const out = new Set<string>();
  for (const f of track) for (const k of Object.keys(f.face ?? {})) out.add(k);
  return [...out];
}

export function facingKeys(drill: Drill, track: Frame[], ids: string[]): FacingKey[] {
  const times = [...new Set(track.map((f) => f.ms))].sort((a, b) => a - b);
  const at = times.map((ms) => sampleActors(track, ids, ms));
  return times.map((ms, i) => {
    const explicit: Facing = {};
    for (const f of track) if (f.ms === ms && f.face) Object.assign(explicit, f.face);
    const puck = samplePuck(track, ms);
    const face: Facing = {};
    for (const id of ids) {
      if (!at[i][id]) continue;
      face[id] =
        explicit[id] !== undefined ? norm(explicit[id]) : autoFace(drill, id, at[i], i > 0 ? at[i - 1] : null, i < times.length - 1 ? at[i + 1] : null, puck);
    }
    return { ms, face };
  });
}

export function sampleFacingOne(keys: FacingKey[], id: string, t: number): number | undefined {
  const have = keys.filter((k) => k.face[id] !== undefined);
  if (!have.length) return undefined;
  if (t <= have[0].ms) return have[0].face[id];
  for (let i = 1; i < have.length; i++) {
    const a = have[i - 1];
    const b = have[i];
    if (t <= b.ms) return lerpAngle(a.face[id], b.face[id], b.ms === a.ms ? 1 : (t - a.ms) / (b.ms - a.ms));
  }
  return have[have.length - 1].face[id];
}

export function sampleFacing(keys: FacingKey[], ids: string[], t: number): Facing {
  const out: Facing = {};
  for (const id of ids) {
    const a = sampleFacingOne(keys, id, t);
    if (a !== undefined) out[id] = a;
  }
  return out;
}

/** Where a carried puck sits: on the stick, in front and a little to one side of where the carrier looks. */
export const PUCK_REACH_FT = 3.4;
export function stickOffset(angle: number): XY {
  const r = ((angle + 30) * Math.PI) / 180;
  return [Math.cos(r) * PUCK_REACH_FT, Math.sin(r) * PUCK_REACH_FT];
}
export function puckOffsetFrom(keys: FacingKey[], drill: Drill) {
  return (_p: XY, id: string, ms: number): XY => stickOffset(sampleFacingOne(keys, id, ms) ?? upIce(drill, id));
}
