# Changelog

All notable changes to SwarmEye are documented here.

## 3.105.0

Current public release. See [README.md](README.md) and [docs/README.md](docs/README.md).

Since 1.0.0 the app has gained:

- **More providers** — OpenAI by API key; ChatGPT, SuperGrok / X Premium, Kiro and Cursor plans through their own CLIs; and any OpenAI-compatible server of your own.
- **OpenRouter models** — paste one openrouter.ai key and every picker grows the catalog (Kimi, Qwen, GLM, GPT, Grok, …). Those agents run through your key, as SwarmEye's own clean CLI or [opencode](https://opencode.ai) / [pi](https://pi.dev).
- **Orchestrator** — a lead agent that plans, plus a crew of cheaper workers in one pane slot.
- **Git worktrees** — optionally, every agent works on its own branch, merged back when you close it. Work that cannot be merged is kept.
- **All agents** — every workspace's panes in one grid, in their workspace's colour.
- **Files, Preview and Notifications** — columns beside the grid: a file tree with an editor, your dev server, and what your agents did.
- **Telegram bridge** — agent events on your phone; reply to answer an agent, or start a new one.
- **Scope** — an agent may edit only inside an area or folder; Claude Code deny rules hold even in auto mode.
- **Attention queue and cost panel** — plus the real Claude 5-hour / weekly limits and OpenRouter spend in the rail.
- **Free-canvas layout** when auto-organize is off; paste with Ctrl+V, right-click or Shift+Insert.
- macOS, in-app updates, voice dictation, spoken notifications, skills from GitHub, and a Native Apple style that follows System Settings.

## 1.0.0 — 2026-07-19

First release.

SwarmEye is a desktop cockpit for running many parallel Claude Code sessions, each in its own terminal pane, across selectable workspace folders. One app, two platforms: on Windows the agents run inside WSL, on macOS they run natively. See [README.md](README.md) for the full feature list and setup, and [docs/README.md](docs/README.md) for the complete documentation.

Highlights:

- **Parallel agent grid** — auto-arranging terminal panes, resizable, splittable and swappable, with per-pane search, transcript export, drag-and-drop file paths and voice dictation.
- **Live agent state from Claude Code hooks** — panes show what each agent is doing right now (working, which tool, waiting on you, done) rather than guessing from output timing.
- **Task board** — queue work ahead of time with a workspace, permission mode, model, reasoning effort, priority and category, then start it by hand, on a usage budget, or at the next session window.
- **Skills** — install Claude Code skills from GitHub, symlink them so every agent discovers them natively, and see the ones your agents wrote themselves.
- **Git-aware panes** — each pane's git chip shows branch and dirty state, and doubles as a branch switcher that can create a branch without leaving the app.
- **Sessions survive restarts** — agents live in a dedicated tmux server, so closing SwarmEye only detaches them.
- **Usage widget** — the real 5-hour and weekly limits from Claude's own OAuth usage API, read-only.

No accounts, no backend, no telemetry. SwarmEye rides on your existing Claude Code login and talks to nothing but `api.anthropic.com`.
