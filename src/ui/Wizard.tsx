import { useEffect, useMemo, useRef, useState } from 'react';
import { buildTrack, sampleActors, samplePuck, trackEnd } from '../core/timeline';
import {
  AUTO_FT_PER_S,
  TARGET_R,
  cloneMoment,
  compilePlay,
  lastShared,
  missing,
  momentDuration,
  newPlay,
  type Moment,
  type Play,
  tidyPlay,
  setMoment,
  lineup5v5,
  type TargetSize,
  type Version,
} from '../core/play';
import { newId } from '../core/edit';
import { insideBoards } from '../core/rink';
import { EXAMPLE_PLAYS } from '../drills';
import type { Drill, XY } from '../core/types';
import { CopyButton } from './Bench';
import { LIBRARY_KEY } from './Editor';
import { COLORS, Rink, type ZoneDraw } from './Rink';
import { angleTo, facingKeys, puckOffsetFrom, sampleFacing, stickOffset, turnedIds } from '../core/facing';
import { useClock } from './useClock';

type Step = 1 | 2 | 3 | 4 | 5;
const STEPS: { n: Step; label: string }[] = [
  { n: 1, label: 'Players' },
  { n: 2, label: 'The play' },
  { n: 3, label: 'Versions' },
  { n: 4, label: 'Answer' },
  { n: 5, label: 'Try it' },
];
const PLAY_KEY = 'hst.play.v1';
const PLAYS_KEY = 'hst.plays.v1';
const HIT_FT = 3.8;
const PUCK_HIT_FT = 3;
const HOME_NAMES = ['D', 'W', 'D2', 'W2', 'F', 'F2', 'D3'];
const AWAY_NAMES = ['F1', 'F2', 'F3', 'D1', 'D2', 'F4', 'F5'];

const store = {
  get<T>(k: string): T | null {
    try {
      const v = localStorage.getItem(k);
      return v ? (JSON.parse(v) as T) : null;
    } catch {
      return null;
    }
  },
  set(k: string, v: unknown) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
      return true;
    } catch {
      return false;
    }
  },
};

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const r1 = (p: XY): XY => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];

function usePlayHistory(initial: () => Play) {
  const [h, setH] = useState(() => ({ past: [] as Play[], now: tidyPlay(initial()), future: [] as Play[] }));
  const last = useRef<{ key: string; at: number } | null>(null);
  const commit = (next: Play, key?: string) => {
    const t = Date.now();
    next = tidyPlay(next);
    const merge = !!key && last.current?.key === key && t - last.current.at < 1500;
    last.current = key ? { key, at: t } : null;
    setH((s) => (merge ? { ...s, now: next } : { past: [...s.past, s.now].slice(-30), now: next, future: [] }));
  };
  const replace = (next: Play) => setH((s) => ({ ...s, now: tidyPlay(next) }));
  const undo = () => setH((s) => (s.past.length ? { past: s.past.slice(0, -1), now: s.past[s.past.length - 1], future: [s.now, ...s.future] } : s));
  const redo = () => setH((s) => (s.future.length ? { past: [...s.past, s.now], now: s.future[0], future: s.future.slice(1) } : s));
  const reset = (p: Play) => setH({ past: [], now: tidyPlay(p), future: [] });
  return { play: h.now, canUndo: h.past.length > 0, canRedo: h.future.length > 0, commit, replace, undo, redo, reset };
}

