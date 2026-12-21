import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  addActor,
  addBranch,
  addTarget,
  applyRoute,
  blankDrill,
  branchOf,
  buildContrast,
  copyDrill,
  linkedZones,
  modelToTarget,
  moveSplit,
  moveZones,
  nextLabel,
  patchBranch,
  removeActor,
  removeActorKey,
  removeBranch,
  renameActor,
  renameBranch,
  setActorAt,
  setPause,
  setPuckAt,
  snapMs,
  splitMs,
  laneTrack,
  type EditResult,
  type Lane,
} from '../core/edit';
import { GRADE_WORDS, inArea } from '../core/grade';
import { RINK_PRESETS } from '../core/rink';
import { actorIds, samplePuck, sampleActors, trackEnd } from '../core/timeline';
import type { CircleArea, Drill, Grade, RinkView, XY } from '../core/types';
import { parseDrillText, validateDrill } from '../core/validate';
import { CopyButton, download } from './Bench';
import { COLORS, Rink, type ZoneDraw } from './Rink';
import { facingKeys, puckOffsetFrom, sampleFacing, turnedIds } from '../core/facing';
import { useClock } from './useClock';
import { STARTERS } from '../drills';

type Tool = 'move' | 'route' | 'puck' | 'target';
const UNDO_LIMIT = 30; // spec C6 note
const HIT_FT = 3.6;

// ---------- undo history: each drag counts once, text edits coalesce ----------

function useHistory(initial: Drill) {
  const [h, setH] = useState({ past: [] as Drill[], present: initial, future: [] as Drill[] });
  const last = useRef<{ key: string; at: number } | null>(null);
  const commit = (next: Drill, key?: string) => {
    const now = Date.now();
    const coalesce = !!key && last.current?.key === key && now - last.current.at < 1500;
    last.current = key ? { key, at: now } : null;
    setH((s) => (coalesce ? { ...s, present: next } : { past: [...s.past, s.present].slice(-UNDO_LIMIT), present: next, future: [] }));
  };
  const replace = (next: Drill) => setH((s) => ({ ...s, present: next }));
  const undo = () => {
    last.current = null;
    setH((s) => (s.past.length ? { past: s.past.slice(0, -1), present: s.past[s.past.length - 1], future: [s.present, ...s.future] } : s));
  };
  const redo = () => {
    last.current = null;
    setH((s) => (s.future.length ? { past: [...s.past, s.present], present: s.future[0], future: s.future.slice(1) } : s));
  };
  const reset = (d: Drill) => {
    last.current = null;
    setH({ past: [], present: d, future: [] });
  };
  return { drill: h.present, canUndo: h.past.length > 0, canRedo: h.future.length > 0, commit, replace, undo, redo, reset };
}

// ---------- local storage (one viewer's browser only) ----------

const DRAFT_KEY = 'hst.draft.v1';
export const LIBRARY_KEY = 'hst.library.v1';

export function loadLibrary(): Drill[] {
  try {
    const raw = localStorage.getItem(LIBRARY_KEY);
    return raw ? (JSON.parse(raw) as Drill[]) : [];
  } catch {
    return [];
  }
}
function saveLibrary(list: Drill[]): boolean {
  try {
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}
function loadDraft(): Drill | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as Drill;
    return d && d.schemaVersion === 1 && Array.isArray(d.shared) ? d : null;
  } catch {
    return null;
  }
}

// ---------- editor ----------

