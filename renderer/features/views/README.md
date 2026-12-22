# `renderer/features/views/`

Which full view fills the main slot: the agent grid, the Skills screen or the
Settings view (`features/settings/`). One at a time. Every "back to the grid"
call site (a workspace pill, a notification, Escape, the overview) goes
through `showGrid()`, so none of them can leave a view covering the grid.

## Files

`views.js`

## Public interface

`toggleSkills(show)`, `toggleSettings(show)`, `showGrid()`, `skillsEl`, and
`init({ grid, gridWrapEl })` from `app.js`, which also wires the Skills
button, the gear and their Close buttons. Back to the grid refits the
terminals that sat hidden behind the view.

## How to test

Open Skills, then press Escape: the grid comes back with its terminals sized
to the window. Open Skills again and click a workspace pill: same result.
Same for Settings (the gear). With Settings open, the Skills icon swaps straight
to Skills.
