import { useRef, useState } from 'react';
import { SAMPLE, STARTERS } from '../drills';
import type { Attempt } from '../core/session';
import type { Drill } from '../core/types';
import { parseDrillText, type Issue } from '../core/validate';
import { Bench, CopyButton, download } from './Bench';
import { Board } from './Board';
import { Editor, loadLibrary } from './Editor';
import { ErrorBoundary } from './ErrorBoundary';
import { Player } from './Player';
import { Wizard } from './Wizard';
import { DEFAULT_SETTINGS, type Settings } from './settings';


export function App() {
  const [drill, setDrill] = useState<Drill>(SAMPLE);
  const [mode, setMode] = useState<'board' | 'player' | 'build' | 'advanced' | 'bench'>('board');
  const [nonce, setNonce] = useState(0);
  const [resetKey, setResetKey] = useState(0);
  const playNow = (d: Drill) => {
    setDrill(d);
    setNonce((n) => n + 1);
    setMode('player');
  };
  const [library, setLibrary] = useState<Drill[]>(loadLibrary);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [showSettings, setShowSettings] = useState(false);
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [importIssues, setImportIssues] = useState<{ name: string; imported: boolean; errors: Issue[] } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setSettings((s) => ({ ...s, [k]: v }));

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    const text = await f.text();
    const r = parseDrillText(text, f.size);
    if (r.drill) {
      setDrill(r.drill);
      setImportIssues(r.result.warnings.length ? { name: f.name, imported: true, errors: r.result.warnings } : null);
    } else setImportIssues({ name: f.name, imported: false, errors: r.result.errors });
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <div className={`app mode-${mode}`}>
      <header className="topbar">
        <div className="brand">
          <span className="title">{mode === 'board' ? 'Coach board' : mode === 'build' ? 'Build a play' : mode === 'advanced' ? 'Advanced editor' : drill.title}</span>
          {(mode === 'player' || mode === 'bench') && <span className="rev">r{drill.revision}</span>}
        </div>
        <nav className="tabs" aria-label="Mode">
          <button className={mode === 'board' ? 'on' : ''} onClick={() => setMode('board')}>
            Board
          </button>
          <button className={mode === 'player' ? 'on' : ''} onClick={() => setMode('player')}>
            Player
          </button>
          <button className={mode === 'build' || mode === 'advanced' ? 'on' : ''} onClick={() => setMode('build')}>
            Build
          </button>
        </nav>
        <button className="gear" onClick={() => setShowSettings((v) => !v)} aria-expanded={showSettings} aria-label="Coach settings" title="Coach settings">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <path d="M4 7h10M18 7h2M4 17h4M12 17h8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            <circle cx="16" cy="7" r="2.2" fill="none" stroke="currentColor" strokeWidth="2" />
            <circle cx="10" cy="17" r="2.2" fill="none" stroke="currentColor" strokeWidth="2" />
          </svg>
        </button>
      </header>

      {showSettings && (
        <div className="settings">
          <label>
            Drill
            <select
              value={(() => {
                const st = STARTERS.findIndex((x) => x.id === drill.id && x.revision === drill.revision);
                if (st >= 0) return `s${st}`;
                const li = library.findIndex((x) => x.id === drill.id && x.revision === drill.revision);
                return li >= 0 ? `l${li}` : '';
              })()}
              onChange={(e) => {
                const v = e.target.value;
                const i = Number(v.slice(1));
                if (v[0] === 's') setDrill(STARTERS[i]);
                else if (v[0] === 'l') setDrill(library[i]);
              }}
            >
              <option value="" disabled>
                {drill.title} (unsaved)
              </option>
              {STARTERS.map((x, i) => (
                <option key={x.id} value={`s${i}`}>
                  {x.title} (starter)
                </option>
              ))}
              {library.map((x, i) => (
                <option key={`${x.id}-${x.revision}`} value={`l${i}`}>
                  {x.title} r{x.revision}
                </option>
              ))}
            </select>
          </label>
          <label>
            Outcome order
            <select value={settings.selection} onChange={(e) => set('selection', e.target.value as Settings['selection'])}>
              <option value="shuffled">Shuffled rounds (spec default)</option>
              <option value="balanced">Balanced blocks of 6 (trial option)</option>
              <option value="weighted">Weighted random</option>
              <option value="fixed">Fixed preview</option>
            </select>
          </label>
          {settings.selection === 'fixed' && (
            <label>
              Outcome
              <select value={settings.fixedBranch} onChange={(e) => set('fixedBranch', e.target.value)}>
                {drill.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Mirror
            <select value={settings.mirror} onChange={(e) => set('mirror', e.target.value as Settings['mirror'])} disabled={!drill.mirrorAllowed}>
              <option value="off">Off</option>
              <option value="on">Always</option>
              <option value="random">Random each rep</option>
            </select>
          </label>
          <label>
            Speed
            <select value={settings.rate} onChange={(e) => set('rate', Number(e.target.value) as Settings['rate'])}>
              <option value={0.5}>0.5x</option>
              <option value={1}>1x</option>
              <option value={1.5}>1.5x</option>
            </select>
          </label>
          <label>
            Reps per set
            <input type="number" min={1} max={20} value={settings.setLength} onChange={(e) => set('setLength', Math.max(1, Number(e.target.value) || 1))} />
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.groupMode} onChange={(e) => set('groupMode', e.target.checked)} /> Group: hide result until Reveal
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.previewZones} onChange={(e) => set('previewZones', e.target.checked)} /> Preview: show zones before Check
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.autoSpeak} onChange={(e) => set('autoSpeak', e.target.checked)} /> Read prompts aloud
          </label>
          <div className="file-actions">
            <button className="secondary small" onClick={() => fileRef.current?.click()}>
              Import drill
            </button>
            <button className="secondary small" onClick={() => download(`${drill.id}-r${drill.revision}.json`, drill)}>
              Export drill
            </button>
            <CopyButton data={() => drill} label="Copy drill JSON" />
            <button
              className="ghost small"
              onClick={() => {
                setMode('bench');
                setShowSettings(false);
              }}
              title="Developer tool: force a version, scrub the play, check grading"
            >
              Testing bench
            </button>

            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => onFile(e.target.files?.[0])} />
          </div>
          {settings.selection === 'shuffled' && drill.branches.filter((b) => b.weight > 0).length === 2 && (
            <p className="warn small">With two outcomes, the spec default alternates every rep (ABAB). A child can predict the outcome without reading the play.</p>
          )}
        </div>
      )}

      {importIssues && (
        <div className="import-issues">
          <strong>{importIssues.name}</strong>: {importIssues.imported ? 'imported with warnings.' : 'not imported. The current drill is unchanged.'}
          {importIssues.errors.map((e, i) => (
            <p key={i} className="small">
              <span className="mono">{e.path}</span> {e.message}
            </p>
          ))}
          <button className="ghost small" onClick={() => setImportIssues(null)}>
            Dismiss
          </button>
        </div>
      )}

      <main>
        <ErrorBoundary key={mode} onReset={() => setResetKey((k) => k + 1)}>
        <div key={resetKey} className="main-inner">
        {mode === 'board' ? (
          <Board />
        ) : mode === 'player' ? (
          <Player key={`${drill.id}-${drill.revision}-${nonce}`} drill={drill} settings={settings} onAttempt={(a) => setAttempts((x) => [...x, a])} />
        ) : mode === 'build' ? (
          <Wizard
            library={library}
            onLibrary={setLibrary}
            onPlay={playNow}
            onAdvanced={(d) => {
              try {
                localStorage.setItem('hst.draft.v1', JSON.stringify(d));
              } catch {
                /* the editor opens its last draft instead */
              }
              setMode('advanced');
            }}
          />
        ) : mode === 'advanced' ? (
          <>
            <div className="adv-bar">
              <button className="ghost small" onClick={() => setMode('build')}>
                Back to the simple builder
              </button>
              <span className="muted small">Changes here do not flow back to the simple builder.</span>
            </div>
            <Editor sample={SAMPLE} current={drill} library={library} onLibrary={setLibrary} onPlay={playNow} />
          </>
        ) : (
          <Bench drill={drill} onApply={setDrill} attempts={attempts} onClearAttempts={() => setAttempts([])} />
        )}
        </div>
        </ErrorBoundary>
      </main>
    </div>
  );
}
