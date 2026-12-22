# `renderer/features/health/`

The banner that says the agent shell (WSL) cannot be reached, and the button
that reconnects every detached agent at once.

## Files

`health.js` — markup is in `index.html` (`#health-banner`, `#reattach-all`).

## Public interface

`init({ state, syncChrome })` from `app.js`; `syncReattachButton()`, which
`syncChrome` calls so the button shows only while some pane has lost its
attach client.

## How to test

Kill a pane's tmux client from outside (`tmux -L swarmeye detach-client -a`):
the pane reads detached and the button appears; clicking it reconnects.
