import { insideBoards } from './rink';
import type { Area, Drill, Grade, GradeResult, InvalidInput, Read, XY } from './types';

const EPS = 1e-9;

export const GRADE_WORDS: Record<Grade, string> = { 2: 'Good read', 1: 'Also works', 0: 'Look again' };

/** Boundary points count as inside (spec 08: "Include boundary points"). */
export function inArea(a: Area, p: XY): boolean {
  if ('center' in a) {
    const dx = p[0] - a.center[0];
    const dy = p[1] - a.center[1];
    return dx * dx + dy * dy <= a.r * a.r + EPS;
  }
  return inPolygon(a.polygon, p);
}

function onSegment(a: XY, b: XY, p: XY): boolean {
  const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  if (Math.abs(cross) > 1e-7) return false;
  return (
    p[0] >= Math.min(a[0], b[0]) - EPS &&
    p[0] <= Math.max(a[0], b[0]) + EPS &&
    p[1] >= Math.min(a[1], b[1]) - EPS &&
    p[1] <= Math.max(a[1], b[1]) + EPS
  );
}

export function inPolygon(poly: XY[], p: XY): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    if (onSegment(poly[j], poly[i], p)) return true;
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Move question. Test every zone; highest grade wins; ties go to the coach's list
 * order; no zone means the fallback. A tap outside the boards is invalid and must
 * not use an attempt (spec 08 "Position questions").
 */
export function gradeMove(drill: Drill, read: Read, p: XY): GradeResult | InvalidInput {
  if (!insideBoards(drill.rink, p)) return { valid: false, reason: 'outside-boards' };
  let best: { grade: Grade; id: string; text: string } | null = null;
  for (const z of read.zones ?? []) {
    if (inArea(z, p) && (!best || z.grade > best.grade)) best = { grade: z.grade, id: z.id, text: z.text };
  }
  if (best) return { valid: true, grade: best.grade, zoneId: best.id, text: best.text };
  const fb = read.fallback ?? { grade: 0 as Grade, text: '' };
  return { valid: true, grade: fb.grade, zoneId: null, text: fb.text };
}

/** Pick a player: match by actor ID; an eligible but unlisted player gets the fallback. */
export function gradePlayer(drill: Drill, read: Read, actorId: string): GradeResult | InvalidInput {
  const roster = [...drill.teams.home, ...drill.teams.away];
  if (!roster.includes(actorId) || actorId === drill.role) return { valid: false, reason: 'not-eligible' };
  const o = read.options?.find((x) => x.id === actorId);
  if (o) return { valid: true, grade: o.grade, zoneId: o.id, text: o.text };
  const fb = read.fallback ?? { grade: 0 as Grade, text: '' };
  return { valid: true, grade: fb.grade, zoneId: null, text: fb.text };
}

export function gradeAction(read: Read, optionId: string): GradeResult | InvalidInput {
  const o = read.options?.find((x) => x.id === optionId);
  if (!o) return { valid: false, reason: 'unknown-option' };
  return { valid: true, grade: o.grade, zoneId: o.id, text: o.text };
}
