// Drill schema 1, as described in the spec section 12 "Data contract" and the
// Corner-Read.json reference revision. Fields marked "trial extension" are not
// in the reference file; they are optional and the loader works without them.

export type XY = [number, number];
export type Grade = 0 | 1 | 2;

export interface PuckState {
  holder?: string;
  xy?: XY;
}

export interface Frame {
  ms: number;
  xy: Record<string, XY>;
  puck?: PuckState;
  /** Interior route points from the prior anchor to this frame, per actor (spec 12: "Optional routes on the arrival frame"). Key name is a trial assumption. */
  routes?: Record<string, XY[]>;
  caption?: string;
  /** Trial extension: where players look, degrees per actor (0 = right, 90 = down the screen). Unset players face the puck. */
  face?: Record<string, number>;
  /** Trial extension: actor IDs to highlight while this frame is on screen. */
  highlight?: string[];
}

export interface CircleArea {
  center: XY;
  r: number;
}
export interface PolygonArea {
  /** Trial assumption for the polygon key name; spec 12 says "polygon vertices". */
  polygon: XY[];
}
export type Area = CircleArea | PolygonArea;

export type Zone = Area & {
  id: string;
  grade: Grade;
  text: string;
};

export interface Option {
  id: string;
  label: string;
  grade: Grade;
  text: string;
}

export type ReadType = 'move' | 'player' | 'action';

export interface Read {
  ms: number;
  cue: string;
  type: ReadType;
  prompt: string;
  zones?: Zone[];
  options?: Option[];
  fallback?: { grade: Grade; text: string };
}

export interface Contrast {
  ifWithin: Area;
  frames: Frame[];
}

export interface Review {
  model: Frame[];
  contrast?: Contrast;
}

export interface Branch {
  id: string;
  weight: number;
  frames: Frame[];
  read: Read;
  review: Review;
  /** Trial extension: player-facing label shown after Check, e.g. "They won the puck." */
  label?: string;
}

export type RinkView = 'full' | 'half' | 'cross' | 'breakout';

export interface Rink {
  view: RinkView;
  widthFt: number;
  lengthFt: number;
  defend: 'top' | 'bottom';
  /** Trial extension. Spec gives no corner radius; default is 28 ft (NHL rule book value). */
  cornerFt?: number;
}

export interface Drill {
  schemaVersion: number;
  id: string;
  revision: number;
  title: string;
  objective: string;
  role: string;
  rink: Rink;
  teams: { home: string[]; away: string[] };
  setup: string;
  mirrorAllowed: boolean;
  speed: number;
  timerMs: number | null;
  shared: Frame[];
  branches: Branch[];
  /** Trial extension: the one cue shown at the end of a set. Falls back to setup. */
  iceCue?: string;
}

export interface GradeResult {
  valid: true;
  grade: Grade;
  zoneId: string | null;
  text: string;
}
export interface InvalidInput {
  valid: false;
  reason: 'outside-boards' | 'not-eligible' | 'unknown-option';
}
