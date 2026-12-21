import type { Drill, Frame, PuckState, XY } from './types';

// The guided builder's model: a play is a list of moments (the part every rep
// shares), then one moment per version (what can happen), then an answer per
// version. compilePlay turns it into a schema 1 drill. Coaches never see times.

export interface Moment {
  pos: Record<string, XY>;
  puck: PuckState | null;
  /** Seconds-based override in ms; null = automatic from distance. */
  durMs: number | null;
  /** Where players look, degrees, only for players the coach turned. Others face the puck. */
  face?: Record<string, number>;
}

export interface Version {
  key: string; // stable internal key
  name: string; // coach-facing, becomes the outcome ID
  moment: Moment;
  answer: XY | null;
  good: string;
  close: string;
  wrong: string;
}

export type TargetSize = 'small' | 'normal' | 'large';

export interface Play {
  id: string;
  title: string;
  setup: string;
  prompt: string;
  role: string;
  home: string[];
  away: string[];
  moments: Moment[];
  versions: Version[];
  targetSize: TargetSize;
  mirror: boolean;
}

/** Assumed youth skating speed used to time moments. Coaches adjust per moment. */
export const AUTO_FT_PER_S = 12;
export const MIN_MS = 500;
export const MAX_MS = 4000;
/** Preferred / acceptable radii in ft. "normal" is the spec page 2 default (6 and 10). */
export const TARGET_R: Record<TargetSize, [number, number]> = { small: [4, 7], normal: [6, 10], large: [8, 13] };

const round100 = (ms: number) => Math.round(ms / 100) * 100;
const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function autoDuration(from: Record<string, XY>, to: Record<string, XY>): number {
  let max = 0;
  for (const id of Object.keys(to)) if (from[id]) max = Math.max(max, dist(from[id], to[id]));
  if (max < 0.5) return 1000;
  return Math.min(MAX_MS, Math.max(MIN_MS, round100((max / AUTO_FT_PER_S) * 1000)));
}

export const momentDuration = (prev: Moment, m: Moment) => m.durMs ?? autoDuration(prev.pos, m.pos);

export function newPlay(id: string): Play {
  return {
    id,
    title: '',
    setup: '',
    prompt: 'Where do you skate next?',
    role: 'C',
    home: ['G', 'C'],
    away: [],
    moments: [{ pos: { G: [42.5, 13], C: [42.5, 45] }, puck: null, durMs: null }],
    versions: [],
    targetSize: 'normal',
    mirror: false,
  };
}

export const cloneMoment = (m: Moment): Moment => ({
  pos: JSON.parse(JSON.stringify(m.pos)),
  puck: m.puck ? { ...m.puck } : null,
  durMs: null,
  ...(m.face && Object.keys(m.face).length ? { face: { ...m.face } } : {}),
});
export const lastShared = (p: Play) => p.moments[p.moments.length - 1];

function frame(ms: number, m: Moment): Frame {
  const f: Frame = { ms, xy: JSON.parse(JSON.stringify(m.pos)) };
  if (m.puck) f.puck = m.puck.holder ? { holder: m.puck.holder } : { xy: [...m.puck.xy!] as XY };
  if (m.face && Object.keys(m.face).length) f.face = { ...m.face };
  return f;
}

/** Who the child should have watched: the new puck carrier, else whoever moved most. */
export function cueFor(p: Play, v: Version): string {
  const h = v.moment.puck?.holder;
  if (h && h !== p.role) return h;
  const before = lastShared(p).pos;
  let best = p.role;
  let most = 0.5;
  for (const id of Object.keys(v.moment.pos)) {
    if (id === p.role || !before[id]) continue;
    const d = dist(before[id], v.moment.pos[id]);
    if (d > most) {
      most = d;
      best = id;
    }
  }
  return best;
}

export function versionId(name: string, i: number) {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `version-${i + 1}`;
}