export function Editor({
  sample,
  current,
  library,
  onLibrary,
  onPlay,
}: {
  sample: Drill;
  current: Drill;
  library: Drill[];
  onLibrary: (l: Drill[]) => void;
  onPlay: (d: Drill) => void;
}) {
  const hist = useHistory(useMemo(() => loadDraft() ?? copyDrill(sample), [sample]));
  const d = hist.drill;
  const [lane, setLane] = useState<Lane>({ branchId: d.branches[0]?.id ?? null, review: 'model' });
  const [tool, setTool] = useState<Tool>('move');
  const [sel, setSel] = useState<string | null>(d.role);
  const [zoneSel, setZoneSel] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [stroke, setStroke] = useState<XY[] | null>(null);
  const [routeSpeed, setRouteSpeed] = useState(10);
  const [saveState, setSaveState] = useState<'saved' | 'blocked' | 'pending'>('saved');
  const clock = useClock(false);
  const drag = useRef<
    | { kind: 'actor'; id: string; base: Drill; moved: boolean }
    | { kind: 'zone'; idx: number[]; base: Drill; moved: boolean }
    | { kind: 'route'; id: string; pts: XY[] }
    | null
  >(null);
  const msgTimer = useRef<number | undefined>(undefined);
  const fileRef = useRef<HTMLInputElement>(null);

  const say = (text: string, bad = false) => {
    setMsg({ text, bad });
    window.clearTimeout(msgTimer.current);
    msgTimer.current = window.setTimeout(() => setMsg(null), bad ? 4500 : 2500);
  };
  const apply = (r: EditResult, key?: string) => {
    if (r.ok) hist.commit(r.drill, key);
    else say(r.error, true);
    return r.ok;
  };

  // Keep lane and selection valid after undo, rename or delete.
  useEffect(() => {
    if (lane.branchId && !branchOf(d, lane.branchId)) setLane({ branchId: d.branches[0]?.id ?? null, review: 'model' });
    else if (lane.review === 'contrast' && lane.branchId && !branchOf(d, lane.branchId)?.review.contrast) setLane({ ...lane, review: 'model' });
    if (sel && !actorIds(d).includes(sel)) setSel(null);
  }, [d, lane, sel]);

  // Autosave the draft within 2 s of a change (spec section 11 "Editor").
  useEffect(() => {
    setSaveState('pending');
    const id = window.setTimeout(() => {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
        setSaveState('saved');
      } catch {
        setSaveState('blocked');
      }
    }, 800);
    return () => window.clearTimeout(id);
  }, [d]);

  const branch = lane.branchId ? branchOf(d, lane.branchId) : undefined;
  const track = useMemo(() => laneTrack(d, lane), [d, lane]);
  const split = splitMs(d);
  const pause = branch?.read.ms ?? null;
  const end = Math.min(30_000, Math.max(branch ? Math.max(trackEnd(track), pause!) + 1500 : split + 2000, 3000));
  const t = Math.min(clock.t, end);
  const ids = actorIds(d);
  const actors = sampleActors(track, ids, t);
  const fkeys = useMemo(() => facingKeys(d, track, actorIds(d)), [d, track]);
  const facing = sampleFacing(fkeys, ids, t);
  const puck = samplePuck(track, t, puckOffsetFrom(fkeys, d));
  const validation = useMemo(() => validateDrill(d), [d]);
  const savedTop = Math.max(0, ...library.filter((x) => x.id === d.id).map((x) => x.revision));
  const nextRev = Math.max(d.revision, savedTop + 1);
  const part = !branch || t <= split ? 'shared' : t <= pause! ? 'outcome' : lane.review;

  const seek = (ms: number) => clock.seek(Math.max(0, Math.min(end, snapMs(ms))));
  const tSnap = snapMs(t);

  const hitActor = (p: XY): string | null => {
    let best: string | null = null;
    let bd = HIT_FT;
    for (const id of ids) {
      const a = actors[id];
      if (!a) continue;
      const dd = Math.hypot(a[0] - p[0], a[1] - p[1]);
      if (dd < bd) {
        bd = dd;
        best = id;
      }
    }
    return best;
  };
  const hitZone = (p: XY): number | null => {
    const zs = branch?.read.zones ?? [];
    let best: number | null = null;
    let area = Infinity;
    zs.forEach((z, i) => {
      if ('center' in z && inArea(z, p) && z.r < area) {
        area = z.r;
        best = i;
      }
    });
    return best;
  };

  const onPointer = (kind: 'down' | 'move' | 'up', p: XY) => {
    if (clock.running) clock.pause();
    if (kind === 'down') {
      if (tool === 'move') {
        const id = hitActor(p);
        setSel(id);
        drag.current = id ? { kind: 'actor', id, base: d, moved: false } : null;
      } else if (tool === 'route') {
        const id = hitActor(p);
        if (!id) return say('Start the route on a player.');
        setSel(id);
        drag.current = { kind: 'route', id, pts: [actors[id]] };
        setStroke([actors[id]]);
      } else if (tool === 'puck') {
        const id = hitActor(p);
        if (apply(setPuckAt(d, lane, tSnap, id ? { holder: id } : { xy: p })))
          say(id ? `${id} has the puck at ${(tSnap / 1000).toFixed(1)} s.` : `Loose puck at ${(tSnap / 1000).toFixed(1)} s.`);
      } else if (tool === 'target') {
        if (!branch) return say('Pick an outcome tab first. Each outcome has its own targets.', true);
        const zi = hitZone(p);
        if (zi !== null) {
          setZoneSel(zi);
          drag.current = { kind: 'zone', idx: linkedZones(branch, zi), base: d, moved: false };
        } else {
          const r = addTarget(d, branch.id, p);
          hist.commit(r.drill);
          setZoneSel(r.index);
          say('Target added: preferred 6 ft inside acceptable 10 ft. Write the feedback in the panel.');
        }
      }
      return;
    }
    const g = drag.current;
    if (kind === 'move' && g) {
      if (g.kind === 'route') {
        const last = g.pts[g.pts.length - 1];
        if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.4) {
          g.pts.push(p);
          setStroke([...g.pts]);
        }
        return;
      }
      const r: EditResult =
        g.kind === 'actor' ? setActorAt(g.base, lane, g.id, tSnap, p) : { ok: true, drill: moveZones(g.base, branch!.id, g.idx, p) };
      if (!r.ok) {
        drag.current = null;
        return say(r.error, true);
      }
      if (g.moved) hist.replace(r.drill);
      else {
        hist.commit(r.drill);
        g.moved = true;
      }
      return;
    }
    if (kind === 'up') {
      if (g?.kind === 'route') {
        const r = applyRoute(d, lane, g.id, tSnap, g.pts, routeSpeed);
        if (apply(r) && r.ok && r.arrival !== undefined) {
          seek(r.arrival);
          say(`Route set. ${g.id} arrives at ${(r.arrival / 1000).toFixed(1)} s.`);
        }
        setStroke(null);
      }
      drag.current = null;
    }
  };

  const keyAtT = !!sel && track.some((f) => f.ms === tSnap && f.xy[sel]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) hist.redo();
      else hist.undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      hist.redo();
      return;
    }
    if (!sel) return;
    const step = e.shiftKey ? 5 : 1;
    const dir: Record<string, XY> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (dir[e.key] && actors[sel]) {
      e.preventDefault();
      apply(setActorAt(d, lane, sel, tSnap, [actors[sel][0] + dir[e.key][0], actors[sel][1] + dir[e.key][1]]), `nudge-${sel}-${tSnap}`);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && keyAtT) {
      e.preventDefault();
      apply(removeActorKey(d, lane, sel, tSnap));
    }
  };

  const play = () => {
    const from = t >= end - 1 ? 0 : t;
    const to = pause !== null && from < pause ? pause : end;
    clock.play(from, to, 1);
  };

  // ---------- drawing ----------
  const underlay = (
    <g pointerEvents="none">
      {ids.map((id) => {
        const anchors = track.filter((f) => f.xy[id]);
        if (anchors.length < 2 && id !== sel) return null;
        const pts: XY[] = [];
        anchors.forEach((f, i) => {
          if (i > 0) pts.push(...(f.routes?.[id] ?? []));
          pts.push(f.xy[id]);
        });
        const on = id === sel;
        return (
          <g key={id} opacity={on ? 1 : 0.35}>
            <polyline points={pts.map((q) => q.join(',')).join(' ')} fill="none" stroke={on ? COLORS.teal : '#5d7385'} strokeWidth={on ? 0.45 : 0.3} strokeDasharray="1 0.8" />
            {on &&
              anchors.map((f) => (
                <g key={f.ms}>
                  <circle cx={f.xy[id][0]} cy={f.xy[id][1]} r={1.1} fill="#fff" stroke={COLORS.teal} strokeWidth={0.35} />
                  <text x={f.xy[id][0] + 1.6} y={f.xy[id][1] - 1.2} className="key-label">
                    {(f.ms / 1000).toFixed(1)}
                  </text>
                </g>
              ))}
          </g>
        );
      })}
    </g>
  );
  const overlay = stroke && stroke.length > 1 && (
    <polyline points={stroke.map((q) => q.join(',')).join(' ')} fill="none" stroke={COLORS.amber} strokeWidth={0.6} strokeLinecap="round" pointerEvents="none" />
  );
  const zones: ZoneDraw[] = (branch?.read.zones ?? []).map((zone, i) => ({ zone, selected: i === zoneSel, label: zone.grade === 2 ? zone.id : undefined }));

  const toolHint: Record<Tool, string> = {
    move: 'Drag a player to set where they are at this time. Arrow keys nudge the selected player; Delete removes its key here.',
    route: 'Drag from a player to draw the path. It ends on the next key if there is one, otherwise it makes a new key timed by speed.',
    puck: 'Tap a player to give them the puck at this time, or tap the ice for a loose puck.',
    target: 'Tap the ice to add a target for this outcome. Drag a target to move it.',
  };
  const partLabel =
    part === 'shared'
      ? branch
        ? 'Shared start: changes here apply to every outcome'
        : 'Shared start: the same for every outcome'
      : part === 'outcome'
        ? `Outcome "${branch!.id}": what happens before the pause`
        : part === 'model'
          ? `Review for "${branch!.id}": the coach's replay after Check`
          : `Contrast for "${branch!.id}": plays when the tap matches the other outcome`;

  // ---------- panel actions ----------
  const setMeta = (patch: Partial<Drill>, key?: string) => hist.commit({ ...d, ...patch }, key);
  const startFrom = (next: Drill) => {
    hist.reset(next);
    setLane({ branchId: next.branches[0]?.id ?? null, review: 'model' });
    setSel(next.role);
    setZoneSel(null);
    clock.seek(0);
  };
  const saveRevision = () => {
    if (!validation.ok) return say('Fix the items under Check before saving.', true);
    const rev = nextRev;
    const saved = { ...d, revision: rev };
    const list = [...library.filter((x) => !(x.id === d.id && x.revision === rev)), saved];
    if (!saveLibrary(list)) say('This browser blocked saving. Use Export or Copy JSON to keep the drill.', true);
    onLibrary(list);
    hist.commit(saved);
    say(`Saved revision ${rev}. The saved copy stays as it is; the next save becomes r${rev + 1}.`);
  };
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    const text = await f.text();
    const r = parseDrillText(text, f.size);
    if (r.drill) startFrom(r.drill);
    else say(`Not opened: ${r.result.errors.map((e) => `${e.path} ${e.message}`).join('; ')}`, true);
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <div className="editor" onKeyDown={onKey}>
      <div className="ed-main">
        <div className="ed-bar">
          <div className="seg lanes" role="tablist" aria-label="Part of the play">
            <button className={!branch ? 'on' : ''} onClick={() => setLane({ branchId: null, review: 'model' })}>
              Shared start
            </button>
            {d.branches.map((b) => (
              <button key={b.id} className={branch?.id === b.id ? 'on' : ''} onClick={() => setLane({ branchId: b.id, review: 'model' })}>
                {b.id}
              </button>
            ))}
            <button
              title="Add an outcome"
              onClick={() => {
                const r = addBranch(d);
                hist.commit(r.drill);
                setLane({ branchId: r.id, review: 'model' });
                seek(r.drill.branches.find((b) => b.id === r.id)!.read.ms);
                say('New outcome: everyone holds at the split. Drag players at the pause to show what happens.');
              }}
            >
              + Outcome
            </button>
          </div>
          <div className="row tight">
            <button className="ghost small" onClick={hist.undo} disabled={!hist.canUndo} title="Undo (Ctrl+Z)">
              Undo
            </button>
            <button className="ghost small" onClick={hist.redo} disabled={!hist.canRedo} title="Redo (Ctrl+Shift+Z)">
              Redo
            </button>
          </div>
        </div>

        <div className="ed-bar">
          <div className="seg" role="group" aria-label="Tool">
            {(['move', 'route', 'puck', 'target'] as Tool[]).map((k) => (
              <button key={k} className={tool === k ? 'on' : ''} onClick={() => setTool(k)}>
                {k[0].toUpperCase() + k.slice(1)}
              </button>
            ))}
          </div>
          {tool === 'route' && (
            <label className="inline">
              Speed
              <input type="number" min={2} max={30} step={1} value={routeSpeed} onChange={(e) => setRouteSpeed(Math.max(1, Number(e.target.value) || 10))} />
              ft/s
            </label>
          )}
          {branch?.review.contrast && (
            <div className="seg" role="group" aria-label="Review lane">
              <button className={lane.review === 'model' ? 'on' : ''} onClick={() => setLane({ ...lane, review: 'model' })}>
                Model
              </button>
              <button className={lane.review === 'contrast' ? 'on' : ''} onClick={() => setLane({ ...lane, review: 'contrast' })}>
                Contrast
              </button>
            </div>
          )}
        </div>

        <div className={`part-chip part-${part}`}>{partLabel}</div>

        <div className="rink-wrap ed-rink">
          <Rink
            drill={d}
            actors={actors}
            facing={facing}
            cones={[d.role, ...turnedIds(track)]}
            puck={puck}
            highlight={sel ? [sel] : undefined}
            zones={zones}
            interactive
            onPointer={onPointer}
            underlay={underlay}
            overlay={overlay}
            ariaLabel="Drill editor rink"
          />
          {msg && <div className={`toast${msg.bad ? ' bad-toast' : ''}`}>{msg.text}</div>}
        </div>

        <div className="timeline">
          <div className="row">
            <button className="secondary small" onClick={() => seek(t - 100)} aria-label="Back 0.1 s">
              -0.1 s
            </button>
            <button className="primary small" onClick={clock.running ? clock.pause : play}>
              {clock.running ? 'Pause' : 'Play'}
            </button>
            <button className="secondary small" onClick={() => seek(t + 100)} aria-label="Forward 0.1 s">
              +0.1 s
            </button>
            <span className="time">{(t / 1000).toFixed(1)} s</span>
          </div>
          <div className="scrub">
            <input type="range" min={0} max={end} step={100} value={tSnap} onChange={(e) => seek(Number(e.target.value))} aria-label="Playhead" />
            <div className="ticks">
              {track.map((f, i) => (
                <span
                  key={i}
                  className={`tick${sel && f.xy[sel] ? ' sel' : ''}`}
                  style={{ left: `${(f.ms / end) * 100}%` }}
                  title={`${(f.ms / 1000).toFixed(1)} s`}
                  onClick={() => seek(f.ms)}
                />
              ))}
              <span className="tick split" style={{ left: `${(split / end) * 100}%` }} />
              {pause !== null && <span className="tick read" style={{ left: `${(pause / end) * 100}%` }} />}
            </div>
            <div className="tick-labels">
              <span style={{ left: `${(split / end) * 100}%` }}>split {(split / 1000).toFixed(1)}</span>
              {pause !== null && <span style={{ left: `${(pause / end) * 100}%` }}>ask {(pause / 1000).toFixed(1)}</span>}
            </div>
          </div>
          <div className="row tight wrap">
            <button className="ghost small" onClick={() => apply(moveSplit(d, tSnap))} disabled={tSnap === split || tSnap === 0}>
              Split at {(tSnap / 1000).toFixed(1)} s
            </button>
            {branch && (
              <button className="ghost small" onClick={() => apply(setPause(d, branch.id, tSnap))} disabled={tSnap === pause}>
                Ask at {(tSnap / 1000).toFixed(1)} s
              </button>
            )}
            {sel && (
              <button className="ghost small" onClick={() => apply(removeActorKey(d, lane, sel, tSnap))} disabled={!keyAtT}>
                Delete {sel} key here
              </button>
            )}
          </div>
        </div>
        <p className="muted small ed-hint">{toolHint[tool]}</p>
      </div>

      <div className="ed-side">
        <Section title="Start" open={false}>
          <div className="row tight wrap">
            <button className="ghost small" onClick={() => startFrom(blankDrill('half'))}>
              Blank half ice
            </button>
            {STARTERS.map((x) => (
              <button key={x.id} className="ghost small" onClick={() => startFrom(copyDrill(x))}>
                Copy {x.title.toLowerCase()}
              </button>
            ))}
            <button className="ghost small" onClick={() => startFrom(copyDrill(current))}>
              Copy drill in Player
            </button>
            <button className="ghost small" onClick={() => fileRef.current?.click()}>
              Open file
            </button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => onFile(e.target.files?.[0])} />
          </div>
          {library.length > 0 && (
            <>
              <p className="eyebrow">Saved in this browser</p>
              {library.map((x) => (
                <div key={`${x.id}-${x.revision}`} className="lib-row">
                  <span>
                    {x.title} <span className="muted">r{x.revision}</span>
                  </span>
                  <button className="ghost small" onClick={() => startFrom({ ...x })}>
                    Edit
                  </button>
                  <button className="ghost small" onClick={() => onPlay(x)}>
                    Play
                  </button>
                  <button
                    className="ghost small"
                    onClick={() => {
                      const l = library.filter((y) => y !== x);
                      saveLibrary(l);
                      onLibrary(l);
                    }}
                  >
                    Delete
                  </button>
                </div>
              ))}
            </>
          )}
        </Section>

        <Section title="Drill">
          <Field label="Title">
            <input value={d.title} onChange={(e) => setMeta({ title: e.target.value }, 'title')} />
          </Field>
          <Field label="Player sees first (neutral setup)">
            <textarea rows={2} value={d.setup} onChange={(e) => setMeta({ setup: e.target.value }, 'setup')} placeholder="You are the center. Watch who wins the puck." />
          </Field>
          <Field label="Coach note (hidden from player)">
            <input value={d.objective} onChange={(e) => setMeta({ objective: e.target.value }, 'objective')} />
          </Field>
          <div className="grid2">
            <Field label="Rink">
              <RinkPicker drill={d} onChange={(rink) => setMeta({ rink })} />
            </Field>
            <Field label="Our net">
              <select value={d.rink.defend} onChange={(e) => setMeta({ rink: { ...d.rink, defend: e.target.value as 'top' | 'bottom' } })}>
                <option value="top">Top</option>
                <option value="bottom">Bottom</option>
              </select>
            </Field>
          </div>
          <label className="check">
            <input type="checkbox" checked={d.mirrorAllowed} onChange={(e) => setMeta({ mirrorAllowed: e.target.checked })} /> Allow mirrored reps (check that no wording says left or right)
          </label>
        </Section>

        <Section title={`Players (${ids.length}/12)`}>
          {ids.map((id) => (
            <ActorRow
              key={id}
              id={id}
              home={d.teams.home.includes(id)}
              isRole={d.role === id}
              selected={sel === id}
              onSelect={() => setSel(id)}
              onRole={() => setMeta({ role: id })}
              onRename={(to) => {
                if (apply(renameActor(d, id, to)) && sel === id) setSel(to.trim());
              }}
              onRemove={() => apply(removeActor(d, id))}
            />
          ))}
          <div className="row tight wrap">
            <button className="ghost small" onClick={() => apply(addActor(d, 'home', nextLabel(d, 'T'), [d.rink.widthFt / 2 - 6, 50]))}>
              + Teammate
            </button>
            <button className="ghost small" onClick={() => apply(addActor(d, 'away', nextLabel(d, 'F'), [d.rink.widthFt / 2 + 6, 50]))}>
              + Opponent
            </button>
            {!ids.includes('G') && (
              <button className="ghost small" onClick={() => apply(addActor(d, 'home', 'G', [d.rink.widthFt / 2, 13]))}>
                + Goalie
              </button>
            )}
          </div>
          <p className="muted small">New players start at mid ice at 0.0 s. Rename to a position or number.</p>
        </Section>

        {branch && (
          <OutcomePanel
            drill={d}
            branchId={branch.id}
            zoneSel={zoneSel}
            setZoneSel={setZoneSel}
            commit={hist.commit}
            apply={apply}
            onRenamed={(id) => setLane({ branchId: id, review: lane.review })}
            onDeleted={() => setLane({ branchId: null, review: 'model' })}
            onCopied={(id) => setLane({ branchId: id, review: 'model' })}
          />
        )}

        <Section title={validation.ok ? 'Check: ready to save' : `Check: ${validation.errors.length} to fix`}>
          {validation.errors.slice(0, 12).map((e, i) => (
            <p key={i} className="bad small">
              <span className="mono">{e.path}</span> {e.message}
            </p>
          ))}
          {validation.errors.length > 12 && <p className="muted small">and {validation.errors.length - 12} more</p>}
          {validation.warnings.map((e, i) => (
            <p key={i} className="warn small">
              {e.message}
            </p>
          ))}
          <div className="row tight wrap">
            <button className="primary small" onClick={() => (validation.ok ? onPlay(d) : say('Fix the items above before playing.', true))} disabled={!validation.ok}>
              Play it
            </button>
            <button className="secondary small" onClick={saveRevision} disabled={!validation.ok}>
              Save as r{nextRev}
            </button>
            <button className="ghost small" onClick={() => download(`${d.id}-r${d.revision}.json`, d)}>
              Export
            </button>
            <CopyButton data={() => d} label="Copy JSON" />
          </div>
          <p className="muted small">
            Draft {saveState === 'saved' ? 'kept in this browser' : saveState === 'pending' ? 'saving...' : 'not saved: storage blocked. Export to keep it.'}
          </p>
        </Section>
      </div>
    </div>
  );
}

