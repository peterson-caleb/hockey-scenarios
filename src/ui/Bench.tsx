import { useEffect, useMemo, useState } from 'react';
import { gradeMove, inArea } from '../core/grade';
import { mirrorDrill, mirrorPoint } from '../core/mirror';
import { CORNER_REFERENCE } from '../core/reference';
import { insideBoards } from '../core/rink';
import type { Attempt } from '../core/session';
import { actorIds, buildTrack, frameDecorations, sampleActors, samplePuck, trackEnd, type ReviewKind } from '../core/timeline';
import type { Drill, XY } from '../core/types';
import { parseDrillText, validateDrill } from '../core/validate';
import { GradeBadge } from './GradeBadge';
import { Rink, type ZoneDraw } from './Rink';
import { facingKeys, puckOffsetFrom, sampleFacing, turnedIds } from '../core/facing';
import { useClock } from './useClock';

const BRANCH_COLORS = ['#0e7c6b', '#7a4fd0', '#c46a0e', '#2b6cb0', '#b83280', '#2f855a', '#975a16', '#4a5568'];
const fmt = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

export function Bench({
  drill,
  onApply,
  attempts,
  onClearAttempts,
}: {
  drill: Drill;
  onApply: (d: Drill) => void;
  attempts: Attempt[];
  onClearAttempts: () => void;
}) {
  const [branchId, setBranchId] = useState(drill.branches[0].id);
  const [mirrored, setMirrored] = useState(false);
  const [view, setView] = useState<ReviewKind>('none');
  const [allZones, setAllZones] = useState(true);
  const [rate, setRate] = useState(1);
  const [probe, setProbe] = useState<XY | null>(null);
  const clock = useClock(false);

  useEffect(() => {
    if (!drill.branches.some((b) => b.id === branchId)) setBranchId(drill.branches[0].id);
  }, [drill, branchId]);

  const oriented = useMemo(() => (mirrored ? mirrorDrill(drill) : drill), [drill, mirrored]);
  const branch = oriented.branches.find((b) => b.id === branchId) ?? oriented.branches[0];
  const hasContrast = !!branch.review.contrast;
  const kind: ReviewKind = view === 'contrast' && !hasContrast ? 'model' : view;
  const track = useMemo(() => buildTrack(oriented, branch.id, kind), [oriented, branch.id, kind]);
  const end = trackEnd(track);
  const readMs = branch.read.ms;
  const t = Math.min(clock.t, end);
  const ids = actorIds(drill);
  const actors = sampleActors(track, ids, t);
  const fkeys = useMemo(() => facingKeys(oriented, track, actorIds(oriented)), [oriented, track]);
  const facing = sampleFacing(fkeys, ids, t);
  const puck = samplePuck(track, t, puckOffsetFrom(fkeys, oriented));
  const deco = frameDecorations(track, t, readMs + 1);

  const zones: ZoneDraw[] = oriented.branches
    .map((b, i) => ({ b, i }))
    .filter(({ b }) => allZones || b.id === branch.id)
    .flatMap(({ b, i }) =>
      (b.read.zones ?? []).map((zone) => ({ zone, color: BRANCH_COLORS[i % BRANCH_COLORS.length], label: zone.grade === 2 ? b.id : undefined })),
    );

  const play = () => {
    const from = t >= end ? 0 : t;
    const to = from < readMs ? readMs : end;
    clock.play(from, to, rate * drill.speed);
  };

  const onPointer = (k: 'down' | 'move' | 'up', p: XY) => {
    if (k !== 'up') setProbe(p);
  };

  const validation = useMemo(() => validateDrill(drill), [drill]);

  const refRows = useMemo(() => {
    if (drill.id !== 'corner-read') return null;
    const m = mirrorDrill(drill);
    const g = (d: Drill, id: string, p: XY) => {
      const b = d.branches.find((x) => x.id === id);
      if (!b) return null;
      const r = gradeMove(d, b.read, p);
      return r.valid ? r.grade : null;
    };
    return CORNER_REFERENCE.map((c) => {
      const mp = mirrorPoint(drill, c.tap);
      const got = { win: g(drill, 'win', c.tap), loss: g(drill, 'loss', c.tap), mwin: g(m, 'win', mp), mloss: g(m, 'loss', mp) };
      const pass = got.win === c.win && got.loss === c.loss && got.mwin === c.win && got.mloss === c.loss;
      return { ...c, mp, got, pass };
    });
  }, [drill]);

  return (
    <div className="bench">
      <div className="bench-main">
        <div className="toolbar">
          <div className="seg" role="group" aria-label="Outcome">
            {drill.branches.map((b, i) => (
              <button
                key={b.id}
                className={b.id === branch.id ? 'on' : ''}
                style={{ borderBottomColor: BRANCH_COLORS[i % BRANCH_COLORS.length] }}
                onClick={() => setBranchId(b.id)}
              >
                {b.id}
                <small> w{b.weight}</small>
              </button>
            ))}
          </div>
          <div className="seg" role="group" aria-label="Orientation">
            <button className={!mirrored ? 'on' : ''} onClick={() => setMirrored(false)}>
              Normal
            </button>
            <button className={mirrored ? 'on' : ''} onClick={() => setMirrored(true)} disabled={!drill.mirrorAllowed}>
              Mirrored
            </button>
          </div>
          <div className="seg" role="group" aria-label="Track">
            <button className={view === 'none' ? 'on' : ''} onClick={() => setView('none')}>
              Play
            </button>
            <button className={view === 'model' ? 'on' : ''} onClick={() => setView('model')}>
              + Model
            </button>
            <button className={view === 'contrast' ? 'on' : ''} onClick={() => setView('contrast')} disabled={!hasContrast}>
              + Contrast
            </button>
          </div>
          <label className="check">
            <input type="checkbox" checked={allZones} onChange={(e) => setAllZones(e.target.checked)} /> All outcome zones
          </label>
        </div>

        <div className="rink-wrap bench-rink">
          <Rink
            drill={oriented}
            actors={actors}
            facing={facing}
            cones={[oriented.role, ...turnedIds(track)]}
            puck={puck}
            zones={zones}
            probe={probe}
            highlight={t >= readMs ? deco.highlight ?? [branch.read.cue] : undefined}
            caption={deco.caption ?? null}
            interactive
            onPointer={onPointer}
            ariaLabel="Test bench rink. Click to probe grading."
          />
        </div>

        <div className="timeline">
          <div className="row">
            <button className="secondary small" onClick={() => clock.seek(Math.max(0, Math.round(t / 100) * 100 - 100))} aria-label="Back 0.1 s">
              -0.1 s
            </button>
            <button className="primary small" onClick={clock.running ? clock.pause : play}>
              {clock.running ? 'Pause' : t >= end ? 'Restart' : 'Play'}
            </button>
            <button className="secondary small" onClick={() => clock.seek(Math.min(end, Math.round(t / 100) * 100 + 100))} aria-label="Forward 0.1 s">
              +0.1 s
            </button>
            <select value={rate} onChange={(e) => setRate(Number(e.target.value))} aria-label="Playback speed">
              <option value={0.5}>0.5x</option>
              <option value={1}>1x</option>
              <option value={1.5}>1.5x</option>
            </select>
            <span className="time">
              {(t / 1000).toFixed(2)} s <span className="muted">/ {(end / 1000).toFixed(1)} s</span>
            </span>
          </div>
          <div className="scrub">
            <input
              type="range"
              min={0}
              max={end}
              step={100}
              value={Math.round(t / 100) * 100}
              onChange={(e) => clock.seek(Number(e.target.value))}
              aria-label="Timeline"
            />
            <div className="ticks">
              {track.map((f, i) => (
                <span key={i} style={{ left: `${(f.ms / end) * 100}%` }} className={f.ms === readMs ? 'tick read' : 'tick'} title={`${f.ms} ms`} />
              ))}
            </div>
            <div className="tick-labels">
              <span style={{ left: `${(drill.shared[drill.shared.length - 1].ms / end) * 100}%` }}>split</span>
              <span style={{ left: `${(readMs / end) * 100}%` }}>ask</span>
            </div>
          </div>
        </div>
      </div>

      <div className="bench-side">
        <section>
          <h3>Probe a tap</h3>
          {probe ? (
            <>
              <p className="mono">
                shown ({fmt(probe[0])}, {fmt(probe[1])}) ft
                {mirrored && (
                  <>
                    {' '}
                    | canonical ({fmt(mirrorPoint(drill, probe)[0])}, {fmt(probe[1])})
                  </>
                )}
              </p>
              {!insideBoards(oriented.rink, probe) ? (
                <p className="bad">Outside the boards. Not graded, no attempt used.</p>
              ) : (
                <table>
                  <tbody>
                    {oriented.branches.map((b) => {
                      const r = gradeMove(oriented, b.read, probe);
                      const contrast = b.review.contrast && r.valid && r.grade < 2 && inArea(b.review.contrast.ifWithin, probe);
                      return (
                        <tr key={b.id}>
                          <td>{b.id}</td>
                          <td>{r.valid && <GradeBadge grade={r.grade} />}</td>
                          <td className="muted">
                            {r.valid ? r.zoneId ?? 'fallback' : ''}
                            {contrast ? ', contrast plays' : ''}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </>
          ) : (
            <p className="muted">Click or tap the rink to see the grade under every outcome.</p>
          )}
        </section>

        {refRows && (
          <section>
            <h3>
              Page 8 reference cases (T05){' '}
              <span className={refRows.every((r) => r.pass) ? 'ok' : 'bad'}>
                {refRows.filter((r) => r.pass).length}/{refRows.length} pass
              </span>
            </h3>
            <table className="ref">
              <thead>
                <tr>
                  <th>Tap</th>
                  <th>win exp/got/mir</th>
                  <th>loss exp/got/mir</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {refRows.map((r) => (
                  <tr key={r.reason} onClick={() => setProbe(mirrored ? r.mp : r.tap)} className="clickable" title={r.reason}>
                    <td className="mono">({r.tap.join(', ')})</td>
                    <td className="mono">
                      {r.win}/{r.got.win}/{r.got.mwin}
                    </td>
                    <td className="mono">
                      {r.loss}/{r.got.loss}/{r.got.mloss}
                    </td>
                    <td className={r.pass ? 'ok' : 'bad'}>{r.pass ? 'pass' : 'FAIL'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted small">Mirrored column taps at 85 - x on the mirrored drill. Click a row to probe it.</p>
          </section>
        )}

        <section>
          <h3>Positions at {(t / 1000).toFixed(2)} s</h3>
          <table className="mono">
            <tbody>
              {ids.map((id) => (
                <tr key={id}>
                  <td>{id}</td>
                  <td>{actors[id] ? `${fmt(actors[id][0])}, ${fmt(actors[id][1])}` : '-'}</td>
                </tr>
              ))}
              <tr>
                <td>puck</td>
                <td>{puck ? `${fmt(puck.xy[0])}, ${fmt(puck.xy[1])}${puck.holder ? ` (held by ${puck.holder})` : ' (loose)'}` : '-'}</td>
              </tr>
            </tbody>
          </table>
          <p className="muted small">Held puck is drawn offset from its carrier for visibility.</p>
        </section>

        <section>
          <h3>
            File check{' '}
            <span className={validation.ok ? 'ok' : 'bad'}>{validation.ok ? 'valid' : `${validation.errors.length} errors`}</span>
          </h3>
          {validation.errors.map((e, i) => (
            <p key={i} className="bad small">
              <span className="mono">{e.path}</span> {e.message}
            </p>
          ))}
          {validation.warnings.map((e, i) => (
            <p key={i} className="warn small">
              <span className="mono">{e.path}</span> {e.message}
            </p>
          ))}
          <JsonEditor drill={drill} onApply={onApply} />
        </section>

        <section>
          <h3>Session log (memory only)</h3>
          {attempts.length === 0 ? (
            <p className="muted">No answers yet. Play some reps in Player mode.</p>
          ) : (
            <>
              <table className="mono small">
                <thead>
                  <tr>
                    <th>rep.try</th>
                    <th>outcome</th>
                    <th>mir</th>
                    <th>tap (canonical)</th>
                    <th>grade</th>
                    <th>ms</th>
                  </tr>
                </thead>
                <tbody>
                  {attempts.map((a) => (
                    <tr key={a.key}>
                      <td>{a.key}</td>
                      <td>{a.outcome}</td>
                      <td>{a.mirrored ? 'y' : ''}</td>
                      <td>{a.input ? a.input.canonical.join(', ') : ''}</td>
                      <td>{a.grade}</td>
                      <td>{a.responseMs}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="row">
                <button className="secondary small" onClick={() => download(`session-${Date.now()}.json`, attempts)}>
                  Download log
                </button>
                <CopyButton data={() => attempts} label="Copy log" />
                <button className="ghost small" onClick={onClearAttempts}>
                  Clear
                </button>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function JsonEditor({ drill, onApply }: { drill: Drill; onApply: (d: Drill) => void }) {
  const [text, setText] = useState(() => JSON.stringify(drill, null, 2));
  const [msg, setMsg] = useState<string[]>([]);
  useEffect(() => setText(JSON.stringify(drill, null, 2)), [drill]);
  return (
    <details>
      <summary>Edit drill JSON</summary>
      <textarea spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} rows={16} />
      <div className="row">
        <button
          className="primary small"
          onClick={() => {
            const r = parseDrillText(text, new Blob([text]).size);
            if (r.drill) {
              setMsg(['Applied.']);
              onApply(r.drill);
            } else setMsg(r.result.errors.map((e) => `${e.path} ${e.message}`));
          }}
        >
          Validate and apply
        </button>
        <button className="ghost small" onClick={() => setText(JSON.stringify(drill, null, 2))}>
          Revert
        </button>
      </div>
      {msg.map((m, i) => (
        <p key={i} className="small mono">
          {m}
        </p>
      ))}
    </details>
  );
}

/** Downloads are blocked inside some embedded viewers, so every export also offers Copy. */
export async function copyJson(data: unknown): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
    return true;
  } catch {
    return false;
  }
}

export function CopyButton({ data, label }: { data: () => unknown; label: string }) {
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle');
  return (
    <button
      className="ghost small"
      onClick={async () => {
        setState((await copyJson(data())) ? 'ok' : 'fail');
        setTimeout(() => setState('idle'), 1800);
      }}
    >
      {state === 'ok' ? 'Copied' : state === 'fail' ? 'Copy blocked' : label}
    </button>
  );
}

export function download(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
