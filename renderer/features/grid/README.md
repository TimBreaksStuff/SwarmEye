# `renderer/features/grid/`

The agent grid.

The layout engine behind the panes: rows and columns when auto-organize is
on, a free canvas of remembered rectangles when it is off. Splitting a pane
places the new one beside its parent; maximising one hides the rest.

## Files

`grid.js` · `layout.js` · `reclaim.js`

`layout.js` — the arithmetic with no DOM: row shapes, packing, clamping,
placing a pane beside another, fitting tracks, the drop zone under the
pointer. Every rectangle is fractions of the grid. Pinned by
`test/grid-layout.test.js`.

`reclaim.js` — `syncRendererReclaim()`, run on every grid change: a pane off
screen for a minute gives its WebGL context back, a pane shown takes it again,
and main is told which sessions are visible (their output batches slower).
`init({ state, grid })` from `app.js`.

## Public interface

`new GridController(container)` — `add`, `remove`, `replace`, `setPanes`,
`insertSplit`, `movePane`, `toggleMax`, `setMaximized`, `relayout`,
`setGutter`, `setAutoOrganize`, `saveLayout`. An ES module.

## How to test

`npm start` with two or more agents. Split with `→`/`↓`, drag a pane onto
another, maximise with `Ctrl+Shift+M`, and turn auto-organize off in Settings — the
layout should survive a resize and a restart.
