# `renderer/features/settings/`

The ⌨ Options popover.

Every app-wide option, the theme picker and the shortcut sheet. Options main
owns are mirrored into the renderer modules that need them
(`Pane.setSkipPermissions`, …) rather than read back over IPC — a per-keystroke
`getConfig()` is never the answer.

Its sections, in order: Appearance, Agents & panes, Defaults for new tasks,
Notifications, Setup, **Model providers** — the last one holding every row that
gives agents a model to run on (OpenRouter key, local endpoint, OpenAI key,
Codex CLI, Grok CLI, Kiro CLI, Cursor CLI), each with a `.opt-err` line under it for its failure or
its sign-in instruction.

`settings.css` carries **both** halves — `app.css`'s and `chrome-clean.css`'s —
which is why it is linked *after* `chrome-clean.css` rather than before.

## Files

`settings.js`, `settings.css` · `settings.html`

The markup was in `renderer/index.html`. It is here now, as
`<template data-mount="…">` sections that `lib/fragments.js` puts into the
shell before any module runs.

## Public interface

`init(ctx)`, `applyConfig(cfg)`, `applyTheme(name, persist)`, `kbdPop`,
`kbdShortcutsPop`, `kbdHelpBtn`, `themeDots`, and the live-binding values
`maxAgents`, `autoUsageLimit`, `taskSummaries`, `desktopNotifs`, `notifSpeech`,
`notifSound`. An ES module imported by `app.js`.

## How to test

The gear. Flip an option, restart the app, and check
it stuck. Every theme must clear WCAG AA on text against `--bg`.
