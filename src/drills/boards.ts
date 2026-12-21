import type { Board, Step } from '../core/board';
import type { XY } from '../core/types';

// Example board: the breakout the trial was built around, told as what
// happened (C chases the puck to D1's side) and the right way (C swings low to
// D2's side, where the puck went). The right way carries on through the
// neutral zone and over their blue line. Positions in feet from our end boards,
// our net at the top: our blue line 75, red line 100, their blue line 125.
// Their D skate backward through the neutral zone, so they are turned to face
// the play (270 is up the screen).

const AWAY: Record<string, string> = { F1: 'xF1', F2: 'xF2', F3: 'xF3', D3: 'xD1', D4: 'xD2' };
const ids = (pos: Record<string, XY>): Record<string, XY> => Object.fromEntries(Object.entries(pos).map(([k, v]) => [AWAY[k] ?? k, v]));
const step = (pos: Record<string, XY>, puck: Step['puck'], caption: string, extra: Partial<Step> = {}): Step => ({
  pos: ids(pos),
  puck: puck?.holder ? { holder: AWAY[puck.holder] ?? puck.holder } : puck,
  marks: [],
  caption,
  durMs: null,
  ...extra,
});

const start = step(
  { G: [42.5, 13], D1: [60, 55], D2: [25, 55], LW: [18, 70], C: [42.5, 64], RW: [67, 70], F1: [76, 70], F2: [62, 78], F3: [32, 86], D3: [25, 96], D4: [60, 96] },
  { holder: 'F2' },
  'They bring it up the ice. Where is everyone?',
);
const dump = step(
  { G: [42.5, 13], D1: [70, 20], D2: [30, 35], LW: [18, 52], C: [48, 46], RW: [72, 52], F1: [74, 28], F2: [60, 60], F3: [38, 66], D3: [25, 96], D4: [60, 96] },
  { xy: [74, 8] },
  'F2 dumps it in. D1 and their F1 race for it.',
  { face: { D1: 70 } },
);
const race = step(
  { G: [42.5, 13], D1: [72, 9], D2: [32, 16], LW: [15, 40], C: [48, 42], RW: [76, 40], F1: [77, 17], F2: [62, 45], F3: [40, 50], D3: [25, 96], D4: [60, 96] },
  { holder: 'D1' },
  'D1 gets there first, but F1 is right on top. What happens next?',
);
const pinned = { G: [42.5, 13], D1: [72, 9], D2: [20, 5], LW: [10, 32], RW: [76, 40], F1: [75, 10], F2: [64, 30], F3: [40, 50], D3: [25, 96], D4: [60, 96] } as Record<string, XY>;
const wrong = step({ ...pinned, C: [60, 28] }, { holder: 'D2' }, 'D1 moves it behind the net to D2. Where did C go?', {
  marks: [{ id: 'm1', kind: 'circle', color: 'red', pts: [[60, 28], [64, 28]] }],
  puckVia: [42.5, 1],
});
const right = step({ ...pinned, C: [28, 24] }, { holder: 'D2' }, 'C follows the puck and swings low on D2’s side.', { puckVia: [42.5, 1] });
const out = step(
  { G: [42.5, 13], D1: [70, 18], D2: [22, 8], LW: [10, 46], C: [26, 38], RW: [70, 46], F1: [70, 16], F2: [56, 30], F3: [44, 46], D3: [25, 98], D4: [60, 98] },
  { holder: 'C' },
  'Short pass from D2 to C. Now we go.',
);
const carry = step(
  { G: [42.5, 13], D1: [62, 38], D2: [24, 28], LW: [8, 70], C: [30, 60], RW: [76, 68], F1: [66, 28], F2: [52, 44], F3: [38, 54], D3: [26, 106], D4: [58, 106] },
  { holder: 'C' },
  'C skates it up the middle. LW holds the wall, RW goes wide on the far side.',
  { face: { xD1: 270, xD2: 270 } },
);
const chip = step(
  { G: [42.5, 13], D1: [60, 56], D2: [26, 48], LW: [8, 84], C: [32, 72], RW: [76, 88], F1: [62, 42], F2: [48, 56], F3: [34, 68], D3: [22, 108], D4: [56, 112] },
  { holder: 'LW' },
  'F3 closes on C, so C moves it to LW on the wall at our blue line.',
  { face: { xD1: 260, xD2: 250 } },
);
const entry = step(
  { G: [42.5, 13], D1: [58, 92], D2: [30, 88], LW: [12, 128], C: [36, 118], RW: [74, 124], F1: [60, 76], F2: [48, 90], F3: [36, 104], D3: [22, 131], D4: [52, 132] },
  { holder: 'LW' },
  'LW carries over their blue line with speed. C and RW come with them, D1 and D2 follow up.',
  { face: { xD1: 250, xD2: 230 } },
);

export const EXAMPLE_BOARDS: Board[] = [
  {
    schema: 'board-1',
    id: 'example-breakout',
    title: 'Breakout: F1 pins D1',
    view: 'breakout',
    players: [
      { id: 'G', team: 'home', label: 'G' },
      { id: 'D1', team: 'home', label: 'D1' },
      { id: 'D2', team: 'home', label: 'D2' },
      { id: 'LW', team: 'home', label: 'LW' },
      { id: 'C', team: 'home', label: 'C' },
      { id: 'RW', team: 'home', label: 'RW' },
      { id: 'xF1', team: 'away', label: 'F1' },
      { id: 'xF2', team: 'away', label: 'F2' },
      { id: 'xF3', team: 'away', label: 'F3' },
      { id: 'xD1', team: 'away', label: 'D1' },
      { id: 'xD2', team: 'away', label: 'D2' },
    ],
    play: [start, dump, race, wrong],
    right: [start, dump, race, right, out, carry, chip, entry].map((s) => ({ ...s, marks: [] })),
  },
];
