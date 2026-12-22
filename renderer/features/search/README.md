# `renderer/features/search/`

The left menu's search field: type to filter the workspace rows and their
agent rows in place. `Ctrl+K` (`⌘K` on macOS) focuses it from anywhere,
terminals included.

A workspace row stays when its name matches or one of its agents does; an agent
row stays when its summary or its agent name matches, or its workspace's name
does. A miss is the `data-search-miss` attribute, which `search.css` hides —
nothing is re-rendered and nothing is asked of main. `Enter` opens the first
agent still showing (else selects the first workspace), `Escape` clears.

## Files

`search.html` (template `search`, mounted inside the rail's `leftbar-head`
row), `search.js`, `search.css` (slot 5, `renderer/styles/README.md`).

## Public interface

`focusSearch()` — what `features/shortcuts/` calls on MOD+K. Importing the
module is what wires the field; `shortcuts.js` is that import.

An attribute, not a class, because the rail rebuilds its tiles and
`wsagents.js` rewrites an agent row's `className` on every status flip. A
`MutationObserver` on `#workspaces` re-runs the filter after the rail changes.
With the left menu collapsed, MOD+K opens it the way a hover does
(`hover-expanded`, owned by `features/settings/`), and a blur with the pointer
elsewhere folds it back.

## How to test

`npm start` with several workspaces and agents. Type part of a workspace name,
then part of an agent's task; clear with `Escape`. Collapse the left menu and
press `Ctrl+K`.
