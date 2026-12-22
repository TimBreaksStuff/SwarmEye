# `renderer/features/settings/`

The Settings view (it was called Options) — a full view in the grid's slot,
like Skills. Opening and closing it (gear, Close, Escape) is `features/views/`;
this folder is its content.

Every app-wide option, the theme picker and the shortcut sheet. Options main
owns are mirrored into the renderer modules that need them
(`Pane.setSkipPermissions`, …) rather than read back over IPC — a per-keystroke
`getConfig()` is never the answer.

Layout (design A, "Sectioned settings"): a header with **Find a setting**,
Reset and Close; a section nav on the left with the version card under it
(`update.js` fills it); one section of cards on the right. The nav remembers
the last section in `localStorage['swarmeye.settingsSection']`. Typing in the
find box searches every section — rows whose label or tooltip miss hide, then
empty cards and sections; Esc clears it, then closes the view.

Sections, in order: Appearance, Agents & panes, New agent defaults,
Notifications | Setup & integrations, **Model providers**, **Keyboard
shortcuts**. Model providers holds every row that gives agents a model to run
on (OpenRouter key, OpenAI key, local endpoint, Codex/Grok/Kiro/Cursor CLIs).

Markup vocabulary: `.set-card` (optional `.set-ch` header) holds
`.set-row`s; a row is a `.set-lbl` — the label plus any sub-line
(`.opt-err`, an install log) — and an `.opt-ctl` with its controls. Switches
are `<input type="checkbox" role="switch">`, steppers `.opt-ctl.set-step`,
buttons `.set-btn` (`.primary`) and `.set-icon` (icon-only, with
`aria-label`), status readouts `.stt-status` pills (`.ok` green). Every size
reads in %: agent pane text is 100% = 13px, 70–160% in 10% steps, stored in
px because Ctrl+/- writes the same store.

`settings.css` is linked after `chrome-clean.css`; colours are the theme
tokens, so every theme keeps its own surfaces and accent. The Native Apple
style overrides for this view live in `styles/native-mac.css`.

## Files

`settings.js` (every option's wiring, Reset), `settings-nav.js` (section nav and find box), `settings.css` · `settings.html`

The markup was in `renderer/index.html`. It is here now, as
`<template data-mount="…">` sections that `lib/fragments.js` puts into the
shell before any module runs.

## Public interface

`init(ctx)`, `applyConfig(cfg)`, `applyTheme(name, persist)`, `kbdHelpBtn`, `themeDots`, and the live-binding values
`maxAgents`, `autoUsageLimit`, `desktopNotifs`, `notifSpeech`,
`notifSound`. An ES module imported by `app.js`.

## How to test

The gear: Settings fills the grid's slot, and Esc or Close brings the grid
back. Pick a section, close, reopen: the same section shows. Type in Find a
setting: matches from every section show; Esc clears, Esc again closes.
Narrow the window: the nav stacks above the content. Flip an option, restart the app, and check
it stuck. Every theme must clear WCAG AA on text against `--bg`.
