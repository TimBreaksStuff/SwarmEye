# `renderer/features/explorer/`

The file explorer dock.

A tree of the selected workspace's folder and a plain-text editor for the file
picked in it, beside the grid. It can be open next to the Preview dock.

- **Look.** A header with the workspace's name, a *Filter files…* field, the
  tree, and a footer with the top level's folder and file count and the
  selected name. The top level is split into FOLDERS and FILES; each file has
  an icon tinted by type (md/ts blue, json orange, js yellow, todo violet,
  lifted on the dark themes) and a type tag. Rows are `role="treeitem"`
  buttons with `aria-expanded` / `aria-selected`.
- **Filter.** Live, by name, over what is loaded — the top level and the
  folders that are open. A folder shows when its name or something open under
  it matches; one whose own name matches shows everything open under it.
  Esc clears it.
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
icon rail button `#explorer-btn` is in `features/rail/rail.html`, styled by
the rail's rules.

## Public interface

`Explorer.init({ getWorkspaceId, getWorkspaceName })`, `.setWorkspace(id)`. An ES module.
IPC: `window.swarm.listDir`, `.readFile`, `.writeFile`, `.createEntry` →
`files:*` in `main/ipc/files.js`.

## How to test

`npm test` covers `main/files.js` (path fence, save conflict, create, ignore
filtering). Then `npm start`, the folder button: expand a folder, open a file,
edit, Cmd+S. Change the file from a terminal and save again — it must ask, not
overwrite. Open Preview at the same time — both docks share the width.
