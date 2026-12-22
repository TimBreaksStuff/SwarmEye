# `main/`

The main process. One module per concern, wired together in `main.js`, which
owns the window, the monitors and nothing else — the `ipcMain` surface lives in
[`ipc/`](ipc/README.md).

`main/platform.js` is the **only** OS-aware module: every `exec`, every spawned
shell and every path translation goes through it. Nothing else may branch on
the platform.

## The modules

| File | Owns |
|---|---|
| `main.js` | window lifecycle, the monitors, crash/runstate handlers |
| `winbounds.js` | the saved window rectangle checked against today's displays — pure, tested |
| `ptystream.js` | pty output on its way to the renderer — coalesced per session, two beats |
| `ipc/` | every `ipcMain` channel, one file per domain |
| `config.js` | `config.json` and the blobs split out of it — atomic writes, `DEFAULTS` backfill, credentials encrypted with `safeStorage` |
| `log.js` | `appendLog` — the one writer of `swarmeye.log` |
| `jsonstate.js` | `readJsonState(file, fallback)` — every own JSON state file: missing is a first run, corrupt is kept as `.corrupt` and logged |
| `sessions.js` | the tmux/PTY manager |
| `tmux.js` | the tmux server agents run in: socket per user-data-dir, `TMUX`, the config lines, `startServer`, the Windows keeper command |
| `upstreams/` | who serves a model and how its launch command is built — the model-value grammar, OpenRouter, the local endpoint and its LAN relay, OpenAI, the Codex/Grok/Kiro/Cursor CLIs, opencode/pi builders ([README](upstreams/README.md)) |
| `hooks/` | agent state, tokens, cost, summaries — source of truth |
| `telegram/` | the Telegram bridge — agent events out to one chat, replies back into the agent, and `/ws` `/new` `/agents` to start and list agents from the phone |
| `roles.js` | the four role presets (prompt + model tier) |
| `models.js` | the one model and effort table — values, labels, and which are launch flags |
| `scope.js` | a workspace's areas and the deny rules a scope becomes |
| `git.js` | branch/dirty per workspace and per agent worktree, branch list and checkout |
| `worktree.js` | one git worktree per agent, and landing its branch when the pane closes |
| `usage.js` | the Claude OAuth usage poll |
| `skills.js` | clone/symlink/update GitHub skills, discover local ones |
| `skillmeta.js` | what a skill folder says about itself: SKILL.md frontmatter, local discovery, repo URL parsing — pure, tested |
| `repo-moved.js` | where a skill's GitHub repo lives now, asked of the API after a fetch fails — pure, tested |
| `speech.js` | both voice directions — Whisper in, Piper out |
| `attach.js` | the `@` picker's file list, and a clipboard image written for the agent to open (pastes older than 30 days are cleared on the next one) |
| `wscolors.js` | the workspace identity palette: each new workspace's default, the backfill for configs without one, the list `workspace:set-color` validates against |
| `preview.js` | find or start a dev server for the preview dock |
| `template.js` | the standard `CLAUDE.md` copied into new workspaces |
| `orchestrator.js` | the lead agent's plan file, watched and consumed |
| `health.js` | WSL reachability (Windows only) |
| `update.js` | GitHub release check |
| `names.js` | the agent name pool |
| `platform.js` | the OS shim — `exec`, `spawnShell`, `toShellPath`, `IS_WIN` |

## Rules that bite

- **Everything reaching a shell command line is re-validated here**, even when
  the renderer already checked it. Model names, slugs, dimensions, branch
  names, session ids all land in a single-quoted tmux command — `shQuote` puts
  those quotes on now (`_launch`), so a path inside the command carries its own
  quoting rather than relying on the no-metacharacters rule the rest obeys.
- **One `--append-system-prompt`.** `claude` keeps only the last such flag, so
  everything appended to the system prompt shares one — see `sessions.js`.
- **Every `exec` is a `wsl.exe` spawn on Windows.** Batch related commands.
- **pty output is batched before it crosses IPC** (`queuePtyData` in
  `ptystream.js`): 16ms for a session whose pane is on screen, 250ms for one behind
  it. The renderer says which is which over `sessions:visible` — until it has,
  every session counts as visible. Anything that drains the queue has to leave
  the slow half armed, or an agent that goes quiet while hidden strands its
  last chunk.
- **No globs in an `exec` string.** These run in the user's login shell, which
  on macOS is zsh, and zsh treats a pattern that matches nothing as a *fatal*
  error — it aborts the whole script, and the caller sees the same `null` it
  would get from an unreachable shell. Use `find` (see `worktree.js`).
- **The tmux server must never be started from an agent's folder.** It keeps
  the working directory of whichever process started it for its whole life, and
  `exit-empty off` makes that life long — so a server started implicitly by the
  first agent's `new-session` stands in that agent's folder, and once that
  folder is gone (a worktree retired, a workspace moved) every pane it opens
  afterwards is born in a deleted directory and the harness exits before
  drawing a frame. `sessions.js` exports `startServer()` for exactly this —
  **every `new-session` in this app is preceded by one**, the preview dock's
  included. Note that `-c` on `new-session` does *not* rescue a server already
  standing in a deleted directory (tested: the pane lands in `.` whatever it
  is asked for); only a fresh server, or the `cd` the pane command now starts
  with, does.
- **On Windows the tmux server only lives as long as a Windows-side WSL client
  does.** WSL powers the distro down once its last client exits — a process
  *inside* WSL, tmux included, does not hold it — so closing SwarmEye used to
  kill every agent. `sessions.js` leaves one detached keeper client behind
  (`_ensureKeeper`, via `platform.spawnDetachedShell`); it exits by itself once
  tmux has no sessions left.

## How to test

`npm test` covers the logic a boot cannot show — credentials, launch command
builders, the LAN relay ([`test/`](../test/README.md)); add a test there when you
change one of those. Everything else: `npm start` and use the app. For the launch command
that actually resulted, `ps -eo args | grep swarmeye_<session>`. For hook-driven
state without spending an agent turn, drop a payload into
`<userData>/hook-state/<sessionId>.json` and watch the pane react.

Rationale per module: [`docs/architecture/main.md`](../docs/architecture/main.md).