/** Standard 5 on 5 in our zone, us defending the top net. Keeps the kid's player if it is in the lineup. */
export const LINEUP: { home: Record<string, XY>; away: Record<string, XY> } = {
  home: { G: [42.5, 13], D1: [60, 55], D2: [25, 55], LW: [18, 70], C: [42.5, 64], RW: [67, 70] },
  away: { F1: [70, 84], F2: [52, 86], F3: [32, 86], D3: [25, 96], D4: [60, 96] },
};

export function lineup5v5(p: Play): Play {
  const home = Object.keys(LINEUP.home);
  const away = Object.keys(LINEUP.away);
  const pos = { ...LINEUP.home, ...LINEUP.away };
  const m: Moment = { pos: JSON.parse(JSON.stringify(pos)), puck: null, durMs: null };
  return { ...p, home, away, role: home.includes(p.role) ? p.role : 'C', moments: [m], versions: [] };
}

/**
 * Replace moment i and carry the change forward. A later move, or a version,
 * that still had the old value for a player (they had not been moved there yet)
 * takes the new value. The carry stops for that player at the first later
 * move where the coach put them somewhere else. The puck and facing work the
 * same way.
 */
export function setMoment(p: Play, i: number, next: Moment): Play {
  const old = p.moments[i];
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const moments = p.moments.slice();
  moments[i] = next;
  const later = moments.slice(i + 1).map((m) => ({ ...m, pos: { ...m.pos }, face: m.face ? { ...m.face } : undefined }));
  const versions = p.versions.map((v) => ({ ...v, moment: { ...v.moment, pos: { ...v.moment.pos }, face: v.moment.face ? { ...v.moment.face } : undefined } }));

  // Walk forward through the later moves; if every one still matched, carry into each version too.
  const carry = (matches: (m: Moment) => boolean, apply: (m: Moment) => void) => {
    for (const m of later) {
      if (!matches(m)) return;
      apply(m);
    }
    for (const v of versions) if (matches(v.moment)) apply(v.moment);
  };
  const ids = new Set([...Object.keys(old.pos), ...Object.keys(next.pos)]);
  for (const id of ids) {
    if (same(old.pos[id], next.pos[id]) || !next.pos[id]) continue;
    carry((m) => same(m.pos[id], old.pos[id]), (m) => (m.pos[id] = [...next.pos[id]] as XY));
  }
  if (!same(old.puck, next.puck)) carry((m) => same(m.puck, old.puck), (m) => (m.puck = next.puck ? { ...next.puck } : null));
  const faceIds = new Set([...Object.keys(old.face ?? {}), ...Object.keys(next.face ?? {})]);
  for (const id of faceIds) {
    const a = old.face?.[id];
    const b = next.face?.[id];
    if (a === b) continue;
    carry(
      (m) => m.face?.[id] === a,
      (m) => {
        const f = { ...(m.face ?? {}) };
        if (b === undefined) delete f[id];
        else f[id] = b;
        m.face = f;
      },
    );
  }
  const clean = (m: Moment): Moment => {
    if (m.face && Object.keys(m.face).length) return m;
    const { face: _unused, ...rest } = m;
    return rest;
  };
  return {
    ...p,
    moments: [...moments.slice(0, i + 1), ...later.map(clean)],
    versions: versions.map((v) => ({ ...v, moment: clean(v.moment) })),
  };
}

/** Drop anything on the ice that is not on the roster: stray positions and a puck held by nobody. */
export function tidyPlay(p: Play): Play {
  const roster = new Set([...p.home, ...p.away]);
  let changed = false;
  const fix = (m: Moment): Moment => {
    const stray = Object.keys(m.pos).filter((k) => !roster.has(k));
    const strayFace = Object.keys(m.face ?? {}).filter((k) => !roster.has(k));
    const badHolder = !!m.puck?.holder && !roster.has(m.puck.holder);
    if (!stray.length && !strayFace.length && !badHolder) return m;
    changed = true;
    const pos = { ...m.pos };
    for (const k of stray) delete pos[k];
    const face = { ...(m.face ?? {}) };
    for (const k of strayFace) delete face[k];
    return { ...m, pos, puck: badHolder ? null : m.puck, ...(m.face ? { face } : {}) };
  };
  const moments = p.moments.map(fix);
  const versions = p.versions.map((v) => {
    const m = fix(v.moment);
    return m === v.moment ? v : { ...v, moment: m };
  });
  return changed ? { ...p, moments, versions } : p;
}

