import { useCallback, useEffect, useRef, useState } from 'react';

// Monotonic playback clock. Samples the current time on every display frame and
// clamps to the stop time, so a missed frame never skips past a decision (spec M5).
// Pauses when the page loses focus and waits for an explicit resume (spec P2).

export interface Clock {
  t: number;
  running: boolean;
  interrupted: boolean;
  play: (from: number, to: number, rate: number, onEnd?: () => void) => void;
  pause: () => void;
  resume: () => void;
  seek: (t: number) => void;
  setRate: (rate: number) => void;
}

export function useClock(pauseOnBlur = true): Clock {
  const [t, setT] = useState(0);
  const [running, setRunning] = useState(false);
  const [interrupted, setInterrupted] = useState(false);
  const s = useRef({ t: 0, to: 0, wall: 0, rate: 1, raf: 0, running: false, onEnd: null as null | (() => void) });

  const tick = useCallback((now: number) => {
    const c = s.current;
    if (!c.running) return;
    let nt = c.t + (now - c.wall) * c.rate;
    c.wall = now;
    if (nt >= c.to) {
      nt = c.to;
      c.t = nt;
      c.running = false;
      setT(nt);
      setRunning(false);
      const cb = c.onEnd;
      c.onEnd = null;
      cb?.();
      return;
    }
    c.t = nt;
    setT(nt);
    c.raf = requestAnimationFrame(tick);
  }, []);

  const stop = () => {
    cancelAnimationFrame(s.current.raf);
    s.current.running = false;
    setRunning(false);
  };

  const play = useCallback(
    (from: number, to: number, rate: number, onEnd?: () => void) => {
      cancelAnimationFrame(s.current.raf);
      Object.assign(s.current, { t: from, to, rate, wall: performance.now(), running: true, onEnd: onEnd ?? null });
      setT(from);
      setRunning(true);
      setInterrupted(false);
      s.current.raf = requestAnimationFrame(tick);
    },
    [tick],
  );

  const pause = useCallback(() => stop(), []);

  const resume = useCallback(() => {
    const c = s.current;
    setInterrupted(false);
    if (c.t >= c.to) return;
    c.wall = performance.now();
    c.running = true;
    setRunning(true);
    c.raf = requestAnimationFrame(tick);
  }, [tick]);

  const seek = useCallback((nt: number) => {
    stop();
    s.current.t = nt;
    s.current.onEnd = null;
    setT(nt);
  }, []);

  const setRate = useCallback((rate: number) => {
    s.current.rate = rate;
  }, []);

  useEffect(() => {
    if (!pauseOnBlur) return;
    const lost = () => {
      if (s.current.running) {
        stop();
        setInterrupted(true);
      }
    };
    const onVis = () => document.hidden && lost();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', lost);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', lost);
    };
  }, [pauseOnBlur]);

  useEffect(() => () => cancelAnimationFrame(s.current.raf), []);

  return { t, running, interrupted, play, pause, resume, seek, setRate };
}
