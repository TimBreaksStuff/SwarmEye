# `renderer/features/openrouter/`

The OpenRouter key row in ⚙ Settings → Model providers.

The key goes up once and never comes back down — `status()` reports counts. A
saved key or a refreshed catalog reaches every picker without a restart, through
`features/models/catalog.js`. The row also wires the Settings "new agent
provider" select (`features/models/provider-menu.js`).

A catalog pick is a **clean** agent (`oc:`, `agent/clean.js`) — no Claude Code
harness around it — unless the harness toggle moves it to opencode or pi. What
a value means, and the pickers themselves, are `features/models/`.

## Files

`openrouter.js` — no CSS of its own: the field, Save, status and error line are
the shared `.opt-ctl` / `.opt-btn-word` / `.stt-status` / `.opt-err` rules in
`settings.css`.

## Public interface

None; it wires itself on load and `app.js` imports it for the side effect.

## How to test

Save a key in **Settings → Model providers**. The catalog should extend every model
select, and **+ Agent → OpenRouter** should offer it. With no key, none of
those rows exist.
