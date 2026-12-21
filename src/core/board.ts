import { autoDuration, LINEUP } from './play';
import { cornerRadius, RINK_PRESETS, roundedEnds } from './rink';
import { pathLength, pointAlong } from './timeline';
import type { Drill, Frame, PuckState, Rink, XY } from './types';

// The coach board: a whiteboard you drive live in front of the team. A board
// is a cast of players and a line of steps (pictures). Playing a line skates
// everyone from one step to the next. A second line, "the right way", can
// branch from any step so the coach can flip between what happened and what
// should have happened, and the board marks every player who was out of place.

export type Team = 'home' | 'away';
export interface BoardPlayer {
  id: string; // internal and unique; never shown
  team: Team;
  label: string; // shown on the oval; unique within a team only
}
export type MarkKind = 'pen' | 'arrow' | 'circle' | 'x';
export type MarkColor = 'red' | 'green' | 'yellow';
export interface Mark {
  id: string;
  kind: MarkKind;
  color: MarkColor;
  pts: XY[];
}
export interface Step {
  pos: Record<string, XY>;
  puck: PuckState | null;
  face?: Record<string, number>;
  marks: Mark[];
  caption: string;
  durMs: number | null;
  /** Where the puck goes on its way to this step's spot, such as off the boards on a bank pass. */
  puckVia?: XY;
}
export type LineKey = 'play' | 'right';
/** Half ice, our end to their blue line, or the whole rink. */
export type BoardView = 'half' | 'breakout' | 'full';
export interface Board {
  schema: 'board-1';
  id: string;
  title: string;
  view: BoardView;
  players: BoardPlayer[];
  play: Step[];
  right: Step[] | null;
}

export const MARK_COLORS: Record<MarkColor, string> = { red: '#e03131', green: '#2f9e44', yellow: '#f59f00' };
/** How far off the right spot a player must be before the board calls it a mistake. */
export const MISTAKE_FT = 5;

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const dist = (a: XY, b: XY) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Their team gets internal ids with an x in front, so both teams can show D1. */
const AWAY_FROM_LINEUP: Record<string, [string, string]> = {
  F1: ['xF1', 'F1'],
  F2: ['xF2', 'F2'],
  F3: ['xF3', 'F3'],
  D3: ['xD1', 'D1'],
  D4: ['xD2', 'D2'],
};

export function newBoard(id: string): Board {
  const players: BoardPlayer[] = [];
  const pos: Record<string, XY> = {};
  for (const [k, xy] of Object.entries(LINEUP.home)) {
    players.push({ id: k, team: 'home', label: k });
    pos[k] = [...xy] as XY;
  }
  for (const [k, xy] of Object.entries(LINEUP.away)) {
    const [pid, label] = AWAY_FROM_LINEUP[k];
    players.push({ id: pid, team: 'away', label });
    pos[pid] = [...xy] as XY;
  }
  return {
    schema: 'board-1',
    id,
    title: '',
    view: 'half',
    players,
    play: [{ pos, puck: { xy: [42.5, 80] }, marks: [], caption: '', durMs: null }],
    right: null,
  };
}

export const labelsOf = (b: Board): Record<string, string> => Object.fromEntries(b.players.map((p) => [p.id, p.label]));

/** A minimal drill so the shared rink, timeline and facing code can draw a board. */
export function boardDrill(b: Board): Drill {
  const size = RINK_PRESETS[b.view];
  return {
    schemaVersion: 1,
    id: b.id,
    revision: 1,
    title: b.title || 'Board',
    objective: '',
    role: '',
    rink: { view: b.view, widthFt: size.widthFt, lengthFt: size.lengthFt, defend: 'top' },
    teams: { home: b.players.filter((p) => p.team === 'home').map((p) => p.id), away: b.players.filter((p) => p.team === 'away').map((p) => p.id) },
    setup: '',
    mirrorAllowed: false,
    speed: 1,
    timerMs: null,
    shared: [],
    branches: [],
  } as Drill;
}

// ---------- motion ----------
// Players skate smooth curves through their spots and keep their speed through
// a step instead of stopping at it. The puck travels at its own speed, and every
// pass, dump or rim leaves just late enough to land as the step ends, when the
// skaters reach their spots. A loose puck waits until someone skates to it.

