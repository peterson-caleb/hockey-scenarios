import { compilePlay, type Play } from '../core/play';
import type { Drill } from '../core/types';
import angle from './angle-wall.json';
import breakoutPlay from './breakout-play.json';
import corner from './corner-read.json';
import support from './support-carrier.json';

/** Example plays the guided builder can open. Opening one edits a copy. */
export const EXAMPLE_PLAYS: Play[] = [breakoutPlay as unknown as Play];

// Read-only starter originals. Coaches edit copies (spec section 10).
export const STARTERS: Drill[] = [corner, angle, support, ...EXAMPLE_PLAYS.map(compilePlay)] as unknown as Drill[];
export const SAMPLE = STARTERS[0];
