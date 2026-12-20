import type { Drill } from '../core/types';
import angle from './angle-wall.json';
import corner from './corner-read.json';
import support from './support-carrier.json';

// Read-only starter originals. Coaches edit copies (spec section 10).
export const STARTERS: Drill[] = [corner, angle, support] as unknown as Drill[];
export const SAMPLE = STARTERS[0];
