import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { GRADE_WORDS, gradeMove, inArea } from '../core/grade';
import { mirrorDrill, mirrorPoint } from '../core/mirror';
import { insideBoards } from '../core/rink';
import { makeSelector, type Selector } from '../core/selection';
import { summarize, type Attempt } from '../core/session';
import { actorIds, buildTrack, frameDecorations, sampleActors, samplePuck, trackEnd } from '../core/timeline';
import type { Drill, Frame, GradeResult, XY } from '../core/types';
import { Rink } from './Rink';
import { facingKeys, puckOffsetFrom, sampleFacing, turnedIds } from '../core/facing';
import { canSpeak, speak, type Settings } from './settings';
import { GradeBadge } from './GradeBadge';
import { useClock } from './useClock';

type Phase = 'ready' | 'demo' | 'watch' | 'choose' | 'hidden' | 'review' | 'summary';

interface Rep {
  n: number;
  branchId: string;
  mirrored: boolean;
  attempt: number;
  firstKey: string | null;
  replays: number;
  afterReveal: boolean;
  demoed: boolean;
}

interface Seg {
  kind: 'contrast' | 'model';
  track: Frame[];
  from: number;
  to: number;
  hold: number;
}

const CONTRAST_HOLD_MS = 1800;

export function Player({ drill, settings, onAttempt }: { drill: Drill; settings: Settings; onAttempt: (a: Attempt) => void }) {
  const clock = useClock(true);
  const { seek } = clock;
  const sel = useRef<Selector | null>(null);
  const [rep, setRep] = useState<Rep | null>(null);
  const [phase, setPhase] = useState<Phase>('ready');
  const [marker, setMarker] = useState<XY | null>(null);
  const [result, setResult] = useState<GradeResult | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [segs, setSegs] = useState<Seg[]>([]);
  const [segIdx, setSegIdx] = useState(0);
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [reviewDone, setReviewDone] = useState(false);
  // Buttons that appear where Check was stay inert briefly, so the second tap of a
  // double-tap on Check cannot hit Next play or Reveal (spec P3, T06).
  const [locked, setLocked] = useState(false);
  const lockTimer = useRef<number | undefined>(undefined);
  const lockInputs = () => {
    setLocked(true);
    window.clearTimeout(lockTimer.current);
    lockTimer.current = window.setTimeout(() => setLocked(false), 700);
  };
  const dragging = useRef(false);
  const checking = useRef(false);
  const chooseStart = useRef(0);
  const holdTimer = useRef<number | undefined>(undefined);
  const toastTimer = useRef<number | undefined>(undefined);

  const rate = drill.speed * settings.rate;
  const ids = useMemo(() => actorIds(drill), [drill]);

  const makeRep = useCallback(
    (n: number): Rep => ({
      n,
      branchId: sel.current!.next(),
      mirrored: drill.mirrorAllowed && (settings.mirror === 'on' || (settings.mirror === 'random' && Math.random() < 0.5)),
      attempt: 1,
      firstKey: null,
      replays: 0,
      afterReveal: false,
      demoed: false,
    }),
    [drill, settings.mirror],
  );

  const beginRep = useCallback(
    (r: Rep) => {
      window.clearTimeout(holdTimer.current);
      checking.current = false;
      setRep(r);
      setPhase('ready');
      setMarker(null);
      setResult(null);
      setReviewDone(false);
      seek(0);
    },
    [seek],
  );

  const startSet = useCallback(() => {
    sel.current = makeSelector(drill, settings.selection, settings.fixedBranch || undefined);
    setAttempts([]);
    beginRep(makeRep(1));
  }, [drill, settings.selection, settings.fixedBranch, beginRep, makeRep]);

  useEffect(() => {
    startSet();
    return () => window.clearTimeout(holdTimer.current);
  }, [startSet]);

  const oriented = useMemo(() => (rep?.mirrored ? mirrorDrill(drill) : drill), [drill, rep?.mirrored]);
  // A rep from a previous drill can outlive one render after the drill changes.
  const branch = (rep && oriented.branches.find((b) => b.id === rep.branchId)) || oriented.branches[0];
  const read = branch.read;
  const playTrack = useMemo(() => buildTrack(oriented, branch.id), [oriented, branch.id]);

  const flash = (msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 1800);
  };

  // Spec section 09: demonstrate the cue with a slow replay first, then ask without the hint.
  const demo = () => {
    if (!rep) return;
    setRep({ ...rep, demoed: true });
    setPhase('demo');
    const mt = buildTrack(oriented, branch.id, 'model');
    clock.play(0, trackEnd(mt), rate * 0.5, () => {
      holdTimer.current = window.setTimeout(() => {
        clock.seek(0);
        setPhase('ready');
      }, 1800);
    });
  };

  const watch = () => {
    setPhase('watch');
    clock.play(0, read.ms, rate, () => {
      setPhase('choose');
      chooseStart.current = performance.now();
      if (settings.autoSpeak) speak(read.prompt);
    });
  };

  const runSeg = (list: Seg[], i: number) => {
    window.clearTimeout(holdTimer.current);
    setSegIdx(i);
    setReviewDone(false);
    const s = list[i];
    clock.play(s.from, s.to, rate, () => {
      if (i + 1 < list.length) holdTimer.current = window.setTimeout(() => runSeg(list, i + 1), s.hold);
      else setReviewDone(true);
    });
  };

  const startReview = (res: GradeResult, at: XY) => {
    const list: Seg[] = [];
    const c = branch.review.contrast;
    if (c && res.grade < 2 && inArea(c.ifWithin, at)) {
      const t = buildTrack(oriented, branch.id, 'contrast');
      list.push({ kind: 'contrast', track: t, from: read.ms, to: trackEnd(t), hold: CONTRAST_HOLD_MS });
    }
    const t = buildTrack(oriented, branch.id, 'model');
    list.push({ kind: 'model', track: t, from: read.ms, to: trackEnd(t), hold: 0 });
    setSegs(list);
    setPhase('review');
    if (settings.autoSpeak) speak(`${GRADE_WORDS[res.grade]}. ${res.text}`);
    runSeg(list, 0);
  };

  const check = () => {
    if (checking.current || !marker || phase !== 'choose' || !rep) return;
    const res = gradeMove(oriented, read, marker);
    if (!res.valid) {
      flash('Tap inside the boards.');
      return;
    }
    checking.current = true; // ignore accidental second submissions (P3)
    const key = `${rep.n}.${rep.attempt}`;
    const att: Attempt = {
      key,
      drillId: drill.id,
      revision: drill.revision,
      rep: rep.n,
      outcome: rep.branchId,
      mirrored: rep.mirrored,
      input: { shown: marker, canonical: rep.mirrored ? mirrorPoint(drill, marker) : marker },
      grade: res.grade,
      attempt: rep.attempt,
      firstAttemptKey: rep.attempt > 1 ? rep.firstKey : null,
      helpUsed: { replays: rep.replays, afterReveal: rep.afterReveal, demo: rep.demoed },
      responseMs: Math.round(performance.now() - chooseStart.current),
    };
    setAttempts((a) => [...a, att]);
    onAttempt(att);
    setRep({ ...rep, firstKey: rep.firstKey ?? key });
    setResult(res);
    lockInputs();
    if (settings.groupMode) setPhase('hidden');
    else startReview(res, marker);
  };

  const tryAgain = () => {
    if (!rep) return;
    window.clearTimeout(holdTimer.current);
    checking.current = false;
    setRep({ ...rep, attempt: rep.attempt + 1, afterReveal: true });
    setMarker(null);
    setResult(null);
    clock.seek(read.ms);
    setPhase('choose');
    chooseStart.current = performance.now();
  };

  const nextPlay = () => {
    if (!rep) return;
    if (rep.n >= settings.setLength) {
      window.clearTimeout(holdTimer.current);
      clock.seek(0);
      setPhase('summary');
    } else beginRep(makeRep(rep.n + 1));
  };

  const onPointer = (kind: 'down' | 'move' | 'up', p: XY) => {
    if (phase !== 'choose') return;
    if (kind === 'down') {
      if (!insideBoards(oriented.rink, p)) return flash('Tap inside the boards.');
      dragging.current = true;
      setMarker(p);
    } else if (kind === 'move' && dragging.current) {
      if (insideBoards(oriented.rink, p)) setMarker(p);
    } else if (kind === 'up') dragging.current = false;
  };

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (phase !== 'choose') return;
    const step = e.shiftKey ? 5 : 1;
    const d: Record<string, XY> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (d[e.key]) {
      e.preventDefault();
      const base = marker ?? sampleActors(playTrack, [oriented.role], read.ms)[oriented.role];
      const n: XY = [Math.round((base[0] + d[e.key][0]) * 10) / 10, Math.round((base[1] + d[e.key][1]) * 10) / 10];
      if (insideBoards(oriented.rink, n)) setMarker(n);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      check();
    }
  };

  // ----- what to draw -----
  const modelTrack = useMemo(() => buildTrack(oriented, branch.id, 'model'), [oriented, branch.id]);
  const seg = phase === 'review' ? segs[segIdx] : null;
  const isDemo = phase === 'demo';
  const track = seg ? seg.track : isDemo ? modelTrack : playTrack;
  const t = clock.t;
  const actors = sampleActors(track, ids, t);
  const fkeys = useMemo(() => facingKeys(oriented, track, actorIds(oriented)), [oriented, track]);
  const facing = sampleFacing(fkeys, ids, t);
  const puck = samplePuck(track, t, puckOffsetFrom(fkeys, oriented));
  const pastAsk = isDemo && t >= read.ms;
  const deco = seg ? frameDecorations(track, t, read.ms + 1) : isDemo ? frameDecorations(track, t, 0) : {};
  const startC = sampleActors(playTrack, [oriented.role], read.ms)[oriented.role];
  const modelDest = sampleActors(modelTrack, [oriented.role], trackEnd(modelTrack))[oriented.role];

  const cueSide = drill.teams.home.includes(read.cue) ? 'Our' : 'Their';
  const holderAtRead = samplePuck(playTrack, read.ms)?.holder;
  const outcomeLine = branch.label ?? (holderAtRead === read.cue ? `${cueSide} ${read.cue} has the puck.` : `Watch ${cueSide.toLowerCase()} ${read.cue}.`);

  const showZones = phase === 'review' || pastAsk || (phase === 'choose' && settings.previewZones);
  const zones = showZones ? (read.zones ?? []).filter((z) => z.grade > 0).map((zone) => ({ zone })) : undefined;
  const highlight = phase === 'review' || pastAsk ? deco.highlight ?? [read.cue] : undefined;
  const arrow: [XY, XY] | null = ((phase === 'review' && seg?.kind === 'model') || pastAsk) && startC && modelDest ? [startC, modelDest] : null;

  const summary = useMemo(() => summarize(attempts), [attempts]);

  if (read.type !== 'move')
    return <div className="notice">This trial build plays move questions only. Outcome "{branch.id}" uses a {read.type} question.</div>;

  const eyebrow = {
    ready: `Rep ${rep?.n ?? 1} of ${settings.setLength}`,
    demo: pastAsk ? 'Demo: what we want' : 'Demo (slow)',
    watch: 'Watch',
    choose: rep && rep.attempt > 1 ? `Choose (retry ${rep.attempt - 1})` : 'Choose',
    hidden: 'Answer saved',
    review: 'Review',
    summary: 'Set complete',
  }[phase];
  const heading = phase === 'ready' || phase === 'watch' || isDemo ? drill.setup : phase === 'review' ? outcomeLine : phase === 'summary' ? drill.title : read.prompt;

  return (
    <div className="player">
      <div className="player-head">
        <div>
          <div className="eyebrow">{eyebrow}</div>
          <h2>{heading}</h2>
        </div>
        {canSpeak() && phase !== 'summary' && (
          <button className="ghost icon" aria-label="Read aloud" onClick={() => speak(phase === 'review' && result ? `${outcomeLine} ${result.text}` : heading)}>
            <SpeakerIcon />
            <span>Read</span>
          </button>
        )}
      </div>

      {phase === 'summary' ? (
        <SummaryCard drill={drill} summary={summary} onRestart={startSet} />
      ) : (
        <>
          <div className="rink-wrap">
            <Rink
              drill={oriented}
              actors={actors}
              facing={facing}
              cones={[oriented.role, ...turnedIds(track)]}
              puck={puck}
              highlight={highlight}
              zones={zones}
              marker={phase === 'choose' || phase === 'hidden' || phase === 'review' ? marker : null}
              markerLabel={phase === 'review' ? 'You' : undefined}
              arrow={arrow}
              pulseRole={phase === 'ready'}
              caption={seg || isDemo ? deco.caption ?? null : null}
              interactive={phase === 'choose'}
              onPointer={onPointer}
              onKey={onKey}
              ariaLabel={phase === 'choose' ? `${read.prompt} Tap the ice or use arrow keys to place your marker, Enter to check.` : 'Rink'}
            />
            {clock.interrupted && (
              <div className="overlay">
                <div className="card">
                  <p>Paused.</p>
                  <button className="primary" onClick={clock.resume}>
                    Resume
                  </button>
                </div>
              </div>
            )}
            {toast && <div className="toast">{toast}</div>}
          </div>

          <div className="player-foot">
            {phase === 'ready' && (
              <div className="row">
                <button className="secondary" onClick={demo}>
                  Show me
                </button>
                <button className="primary" onClick={watch}>
                  Start
                </button>
              </div>
            )}
            {phase === 'demo' && (
              <div className="row">
                <button className="secondary" onClick={clock.running ? clock.pause : clock.resume}>
                  {clock.running ? 'Pause' : 'Resume'}
                </button>
                <button
                  className="primary"
                  onClick={() => {
                    window.clearTimeout(holdTimer.current);
                    clock.seek(0);
                    setPhase('ready');
                  }}
                >
                  Done
                </button>
              </div>
            )}
            {phase === 'watch' && (
              <button className="secondary wide" onClick={clock.running ? clock.pause : clock.resume}>
                {clock.running ? 'Pause' : 'Resume'}
              </button>
            )}
            {phase === 'choose' && (
              <>
                <p className="hint">{marker ? 'Drag to adjust, then Check.' : 'Tap the ice to place your marker.'}</p>
                <div className="row">
                  <button
                    className="secondary"
                    onClick={() => {
                      if (rep) setRep({ ...rep, replays: rep.replays + 1 });
                      watch();
                    }}
                  >
                    Replay
                  </button>
                  <button className="primary" disabled={!marker} onClick={check}>
                    Check
                  </button>
                </div>
              </>
            )}
            {phase === 'hidden' && result && marker && (
              <>
                <p className="hint">Answer saved. Talk it over, then reveal.</p>
                <button className="primary wide" disabled={locked} onClick={() => startReview(result, marker)}>
                  Reveal
                </button>
              </>
            )}
            {phase === 'review' && result && (
              <>
                <div className="feedback">
                  <GradeBadge grade={result.grade} />
                  <p>{result.text}</p>
                </div>
                <div className="row">
                  <button className="ghost small" onClick={() => runSeg(segs, 0)} disabled={!reviewDone && clock.running}>
                    Replay
                  </button>
                  <button className="secondary" disabled={locked} onClick={tryAgain}>
                    Try again
                  </button>
                  <button className="primary" disabled={locked} onClick={nextPlay}>
                    {rep && rep.n >= settings.setLength ? 'Finish set' : 'Next play'}
                  </button>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function SummaryCard({ drill, summary, onRestart }: { drill: Drill; summary: ReturnType<typeof summarize>; onRestart: () => void }) {
  return (
    <div className="summary">
      <p className="eyebrow">Skill practiced</p>
      <p className="big">{drill.title}</p>
      <p className="eyebrow">First answers ({summary.reps} reps)</p>
      <ul className="counts">
        {([2, 1, 0] as const).map((g) => (
          <li key={g}>
            <GradeBadge grade={g} /> <strong>{summary.firstAttempts[g]}</strong>
          </li>
        ))}
      </ul>
      {summary.retries > 0 && <p className="muted">Retries after review: {summary.retries}</p>}
      <p className="eyebrow">Cue for the ice</p>
      <p className="big">{drill.iceCue ?? drill.setup}</p>
      <details>
        <summary>Coach view: by outcome</summary>
        <table>
          <thead>
            <tr>
              <th>Outcome</th>
              <th>Reps</th>
              <th>Good read</th>
              <th>Also works</th>
              <th>Look again</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(summary.byOutcome).map(([k, v]) => (
              <tr key={k}>
                <td>{k}</td>
                <td>{v.reps}</td>
                <td>{v.firstGood}</td>
                <td>{v.firstAlso}</td>
                <td>{v.firstLook}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <button className="primary wide" onClick={onRestart}>
        Play another set
      </button>
    </div>
  );
}

function SpeakerIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
      <path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" />
    </svg>
  );
}