/** Trial assumption for youth passes and dumps, about 24 mph, matching the live page edit of 21 Dec. Not from a standard; tune by eye. */
export const PUCK_FT_PER_S = 35;
/** Shortest step when playing, so small moves still read. From the same live page edit. */
export const MIN_STEP_MS = 900;
/** A skater this close to a loose puck picks it up. */
export const PICKUP_FT = 4;

const round100 = (ms: number) => Math.round(ms / 100) * 100;
const lerp = (a: XY, b: XY, f: number): XY => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];

/** Where the puck sits in a still picture, ignoring the stick offset. */
function puckSpot(s: Step): XY | null {
  if (!s.puck) return null;
  if (s.puck.holder) return s.pos[s.puck.holder] ?? null;
  return s.puck.xy ?? null;
}

/**
 * How close a loose puck has to be for a player to count as on it. The puck is
 * drawn on the stick 3.4 ft out, so a drop at the stick lands 3 to 5 ft away.
 */
export const REACH_FT = 5.5;

/** The player within REACH_FT of a spot, nearest first, or null. */
export function nearestTo(s: Step, xy: XY): string | null {
  let best: string | null = null;
  let bd = REACH_FT;
  for (const [id, p] of Object.entries(s.pos)) {
    const d = dist(p, xy);
    if (d <= bd) [best, bd] = [id, d];
  }
  return best;
}

/**
 * A loose puck that starts and ends a step on the same player's stick is
 * theirs: they skate it. Returns that player, or null.
 */
export function carrierOf(prev: Step, s: Step): string | null {
  const a = prev.puck;
  const b = s.puck;
  if (!a?.xy || !b?.xy || s.puckVia || dist(a.xy, b.xy) < 1) return null;
  const p = nearestTo(prev, a.xy);
  return p && p === nearestTo(s, b.xy) ? p : null;
}

/** True when a skater who ends a step holding a loose puck got there on their own feet. */
function skatesToIt(prev: Step, s: Step): boolean {
  const a = prev.puck;
  const b = s.puck;
  if (!a?.xy || !b?.holder || s.puckVia) return false;
  const p0 = prev.pos[b.holder];
  const p1 = s.pos[b.holder];
  if (!p0 || !p1) return false;
  // Already on it, close to it at the end, or skated past it on the way.
  return nearestTo(prev, a.xy) === b.holder || dist(p1, a.xy) <= PICKUP_FT || segDistance(a.xy, p0, p1) <= PICKUP_FT;
}
function segDistance(p: XY, a: XY, b: XY) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const f = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return dist(p, [a[0] + dx * f, a[1] + dy * f]);
}

export interface PassLine {
  /** pass: to a player, arriving as they reach their spot. loose: to open ice or the boards, leaving at once. */
  kind: 'pass' | 'loose';
  from: XY;
  via?: XY;
  to: XY;
}
/** How the puck moves into step k from step k minus 1, in still positions. Null when it is carried, picked up or not moving. */
export function passLine(steps: Step[], k: number): PassLine | null {
  if (k <= 0 || k >= steps.length) return null;
  const prev = steps[k - 1];
  const s = steps[k];
  const a = prev.puck;
  const b = s.puck;
  if (!a || !b) return null;
  if (a.holder && a.holder === b.holder) return null;
  if (skatesToIt(prev, s) || carrierOf(prev, s)) return null;
  const to = puckSpot(s);
  if (!to) return null;
  if (b.holder) {
    // A pass leaves late, so draw it from where the passer ends the step.
    const from = a.holder ? s.pos[a.holder] ?? prev.pos[a.holder] : a.xy;
    return from ? { kind: 'pass', from, via: s.puckVia, to } : null;
  }
  const from = a.holder ? s.pos[a.holder] ?? prev.pos[a.holder] : a.xy;
  if (!from || (dist(from, to) < 1 && !s.puckVia)) return null;
  return { kind: 'loose', from, via: s.puckVia, to };
}
const lineLength = (l: PassLine) => pathLength(l.via ? [l.from, l.via, l.to] : [l.from, l.to]);