export function Wizard({
  library,
  onLibrary,
  onPlay,
  onAdvanced,
}: {
  library: Drill[];
  onLibrary: (l: Drill[]) => void;
  onPlay: (d: Drill) => void;
  onAdvanced: (d: Drill) => void;
}) {
  const hist = usePlayHistory(() => store.get<Play>(PLAY_KEY) ?? newPlay(newId()));
  const p = hist.play;
  const [step, setStep] = useState<Step>(p.versions.length ? 4 : p.moments.length > 1 ? 2 : 1);
  const [miRaw, setMi] = useState(Math.max(0, p.moments.length - 1)); // move index in step 2
  // Clamp every render: removing a move must never leave the index past the end.
  const mi = Math.min(miRaw, p.moments.length - 1);
  const [viRaw, setVi] = useState(0);
  const vi = Math.min(viRaw, Math.max(0, p.versions.length - 1)); // version index in steps 3 and 4
  const [sel, setSel] = useState<string | null>(null);
  // Waiting for a tap that says where the puck goes: a pass, a dump, or a pickup.
  const [aim, setAim] = useState<null | 'pass' | 'dump' | 'pickup'>(null);
  useEffect(() => setAim(null), [step, mi, vi]);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [preview, setPreview] = useState<null | { track: ReturnType<typeof buildTrack> }>(null);
  const [showOpen, setShowOpen] = useState(false);
  const clock = useClock(false);
  const drag = useRef<null | { kind: 'actor' | 'face'; id: string; moved: boolean } | { kind: 'puck'; moved: boolean; at: XY }>(null);
  const noteTimer = useRef<number | undefined>(undefined);
  const runId = useRef(0);

  useEffect(() => {
    store.set(PLAY_KEY, p);
  }, [p]);
  useEffect(() => {
    if (miRaw > p.moments.length - 1) setMi(p.moments.length - 1);
    if (viRaw > Math.max(0, p.versions.length - 1)) setVi(Math.max(0, p.versions.length - 1));
  }, [p, miRaw, viRaw]);

  const say = (text: string, bad = false) => {
    setNote({ text, bad });
    window.clearTimeout(noteTimer.current);
    noteTimer.current = window.setTimeout(() => setNote(null), bad ? 4000 : 2600);
  };

  const drill = useMemo(() => compilePlay(p), [p]);
  const ids = [...p.home, ...p.away];
  const version: Version | undefined = p.versions[vi];

  // Which moment the rink is editing, and the one before it for ghosts.
  const editing: { m: Moment; prev: Moment | null; set: (m: Moment) => Play } | null = (() => {
    if (step === 1) return { m: p.moments[0], prev: null, set: (m) => setMoment(p, 0, m) };
    if (step === 2) {
      const i = Math.min(mi, p.moments.length - 1);
      return {
        m: p.moments[i],
        prev: i > 0 ? p.moments[i - 1] : null,
        set: (m) => setMoment(p, i, m),
      };
    }
    if ((step === 3 || step === 4 || step === 5) && version)
      return {
        m: version.moment,
        prev: step === 3 ? lastShared(p) : null,
        set: (m) => ({ ...p, versions: p.versions.map((x, j) => (j === vi ? { ...x, moment: m } : x)) }),
      };
    return null;
  })();

  // ---------- what the rink shows ----------
  const t = clock.t;
  const playing = !!preview;
  const shown = playing ? sampleActors(preview!.track, ids, t) : editing?.m.pos ?? lastShared(p).pos;
  // Facing: while playing, from the preview track; while editing, from this move and the one before it.
  const facePrev = step === 2 ? editing?.prev ?? null : step >= 3 ? lastShared(p) : null;
  const staticTrack = useMemo(() => {
    if (!editing) return [];
    const now = { ms: 1000, xy: editing.m.pos, puck: editing.m.puck ?? undefined, face: editing.m.face };
    return facePrev ? [{ ms: 0, xy: facePrev.pos, puck: facePrev.puck ?? undefined, face: facePrev.face }, now] : [now];
  }, [editing?.m, facePrev]); // eslint-disable-line react-hooks/exhaustive-deps
  const fkeys = useMemo(() => facingKeys(drill, playing ? preview!.track : staticTrack, ids), [drill, playing, preview, staticTrack]); // eslint-disable-line react-hooks/exhaustive-deps
  const facing = sampleFacing(fkeys, ids, playing ? t : 1000);
  const puck = (() => {
    if (playing) return samplePuck(preview!.track, t, puckOffsetFrom(fkeys, drill));
    const pk = editing?.m.puck;
    if (!pk) return null;
    if (pk.holder && shown[pk.holder]) {
      const a = shown[pk.holder];
      const o = stickOffset(facing[pk.holder] ?? 90);
      return { xy: [a[0] + o[0], a[1] + o[1]] as XY, holder: pk.holder };
    }
    return pk.xy ? { xy: pk.xy, holder: null } : null;
  })();
  // Where the puck was one move earlier, to draw its path (a pass, dump or shot).
  const prevPuck: XY | null = (() => {
    if (playing || !facePrev?.puck || step > 3) return null;
    const pk = facePrev.puck;
    if (pk.holder) return facePrev.pos[pk.holder] ?? null;
    return pk.xy ?? null;
  })();
  const turnHandle: XY | null =
    !playing && step <= 3 && sel && shown[sel] && editing?.m.pos[sel]
      ? (() => {
          const a = ((facing[sel] ?? 90) * Math.PI) / 180;
          return [shown[sel][0] + Math.cos(a) * 7, shown[sel][1] + Math.sin(a) * 7] as XY;
        })()
      : null;

  const answerZones: ZoneDraw[] =
    (step === 4 || step === 5) && version?.answer
      ? [
          { zone: { id: 'near', center: version.answer, r: TARGET_R[p.targetSize][1], grade: 1 } },
          { zone: { id: 'best', center: version.answer, r: TARGET_R[p.targetSize][0], grade: 2 } },
        ]
      : [];

  const ghosts =
    !playing && (editing?.prev || prevPuck) ? (
      <g pointerEvents="none">
        {prevPuck && puck && Math.hypot(prevPuck[0] - puck.xy[0], prevPuck[1] - puck.xy[1]) > 2 && (
          <g opacity={0.8}>
            <line x1={prevPuck[0]} y1={prevPuck[1]} x2={puck.xy[0]} y2={puck.xy[1]} stroke="#111" strokeWidth={0.4} strokeDasharray="1.4 0.9" />
            <circle cx={prevPuck[0]} cy={prevPuck[1]} r={0.8} fill="none" stroke="#111" strokeWidth={0.3} />
          </g>
        )}
        {editing?.prev && ids.map((id) => {
          const a = editing.prev!.pos[id];
          const b = editing.m.pos[id];
          if (!a || !b) return null;
          const moved = Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.5;
          return (
            <g key={id} opacity={0.55}>
              {moved && <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={COLORS.teal} strokeWidth={0.45} strokeDasharray="1 0.7" />}
              <circle cx={a[0]} cy={a[1]} r={2.2} fill="none" stroke={p.home.includes(id) ? COLORS.navy : COLORS.red} strokeWidth={0.35} strokeDasharray="0.8 0.6" />
            </g>
          );
        })}
      </g>
    ) : null;

  const handleDraw =
    turnHandle && sel ? (
      <g pointerEvents="none">
        <line x1={shown[sel][0]} y1={shown[sel][1]} x2={turnHandle[0]} y2={turnHandle[1]} stroke="#e8590c" strokeWidth={0.35} strokeDasharray="0.8 0.5" />
        <circle cx={turnHandle[0]} cy={turnHandle[1]} r={1.5} fill="#e8590c" stroke="#fff" strokeWidth={0.35} />
      </g>
    ) : null;

  const arrow: [XY, XY] | null = !playing && (step === 4 || step === 5) && version?.answer && version.moment.pos[p.role] ? [version.moment.pos[p.role], version.answer] : null;

  // ---------- rink input ----------
  const onPointer = (kind: 'down' | 'move' | 'up', pt: XY) => {
    if (playing) {
      stopPreview();
      return;
    }
    if (!editing) return;
    const m = editing.m;
    if (kind === 'down' && aim) {
      const holder = m.puck?.holder ?? null;
      let who: string | null = null;
      let bd = HIT_FT + 1;
      for (const id of ids) {
        const a = m.pos[id];
        if (id !== holder && a && Math.hypot(a[0] - pt[0], a[1] - pt[1]) < bd) {
          bd = Math.hypot(a[0] - pt[0], a[1] - pt[1]);
          who = id;
        }
      }
      if (who) {
        giveTo(who, holder);
        setAim(null);
        return;
      }
      if (aim === 'pass' || aim === 'pickup') return say('Tap a player.', true);
      if (!insideBoards(drill.rink, pt)) return say('Tap inside the boards.', true);
      hist.commit(editing.set({ ...m, puck: { xy: r1(pt) } }));
      say(holder ? `${holder} sends it there.` : 'The puck goes there.');
      setAim(null);
      return;
    }
    if (kind === 'down') {
      if (step === 4) {
        if (!version) return;
        if (!insideBoards(drill.rink, pt)) return say('Tap inside the boards.', true);
        hist.commit({ ...p, versions: p.versions.map((x, j) => (j === vi ? { ...x, answer: r1(pt) } : x)) }, `ans-${vi}`);
        return;
      }
      if (step === 5) return;
      if (turnHandle && sel && Math.hypot(turnHandle[0] - pt[0], turnHandle[1] - pt[1]) < 2.4) {
        drag.current = { kind: 'face', id: sel, moved: false };
        return;
      }
      let best: string | null = null;
      let bd = HIT_FT;
      for (const id of ids) {
        const a = m.pos[id];
        if (a && Math.hypot(a[0] - pt[0], a[1] - pt[1]) < bd) {
          bd = Math.hypot(a[0] - pt[0], a[1] - pt[1]);
          best = id;
        }
      }
      const pd = puck ? Math.hypot(puck.xy[0] - pt[0], puck.xy[1] - pt[1]) : Infinity;
      if (pd < PUCK_HIT_FT && pd < bd) {
        drag.current = { kind: 'puck', moved: false, at: pt };
        return;
      }
      setSel(best);
      drag.current = best ? { kind: 'actor', id: best, moved: false } : null;
      return;
    }
    const g = drag.current;
    if (!g) return;
    if ((g.kind === 'actor' || g.kind === 'face') && !ids.includes(g.id)) {
      drag.current = null;
      return;
    }
    if (kind === 'move') {
      let next: Moment;
      if (g.kind === 'puck') {
        if (!insideBoards(drill.rink, pt)) return;
        next = { ...m, puck: { xy: r1(pt) } };
        g.at = pt;
      } else if (g.kind === 'face') {
        const at = m.pos[g.id];
        if (!at || Math.hypot(pt[0] - at[0], pt[1] - at[1]) < 1) return;
        next = { ...m, face: { ...(m.face ?? {}), [g.id]: Math.round(angleTo(at, pt) / 5) * 5 } };
      } else {
        if (!insideBoards(drill.rink, pt)) return;
        next = { ...m, pos: { ...m.pos, [g.id]: r1(pt) } };
      }
      const np = editing.set(next);
      if (g.moved) hist.replace(np);
      else {
        hist.commit(np);
        g.moved = true;
      }
      return;
    }
    if (kind === 'up') {
      if (g.kind === 'puck') {
        // Drop the puck on a player to give it to them.
        let holder: string | null = null;
        let bd = HIT_FT;
        for (const id of ids) {
          const a = m.pos[id];
          if (a && Math.hypot(a[0] - g.at[0], a[1] - g.at[1]) < bd) {
            bd = Math.hypot(a[0] - g.at[0], a[1] - g.at[1]);
            holder = id;
          }
        }
        if (holder) {
          hist.replace(editing.set({ ...m, puck: { holder } }));
          say(`${holder} has the puck.`);
        }
      }
      drag.current = null;
    }
  };

  // ---------- preview ----------
  const stopPreview = () => {
    runId.current++;
    clock.pause();
    setPreview(null);
  };
  const runPreview = () => {
    let track: ReturnType<typeof buildTrack>;
    let end: number;
    if (step <= 2 || !drill.branches.length) {
      track = drill.shared.slice(0, step === 2 ? mi + 1 : 1);
      end = trackEnd(track);
    } else {
      const b = drill.branches[vi] ?? drill.branches[0];
      track = buildTrack(drill, b.id, step >= 4 && b.review.model.length ? 'model' : 'none');
      end = trackEnd(track);
    }
    if (end <= 0) return say('Nothing moves yet.', true);
    const id = ++runId.current;
    setPreview({ track });
    clock.play(0, end, 1, () => window.setTimeout(() => runId.current === id && setPreview(null), 900));
  };

  // ---------- roster ----------
  const addPlayer = (team: 'home' | 'away') => {
    if (ids.length >= 12) return say('Up to 12 players including goalies.', true);
    const name = (team === 'home' ? HOME_NAMES : AWAY_NAMES).find((n) => !ids.includes(n)) ?? `P${ids.length + 1}`;
    const spot: XY = [team === 'home' ? 30 + (ids.length % 4) * 6 : 55 + (ids.length % 4) * 6, 60];
    const put = (m: Moment): Moment => ({ ...m, pos: { ...m.pos, [name]: spot } });
    hist.commit({ ...p, [team]: [...p[team], name], moments: p.moments.map(put), versions: p.versions.map((v) => ({ ...v, moment: put(v.moment) })) });
    setSel(name);
    say(`Added ${name}. Drag them into place.`);
  };
  const removePlayer = (id: string) => {
    if (id === p.role) return say(`${id} is the kid's player. Tap another one of our players and pick "Kid plays as" first.`, true);
    const strip = (m: Moment): Moment => {
      const pos = { ...m.pos };
      const at = pos[id];
      delete pos[id];
      const puck = m.puck?.holder === id ? (at ? { xy: at } : null) : m.puck;
      const face = { ...(m.face ?? {}) };
      delete face[id];
      return { ...m, pos, puck, ...(m.face ? { face } : {}) };
    };
    hist.commit({
      ...p,
      home: p.home.filter((x) => x !== id),
      away: p.away.filter((x) => x !== id),
      moments: p.moments.map(strip),
      versions: p.versions.map((v) => ({ ...v, moment: strip(v.moment) })),
    });
    setSel(null);
  };
  const renamePlayer = (from: string, to: string) => {
    const name = to.trim().toUpperCase().slice(0, 3);
    if (!name) {
      say('A label needs at least one letter or number.', true);
      return false;
    }
    if (name === from) return true;
    if (drag.current?.kind === 'actor' && drag.current.id === from) drag.current.id = name;
    if (ids.includes(name)) {
      say(`${name} is already on the ice.`, true);
      return false;
    }
    const ren = (m: Moment): Moment => {
      const pos: Record<string, XY> = {};
      for (const [k, v] of Object.entries(m.pos)) pos[k === from ? name : k] = v;
      const face = m.face ? Object.fromEntries(Object.entries(m.face).map(([k, v]) => [k === from ? name : k, v])) : undefined;
      return { ...m, pos, puck: m.puck?.holder === from ? { holder: name } : m.puck, ...(face ? { face } : {}) };
    };
    hist.commit({
      ...p,
      role: p.role === from ? name : p.role,
      home: p.home.map((x) => (x === from ? name : x)),
      away: p.away.map((x) => (x === from ? name : x)),
      moments: p.moments.map(ren),
      versions: p.versions.map((v) => ({ ...v, moment: ren(v.moment) })),
    });
    setSel(name);
    return true;
  };

  const giveTo = (to: string, from: string | null) => {
    if (!editing) return;
    hist.commit(editing.set({ ...editing.m, puck: { holder: to } }));
    setSel(to);
    if (!from || step === 1) say(`${to} has the puck.`);
    else if (p.home.includes(from) === p.home.includes(to)) say(`Pass from ${from} to ${to}.`);
    else say(`Turnover: ${to} takes it from ${from}.`);
  };
  // The net on screen: top when we defend the top.
  const netFront: XY = drill.rink.defend === 'bottom' ? [42.5, 87.5] : [42.5, 12.5];
  const shoot = (holder: string) => {
    if (!editing) return;
    hist.commit(editing.set({ ...editing.m, puck: { xy: netFront } }));
    say(`${holder} shoots on net.`);
  };
  const setStartPuck = (pk: Moment['puck']) => {
    hist.commit({ ...p, moments: p.moments.map((m, i) => (i === 0 ? { ...m, puck: pk } : m)) });
    if (pk?.holder) say(`${pk.holder} has the puck.`);
  };

  // ---------- moments and versions ----------
  const addMoment = () => {
    const m = cloneMoment(lastShared(p));
    hist.commit({ ...p, moments: [...p.moments, m] });
    setMi(p.moments.length);
    say('New move. Drag players to where they skate next.');
  };
  const removeMoment = (i: number) => {
    if (i === 0) return;
    hist.commit({ ...p, moments: p.moments.filter((_, j) => j !== i) });
    setMi(Math.max(1, i - 1));
  };
  const nudgeDuration = (i: number, delta: number) => {
    const m = p.moments[i];
    const cur = momentDuration(p.moments[i - 1], m);
    const next = Math.min(4000, Math.max(300, cur + delta));
    hist.commit({ ...p, moments: p.moments.map((x, j) => (j === i ? { ...x, durMs: next } : x)) }, `dur-${i}`);
  };
  const addVersion = (copyOf?: Version) => {
    const letter = String.fromCharCode(65 + p.versions.length);
    const v: Version = copyOf
      ? { ...clone(copyOf), key: newId(), name: `${copyOf.name} copy` }
      : { key: newId(), name: letter, moment: cloneMoment(lastShared(p)), answer: null, good: '', close: '', wrong: '' };
    hist.commit({ ...p, versions: [...p.versions, v] });
    setVi(p.versions.length);
  };
  const patchVersion = (patch: Partial<Version>, key?: string) =>
    hist.commit({ ...p, versions: p.versions.map((x, j) => (j === vi ? { ...x, ...patch } : x)) }, key);

  const goStep = (s: Step) => {
    stopPreview();
    setNote(null);
    if (s >= 3 && p.versions.length === 0) {
      const base = lastShared(p);
      hist.commit({
        ...p,
        versions: ['A', 'B'].map((name) => ({ key: newId(), name, moment: cloneMoment(base), answer: null, good: '', close: '', wrong: '' })),
      });
      setVi(0);
    }
    if (s === 2 && p.moments.length === 1) {
      hist.commit({ ...p, moments: [...p.moments, cloneMoment(p.moments[0])] });
      setMi(1);
    }
    setStep(s);
  };

  const todo = missing(p);
  const answersReady = p.versions.length > 0 && p.versions.every((v) => v.answer);

  const save = () => {
    if (todo.length) return say('Finish the items in the list first.', true);
    const top = Math.max(0, ...library.filter((x) => x.id === drill.id).map((x) => x.revision));
    const saved = { ...drill, revision: top + 1 };
    const list = [...library, saved];
    const ok = store.set(LIBRARY_KEY, list);
    const plays = store.get<Record<string, Play>>(PLAYS_KEY) ?? {};
    plays[p.id] = p;
    store.set(PLAYS_KEY, plays);
    onLibrary(list);
    say(ok ? `Saved as revision ${saved.revision}. It is in Player's drill list.` : 'This browser blocked saving. Use Copy JSON to keep it.', !ok);
  };

  const plays = store.get<Record<string, Play>>(PLAYS_KEY) ?? {};

  // ---------- step text ----------
  const role = p.role;
  const head: Record<Step, [string, string]> = {
    1: ['Who is on the ice?', 'Add the players you need and drag them to where the play starts. Add the puck, then drag it to a spot or drop it on a player to give it to them.'],
    2: ['Now make it happen', 'Everyone starts where you put them. Drag only the players who move. To pass, dump or shoot, use the buttons under the rink. Add another move if the play needs more steps, and stop just before the kid has to decide.'],
    3: ['What could happen next?', 'Make one version for each thing that can happen, for example who gets the puck. The kid sees one version each rep.'],
    4: [`Where should ${role} skate?`, `In each version, tap the spot where ${role} should go. Then write what the kid hears.`],
    5: ['Name it and try it', 'Give it a name, check the words the kid hears, then play it.'],
  };

  return (
    <div className="wiz">
      <div className="wiz-top">
        <ol className="steps">
          {STEPS.map((s) => (
            <li key={s.n}>
              <button className={step === s.n ? 'on' : s.n < step ? 'done' : ''} onClick={() => goStep(s.n)}>
                <span className="num">{s.n}</span>
                <span className="lbl">{s.label}</span>
              </button>
            </li>
          ))}
        </ol>
        <div className="row tight">
          <button className="ghost small" onClick={hist.undo} disabled={!hist.canUndo}>
            Undo
          </button>
          <button className="ghost small" onClick={hist.redo} disabled={!hist.canRedo}>
            Redo
          </button>
          <button className="ghost small" onClick={() => setShowOpen((v) => !v)} aria-expanded={showOpen}>
            New / open
          </button>
        </div>
      </div>

      {showOpen && (
        <div className="wiz-open">
          <button
            className="secondary small"
            onClick={() => {
              hist.reset(newPlay(newId()));
              setStep(1);
              setMi(0);
              setVi(0);
              setShowOpen(false);
            }}
          >
            Start a new play
          </button>
          {EXAMPLE_PLAYS.map((x) => (
            <button
              key={`ex-${x.id}`}
              className="ghost small"
              onClick={() => {
                hist.reset({ ...clone(x), id: newId() });
                setStep(2);
                setMi(1);
                setVi(0);
                setShowOpen(false);
              }}
            >
              Example: {x.title}
            </button>
          ))}
          {Object.values(plays).map((x) => (
            <button
              key={x.id}
              className="ghost small"
              onClick={() => {
                hist.reset(clone(x));
                setStep(4);
                setVi(0);
                setShowOpen(false);
              }}
            >
              Edit {x.title || 'untitled'}
            </button>
          ))}
          <p className="muted small">Starting a new play replaces the one on screen. Saved plays stay saved.</p>
        </div>
      )}

      <div className="wiz-head">
        <h2>{head[step][0]}</h2>
        <p>{head[step][1]}</p>
      </div>

      <div className="wiz-body">
        <div className="wiz-left">
          {step === 2 && (
            <div className="strip" role="tablist" aria-label="Moves">
              {p.moments.map((m, i) => (
                <button key={i} className={`card${i === mi ? ' on' : ''}`} onClick={() => setMi(i)}>
                  <strong>{i === 0 ? 'Start' : `Move ${i}`}</strong>
                  {i > 0 && <span className="muted small">{(momentDuration(p.moments[i - 1], m) / 1000).toFixed(1)} s</span>}
                </button>
              ))}
              <button className="card add" onClick={addMoment}>
                + Add a move
              </button>
            </div>
          )}
          {step >= 3 && p.versions.length > 0 && (
            <div className="strip" role="tablist" aria-label="Versions">
              {p.versions.map((v, i) => (
                <button key={v.key} className={`card${i === vi ? ' on' : ''}`} onClick={() => setVi(i)}>
                  <strong>{v.name || `Version ${i + 1}`}</strong>
                  {step >= 4 && <span className={`small ${v.answer ? 'ok' : 'muted'}`}>{v.answer ? 'answer set' : 'no answer yet'}</span>}
                </button>
              ))}
              {step === 3 && p.versions.length < 8 && (
                <button className="card add" onClick={() => addVersion()}>
                  + Add a version
                </button>
              )}
            </div>
          )}

          <div className="rink-wrap wiz-rink">
            <Rink
              drill={drill}
              actors={shown}
              facing={facing}
              cones={playing ? [p.role, ...turnedIds(preview!.track)] : [p.role, ...(sel ? [sel] : []), ...Object.keys(editing?.m.face ?? {})]}
              overlay={handleDraw}
              puck={puck}
              highlight={sel && step <= 3 ? [sel] : undefined}
              zones={answerZones}
              arrow={arrow}
              interactive={!playing && step !== 5}
              onPointer={onPointer}
              underlay={ghosts}
              ariaLabel="Play builder rink"
            />
            {note && !aim && <div className={`toast${note.bad ? ' bad-toast' : ''}`}>{note.text}</div>}
          </div>

          {editing && (step === 2 || step === 3) && !playing && editing.m.puck && (
            <div className={`puckbar${aim ? ' aiming' : ''}`}>
              {aim ? (
                <>
                  <span>
                    <b>{aim === 'pass' ? 'Now tap the player who gets the pass.' : aim === 'pickup' ? 'Now tap the player who gets the puck.' : 'Now tap where the puck goes on the ice.'}</b>
                  </span>
                  <button className="secondary small" onClick={() => setAim(null)}>
                    Cancel
                  </button>
                </>
              ) : editing.m.puck.holder ? (
                <>
                  <span>
                    <b>{editing.m.puck.holder}</b> has the puck in this move.
                  </span>
                  <button className={aim === 'pass' ? 'primary small' : 'secondary small'} onClick={() => setAim(aim === 'pass' ? null : 'pass')}>
                    Pass
                  </button>
                  <button className={aim === 'dump' ? 'primary small' : 'secondary small'} onClick={() => setAim(aim === 'dump' ? null : 'dump')}>
                    Dump / clear
                  </button>
                  {!p.home.includes(editing.m.puck.holder) && (
                    <button className="secondary small" onClick={() => shoot(editing.m.puck!.holder!)}>
                      Shoot
                    </button>
                  )}
                </>
              ) : (
                <>
                  <span>The puck is loose in this move.</span>
                  <button className={aim === 'pickup' ? 'primary small' : 'secondary small'} onClick={() => setAim(aim === 'pickup' ? null : 'pickup')}>
                    Someone gets it
                  </button>
                  <button className={aim === 'dump' ? 'primary small' : 'secondary small'} onClick={() => setAim(aim === 'dump' ? null : 'dump')}>
                    Move it
                  </button>
                </>
              )}
            </div>
          )}

          <div className="row tight wrap">
            {step >= 2 && (
              <button className="secondary small" onClick={playing ? stopPreview : runPreview}>
                {playing ? 'Stop' : step === 2 ? 'Play from the start' : step === 3 ? 'Play this version' : 'Play with the answer'}
              </button>
            )}
            {step === 2 && mi > 0 && (
              <>
                <span className="muted small">This move takes {(momentDuration(p.moments[mi - 1], p.moments[mi]) / 1000).toFixed(1)} s</span>
                <button className="ghost small" onClick={() => nudgeDuration(mi, 300)} aria-label="Slower">
                  Slower
                </button>
                <button className="ghost small" onClick={() => nudgeDuration(mi, -300)} aria-label="Faster">
                  Faster
                </button>
                <button className="ghost small" onClick={() => removeMoment(mi)}>
                  Remove this move
                </button>
              </>
            )}
          </div>
        </div>

        <div className="wiz-panel">
          {step === 1 && (
            <>
              <div className="chips">
                {ids.map((id) => (
                  <button key={id} className={`pchip ${p.home.includes(id) ? 'home' : 'away'}${sel === id ? ' sel' : ''}`} onClick={() => setSel(id)}>
                    {id}
                    {id === p.role && <span className="you">kid</span>}
                  </button>
                ))}
              </div>
              <button
                className="secondary small"
                onClick={() => {
                  hist.commit(lineup5v5(p));
                  setSel(null);
                  setMi(0);
                  setVi(0);
                  say('Five on five. Drag anyone who starts somewhere else.');
                }}
              >
                Set up 5 on 5
              </button>
              <div className="row tight wrap">
                <button className="secondary small" onClick={() => addPlayer('home')}>
                  + Our player
                </button>
                <button className="secondary small" onClick={() => addPlayer('away')}>
                  + Their player
                </button>
              </div>
              <div className="row tight wrap">
                {!p.moments[0].puck && (
                  <button className="secondary small" onClick={() => setStartPuck({ xy: [62, 72] })}>
                    + Puck
                  </button>
                )}
                {p.moments[0].puck && (
                  <button className="ghost small" onClick={() => setStartPuck(null)}>
                    Remove puck
                  </button>
                )}
              </div>
              <p className="muted small">
                The player with the ring and the "kid" tag is the one your kid plays as. At the freeze, the kid decides where that player skates. Our team is navy, theirs is red. The point on each oval shows where that player is looking.
              </p>
            </>
          )}

          {step === 2 && (
            <>
              <div className="chips">
                {ids.map((id) => (
                  <button key={id} className={`pchip ${p.home.includes(id) ? 'home' : 'away'}${sel === id ? ' sel' : ''}`} onClick={() => setSel(id)}>
                    {id}
                    {id === p.role && <span className="you">kid</span>}
                  </button>
                ))}
              </div>
              <p className="small">
                The dashed circles show where each player was before this move. If you go back and change an earlier move, later moves update for anyone you haven't moved since.
              </p>
              <p className="muted small">Timing is automatic, about {AUTO_FT_PER_S} ft per second. Use Slower or Faster if a move looks wrong.</p>
            </>
          )}

          {step === 3 && version && (
            <>
              <label className="field">
                <span>Name this version (only you see it)</span>
                <input value={version.name} onChange={(e) => patchVersion({ name: e.target.value }, `name-${vi}`)} placeholder="We get the puck" />
              </label>
              <p className="small">Drag players to show what happens in this version, and use the buttons under the rink to pass or dump. Then the play freezes and the kid answers.</p>
              <div className="row tight wrap">
                <button className="ghost small" onClick={() => addVersion(version)}>
                  Copy this version
                </button>
                <button
                  className="ghost small"
                  disabled={p.versions.length < 2}
                  onClick={() => hist.commit({ ...p, versions: p.versions.filter((_, j) => j !== vi) })}
                >
                  Remove this version
                </button>
              </div>
            </>
          )}

          {step === 4 && version && (
            <>
              <p className="small">
                <strong>{version.name || `Version ${vi + 1}`}:</strong> {version.answer ? 'tap again to move the answer.' : `tap where ${role} should skate.`}
              </p>
              <label className="field">
                <span>How close counts as right</span>
                <select value={p.targetSize} onChange={(e) => hist.commit({ ...p, targetSize: e.target.value as TargetSize })}>
                  <option value="small">Tight ({TARGET_R.small[0]} ft)</option>
                  <option value="normal">Normal ({TARGET_R.normal[0]} ft)</option>
                  <option value="large">Loose ({TARGET_R.large[0]} ft)</option>
                </select>
              </label>
              <label className="field">
                <span>Right spot: why it works</span>
                <input value={version.good} onChange={(e) => patchVersion({ good: e.target.value }, `good-${vi}`)} placeholder="Our D has it. Give them a short pass." />
              </label>
              <label className="field">
                <span>Close: one way to be better</span>
                <input value={version.close} onChange={(e) => patchVersion({ close: e.target.value }, `close-${vi}`)} placeholder="That works. Get a step closer." />
              </label>
              <label className="field">
                <span>Wrong spot: what to look for</span>
                <input value={version.wrong} onChange={(e) => patchVersion({ wrong: e.target.value }, `wrong-${vi}`)} placeholder="Our D won it. Find a short passing lane." />
              </label>
            </>
          )}

          {step === 5 && (
            <>
              <label className="field">
                <span>Name of the play</span>
                <input value={p.title} onChange={(e) => hist.commit({ ...p, title: e.target.value }, 'title')} placeholder="Corner battle" />
              </label>
              <label className="field">
                <span>What the kid is told first</span>
                <input value={p.setup} onChange={(e) => hist.commit({ ...p, setup: e.target.value }, 'setup')} placeholder={`You are the ${role}. Watch who wins the puck.`} />
              </label>
              <label className="field">
                <span>The question at the freeze</span>
                <input value={p.prompt} onChange={(e) => hist.commit({ ...p, prompt: e.target.value }, 'prompt')} />
              </label>
              <label className="check">
                <input type="checkbox" checked={p.mirror} onChange={(e) => hist.commit({ ...p, mirror: e.target.checked })} /> Flip to the other side on some reps (only if no words say left or right)
              </label>
              {todo.length ? (
                <ul className="todo">
                  {todo.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              ) : (
                <p className="ok small">Ready.</p>
              )}
              <div className="row tight wrap">
                <button className="primary" disabled={!answersReady} onClick={() => onPlay(drill)}>
                  Try it now
                </button>
                <button className="secondary" disabled={todo.length > 0} onClick={save}>
                  Save
                </button>
              </div>
              <div className="row tight wrap">
                <CopyButton data={() => drill} label="Copy JSON" />
                <button className="ghost small" onClick={() => onAdvanced(drill)}>
                  Fine-tune in advanced editor
                </button>
              </div>
            </>
          )}

          {step <= 3 && (sel && ids.includes(sel) ? (
            <div className="selbox">
              <strong>{sel}{sel === p.role ? " (the kid's player)" : p.home.includes(sel) ? ' (our team)' : ' (their team)'}</strong>
              <label className="field">
                <span>Label: a position or number, up to 3 characters</span>
                <input
                  key={sel}
                  defaultValue={sel}
                  maxLength={3}
                  onBlur={(e) => {
                    if (!renamePlayer(sel, e.target.value)) e.target.value = sel;
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                />
              </label>
              {editing && step === 1 && (
                <div className="puckbox">
                  {editing.m.puck?.holder === sel ? (
                    <span className="small">
                      <strong>{sel} starts with the puck.</strong> You pass, dump or shoot in the next step.
                    </span>
                  ) : (
                    <button className="secondary small" onClick={() => giveTo(sel, editing.m.puck?.holder ?? null)}>
                      Give {sel} the puck
                    </button>
                  )}
                </div>
              )}
              <div className="facebox small">
                <span>
                  <strong>Looking:</strong> {editing?.m.face?.[sel] !== undefined ? 'where you turned them' : editing?.m.puck?.holder === sel ? 'where they skate (auto)' : 'at the puck (auto)'}
                </span>
                <span className="muted">Drag the orange dot in front of {sel} to turn them.</span>
                {editing?.m.face?.[sel] !== undefined && (
                  <button
                    className="ghost small"
                    onClick={() => {
                      const face = { ...(editing.m.face ?? {}) };
                      delete face[sel];
                      hist.commit(editing.set({ ...editing.m, face }));
                    }}
                  >
                    Back to auto
                  </button>
                )}
              </div>
              <div className="row tight wrap">
                {sel !== p.role && p.home.includes(sel) && (
                  <button className="ghost small" onClick={() => hist.commit({ ...p, role: sel })}>
                    Kid plays as {sel}
                  </button>
                )}
                <button className="ghost small danger" onClick={() => removePlayer(sel)}>
                  Delete {sel}
                </button>
              </div>
              {step > 1 && <p className="muted small">Delete takes {sel} off the ice in every move and version.</p>}
            </div>
          ) : (
            <p className="muted small">Tap a player to change their label or delete them.</p>
          ))}

          <div className="wiz-nav">
            <button className="ghost" disabled={step === 1} onClick={() => goStep((step - 1) as Step)}>
              Back
            </button>
            {step < 5 && (
              <button className="primary" onClick={() => goStep((step + 1) as Step)}>
                Next: {STEPS[step].label}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
