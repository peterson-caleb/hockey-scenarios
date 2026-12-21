import type { Rink, XY } from './types';

// Marking positions use NHL rule book dimensions in feet. The spec only fixes the
// bounding boxes (section 11 "Board"); youth and international rinks differ, so
// these drive drawing and the boards test only, never grading zones.
export const NHL = {
  cornerFt: 28,
  goalLineFt: 11,
  blueLineFt: 75,
  circleOffsetYFt: 20, // faceoff circle center, measured from the goal line
  circleOffsetXFt: 22, // faceoff circle center, measured from the rink center line
  circleRFt: 15,
  creaseRFt: 6,
  netWidthFt: 6,
  netDepthFt: 3.33,
  neutralDotFromBlueFt: 5,
};

export const RINK_PRESETS: Record<string, { widthFt: number; lengthFt: number }> = {
  full: { widthFt: 85, lengthFt: 200 },
  half: { widthFt: 85, lengthFt: 100 },
  cross: { widthFt: 85, lengthFt: 65 },
  /** Trial addition: our end through the neutral zone, 10 ft past their blue line (200 - 75 = 125 ft). */
  breakout: { widthFt: 85, lengthFt: 135 },
};

export function cornerRadius(rink: Rink): number {
  return Math.min(rink.cornerFt ?? NHL.cornerFt, rink.widthFt / 2, rink.lengthFt / 2);
}

/** Which ends of the bounding box carry rounded end boards. */
export function roundedEnds(rink: Rink): { top: boolean; bottom: boolean } {
  if (rink.view === 'full') return { top: true, bottom: true };
  return rink.defend === 'top' ? { top: true, bottom: false } : { top: false, bottom: true };
}

const EPS = 1e-9;

/** True when the point lies on or inside the boards. Boundary points count as inside. */
export function insideBoards(rink: Rink, p: XY): boolean {
  const [x, y] = p;
  const W = rink.widthFt;
  const L = rink.lengthFt;
  if (!(x >= -EPS && x <= W + EPS && y >= -EPS && y <= L + EPS)) return false;
  const r = cornerRadius(rink);
  const ends = roundedEnds(rink);
  const cx = x < r ? r : x > W - r ? W - r : null;
  if (cx === null) return true;
  let cy: number | null = null;
  if (ends.top && y < r) cy = r;
  if (ends.bottom && y > L - r) cy = L - r;
  if (cy === null) return true;
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r + EPS;
}

/** SVG path for the boards outline in feet. */
export function boardsPath(rink: Rink): string {
  const W = rink.widthFt;
  const L = rink.lengthFt;
  const r = cornerRadius(rink);
  const ends = roundedEnds(rink);
  const tr = ends.top ? r : 0;
  const br = ends.bottom ? r : 0;
  return [
    `M ${tr} 0`,
    `L ${W - tr} 0`,
    tr ? `A ${tr} ${tr} 0 0 1 ${W} ${tr}` : '',
    `L ${W} ${L - br}`,
    br ? `A ${br} ${br} 0 0 1 ${W - br} ${L}` : '',
    `L ${br} ${L}`,
    br ? `A ${br} ${br} 0 0 1 0 ${L - br}` : '',
    `L 0 ${tr}`,
    tr ? `A ${tr} ${tr} 0 0 1 ${tr} 0` : '',
    'Z',
  ]
    .filter(Boolean)
    .join(' ');
}

export interface Markings {
  goalLines: number[];
  blueLines: number[];
  centerLine: number | null;
  nets: { x: number; y: number; dir: 1 | -1 }[]; // dir: +1 means net opens toward +y
  circles: XY[];
  dots: XY[];
  centerCircle: XY | null;
}

/** Line and circle positions for drawing, in feet, for the visible part of the rink. */
export function markings(rink: Rink): Markings {
  const W = rink.widthFt;
  const L = rink.lengthFt;
  const cx = W / 2;
  const m: Markings = { goalLines: [], blueLines: [], centerLine: null, nets: [], circles: [], dots: [], centerCircle: null };
  const ends = roundedEnds(rink);
  const addEnd = (fromTop: boolean) => {
    const s = fromTop ? 1 : -1;
    const base = fromTop ? 0 : L;
    const gl = base + s * NHL.goalLineFt;
    m.goalLines.push(gl);
    m.nets.push({ x: cx, y: gl, dir: fromTop ? 1 : -1 });
    const cy = gl + s * NHL.circleOffsetYFt;
    m.circles.push([cx - NHL.circleOffsetXFt, cy], [cx + NHL.circleOffsetXFt, cy]);
    const bl = base + s * NHL.blueLineFt;
    if (bl > 0 && bl < L) {
      m.blueLines.push(bl);
      const nd = bl + s * NHL.neutralDotFromBlueFt;
      if (nd > 0 && nd < L) m.dots.push([cx - NHL.circleOffsetXFt, nd], [cx + NHL.circleOffsetXFt, nd]);
    }
  };
  if (ends.top) addEnd(true);
  if (ends.bottom) addEnd(false);
  if (rink.view === 'full') {
    m.centerLine = L / 2;
    m.centerCircle = [cx, L / 2];
  } else if (rink.view === 'half') {
    m.centerLine = ends.top ? L : 0;
    m.centerCircle = [cx, m.centerLine];
  } else if (rink.view === 'breakout') {
    // Distances from our end boards: red line at 100 ft, their blue line at 125 ft.
    const at = (d: number) => (ends.top ? d : L - d);
    const full = RINK_PRESETS.full.lengthFt;
    m.centerLine = at(full / 2);
    m.centerCircle = [cx, at(full / 2)];
    const far = full - NHL.blueLineFt;
    if (far < L) {
      m.blueLines.push(at(far));
      m.dots.push([cx - NHL.circleOffsetXFt, at(far - NHL.neutralDotFromBlueFt)], [cx + NHL.circleOffsetXFt, at(far - NHL.neutralDotFromBlueFt)]);
    }
  }
  return m;
}