/** Plain words for what the puck does into step k, for the step cards. */
export function puckNote(steps: Step[], k: number, label: (id: string) => string): string {
  if (k <= 0 || k >= steps.length) return '';
  const prev = steps[k - 1];
  const s = steps[k];
  const a = prev.puck;
  const b = s.puck;
  if (!b) return '';
  if (!a) return b.holder ? `${label(b.holder)} has it` : '';
  if (a.holder && a.holder === b.holder) return '';
  if (b.holder && skatesToIt(prev, s)) return `${label(b.holder)} ${a.xy && nearestTo(prev, a.xy) === b.holder ? 'skates it' : 'picks it up'}`;
  const c = carrierOf(prev, s);
  if (c) return `${label(c)} skates it`;
  const l = passLine(steps, k);
  if (!l) return '';
  const bank = l.via && !!s.puckVia;
  const fromId = a.holder ?? (a.xy ? nearestTo(prev, a.xy) : null);
  if (b.holder) {
    const who = fromId ? label(fromId) : 'Loose puck';
    return `${who} ${bank ? 'banks it' : 'passes'} to ${label(b.holder)}`;
  }
  const toId = b.xy ? nearestTo(s, b.xy) : null;
  const who = fromId ? label(fromId) : 'Loose puck';
  const verb = bank ? 'rims it' : a.holder ? 'dumps it' : fromId ? 'moves it' : 'slides';
  return `${who} ${verb}${toId && toId !== fromId ? ` to ${label(toId)}` : ''}`;
}

/** Puck flight time in ms when the puck changes hands or spots between two steps, else 0. */
export function puckFlightMs(prev: Step, s: Step): number {
  const l = passLine([prev, s], 1);
  return l ? (lineLength(l) / PUCK_FT_PER_S) * 1000 : 0;
}

/** A point within `within` ft of real boards moves onto them, 1 ft in, so a bank reads as a bank. */
export function snapToBoards(rink: Rink, p: XY, within = 5): { xy: XY; boards: boolean } {
  const W = rink.widthFt;
  const L = rink.lengthFt;
  const r = cornerRadius(rink);
  const ends = roundedEnds(rink);
  const IN = 1;
  const corner = (cy: number): { xy: XY; boards: boolean } | null => {
    const cx = p[0] < r ? r : p[0] > W - r ? W - r : null;
    if (cx === null) return null;
    const d = dist(p, [cx, cy]);
    if (d < 0.01) return { xy: p, boards: false };
    if (r - d > within) return { xy: p, boards: false };
    const f = (r - IN) / d;
    return { xy: [cx + (p[0] - cx) * f, cy + (p[1] - cy) * f], boards: true };
  };
  if (ends.top && p[1] < r) {
    const c = corner(r);
    if (c) return c;
  }
  if (ends.bottom && p[1] > L - r) {
    const c = corner(L - r);
    if (c) return c;
  }
  const options: [number, XY][] = [
    [p[0], [IN, p[1]]],
    [W - p[0], [W - IN, p[1]]],
  ];
  if (ends.top) options.push([p[1], [p[0], IN]]);
  if (ends.bottom) options.push([L - p[1], [p[0], L - IN]]);
  options.sort((x, y) => x[0] - y[0]);
  return options[0][0] <= within ? { xy: options[0][1], boards: true } : { xy: p, boards: false };
}

export function stepDuration(prev: Step, s: Step): number {
  if (s.durMs != null) return s.durMs;
  const flight = puckFlightMs(prev, s);
  return Math.max(MIN_STEP_MS, autoDuration(prev.pos, s.pos), flight ? round100(flight + 300) : 0);
}

/** How long Play holds on a step before skating on: time to read its callout. Steps without one run straight through. */
export function holdMs(s: Step | undefined): number {
  const c = s?.caption?.trim();
  return c ? Math.min(4000, Math.max(1200, 500 + c.length * 40)) : 0;
}

/** Time in ms at which each step is reached when the line plays from the start. */
export function stepTimes(steps: Step[]): number[] {
  const out: number[] = [];
  let t = 0;
  steps.forEach((s, i) => {
    if (i > 0) t += stepDuration(steps[i - 1], s);
    out.push(t);
  });
  return out;
}

function segmentAt(times: number[], t: number): number {
  let k = 0;
  while (k < times.length - 2 && t > times[k + 1]) k++;
  return k;
}

/**
 * Velocity (ft per ms) a player carries through step j. Zero at the first and
 * last step, when standing on either side, or when turning back sharply. Capped
 * at the slower of the two neighbouring legs so the curve never overshoots.
 */
