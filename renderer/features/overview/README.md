# `renderer/features/overview/`

"All agents" — every workspace's panes in one grid.

A mode of the grid, not a view of its own: the same live panes, laid out
under their own layout key (`LAYOUT_KEY`), so each workspace keeps its own
arrangement for when it is selected again. Each pane wears a tag in its
workspace's colour (`Pane.setWorkspaceTag`) and a border tinted with it. The
colours are main's (`main/wscolors.js`); the rail draws the same colour as a
dot on each workspace tile, and its right-click menu changes it.

Selecting a workspace is the way out — `features/workspaces/` calls `leave()`
before its own repaint. The rail row and `Ctrl+Shift+A` toggle it.

`state.selectedWorkspaceId` is left alone while it is on (Ctrl+Tab and the
scope pickers read it). What normally follows the selection follows
something else here:

- **the preview and explorer docks** follow the focused pane's workspace
  (`onFocus`, from `app.js`'s pane handler);
- **a launch** asks which workspace (`pickWorkspace`, a menu under + Agent),
  unless the caller already knows — a split, a copy of an agent (`Ctrl+M`), a
  rail menu chip, or the launch card's Workspace field (`launchTarget`);
- **the rail** highlights this row instead of a workspace.

## Files

`overview.js`, `overview.css`, `overview.html` (the rail row, mounted into
`index.html`'s `overview-tile` placeholder above `#workspaces`).

`overview.css` loads after `chrome-clean.css` and the orchestrator sheet: it
adds to the flat rail tile and pane those sheets finish.

## Public interface

`init({ state, syncGrid, syncChrome, showGrid })`, then `isOn()`,
`toggle(show?)`, `leave()`, `panesInOrder()`, `paint()`, `onFocus(pane)`,
`launchTarget()`, `pickWorkspace()` and `LAYOUT_KEY`. An ES module.

`paint()` runs on every chrome beat (`syncChromeNow`), so it and
`Pane.setWorkspaceTag` only touch the DOM when something changed.

## How to test

`npm start` with agents in two or more workspaces. Click **All agents** (or
`Ctrl+Shift+A`): every pane shows, grouped by workspace, each tagged in its
colour. Focus panes of different workspaces with the explorer dock open — the
tree follows. Press **+ Agent** → a provider: a "Start in which workspace?"
menu opens on the focused pane's workspace. Right-click a workspace tile →
Colour: the tile and its panes repaint. Click a workspace tile: back to that
workspace alone, its own layout intact.