// ---------- panel pieces ----------

function Section({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="ed-section" open={open}>
      <summary>{title}</summary>
      <div className="ed-body">{children}</div>
    </details>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function RinkPicker({ drill, onChange }: { drill: Drill; onChange: (r: Drill['rink']) => void }) {
  const [pending, setPending] = useState<RinkView | null>(null);
  if (pending)
    return (
      <div className="row tight">
        <span className="small warn">Players may end up off the ice.</span>
        <button
          className="secondary small"
          onClick={() => {
            const p = RINK_PRESETS[pending];
            onChange({ ...drill.rink, view: pending, widthFt: p.widthFt, lengthFt: p.lengthFt });
            setPending(null);
          }}
        >
          Change
        </button>
        <button className="ghost small" onClick={() => setPending(null)}>
          Keep
        </button>
      </div>
    );
  return (
    <select value={drill.rink.view} onChange={(e) => setPending(e.target.value as RinkView)}>
      <option value="half">Half 85 x 100</option>
      <option value="full">Full 85 x 200</option>
      <option value="cross">Cross-ice 85 x 65</option>
      <option value="breakout">To their blue line 85 x 135</option>
    </select>
  );
}

function ActorRow(p: {
  id: string;
  home: boolean;
  isRole: boolean;
  selected: boolean;
  onSelect: () => void;
  onRole: () => void;
  onRename: (to: string) => void;
  onRemove: () => void;
}) {
  const [name, setName] = useState(p.id);
  useEffect(() => setName(p.id), [p.id]);
  return (
    <div className={`actor-row${p.selected ? ' sel' : ''}`} onClick={p.onSelect}>
      <span className={`chip ${p.home ? 'home' : 'away'}`} aria-hidden="true" />
      <input
        aria-label={`Label for ${p.id}`}
        value={name}
        maxLength={4}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => name !== p.id && p.onRename(name)}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      <span className="muted small">{p.home ? 'ours' : 'theirs'}</span>
      <label className="ring" title="The player the child controls">
        <input type="radio" checked={p.isRole} onChange={p.onRole} /> ring
      </label>
      <button className="ghost small" onClick={p.onRemove} aria-label={`Remove ${p.id}`}>
        Remove
      </button>
    </div>
  );
}

function OutcomePanel(p: {
  drill: Drill;
  branchId: string;
  zoneSel: number | null;
  setZoneSel: (i: number | null) => void;
  commit: (d: Drill, key?: string) => void;
  apply: (r: EditResult, key?: string) => boolean;
  onRenamed: (id: string) => void;
  onDeleted: () => void;
  onCopied: (id: string) => void;
}) {
  const { drill: d, branchId } = p;
  const b = branchOf(d, branchId)!;
  const [idText, setIdText] = useState(b.id);
  const [contrastFrom, setContrastFrom] = useState('');
  useEffect(() => setIdText(b.id), [b.id]);
  const patch = (fn: Parameters<typeof patchBranch>[2], key?: string) => p.commit(patchBranch(d, branchId, fn), key);
  const others = d.branches.filter((x) => x.id !== b.id);
  const modelTrack = laneTrack(d, { branchId, review: 'model' });
  const dest = [...modelTrack].reverse().find((f) => f.ms > b.read.ms && f.xy[d.role])?.xy[d.role];
  const destOk = dest && (b.read.zones ?? []).some((z) => z.grade === 2 && inArea(z, dest));
  const lastContrast = b.review.contrast?.frames[b.review.contrast.frames.length - 1];

  return (
    <>
      <Section title={`Outcome: ${b.id}`}>
        <div className="grid2">
          <Field label="ID (coach only)">
            <input
              value={idText}
              onChange={(e) => setIdText(e.target.value)}
              onBlur={() => {
                if (idText !== b.id && p.apply(renameBranch(d, b.id, idText))) p.onRenamed(idText.trim().replace(/\s+/g, '-'));
                else setIdText(b.id);
              }}
            />
          </Field>
          <Field label="Weight (0 = off)">
            <input type="number" min={0} step={1} value={b.weight} onChange={(e) => patch((x) => (x.weight = Math.max(0, Number(e.target.value) || 0)), 'weight')} />
          </Field>
        </div>
        <Field label="Shown after Check (optional)">
          <input value={b.label ?? ''} placeholder="They won the puck." onChange={(e) => patch((x) => (e.target.value ? (x.label = e.target.value) : delete x.label), 'label')} />
        </Field>
        <div className="row tight wrap">
          <button
            className="ghost small"
            onClick={() => {
              const r = addBranch(d, b.id);
              p.commit(r.drill);
              p.onCopied(r.id);
            }}
          >
            Copy outcome
          </button>
          <button className="ghost small" onClick={() => p.apply(removeBranch(d, b.id)) && p.onDeleted()} disabled={d.branches.length < 2}>
            Delete outcome
          </button>
        </div>
      </Section>

      <Section title="Question">
        <Field label="Prompt (keep it the same in every outcome)">
          <input value={b.read.prompt} onChange={(e) => patch((x) => (x.read.prompt = e.target.value), 'prompt')} placeholder="Where do you skate next?" />
        </Field>
        <div className="grid2">
          <Field label="Cue (highlighted in review)">
            <select value={b.read.cue} onChange={(e) => patch((x) => (x.read.cue = e.target.value))}>
              {actorIds(d).map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Asks at">
            <span className="static">{(b.read.ms / 1000).toFixed(1)} s</span>
          </Field>
        </div>
        <p className="eyebrow">Targets (use the Target tool on the rink)</p>
        {(b.read.zones ?? []).length === 0 && <p className="muted small">No targets yet.</p>}
        {(b.read.zones ?? []).map((z, i) => (
          <div key={i} className={`zone-row${p.zoneSel === i ? ' sel' : ''}`} onClick={() => p.setZoneSel(i)}>
            <select value={z.grade} onChange={(e) => patch((x) => (x.read.zones![i].grade = Number(e.target.value) as Grade))} aria-label="Grade">
              {([2, 1, 0] as Grade[]).map((g) => (
                <option key={g} value={g}>
                  {GRADE_WORDS[g]}
                </option>
              ))}
            </select>
            {'center' in z && (
              <label className="inline">
                r
                <input
                  type="number"
                  min={1}
                  max={40}
                  step={0.5}
                  value={z.r}
                  onChange={(e) => patch((x) => ((x.read.zones![i] as CircleArea).r = Math.max(0.5, Number(e.target.value) || 1)), `r${i}`)}
                />
                ft
              </label>
            )}
            <button
              className="ghost small"
              onClick={(e) => {
                e.stopPropagation();
                patch((x) => x.read.zones!.splice(i, 1));
                p.setZoneSel(null);
              }}
            >
              Remove
            </button>
            <input
              className="full"
              value={z.text}
              placeholder={z.grade === 2 ? 'Why it works: "Our D has it. Give them a short pass."' : z.grade === 1 ? 'Acknowledge, then one way to improve' : 'Feedback'}
              onChange={(e) => patch((x) => (x.read.zones![i].text = e.target.value), `zt${i}`)}
            />
          </div>
        ))}
        <Field label="Any other spot (Look again)">
          <input
            value={b.read.fallback?.text ?? ''}
            placeholder='Explain the missed cue: "They won it. Protect the middle first."'
            onChange={(e) => patch((x) => (x.read.fallback = { grade: 0, text: e.target.value }), 'fallback')}
          />
        </Field>
      </Section>

      <Section title="Review replay">
        <p className={destOk ? 'ok small' : 'bad small'}>
          {dest
            ? destOk
              ? `${d.role} ends at (${dest.join(', ')}), inside the preferred target.`
              : `${d.role} ends at (${dest.join(', ')}), outside every preferred target.`
            : `No model yet: show where ${d.role} should go after the pause.`}
        </p>
        <div className="row tight wrap">
          <button className="ghost small" onClick={() => p.apply(modelToTarget(d, b.id))}>
            Send {d.role} to the target
          </button>
        </div>
        <p className="muted small">Or scrub past "ask" and drag players with Move to animate the whole replay.</p>
        <p className="eyebrow">Contrast (optional)</p>
        {b.review.contrast ? (
          <>
            <p className="small">
              Plays first when the tap lands within {('r' in b.review.contrast.ifWithin && b.review.contrast.ifWithin.r) || ''} ft of (
              {'center' in b.review.contrast.ifWithin && b.review.contrast.ifWithin.center.join(', ')}).
            </p>
            <Field label="Caption at the freeze">
              <input
                value={lastContrast?.caption ?? ''}
                placeholder="Their player is alone in front."
                onChange={(e) => patch((x) => (x.review.contrast!.frames[x.review.contrast!.frames.length - 1].caption = e.target.value), 'caption')}
              />
            </Field>
            <Field label="Highlight at the freeze">
              <select
                value={lastContrast?.highlight?.[0] ?? ''}
                onChange={(e) =>
                  patch((x) => {
                    const f = x.review.contrast!.frames[x.review.contrast!.frames.length - 1];
                    if (e.target.value) f.highlight = [e.target.value];
                    else delete f.highlight;
                  })
                }
              >
                <option value="">The cue ({b.read.cue})</option>
                {actorIds(d).map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </Field>
            <button className="ghost small" onClick={() => patch((x) => delete x.review.contrast)}>
              Remove contrast
            </button>
          </>
        ) : others.length ? (
          <div className="row tight wrap">
            <select value={contrastFrom} onChange={(e) => setContrastFrom(e.target.value)} aria-label="Contrast with">
              <option value="">If the tap matches...</option>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.id}&apos;s target
                </option>
              ))}
            </select>
            <button className="ghost small" disabled={!contrastFrom} onClick={() => p.apply(buildContrast(d, b.id, contrastFrom))}>
              Build contrast
            </button>
          </div>
        ) : (
          <p className="muted small">Add a second outcome to contrast against.</p>
        )}
      </Section>
    </>
  );
}
