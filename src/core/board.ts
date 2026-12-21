import { autoDuration, LINEUP } from './play';
import { RINK_PRESETS } from './rink';
import type { Drill, Frame, PuckState, XY } from './types';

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

export function stepDuration(prev: Step, s: Step): number {
  return s.durMs ?? autoDuration(prev.pos, s.pos);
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
