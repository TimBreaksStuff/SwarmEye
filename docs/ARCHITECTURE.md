# ARCHITECTURE.md

Module-by-module rationale, moved out of `CLAUDE.md` to keep per-turn agent context small. Rationale now live in `docs/architecture/<section>.md`, one file per section — read only the one you touching. Quick-lookup tables (`Where to look`, `Inside features/pane/`, `Files to leave alone`) below — start there when you not know which file own a change.

Every module folder also carry own `README.md` — purpose, public interface, how to test. That the file to read when you working *inside* one folder; this one for how folders relate.

- [Main process (`main/`)](architecture/main.md)
- [Foreign harnesses (`agent/`)](architecture/agent.md)
- [Renderer (`renderer/`)](architecture/renderer.md)
- [Styling](architecture/styling.md)
- [Verifying a change unattended](architecture/verifying.md)

## Where to look

Renderer split by area so a change costs one or two files. **Find your row, open those, stop.** Don't read neighbour areas or `renderer/styles/`.

Almost every row is now one folder — open it and read its `README.md` first.

| Change… | Open |
|---|---|
| ⚙ Settings | `features/settings/` |
| notifications (list: `notifications.js`, drawing: `notif-view.js`) | `features/notifications/` |
| what a new agent is typed before it works (skills, mode, prompt) | `features/addagent/inject.js` |
| icon rail / left menu / breadcrumb | `features/rail/` |
| the left menu's search field (MOD+K) | `features/search/` |
| "All agents" overview, workspace colours on panes | `features/overview/` (palette `main/wscolors.js`) |
| Skills | `features/skills/` |
| preview dock | `features/preview/` |
| file explorer dock | `features/explorer/` (disk side `main/files.js`) |
| the + Agent menu | `features/addagent/` |
| orchestrator | `features/orchestrator/` (launch card: `card.js`) |
| what a model value means (prefix → upstream × harness) | `features/models/grammar.js`, filled from `main/upstreams/harnesses.js` |
| model pickers, catalogs, harness toggle | `features/models/` |
| the OpenRouter key row | `features/openrouter/` |
| the local endpoint row | `features/local/` (its models ride `features/models/catalog.js`) |
| the OpenAI key row | `features/openai/` (same — one model table, four upstreams) |
| the Codex / Grok / Kiro / Cursor CLI rows (nothing to type) | `features/harness/` — one row template, one `ROWS` entry per CLI |
| the Telegram bridge row | `features/telegram/` (the bridge itself is `main/telegram/`) |
| the launch card | `features/launcher/` |
| agent scoping | `features/scope/` |
| grid layout, splits, maximise | `features/grid/` (the arithmetic: `layout.js`) |
| a pane's mount, close, restart, session events | `features/pane/lifecycle.js` |
| starting agents: + Agent, Ctrl+N, Ctrl+M, launch card, a prompted agent (`startPrompted`) | `features/addagent/launch.js` |
| grid ⇄ Skills ⇄ Settings | `features/views/` |
| WSL banner, reconnect-all | `features/health/` |
| the updater | `features/update/` |
| agent worktrees | `main/worktree.js` (renderer half is one Settings checkbox) |
| usage gauges, OpenRouter/Grok spend, quota warnings | `features/usage/` |
| voice / sounds | `features/speech/`, `features/sounds/` |
| an agent pane | `features/pane/*` below |
| a shared helper (`elt`, `placePop`, icons, confirm) | `renderer/lib/` |
| one IPC domain | `main/ipc/<domain>.js` |



**`features/pane/`** — pick the concern:

| Concern | File |
|---|---|
| status, attention, prompts, subagents, hooks | `pane-status.js` |
| cost & context, generation speed, model/effort chips | `pane-usage.js` |
| git chip, branch menu, model picker | `pane-git.js` |
| palettes, light-theme contrast, font | `pane-theme.js` |
| Settings mirrors, mode/model/effort tables | `pane-const.js` |
| reading the screen: mode footer, model/effort confirmation, dialogs | `pane-scan.js` |
| header row DOM, last-command row, rename | `pane-header.js` |
| xterm, its listeners, WebGL/glyph atlas, search, font, refit | `pane-term.js` |
| class: constructor steps, mode steering, close, statics | `pane.js` |

`pane-header` / `term` / `status` / `usage` / `git` / `scan` re-attach with `Object.assign(Pane.prototype, {…})` — move a method as cut-and-paste (watch object-literal commas).

**Leave alone** unless the table sent you there:

- `renderer/app.js` — orchestrator. Touch only for cross-cutting wiring.
- `renderer/index.html` — the shell only. An area's markup is in `features/<area>/<area>.html`.
- `renderer/styles/chrome-clean.css` — shared design language only (`.pill`, chips, icon sizing, focus rings). Per-area styling does not go here.
- `renderer/lib/dom.js` — `elt(tag, class, text)`, `placePop`/`dismissPop` (anchor a box under a button, close it on the press outside), `dragWidth` (drag one edge, remember the width). Globals. Never name a local `elt`.
- `renderer/styles/app.css` — chassis. `tokens.css` for colours.
- `main/main.js` — window lifecycle and the monitors, not handlers.
- `preload.js` — only for new IPC.

"Read the whole target file first" applies to the file you **edit**, not its neighbours.

## Saving tokens

Biggest lever first:

1. **Match model to job.** Haiku for mechanical / short-lived; Opus for hard. `syncRightsize` offers `→ Haiku` on a long read-only Opus streak.
2. **Targeted reads.** Slice + `grep`. Pipe noisy commands through `head`/`tail`.
3. **Skills sparingly.** *Active* skills inject into every new agent, every turn. Enabled ≠ active (`main/skills.js`).
4. **`caveman`** cuts assistant output ~65%.
5. **Close idle agents.** Context lives for the session.

This applies to the app too. Anything injected into an agent is paid every turn of every agent — inject a *pointer*, not a payload. Price launch-prompt additions at "every agent, every turn".
