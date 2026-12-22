# `renderer/features/preview/`

The preview dock.

A `<webview>` beside the grid showing the workspace's dev server. Restricted
to localhost in the renderer *and* re-enforced in `main.js` at attach and at
navigate — two checks, on purpose.

`onAgentDone` is called from `app.js`'s `done` branch: a debounced self-reload,
so an agent's work shows without hand-hitting reload.

The header is the Files and Notifications docks' shape — an `h2` over a
sub-line, then 36px icon buttons (`lib/icons.js`, set in `init`) — with the
address field and the **Auto** toggle on a row beneath it, where Files has its
filter. The three docks' headings and dividers line up side by side.

## Files

`preview.js`, `preview.css` · `preview.html`

The markup was in `renderer/index.html`. It is here now, as
`<template data-mount="…">` sections that `lib/fragments.js` puts into the
shell before any module runs.

## Public interface

`Preview.init({ getWorkspaceId })`, `.setWorkspace(id)`, `.open()`,
`.onAgentDone(workspaceId)`. An ES module. `open()` is the rail menu's
**Start dev server** — it opens the dock and leaves an open one alone.

## How to test

`npm start` in a workspace with a dev server, then the screen button — or
**Start dev server** in another workspace's right-click menu, which must switch
to it first.
`preview:resolve` probes the address this workspace last had, no other port, and
starts a server in its own tmux session if that does not answer. A non-localhost URL must not load.