function tangent(steps: Step[], times: number[], j: number, id: string): XY {
  if (j <= 0 || j >= steps.length - 1) return [0, 0];
  const a = steps[j - 1].pos[id];
  const b = steps[j].pos[id];
  const c = steps[j + 1].pos[id];
  if (!a || !b || !c) return [0, 0];
  const d1 = dist(a, b);
  const d2 = dist(b, c);
  if (d1 < 1 || d2 < 1) return [0, 0];
  const cos = ((b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])) / (d1 * d2);
  if (cos < -0.2) return [0, 0];
  const dt1 = Math.max(1, times[j] - times[j - 1]);
  const dt2 = Math.max(1, times[j + 1] - times[j]);
  const m: XY = [(c[0] - a[0]) / (dt1 + dt2), (c[1] - a[1]) / (dt1 + dt2)];
  const cap = Math.min(d1 / dt1, d2 / dt2);
  const len = Math.hypot(m[0], m[1]);
  return len > cap ? [(m[0] / len) * cap, (m[1] / len) * cap] : m;
}

/** Every player's position at time t, on smooth paths through the steps. */
export function boardActors(steps: Step[], times: number[], ids: string[], t: number): Record<string, XY> {
  const out: Record<string, XY> = {};
  if (!steps.length) return out;
  const last = steps.length - 1;
  if (t <= times[0] || last === 0) {
    for (const id of ids) if (steps[0].pos[id]) out[id] = steps[0].pos[id];
    return out;
  }
  if (t >= times[last]) {
    for (const id of ids) if (steps[last].pos[id]) out[id] = steps[last].pos[id];
    return out;
  }
  const k = segmentAt(times, t);
  const dt = Math.max(1, times[k + 1] - times[k]);
  const tau = Math.min(dt, Math.max(0, t - times[k]));
  for (const id of ids) {
    const p0 = steps[k].pos[id];
    const p1 = steps[k + 1].pos[id];
    if (!p0 || !p1) {
      const p = p1 ?? p0;
      if (p) out[id] = p;
      continue;
    }
    out[id] = skate(p0, p1, tangent(steps, times, k, id), tangent(steps, times, k + 1, id), dt, tau);
  }
  return out;
}

/** Time a skater takes to get up to speed from a stop, or to stop. Trial value, tuned by eye. */
const RAMP_MS = 300;

/**
 * Where a skater is tau ms into a leg of dt ms. The path is a Hermite curve;
 * the timing is even: a short ramp from the start speed, a steady cruise,
 * and a short ramp to the end speed, so nobody saves their skating for the
 * end of the step.
 */
function skate(p0: XY, p1: XY, m0: XY, m1: XY, dt: number, tau: number): XY {
  const at = (u: number): XY => {
    const h00 = 2 * u ** 3 - 3 * u ** 2 + 1;
    const h10 = u ** 3 - 2 * u ** 2 + u;
    const h01 = -2 * u ** 3 + 3 * u ** 2;
    const h11 = u ** 3 - u ** 2;
    return [
      h00 * p0[0] + h10 * dt * m0[0] + h01 * p1[0] + h11 * dt * m1[0],
      h00 * p0[1] + h10 * dt * m0[1] + h01 * p1[1] + h11 * dt * m1[1],
    ];
  };
  if (dist(p0, p1) < 0.05 && Math.hypot(...m0) < 1e-6 && Math.hypot(...m1) < 1e-6) return p0;
  // Arc length table along the curve.
  const N = 24;
  const us: number[] = [0];
  const ls: number[] = [0];
  let prev = p0;
  for (let j = 1; j <= N; j++) {
    const u = j / N;
    const q = at(u);
    us.push(u);
    ls.push(ls[j - 1] + dist(prev, q));
    prev = q;
  }
  const L = ls[N];
  if (L < 0.05) return at(tau / dt);
  const v0 = Math.hypot(...m0);
  const v1 = Math.hypot(...m1);
  const A = Math.min(RAMP_MS, dt / 4);
  const B = A;
  const vc = (L - (v0 * A + v1 * B) / 2) / (dt - (A + B) / 2);
  if (!(vc > 0)) return at(tau / dt);
  // Distance covered by time tau on the ramp, cruise, ramp profile.
  let d: number;
  if (tau <= A) d = v0 * tau + ((vc - v0) * tau * tau) / (2 * A);
  else if (tau <= dt - B) d = ((v0 + vc) * A) / 2 + vc * (tau - A);
  else {
    const r = dt - tau; // time left
    d = L - (v1 * r + ((vc - v1) * r * r) / (2 * B));
  }
  d = Math.min(L, Math.max(0, d));
  let j = 1;
  while (j < N && ls[j] < d) j++;
  const f = (d - ls[j - 1]) / Math.max(1e-9, ls[j] - ls[j - 1]);
  return at(us[j - 1] + (us[j] - us[j - 1]) * f);
}

