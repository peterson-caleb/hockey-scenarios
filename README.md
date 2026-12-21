# Hockey Scenario Trainer: trial simulator

First engineering milestone from the spec (section 15): load the sample drill,
force either outcome, pause at 2.4 s and score the reference taps. Player mode
runs the P1 to P5 flow on the corner drill. The test bench forces outcomes,
scrubs the timeline, probes taps under every outcome and runs the page 8
reference cases in both orientations.

The Board tab opens first. It is a coach's whiteboard to drive live in front
of the team (`src/core/board.ts`, `src/ui/Board.tsx`): drag players and the
puck, drop the puck on a player to pass, tap a player to turn or rename them,
save steps with + Step and walk through them with Next, Back, Play or the
arrow keys. Pen, Arrow, Circle and X draw on the current step. "Show the right
way from step N" starts a second line of steps; Compare puts the two lines
side by side and marks every player more than 5 ft from the right spot.
The Ice setting shows half ice, our end through their blue line (85 x 135
ft, "To 2nd blue"), or the full rink. Present hides everything but the rink
and the controls. Labels only need to
be unique within a team. Boards autosave to `hst.board.v1` and save to
`hst.boards.v1` in this browser.

The Player and Build tabs are the quiz side of the app. The test bench (spec section 14) opens from the settings panel.

Build mode is a guided five step builder: players and start positions, the
moves before the freeze, the versions of what happens next, the right spot and
feedback for each version, then name and try. Timing comes from distance at
12 ft/s, and the read cue, answer zones, review replay and contrast are filled
in automatically (`src/core/play.ts`). "Fine-tune in advanced editor" opens the
result in the full editor (spec section 04): timed positions, routes, outcome
split, targets, review and contrast, check, numbered revisions, export.
Drafts and saved revisions live in this browser's local storage. Session
results stay in memory only.

## Run

    npm install
    npm run dev          # http://localhost:5173, also on your LAN for a tablet
    npm test             # core simulation and grading tests
    SINGLE=1 npx vite build   # dist/index.html, one self-contained file

## Layout

- `src/core/` simulation, grading, mirror, outcome selection, import checks.
  No React, so the editor, player and tests share one module (spec 11).
- `src/ui/` React and SVG board, player mode, test bench.
- `src/drills/corner-read.json` reference revision from the spec, unchanged.
- `src/core/play.ts` the guided builder's play model and its compiler to a drill.
- `src/core/facing.ts` where players look: set per move, otherwise they face the puck and the carrier faces where they skate.
- `src/core/edit.ts` pure editing operations used by the advanced editor.
- `tests/core.test.ts` spec T02 to T05 and T07 checks that run without a browser.
- `tests/edit.test.ts` editor operations, including the spec 15 milestone:
  rebuild Corner-Read.json from a blank board and match the reference file.

## Trial assumptions not fixed by the spec

- Corner radius 28 ft and NHL line positions (drawing and the boards test only).
- Route key on a frame is `routes`; polygon zone key is `polygon`.
- Optional extensions the loader accepts: `branch.label`, `frame.highlight`,
  `drill.iceCue`, `rink.cornerFt`. The sample file uses none of them.
- Try again returns to the frozen question rather than replaying the play.
