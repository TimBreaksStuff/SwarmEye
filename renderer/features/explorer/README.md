# `renderer/features/explorer/`

The file explorer dock.

A tree of the selected workspace's folder and a plain-text editor for the file
picked in it, beside the grid. It can be open next to the Preview dock.

- **Tree.** Folders load as they are expanded. `.git` and whatever the repo's
  `.gitignore` ignores are hidden (`git check-ignore` in `main/files.js`); a
  folder that is not a repo hides only `.git`. It refreshes on open and on ⟳ —
  not live, so files an agent adds while it is open need ⟳.
- **Editor.** A `<textarea>`: no highlighting, no dependency. Cmd/Ctrl+S
  saves, Tab inserts the file's own indent (a tab if any line starts with one,
  else two spaces), CRLF files keep CRLF. Binary files and files over 1 MB are
  not opened.
- **Agents edit the same files.** A save carries the mtime the file had when
  opened; if it changed on disk since (or was deleted), main refuses and the
  editor asks: *Overwrite* or *Reload theirs*. Replacing a file with unsaved
  changes asks *Save / Discard* first.
- **New file / folder** goes into the selected folder (or the selected file's
  folder, or the root). One plain name — no `/`.
- **Switching workspace** swaps the tree. A clean open file closes; one with
  unsaved changes stays open, labelled *(other workspace)*, and still saves to
  its own workspace.

Every path crosses IPC workspace-relative; `main/files.js` resolves it and
refuses anything outside the workspace folder, symlinks included.

## Files

`explorer.js`, `explorer.css` · `explorer.html` (template `explorer`). The
topbar button `#explorer-btn` is in `index.html`'s `#topbar-actions` cluster,
styled by that cluster's rules.

## Public interface

`Explorer.init({ getWorkspaceId })`, `.setWorkspace(id)`. An ES module.
IPC: `window.swarm.listDir`, `.readFile`, `.writeFile`, `.createEntry` →
`files:*` in `main/ipc/files.js`.

## How to test

`npm test` covers `main/files.js` (path fence, save conflict, create, ignore
filtering). Then `npm start`, the folder button: expand a folder, open a file,
edit, Cmd+S. Change the file from a terminal and save again — it must ask, not
overwrite. Open Preview at the same time — both docks share the width.