/**
 * The puck at time t. Carried: on the carrier's stick. Pass, dump or rim: it
 * flies at PUCK_FT_PER_S and leaves late enough to land as the step ends.
 * Loose to a player: it waits until that player skates within PICKUP_FT.
 */
export function boardPuck(
  steps: Step[],
  times: number[],
  t: number,
  offset: (id: string, ms: number) => XY = () => [0, 0],
): { xy: XY; holder: string | null } | null {
  if (!steps.length) return null;
  const on = (id: string, ms: number): XY | null => {
    const p = boardActors(steps, times, [id], ms)[id];
    if (!p) return null;
    const o = offset(id, ms);
    return [p[0] + o[0], p[1] + o[1]];
  };
  const still = (s: Step, ms: number) => {
    if (!s.puck) return null;
    if (s.puck.holder) {
      const p = on(s.puck.holder, ms);
      return p ? { xy: p, holder: s.puck.holder } : null;
    }
    return s.puck.xy ? { xy: s.puck.xy, holder: null } : null;
  };
  const last = steps.length - 1;
  if (t <= times[0] || last === 0) return still(steps[0], Math.min(t, times[0]));
  if (t >= times[last]) return still(steps[last], t);
  const k = segmentAt(times, t);
  const [t0, t1] = [times[k], times[k + 1]];
  const a = steps[k].puck;
  const b = steps[k + 1].puck;
  if (!b) return null;
  if (!a) return t >= t1 ? still(steps[k + 1], t) : null;
  if (a.holder && a.holder === b.holder) return still(steps[k + 1], t);
  const span = Math.max(1, t1 - t0);
  const carrier = carrierOf(steps[k], steps[k + 1]);
  if (carrier && a.xy && b.xy) {
    // Skated on a loose puck: it rides the carrier's stick, easing from the start spot to the end spot.
    const p = on(carrier, t);
    const s0 = on(carrier, t0);
    const s1 = on(carrier, t1);
    if (!p || !s0 || !s1) return still(steps[k + 1], t);
    const f = Math.min(1, Math.max(0, (t - t0) / span));
    return {
      xy: [p[0] + (a.xy[0] - s0[0]) * (1 - f) + (b.xy[0] - s1[0]) * f, p[1] + (a.xy[1] - s0[1]) * (1 - f) + (b.xy[1] - s1[1]) * f],
      holder: null,
    };
  }
  if (!a.holder && a.xy && b.holder && skatesToIt(steps[k], steps[k + 1])) {
    // Pickup: the puck waits for the skater.
    const start = a.xy;
    const reach = nearestTo(steps[k], start) === b.holder ? REACH_FT : PICKUP_FT;
    let tp = t1;
    for (let i = 0; i <= 40; i++) {
      const ms = t0 + (span * i) / 40;
      const p = boardActors(steps, times, [b.holder], ms)[b.holder];
      if (p && dist(p, start) <= reach) {
        tp = ms;
        break;
      }
    }
    if (t < tp) return { xy: start, holder: null };
    const grab = Math.min(150, Math.max(1, t1 - tp));
    const p = on(b.holder, t);
    if (!p) return { xy: start, holder: null };
    return t - tp >= grab ? { xy: p, holder: b.holder } : { xy: lerp(start, p, (t - tp) / grab), holder: null };
  }
  const via = steps[k + 1].puckVia;
  const path = (from: XY, to: XY): XY[] => (via ? [from, via, to] : [from, to]);
  if (b.holder) {
    // Pass: timed so the puck and the receiver meet at the receiver's spot as the step ends.
    const to = on(b.holder, t1);
    if (!to) return still(steps[k + 1], t);
    let release = t0;
    let from: XY = a.holder ? on(a.holder, t0) ?? to : a.xy ?? to;
    for (let i = 0; i < 3; i++) {
      const fly = Math.min(span, (pathLength(path(from, to)) / PUCK_FT_PER_S) * 1000);
      release = t1 - fly;
      from = a.holder ? on(a.holder, release) ?? from : a.xy ?? from;
    }
    if (t >= t1) return still(steps[k + 1], t);
    if (t < release) return a.holder ? { xy: on(a.holder, t) ?? from, holder: a.holder } : { xy: from, holder: null };
    return { xy: pointAlong(path(from, to), (t - release) / Math.max(1, t1 - release)), holder: null };
  }
  // Dump, rim or chip to open ice: also lands as the step ends, so it does not sit waiting for the skaters.
  const to = b.xy;
  if (!to) return still(steps[k + 1], t);
  let release = t0;
  let from: XY = a.holder ? on(a.holder, t0) ?? to : a.xy ?? to;
  for (let i = 0; i < 3; i++) {
    const fly = Math.min(span, (pathLength(path(from, to)) / PUCK_FT_PER_S) * 1000);
    release = t1 - fly;
    from = a.holder ? on(a.holder, release) ?? from : a.xy ?? from;
  }
  if (t >= t1) return { xy: to, holder: null };
  if (t < release) return a.holder ? { xy: on(a.holder, t) ?? from, holder: a.holder } : { xy: from, holder: null };
  return { xy: pointAlong(path(from, to), (t - release) / Math.max(1, t1 - release)), holder: null };
}

