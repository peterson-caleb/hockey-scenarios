import type { XY } from './types';

// Spec page 8, "Reference cases for the corner drill". Expected grades per branch.
export const CORNER_REFERENCE: { tap: XY; win: number; loss: number; reason: string }[] = [
  { tap: [64, 41], win: 2, loss: 0, reason: 'Outlet center' },
  { tap: [70, 41], win: 2, loss: 0, reason: 'Preferred boundary' },
  { tap: [74, 41], win: 1, loss: 0, reason: 'Acceptable boundary' },
  { tap: [75, 41], win: 0, loss: 0, reason: 'Outside both areas' },
  { tap: [45, 21], win: 0, loss: 2, reason: 'Net-side coverage' },
];
