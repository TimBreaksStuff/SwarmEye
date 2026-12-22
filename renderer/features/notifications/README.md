# `renderer/features/notifications/`

The bell: what your agents did.

Every finished turn, permission prompt and failure, as cards in a column
docked beside the grid. The bell in the icon rail opens and closes it, like
Files and Preview, and all three can be open side by side; its header, widths
and dividers match the Files dock. Opening it is looking: the bell's unread
count moves to the panel header's badge and the bell goes grey, and nothing
that arrives while it is open counts as unread.

A card: a status tile for the kind (finished = ok check, needs input = amber
alert, exited / detached = neutral), the agent and what it did with its ×N and
time, the workspace under its sidebar colour, model · mode · runtime ·
timestamp, the prompt (three lines, the rest in the tooltip), then Open agent
and Dismiss — and ✓ / ✕ while a permission prompt is still answerable. Day
headings group the cards; chips filter by kind. Also owns the OS notification
and the spoken "done" when those options are on.

## Files

`notifications.js` (the list, the handlers, opening the panel, the OS toast and voice), `notif-view.js` (drawing the bell's badge and the docked panel: `renderNotifBell`, `renderNotifPanel`), `notifications.css` · `notifications.html`

The markup was in `renderer/index.html`. It is here now, as
`<template data-mount="…">` sections that `lib/fragments.js` puts into the
shell before any module runs.

## Public interface

`init(ctx)`, `pushNotif`, `renderNotifs`, `toggleNotifPanel`, `notifyOS`,
`speakDone`, `notifPanelEl`, `notifHandlers`, `notifMuted`. An ES
module imported by `app.js`.

## How to test

Start an agent and let a turn finish. The bell count should rise; clicking
the bell opens the column with that count in its header, a card should jump
to that pane, and double-clicking the bell should mute it.