export function lineTrack(steps: Step[]): Frame[] {
  const times = stepTimes(steps);
  return steps.map((s, i) => {
    const f: Frame = { ms: times[i], xy: s.pos };
    if (s.puck) f.puck = s.puck;
    if (s.face && Object.keys(s.face).length) f.face = s.face;
    return f;
  });
}

export function getLine(b: Board, line: LineKey): Step[] {
  return line === 'right' && b.right ? b.right : b.play;
}
function withLine(b: Board, line: LineKey, steps: Step[]): Board {
  return line === 'right' ? { ...b, right: steps } : { ...b, play: steps };
}

/**
 * Replace step i and carry the change forward through the later steps of the
 * same line: a later step that still had the old value for a player (they had
 * not moved yet) takes the new one, up to the first step where they differ.
 */
export function setStep(b: Board, line: LineKey, i: number, next: Step): Board {
  const steps = getLine(b, line).slice();
  const old = steps[i];
  steps[i] = next;
  const later = steps.slice(i + 1).map((s) => ({ ...s, pos: { ...s.pos }, face: s.face ? { ...s.face } : undefined }));
  const same = (a: unknown, c: unknown) => JSON.stringify(a ?? null) === JSON.stringify(c ?? null);
  const carry = (match: (s: Step) => boolean, apply: (s: Step) => void) => {
    for (const s of later) {
      if (!match(s)) return;
      apply(s);
    }
  };
  for (const id of new Set([...Object.keys(old.pos), ...Object.keys(next.pos)])) {
    if (!next.pos[id] || same(old.pos[id], next.pos[id])) continue;
    carry((s) => same(s.pos[id], old.pos[id]), (s) => (s.pos[id] = [...next.pos[id]] as XY));
  }
  if (!same(old.puck, next.puck)) carry((s) => same(s.puck, old.puck), (s) => (s.puck = next.puck ? { ...next.puck } : null));
  for (const id of new Set([...Object.keys(old.face ?? {}), ...Object.keys(next.face ?? {})])) {
    const a = old.face?.[id];
    const c = next.face?.[id];
    if (a === c) continue;
    carry(
      (s) => s.face?.[id] === a,
      (s) => {
        const f = { ...(s.face ?? {}) };
        if (c === undefined) delete f[id];
        else f[id] = c;
        s.face = f;
      },
    );
  }
  const clean = (s: Step): Step => {
    if (s.face && Object.keys(s.face).length) return s;
    const { face: _unused, ...rest } = s;
    return rest;
  };
  return withLine(b, line, [...steps.slice(0, i + 1), ...later.map(clean)]);
}

