# Hockey Scenario Trainer: trial simulator

First engineering milestone from the spec (section 15): load the sample drill,
force either outcome, pause at 2.4 s and score the reference taps. Player mode
runs the P1 to P5 flow on the corner drill. The test bench forces outcomes,
scrubs the timeline, probes taps under every outcome and runs the page 8
reference cases in both orientations.

Build mode is the coach editor (spec section 04): place players, set timed
positions, draw routes, set the puck, split into outcomes, draw answer targets,
make the review replay and contrast, check, save a numbered revision, export.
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
- `src/core/edit.ts` pure editing operations used by Build mode.
- `tests/core.test.ts` spec T02 to T05 and T07 checks that run without a browser.
- `tests/edit.test.ts` editor operations, including the spec 15 milestone:
  rebuild Corner-Read.json from a blank board and match the reference file.

## Trial assumptions not fixed by the spec

- Corner radius 28 ft and NHL line positions (drawing and the boards test only).
- Route key on a frame is `routes`; polygon zone key is `polygon`.
- Optional extensions the loader accepts: `branch.label`, `frame.highlight`,
  `drill.iceCue`, `rink.cornerFt`. The sample file uses none of them.
- Try again returns to the frozen question rather than replaying the play.
