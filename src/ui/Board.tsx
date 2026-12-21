import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addPlayer,
  addStepAfter,
  boardActors,
  boardDrill,
  boardPuck,
  passLine,
  playFromRight,
  nearestTo,
  puckNote,
  snapToBoards,
  holdMs,
  getLine,
  labelsOf,
  lineTrack,
  MARK_COLORS,
  mistakes,
  newBoard,
  relabel,
  removePlayer,
  removeStep,
  rightFrom,
  setStep,
  setView,
  stepTimes,
  type Board as BoardT,
  type LineKey,
  type Mark,
  type MarkColor,
  type MarkKind,
  type Step,
} from '../core/board';
import { angleTo, facingKeys, puckOffsetFrom, sampleFacing } from '../core/facing';
import { insideBoards } from '../core/rink';
import type { XY } from '../core/types';
import { EXAMPLE_BOARDS } from '../drills/boards';
import { Rink } from './Rink';

// The coach board. Drive it live in front of the team: drag players and the
// puck, save steps, play them back, draw on the ice, and flip between what
// happened and the right way.

type Tab = LineKey | 'compare';
type Tool = 'move' | MarkKind | 'erase';

const KEY_NOW = 'hst.board.v1';
const KEY_LIB = 'hst.boards.v1';
const HIT_FT = 3.4;
const PUCK_HIT_FT = 2.2;
const DROP_FT = 4.5;
const HANDLE_FT = 7;

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const r1 = (p: XY): XY => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];
const dist = (a: XY, b: XY) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const newId = (p: string) => `${p}-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

function load<T>(k: string): T | null {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}
function save(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* storage full or blocked: the board still works for this visit */
  }
}
const isBoard = (b: unknown): b is BoardT => !!b && (b as BoardT).schema === 'board-1' && Array.isArray((b as BoardT).play) && (b as BoardT).play.length > 0;

function useHistory(initial: () => BoardT) {
  const [h, setH] = useState(() => ({ past: [] as BoardT[], now: initial(), future: [] as BoardT[] }));
  const last = useRef<{ key: string; at: number } | null>(null);
  const commit = (next: BoardT, key?: string) => {
    const t = Date.now();
    const merge = !!key && last.current?.key === key && t - last.current.at < 1500;
    last.current = key ? { key, at: t } : null;
    setH((s) => (merge ? { ...s, now: next } : { past: [...s.past, s.now].slice(-60), now: next, future: [] }));
  };
  const undo = () => setH((s) => (s.past.length ? { past: s.past.slice(0, -1), now: s.past[s.past.length - 1], future: [s.now, ...s.future] } : s));
  const redo = () => setH((s) => (s.future.length ? { past: [...s.past, s.now], now: s.future[0], future: s.future.slice(1) } : s));
  return { board: h.now, canUndo: h.past.length > 0, canRedo: h.future.length > 0, commit, undo, redo };
}

/** Distance from p to the segment a to b, in feet. */
function segDist(p: XY, a: XY, b: XY) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const f = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return dist(p, [a[0] + dx * f, a[1] + dy * f]);
}
function markDist(m: Mark, p: XY) {
  const [a, b] = [m.pts[0], m.pts[m.pts.length - 1]];
  if (m.kind === 'x') return dist(a, p);
  if (m.kind === 'circle') return Math.abs(dist(a, p) - dist(a, b));
  if (m.kind === 'arrow') return segDist(p, a, b);
  let best = Infinity;
  for (let i = 1; i < m.pts.length; i++) best = Math.min(best, segDist(p, m.pts[i - 1], m.pts[i]));
  return m.pts.length === 1 ? dist(a, p) : best;
}

function ArrowHead({ a, b, color, w, back = 0 }: { a: XY; b: XY; color: string; w: number; back?: number }) {
  const len = dist(a, b);
  if (len < 1) return null;
  const ux = (b[0] - a[0]) / len;
  const uy = (b[1] - a[1]) / len;
  const tip: XY = [b[0] - ux * back, b[1] - uy * back];
  const h = 2.6 + w;
  const base: XY = [tip[0] - ux * h, tip[1] - uy * h];
  const l: XY = [base[0] - uy * h * 0.55, base[1] + ux * h * 0.55];
  const r: XY = [base[0] + uy * h * 0.55, base[1] - ux * h * 0.55];
  return (
    <g>
      <line x1={a[0]} y1={a[1]} x2={base[0]} y2={base[1]} stroke={color} strokeWidth={w} strokeLinecap="round" />
      <polygon points={`${tip} ${l} ${r}`} fill={color} />
    </g>
  );
}

function MarkShape({ m }: { m: Mark }) {
  const c = MARK_COLORS[m.color];
  const w = 0.75;
  const [a, b] = [m.pts[0], m.pts[m.pts.length - 1]];
  if (m.kind === 'pen')
    return <polyline points={m.pts.map((p) => p.join(',')).join(' ')} fill="none" stroke={c} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" />;
  if (m.kind === 'arrow') return <ArrowHead a={a} b={b} color={c} w={w} />;
  if (m.kind === 'circle') return <circle cx={a[0]} cy={a[1]} r={Math.max(1.5, dist(a, b))} fill="none" stroke={c} strokeWidth={w} />;
  const s = 2.4;
  return (
    <g stroke={c} strokeWidth={w * 1.3} strokeLinecap="round">
      <line x1={a[0] - s} y1={a[1] - s} x2={a[0] + s} y2={a[1] + s} />
      <line x1={a[0] - s} y1={a[1] + s} x2={a[0] + s} y2={a[1] - s} />
    </g>
  );
}

const TOOLS: { k: Tool; label: string }[] = [
  { k: 'move', label: 'Move' },
  { k: 'pen', label: 'Pen' },
  { k: 'arrow', label: 'Arrow' },
  { k: 'circle', label: 'Circle' },
  { k: 'x', label: 'X' },
  { k: 'erase', label: 'Erase' },
];

type Act =
  | { kind: 'player'; id: string; start: XY; moved: boolean }
  | { kind: 'puck'; start: XY; moved: boolean }
  | { kind: 'turn'; id: string }
  | { kind: 'via'; mid: XY; moved: boolean }
  | { kind: 'draw' };

export function Board() {
  const { board, canUndo, canRedo, commit, undo, redo } = useHistory(() => {
    const b = load<BoardT>(KEY_NOW);
    return isBoard(b) ? b : clone(EXAMPLE_BOARDS[0]);
  });
  const [library, setLibrary] = useState<BoardT[]>(() => (load<BoardT[]>(KEY_LIB) ?? []).filter(isBoard));
  const [tab, setTab] = useState<Tab>('play');
  const [iRaw, setI] = useState(0);
  const [tool, setTool] = useState<Tool>('move');
  const [color, setColor] = useState<MarkColor>('red');
  const [sel, setSel] = useState<string | null>(null);
  const [present, setPresent] = useState(false);
  const [rate, setRate] = useState(1);
  const [live, setLive] = useState<Step | null>(null);
  const [liveMark, setLiveMark] = useState<Mark | null>(null);
  const [anim, setAnim] = useState<number | null>(null); // step position while animating, e.g. 2.4
  const [labelDraft, setLabelDraft] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const act = useRef<Act | null>(null);
  const raf = useRef(0);

  useEffect(() => save(KEY_NOW, board), [board]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const hasRight = !!board.right;
  const effTab: Tab = !hasRight && tab !== 'play' ? 'play' : tab;
  const line: LineKey = effTab === 'compare' ? 'right' : effTab;
  const steps = getLine(board, line);
  const count = effTab === 'compare' ? Math.min(board.play.length, board.right!.length) : steps.length;
  const i = Math.max(0, Math.min(iRaw, count - 1));
  const editable = effTab !== 'compare' && anim === null;
  // Present is for showing the team: drawing still works, moving and pass handles do not.
  const moving = editable && tool === 'move' && !present;

  const drill = useMemo(() => boardDrill(board), [board]);
  const ids = useMemo(() => board.players.map((p) => p.id), [board.players]);
  const labels = useMemo(() => labelsOf(board), [board]);

  const shownSteps = useMemo(() => (live ? steps.map((s, k) => (k === i ? live : s)) : steps), [steps, live, i]);
  const track = useMemo(() => lineTrack(shownSteps), [shownSteps]);
  const times = useMemo(() => stepTimes(shownSteps), [shownSteps]);
  const fkeys = useMemo(() => facingKeys(drill, track, ids), [drill, track, ids]);

  const u = anim ?? i;
  const timeAt = (tm: number[], x: number) => {
    const k = Math.min(Math.floor(x), tm.length - 1);
    const f = x - k;
    return k >= tm.length - 1 ? tm[tm.length - 1] : tm[k] + (tm[k + 1] - tm[k]) * f;
  };
  const t = timeAt(times, u);
  const actors = boardActors(shownSteps, times, ids, t);
  const facing = sampleFacing(fkeys, ids, t);
  const stick = puckOffsetFrom(fkeys, drill);
  const puck = boardPuck(shownSteps, times, t, (id, ms) => stick([0, 0], id, ms));
  const cur = shownSteps[i];

  // Compare: where the play line had each player, against the right way.
  const misses = effTab === 'compare' && anim === null ? mistakes(board, i) : [];
  const wrongFacing = useMemo(() => {
    if (effTab !== 'compare') return {};
    const tr = lineTrack(board.play);
    const k = facingKeys(drill, tr, ids);
    return sampleFacing(k, ids, stepTimes(board.play)[i] ?? 0);
  }, [effTab, board.play, drill, ids, i]);

  const stop = () => {
    cancelAnimationFrame(raf.current);
    setAnim(null);
  };
  const go = (k: number) => {
    stop();
    setLive(null);
    setI(Math.max(0, Math.min(k, count - 1)));
  };
  /** Skate from step position `from` to step `to`, then stop there. */
  const animate = (from: number, to: number) => {
    cancelAnimationFrame(raf.current);
    const target = Math.min(to, count - 1);
    if (target <= from) return;
    const durs = times.map((tm, k) => (k < times.length - 1 ? Math.max(100, times[k + 1] - tm) : 1));
    let pos = from;
    let last = performance.now();
    let hold = 0; // ms left to pause on a step reached mid play, so the callout can be read
    setLive(null);
    setSel(null);
    const tick = (now: number) => {
      // rAF time can be a little behind performance.now(), so never step backward.
      const real = Math.max(0, Math.min(64, now - last));
      last = now;
      if (hold > 0) {
        hold -= real;
        raf.current = requestAnimationFrame(tick);
        return;
      }
      const k = Math.floor(pos);
      pos += (real * rate) / durs[Math.max(0, Math.min(k, durs.length - 1))];
      if (pos >= target) {
        setAnim(null);
        setI(target);
        return;
      }
      if (Math.floor(pos) > k) {
        pos = Math.floor(pos);
        hold = holdMs(shownSteps[pos]);
      }
      setAnim(pos);
      raf.current = requestAnimationFrame(tick);
    };
    setAnim(pos);
    raf.current = requestAnimationFrame(tick);
  };
  const next = () => (anim !== null ? (setI(Math.ceil(anim)), stop()) : i < count - 1 ? animate(i, i + 1) : undefined);
  const prev = () => go(anim !== null ? Math.floor(anim) : i - 1);
  const playAll = () => {
    if (anim !== null) {
      setI(Math.floor(anim));
      return stop();
    }
    if (count < 2) return setNote('Add a step first: + Step, then move players.');
    animate(i >= count - 1 ? 0 : i, count - 1);
  };

  const say = (m: string) => setNote(m);
  useEffect(() => {
    if (!note) return;
    const h = window.setTimeout(() => setNote(null), 3500);
    return () => window.clearTimeout(h);
  }, [note]);

  const put = (s: Step, key?: string) => commit(setStep(board, line, i, s), key);

  // ---------- pointer ----------
  const selPos = sel ? actors[sel] : null;
  const handle: XY | null =
    moving && sel && selPos
      ? (() => {
          const a = ((facing[sel] ?? 90) * Math.PI) / 180;
          return [selPos[0] + Math.cos(a) * HANDLE_FT, selPos[1] + Math.sin(a) * HANDLE_FT];
        })()
      : null;

  // The puck's path into this step, with a dot to bend it off the boards.
  const pline = moving ? passLine(shownSteps, i) : null;
  const pmid: XY | null = pline ? [(pline.from[0] + pline.to[0]) / 2, (pline.from[1] + pline.to[1]) / 2] : null;
  const bend: XY | null = pline ? pline.via ?? pmid : null;

  const onPointer = (kind: 'down' | 'move' | 'up', p: XY) => {
    if (!editable) {
      if (kind === 'down' && effTab === 'compare') say('Compare only shows. Pick What happened or Right way to change things.');
      return;
    }
    if (kind === 'down') {
      if (tool === 'erase') {
        const marks = cur.marks;
        let best = -1;
        let bd = 3;
        marks.forEach((m, k) => {
          const d = markDist(m, p);
          if (d < bd) [best, bd] = [k, d];
        });
        if (best >= 0) put({ ...cur, marks: marks.filter((_, k) => k !== best) });
        else say('Tap right on a drawing to erase it.');
        return;
      }
      if (tool === 'move' && present) return;
      if (tool !== 'move') {
        const m: Mark = { id: newId('m'), kind: tool, color, pts: [r1(p)] };
        if (tool === 'x') {
          put({ ...cur, marks: [...cur.marks, m] });
          return;
        }
        act.current = { kind: 'draw' };
        setLiveMark(tool === 'pen' ? m : { ...m, pts: [r1(p), r1(p)] });
        return;
      }
      if (handle && sel && dist(handle, p) < 2.4) {
        act.current = { kind: 'turn', id: sel };
        setLive(clone(cur));
        return;
      }
      let hit: string | null = null;
      let hd = HIT_FT;
      for (const id of ids) {
        const a = actors[id];
        if (a && dist(a, p) < hd) [hit, hd] = [id, dist(a, p)];
      }
      // The bend dot wins only when it is the closest thing under the finger.
      if (bend && pmid && dist(bend, p) < 2.4 && dist(bend, p) < hd && !(puck && dist(puck.xy, p) < dist(bend, p))) {
        act.current = { kind: 'via', mid: pmid, moved: false };
        setLive(clone(cur));
        return;
      }
      if (puck && dist(puck.xy, p) < PUCK_HIT_FT && dist(puck.xy, p) <= hd) {
        act.current = { kind: 'puck', start: p, moved: false };
        setLive(clone(cur));
        return;
      }
      if (hit) {
        act.current = { kind: 'player', id: hit, start: p, moved: false };
        setLive(clone(cur));
        return;
      }
      setSel(null);
      return;
    }
    const a = act.current;
    if (!a) return;
    if (kind === 'move') {
      if (a.kind === 'draw') {
        setLiveMark((m) => {
          if (!m) return m;
          if (m.kind === 'pen') return dist(m.pts[m.pts.length - 1], p) > 0.6 ? { ...m, pts: [...m.pts, r1(p)] } : m;
          return { ...m, pts: [m.pts[0], r1(p)] };
        });
        return;
      }
      if (!live) return;
      if (a.kind === 'turn') {
        const at = live.pos[a.id];
        if (at && dist(at, p) > 1) setLive({ ...live, face: { ...(live.face ?? {}), [a.id]: Math.round(angleTo(at, p) / 5) * 5 % 360 } });
        return;
      }
      if (a.kind === 'via') {
        a.moved = true;
        setLive({ ...live, puckVia: r1(snapToBoards(drill.rink, p).xy) });
        return;
      }
      if (!a.moved && dist(a.start, p) < 0.8) return;
      a.moved = true;
      if (a.kind === 'player') setLive({ ...live, pos: { ...live.pos, [a.id]: r1(p) } });
      else setLive({ ...live, puck: { xy: r1(p) } });
      return;
    }
    // up
    act.current = null;
    if (a.kind === 'draw') {
      const m = liveMark;
      setLiveMark(null);
      if (!m) return;
      const size = dist(m.pts[0], m.pts[m.pts.length - 1]);
      if (m.kind !== 'pen' && size < 1.5) return say(m.kind === 'arrow' ? 'Drag to draw an arrow.' : 'Drag out from the middle to draw a circle.');
      put({ ...cur, marks: [...cur.marks, m] });
      return;
    }
    const s = live;
    setLive(null);
    if (!s) return;
    if (a.kind === 'turn') return put(s);
    if (a.kind === 'via') {
      if (!a.moved) return say(pline?.kind === 'pass' ? 'Drag this dot onto the boards to make it a bank pass.' : 'Drag this dot onto the boards to make it a rim.');
      const snap = snapToBoards(drill.rink, p);
      if (!snap.boards && dist(p, a.mid) < 3) {
        const { puckVia: _, ...rest } = s;
        return put(rest);
      }
      if (!insideBoards(drill.rink, snap.xy)) return say('Keep the puck inside the boards.');
      put(s);
      return say(snap.boards ? (pline?.kind === 'pass' ? 'Bank pass. It meets the player as the step ends.' : 'Rim. The puck runs off the boards.') : 'The puck curves through that spot. Drag the dot back to the middle to straighten it.');
    }
    if (a.kind === 'player') {
      if (!a.moved) {
        setSel(a.id);
        setLabelDraft(labels[a.id] ?? '');
        return;
      }
      setSel(a.id);
      setLabelDraft(labels[a.id] ?? '');
      if (!insideBoards(drill.rink, p)) return say('Keep players inside the boards.');
      // A loose puck on this player's stick goes with them: they take it.
      const before = steps[i];
      if (before.puck?.xy && nearestTo(before, before.puck.xy) === a.id) {
        put({ ...s, puck: { holder: a.id } });
        return say(`${labels[a.id]} takes the loose puck with them. Drag the puck away if they should leave it.`);
      }
      return put(s);
    }
    if (!a.moved) return;
    let to: string | null = null;
    let td = DROP_FT;
    // A drop a little past the stick still counts.
    for (const id of ids) {
      const at = s.pos[id];
      if (!at) continue;
      // Count a drop on the player or on the stick where the puck is drawn.
      const o = stick([0, 0], id, times[i] ?? 0);
      const d = Math.min(dist(at, p), dist([at[0] + o[0], at[1] + o[1]], p));
      if (d < td) [to, td] = [id, d];
    }
    const { puckVia: _, ...fresh } = s;
    if (to) {
      const from = cur.puck?.holder;
      put({ ...fresh, puck: { holder: to } });
      if (from && from !== to) say(`${labels[from]} to ${labels[to]}. The puck gets there as ${labels[to]} does. Drag the dot on the pass line onto the boards to bank it.`);
      return;
    }
    if (!insideBoards(drill.rink, p)) return say('Keep the puck inside the boards.');
    put({ ...fresh, puck: { xy: r1(p) } });
    if (i > 0 && passLine([shownSteps[i - 1], { ...fresh, puck: { xy: r1(p) } }], 1)) say('Dump. It lands as the step ends. Drag the dot on its path onto the boards to make it a rim.');
  };

  // ---------- keyboard ----------
  const keys = useRef({ next, prev, playAll, undo, redo, setPresent });
  keys.current = { next, prev, playAll, undo, redo, setPresent };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = keys.current;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        return e.shiftKey ? k.redo() : k.undo();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        return k.redo();
      }
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        k.next();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        k.prev();
      } else if (e.key === ' ') {
        e.preventDefault();
        k.playAll();
      } else if (e.key === 'Escape') k.setPresent(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    document.body.classList.toggle('presenting', present);
    return () => document.body.classList.remove('presenting');
  }, [present]);

  // ---------- board actions ----------
  const addStep = () => {
    commit(addStepAfter(board, line, i));
    stop();
    setLive(null);
    setI(i + 1);
    say(`Step ${i + 2} added as a copy. Move players for the next picture.`);
  };
  const delStep = () => {
    if (steps.length <= 1) return;
    commit(removeStep(board, line, i));
    setI(Math.max(0, i - 1));
  };
  const startRight = () => {
    commit(rightFrom(board, i));
    setTab('right');
    say(`The right way starts as a copy through step ${i + 1}. Add steps and move players to show it.`);
  };
  const copyToPlay = () => {
    commit(playFromRight(board));
    stop();
    setTab('play');
    say('What happened is now a copy of the right way. Change the steps where they went wrong. Undo puts it back.');
  };
  const dropRight = () => {
    commit({ ...board, right: null });
    setTab('play');
  };
  const openBoard = (b: BoardT) => {
    stop();
    commit(clone(b));
    setTab('play');
    setI(0);
    setSel(null);
  };
  const saveToLibrary = () => {
    const b = board.title.trim() ? board : { ...board, title: `Board ${library.length + 1}` };
    if (b !== board) commit(b);
    const lib = [...library.filter((x) => x.id !== b.id), b];
    setLibrary(lib);
    save(KEY_LIB, lib);
    say(`Saved "${b.title}" on this device.`);
  };
  const deleteSaved = (id: string) => {
    const lib = library.filter((x) => x.id !== id);
    setLibrary(lib);
    save(KEY_LIB, lib);
  };

  const selPlayer = sel ? board.players.find((p) => p.id === sel) : undefined;
  const setFaceAuto = () => {
    if (!sel || !cur.face) return;
    const f = { ...cur.face };
    delete f[sel];
    put({ ...cur, face: f });
  };

  // ---------- drawing ----------
  const marks = anim === null && effTab !== 'compare' ? cur.marks : [];
  const overlay = (
    <g pointerEvents="none">
      {pline && bend && (
        <g>
          <polyline
            points={(pline.via ? [pline.from, pline.via, pline.to] : [pline.from, pline.to]).map((q) => q.join(',')).join(' ')}
            fill="none"
            stroke="#111"
            strokeOpacity={0.55}
            strokeWidth={0.35}
            strokeDasharray="1 0.7"
          />
          <circle cx={bend[0]} cy={bend[1]} r={1.3} fill={pline.via ? '#1c7ed6' : '#fff'} stroke="#1c7ed6" strokeWidth={0.4} />
        </g>
      )}
      {marks.map((m) => (
        <MarkShape key={m.id} m={m} />
      ))}
      {liveMark && <MarkShape m={liveMark} />}
      {misses.map((m) => (
        <ArrowHead key={`a${m.id}`} a={m.wrong} b={m.right} color={MARK_COLORS.red} w={0.55} back={3.2} />
      ))}
      {handle && selPos && (
        <g>
          <line x1={selPos[0]} y1={selPos[1]} x2={handle[0]} y2={handle[1]} stroke="#e8590c" strokeWidth={0.35} strokeDasharray="0.8 0.5" />
          <circle cx={handle[0]} cy={handle[1]} r={1.5} fill="#e8590c" stroke="#fff" strokeWidth={0.35} />
        </g>
      )}
      {puck?.holder && actors[puck.holder] && (
        <circle cx={actors[puck.holder]![0]} cy={actors[puck.holder]![1]} r={3.7} fill="none" stroke="#111" strokeWidth={0.4} strokeDasharray="1.2 0.6" />
      )}
      {sel && selPos && moving && <circle cx={selPos[0]} cy={selPos[1]} r={4.3} fill="none" stroke="#e8590c" strokeWidth={0.45} />}
    </g>
  );
  const underlay = (
    <g pointerEvents="none">
      {misses.map((m) => (
        <g key={`g${m.id}`} transform={`translate(${m.wrong[0]} ${m.wrong[1]})`}>
          <g transform={`rotate(${(wrongFacing[m.id] ?? 90).toFixed(1)})`}>
            <ellipse rx={2.05} ry={2.85} fill="rgba(224,49,49,0.12)" stroke={MARK_COLORS.red} strokeWidth={0.35} strokeDasharray="0.9 0.6" />
          </g>
          <text className="ghost-label" y={0.95}>
            {labels[m.id]}
          </text>
        </g>
      ))}
    </g>
  );

  const caption = anim === null ? cur.caption : shownSteps[Math.floor(anim)]?.caption;
  // What the puck does on the step now playing, or the one just reached.
  const into = anim === null ? i : Math.min(count - 1, Math.floor(anim) + 1);
  const puckSays = effTab === 'compare' ? '' : puckNote(shownSteps, into, (id) => labels[id] ?? id);
  const stepLabel = `Step ${(anim === null ? i : Math.floor(anim)) + 1} of ${count}`;

  const lineTabs = (
    <div className="seg bd-lines" role="tablist" aria-label="Line">
      <button role="tab" aria-selected={effTab === 'play'} className={effTab === 'play' ? 'on' : ''} onClick={() => (stop(), setTab('play'))}>
        What happened
      </button>
      {hasRight && (
        <>
          <button role="tab" aria-selected={effTab === 'right'} className={effTab === 'right' ? 'on right' : 'right'} onClick={() => (stop(), setTab('right'))}>
            Right way
          </button>
          <button role="tab" aria-selected={effTab === 'compare'} className={effTab === 'compare' ? 'on' : ''} onClick={() => (stop(), setTab('compare'))}>
            Compare
          </button>
        </>
      )}
    </div>
  );

  const toolbar = (
    <div className="bd-tools">
      <div className="seg" aria-label="Tool">
        {TOOLS.map((x) => (
          <button key={x.k} className={tool === x.k ? 'on' : ''} onClick={() => setTool(x.k)} disabled={!editable && x.k !== 'move'}>
            {x.label}
          </button>
        ))}
      </div>
      <div className="swatches" aria-label="Color">
        {(Object.keys(MARK_COLORS) as MarkColor[]).map((c) => (
          <button
            key={c}
            className={`swatch${color === c ? ' on' : ''}`}
            style={{ background: MARK_COLORS[c] }}
            aria-label={c}
            title={c}
            onClick={() => {
              setColor(c);
              if (tool === 'move' || tool === 'erase') setTool('pen');
            }}
          />
        ))}
      </div>
      <button className="ghost small" onClick={() => put({ ...cur, marks: [] })} disabled={!editable || !cur.marks.length}>
        Clear drawings
      </button>
      <span className="bd-undo">
        <button className="ghost small" onClick={undo} disabled={!canUndo}>
          Undo
        </button>
        <button className="ghost small" onClick={redo} disabled={!canRedo}>
          Redo
        </button>
      </span>
    </div>
  );

  const nav = (
    <div className="bd-nav">
      <button className="ghost" onClick={prev} disabled={anim === null && i === 0}>
        Back
      </button>
      <button className="primary" onClick={playAll}>
        {anim !== null ? 'Pause' : i >= count - 1 ? 'From the start' : 'Play'}
      </button>
      <button className="secondary" onClick={next} disabled={anim === null && i >= count - 1}>
        Next
      </button>
      <span className="bd-count">{stepLabel}</span>
      <select className="bd-rate" value={rate} onChange={(e) => setRate(Number(e.target.value))} aria-label="Speed">
        <option value={0.5}>Slow</option>
        <option value={1}>Normal</option>
      </select>
      {effTab !== 'compare' && !present && (
        <button className="ghost bd-add" onClick={addStep} disabled={anim !== null}>
          + Step
        </button>
      )}
      <button className="ghost bd-present" onClick={() => setPresent((v) => !v)}>
        {present ? 'Exit' : 'Present'}
      </button>
    </div>
  );

  return (
    <div className={`board${present ? ' present' : ''}`}>
      <div className="bd-main">
        <div className="bd-top">
          {lineTabs}
          {!hasRight && anim === null && (
            <button className="ghost small bd-rightway" onClick={startRight}>
              Show the right way from step {i + 1}
            </button>
          )}
          {effTab === 'right' && anim === null && (
            <button className="ghost small bd-rightway" onClick={copyToPlay} title="Replace What happened with a copy of these steps">
              Copy to What happened
            </button>
          )}
        </div>
        {toolbar}
        <div className={`bd-rink${effTab === 'right' ? ' line-right' : ''}`}>
          <Rink
            drill={drill}
            actors={actors}
            facing={facing}
            puck={puck}
            labels={labels}
            highlight={misses.map((m) => m.id)}
            interactive={editable}
            onPointer={onPointer}
            underlay={underlay}
            overlay={overlay}
            ariaLabel={`Coach board, ${effTab === 'play' ? 'what happened' : effTab === 'right' ? 'the right way' : 'compare'}, ${stepLabel}`}
          />
          {effTab === 'right' && <span className="bd-badge right">Right way</span>}
          {effTab === 'compare' && <span className="bd-badge compare">Red outline: where they were. Arrow: where they should be.</span>}
          {note && <div className="toast">{note}</div>}
        </div>
        <div className={`bd-caption${caption || puckSays ? '' : ' empty'}`} aria-live="polite">
          {puckSays && <span className="bd-puck">{puckSays}</span>}
          {caption || (puckSays ? '' : ' ')}
        </div>
        {nav}
        <div className="bd-strip">
          {Array.from({ length: count }, (_, k) => {
            const s = steps[k];
            const miss = effTab === 'compare' ? mistakes(board, k).length : 0;
            return (
              <button key={k} className={`card${k === i ? ' on' : ''}`} onClick={() => go(k)}>
                <b>Step {k + 1}</b>
                {effTab !== 'compare' && <span className="small puck-note">{k === 0 ? (s.puck?.holder ? `${labels[s.puck.holder]} has the puck` : '') : puckNote(steps, k, (id) => labels[id] ?? id)}</span>}
                <span className="muted small">{effTab === 'compare' ? (miss ? `${miss} out of place` : 'All good') : s.caption || (s.marks.length ? `${s.marks.length} drawing${s.marks.length > 1 ? 's' : ''}` : ' ')}</span>
              </button>
            );
          })}
        </div>
        {effTab !== 'compare' && (
          <label className="bd-callout">
            Callout for step {i + 1}
            <input
              value={cur.caption}
              maxLength={140}
              placeholder="What should they see here? It shows on the rink."
              onChange={(e) => put({ ...cur, caption: e.target.value }, `cap${line}${i}`)}
              disabled={anim !== null}
            />
          </label>
        )}
        {effTab !== 'compare' &&
          !present &&
          i > 0 &&
          (() => {
            const auto = Math.round((times[i] - times[i - 1]) / 100) * 100;
            const ms = cur.durMs ?? auto;
            const nudge = (d: number) => put({ ...cur, durMs: Math.min(4000, Math.max(200, Math.round((ms + d) / 100) * 100)) }, `dur${line}${i}`);
            return (
              <div className="bd-movetime">
                <span className="bd-mt-label">Move into step {i + 1}</span>
                <div className="bd-mt-row">
                  <button className="secondary small" onClick={() => nudge(-100)} disabled={anim !== null || ms <= 200} aria-label="Shorter move">
                    − 0.1 s
                  </button>
                  <b aria-live="polite">{(ms / 1000).toFixed(1)} s</b>
                  <button className="secondary small" onClick={() => nudge(100)} disabled={anim !== null || ms >= 4000} aria-label="Longer move">
                    + 0.1 s
                  </button>
                  {cur.durMs == null ? (
                    <span className="muted small">Auto</span>
                  ) : (
                    <button className="ghost small" onClick={() => put({ ...cur, durMs: null }, `dur${line}${i}`)} disabled={anim !== null}>
                      Back to auto
                    </button>
                  )}
                </div>
              </div>
            );
          })()}
      </div>

      <aside className="bd-side">
        <section>
          <label className="field">
            Board name
            <input value={board.title} placeholder="Name this board" onChange={(e) => commit({ ...board, title: e.target.value }, 'title')} />
          </label>
          <div className="row tight wrap">
            <button className="secondary small" onClick={saveToLibrary}>
              Save
            </button>
            <select
              className="bd-open"
              value=""
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'new') openBoard(newBoard(newId('b')));
                else if (v.startsWith('ex:')) openBoard({ ...clone(EXAMPLE_BOARDS[Number(v.slice(3))]), id: newId('b') });
                else if (v.startsWith('lib:')) openBoard(library[Number(v.slice(4))]);
              }}
              aria-label="New or open"
            >
              <option value="" disabled>
                New or open
              </option>
              <option value="new">New board, 5 on 5</option>
              {EXAMPLE_BOARDS.map((b, k) => (
                <option key={b.id} value={`ex:${k}`}>
                  Example: {b.title}
                </option>
              ))}
              {library.map((b, k) => (
                <option key={b.id} value={`lib:${k}`}>
                  {b.title}
                </option>
              ))}
            </select>
          </div>
          {library.length > 0 && (
            <details>
              <summary className="small">Saved on this device ({library.length})</summary>
              {library.map((b) => (
                <div key={b.id} className="lib-row">
                  <span>{b.title}</span>
                  <button className="ghost small danger" onClick={() => deleteSaved(b.id)}>
                    Delete
                  </button>
                </div>
              ))}
            </details>
          )}
        </section>

        {selPlayer && editable ? (
          <section className="bd-selbox">
            <h3>
              {selPlayer.team === 'home' ? 'Our' : 'Their'} {labels[selPlayer.id]}
            </h3>
            <label className="field">
              Label
              <input
                value={labelDraft}
                maxLength={3}
                onChange={(e) => setLabelDraft(e.target.value.toUpperCase())}
                onBlur={() => {
                  const b = relabel(board, selPlayer.id, labelDraft);
                  if (b) commit(b);
                  else {
                    setLabelDraft(labels[selPlayer.id]);
                    if (labelDraft.trim() && labelDraft.trim().toUpperCase() !== labels[selPlayer.id]) say(`That team already has a ${labelDraft.trim().toUpperCase()}.`);
                  }
                }}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              />
            </label>
            <p className="small muted">
              {cur.face?.[selPlayer.id] !== undefined
                ? 'You turned this player. They keep looking that way until you change it.'
                : 'Drag the orange dot to turn them. On their own, players look where they skate or at the puck.'}
            </p>
            <div className="row tight wrap">
              {cur.face?.[selPlayer.id] !== undefined && (
                <button className="ghost small" onClick={setFaceAuto}>
                  Back to auto
                </button>
              )}
              {cur.puck?.holder !== selPlayer.id && (
                <button className="ghost small" onClick={() => put({ ...cur, puck: { holder: selPlayer.id } })}>
                  Give them the puck
                </button>
              )}
              <button
                className="ghost small danger"
                onClick={() => {
                  commit(removePlayer(board, selPlayer.id));
                  setSel(null);
                }}
              >
                Take off the ice
              </button>
            </div>
          </section>
        ) : (
          <section className="bd-help">
            <h3>How it works</h3>
            <ul className="small">
              <li>Drag a player to move them. Tap one to turn or rename them.</li>
              <li>A dashed ring marks who has the puck. Each step card says how the puck moved.</li>
              <li>Drag the puck onto a player to pass. The puck gets there as they do, at the end of the step.</li>
              <li>Drag the puck to open ice to dump it. Passes and dumps land as the step ends, when the skaters reach their spots.</li>
              <li>To pick up a loose puck, skate a player within 4 ft of it, then drag the puck onto them. Play shows them take it as they arrive.</li>
              <li>A dashed line shows the puck's path. Drag its dot onto the boards for a bank pass or a rim.</li>
              <li>+ Step saves the next picture. Next and Back walk through them, so you can stop and ask.</li>
              <li>Move into step sets how long the move to that step takes. Play pauses on steps with a callout and runs straight through steps without one.</li>
              <li>Pen, Arrow, Circle and X draw on the step you are on.</li>
              <li>Keys: arrows step, space plays, Esc leaves Present.</li>
            </ul>
          </section>
        )}

        <section>
          <h3>Ice</h3>
          <div className="row tight wrap">
            <div className="seg">
              <button className={board.view === 'half' ? 'on' : ''} onClick={() => commit(setView(board, 'half'))}>
                Half
              </button>
              <button className={board.view === 'breakout' ? 'on' : ''} onClick={() => commit(setView(board, 'breakout'))} title="Our end through their blue line">
                To 2nd blue
              </button>
              <button className={board.view === 'full' ? 'on' : ''} onClick={() => commit(setView(board, 'full'))}>
                Full
              </button>
            </div>
            <button
              className="ghost small"
              disabled={!editable}
              onClick={() => {
                const r = addPlayer(board, 'home', [42.5, 40]);
                commit(r.board);
                setSel(r.id);
                setLabelDraft(labelsOf(r.board)[r.id]);
              }}
            >
              + Our player
            </button>
            <button
              className="ghost small"
              disabled={!editable}
              onClick={() => {
                const r = addPlayer(board, 'away', [42.5, 46]);
                commit(r.board);
                setSel(r.id);
                setLabelDraft(labelsOf(r.board)[r.id]);
              }}
            >
              + Their player
            </button>
          </div>
        </section>

        <section>
          <h3>Steps</h3>
          <div className="row tight wrap">
            <button className="ghost small danger" onClick={delStep} disabled={!editable || steps.length <= 1}>
              Delete step {i + 1}
            </button>
            {hasRight ? (
              <button className="ghost small danger" onClick={dropRight}>
                Delete the right way
              </button>
            ) : null}
          </div>
          {hasRight && <p className="small muted">The right way is its own line of steps. Compare lines up step 1 with step 1, step 2 with step 2, and so on.</p>}
          {hasRight && effTab === 'right' && (
            <p className="small muted">Built your play here by mistake? Copy to What happened, next to the tabs above the rink, replaces What happened with these steps. Then change the steps where they went wrong.</p>
          )}
        </section>
      </aside>
    </div>
  );
}
