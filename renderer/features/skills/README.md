# `renderer/features/skills/`

The Skills screen.

Install a skill from a GitHub repo, enable it, mark it active, update it
(one row, or **Update all** for every flagged repo), remove it. A repo whose
URL broke is relinked by `main/skills.js` when GitHub knows its new address;
one that answers 404 shows a *source gone* chip. A full view swapped in for the grid (`features/views/`): a page in the main
area (header, counts + filter, one card per repo), styled entirely in
`skills.css`. `styles/chrome-clean.css` no longer carries Skills rules. The
repo rows are a CSS subgrid, so every row's columns line up; the narrow stack
is a container query on `#skills-main`.

**Enabled is not active.** Enabled symlinks the skill into `~/.claude/skills/`
(Claude Code and opencode discover it there; a pi launch is handed the same
folder as `--skill`) so the model loads it only when the task matches. An
*active* skill is injected into every new Claude agent on every turn, which is
paid every turn — see `main/skills.js`. *In OpenRouter agents* is that same
full-text injection for clean, opencode and pi.

## Files

`skills.js`, `skills.css` · `skills.html`

The markup was in `renderer/index.html`. It is here now, as
`<template data-mount="…">` sections that `lib/fragments.js` puts into the
shell before any module runs.

## Public interface

`Skills.refresh()`, `.getActiveSkills()` — an exported const the launch
sequence (`features/addagent/inject.js`) and `features/views/` read. An ES
module.

## How to test

The block icon in the icon rail, under Files. Install a repo, toggle enabled and active, press
update, and Update all while the Updates count is non-zero. Then start an agent and confirm an active skill reached its prompt (and
an enabled-but-inactive one did not).