/** Add a step after step i: same picture, no drawings, no callout. */
export function addStepAfter(b: Board, line: LineKey, i: number): Board {
  const steps = getLine(b, line).slice();
  const s = clone(steps[i]);
  delete s.puckVia;
  steps.splice(i + 1, 0, { ...s, marks: [], caption: '', durMs: null });
  return withLine(b, line, steps);
}

export function removeStep(b: Board, line: LineKey, i: number): Board {
  const steps = getLine(b, line);
  if (steps.length <= 1) return b;
  return withLine(
    b,
    line,
    steps.filter((_, j) => j !== i),
  );
}

/** Start "the right way" as a copy of the play up to and including step i, without the drawings. */
export function rightFrom(b: Board, i: number): Board {
  const right = clone(b.play.slice(0, i + 1)).map((s) => ({ ...s, marks: [] }));
  return { ...b, right };
}

/** What happened becomes a copy of the right way, to edit back into the mistake. The right way stays. */
export function playFromRight(b: Board): Board {
  if (!b.right) return b;
  return { ...b, play: clone(b.right) };
}

export interface Miss {
  id: string;
  wrong: XY;
  right: XY;
}
/** Players more than MISTAKE_FT from where the right way has them at the same step. */
export function mistakes(b: Board, i: number): Miss[] {
  const w = b.play[i];
  const r = b.right?.[i];
  if (!w || !r) return [];
  const out: Miss[] = [];
  for (const p of b.players) {
    const a = w.pos[p.id];
    const c = r.pos[p.id];
    if (a && c && dist(a, c) > MISTAKE_FT) out.push({ id: p.id, wrong: a, right: c });
  }
  return out;
}

const eachStep = (b: Board, f: (s: Step) => Step): Board => ({ ...b, play: b.play.map(f), right: b.right ? b.right.map(f) : null });

export function addPlayer(b: Board, team: Team, at: XY): { board: Board; id: string } {
  const taken = new Set(b.players.filter((p) => p.team === team).map((p) => p.label));
  const names = team === 'home' ? ['W', 'F', 'D3', 'W2', 'F2', 'D4'] : ['F4', 'F5', 'D3', 'D4', 'F6', 'G'];
  const label = names.find((n) => !taken.has(n)) ?? `P${b.players.length + 1}`;
  let id = team === 'home' ? label : `x${label}`;
  while (b.players.some((p) => p.id === id)) id += '_';
  const board = eachStep({ ...b, players: [...b.players, { id, team, label }] }, (s) => ({ ...s, pos: { ...s.pos, [id]: [...at] as XY } }));
  return { board, id };
}

export function removePlayer(b: Board, id: string): Board {
  return eachStep({ ...b, players: b.players.filter((p) => p.id !== id) }, (s) => {
    const pos = { ...s.pos };
    const at = pos[id];
    delete pos[id];
    const face = { ...(s.face ?? {}) };
    delete face[id];
    const puck = s.puck?.holder === id ? (at ? { xy: at } : null) : s.puck;
    return { ...s, pos, puck, face };
  });
}

/** Rename the label on an oval. Returns null when the label is empty or already used on that team. */
export function relabel(b: Board, id: string, label: string): Board | null {
  const name = label.trim().toUpperCase().slice(0, 3);
  const me = b.players.find((p) => p.id === id);
  if (!me || !name) return null;
  if (b.players.some((p) => p.id !== id && p.team === me.team && p.label === name)) return null;
  return { ...b, players: b.players.map((p) => (p.id === id ? { ...p, label: name } : p)) };
}

/** Change how much ice shows. A smaller view pulls anyone past its far edge back onto the ice. */
export function setView(b: Board, view: BoardView): Board {
  if (view === b.view) return b;
  const maxY = RINK_PRESETS[view].lengthFt - 1;
  if (RINK_PRESETS[view].lengthFt >= RINK_PRESETS[b.view].lengthFt) return { ...b, view };
  const clamp = (p: XY): XY => [p[0], Math.min(p[1], maxY)];
  return eachStep({ ...b, view }, (s) => ({
    ...s,
    pos: Object.fromEntries(Object.entries(s.pos).map(([k, v]) => [k, clamp(v)])),
    puck: s.puck?.xy ? { xy: clamp(s.puck.xy) } : s.puck,
  }));
}