export function compilePlay(input: Play): Drill {
  const p = tidyPlay(input);
  const shared: Frame[] = [];
  let t = 0;
  p.moments.forEach((m, i) => {
    if (i > 0) t += momentDuration(p.moments[i - 1], m);
    shared.push(frame(t, m));
  });
  const split = t;
  const [rBest, rNear] = TARGET_R[p.targetSize];
  const used = new Set<string>();
  const ids = p.versions.map((v, i) => {
    let id = versionId(v.name, i);
    while (used.has(id)) id += '-2';
    used.add(id);
    return id;
  });

  const branches = p.versions.map((v, i) => {
    const readMs = split + momentDuration(lastShared(p), v.moment);
    const model: Frame[] = [];
    if (v.answer) {
      const start = v.moment.pos[p.role];
      const go = start ? Math.max(MIN_MS, round100((dist(start, v.answer) / AUTO_FT_PER_S) * 1000)) : 1000;
      const end = frame(readMs + go, v.moment);
      end.xy[p.role] = [...v.answer] as XY;
      if (end.face) {
        delete end.face[p.role];
        if (!Object.keys(end.face).length) delete end.face;
      }
      model.push(end);
    }
    const other = p.versions.find((o, j) => j !== i && o.answer);
    const contrast =
      v.answer && other && model.length
        ? {
            ifWithin: { center: [...other.answer!] as XY, r: rNear },
            frames: [{ ...model[0], xy: { ...model[0].xy, [p.role]: [...other.answer!] as XY } }],
          }
        : undefined;
    return {
      id: ids[i],
      weight: 1,
      frames: [frame(readMs, v.moment)],
      read: {
        ms: readMs,
        cue: cueFor(p, v),
        type: 'move' as const,
        prompt: p.prompt,
        zones: v.answer
          ? [
              { id: 'best', center: [...v.answer] as XY, r: rBest, grade: 2 as const, text: v.good },
              { id: 'near', center: [...v.answer] as XY, r: rNear, grade: 1 as const, text: v.close },
            ]
          : [],
        fallback: { grade: 0 as const, text: v.wrong },
      },
      review: contrast ? { model, contrast } : { model },
    };
  });

  return {
    schemaVersion: 1,
    id: p.id,
    revision: 1,
    title: p.title || 'Untitled play',
    objective: '',
    role: p.role,
    rink: { view: 'half', widthFt: 85, lengthFt: 100, defend: 'top' },
    teams: { home: [...p.home], away: [...p.away] },
    setup: p.setup,
    mirrorAllowed: p.mirror,
    speed: 1,
    timerMs: null,
    shared,
    branches,
  };
}

/** Plain-language list of what is still missing, in the order a coach would fix it. */
export function missing(p: Play): string[] {
  const out: string[] = [];
  if (p.moments.length < 2) out.push('Step 2: show at least one move before the freeze.');
  if (p.versions.length < 1) out.push('Step 3: make at least one version of what happens.');
  p.versions.forEach((v) => {
    const n = v.name || 'a version';
    if (!v.answer) out.push(`Step 4: tap the right spot for "${n}".`);
    if (!v.good.trim() || !v.close.trim() || !v.wrong.trim()) out.push(`Step 4: write all three feedback lines for "${n}".`);
  });
  if (!p.title.trim()) out.push('Step 5: give the play a name.');
  if (!p.setup.trim()) out.push('Step 5: write what the kid is told first.');
  if (!p.prompt.trim()) out.push('Step 5: write the question.');
  return out;
}
