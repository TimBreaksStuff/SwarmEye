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
| `ptystream.js` | pty output on its way to the renderer — coalesced per session, two beats |
| `ipc/` | every `ipcMain` channel, one file per domain |
| `config.js` | `config.json` and the blobs split out of it — atomic writes, `DEFAULTS` backfill, credentials encrypted with `safeStorage` |
| `log.js` | `appendLog` — the one writer of `swarmeye.log` |
| `tasklogs.js` | one file per completed task's transcript, read on demand |
| `sessions.js` | the tmux/PTY manager and every launch command |
| `hooks.js` | agent state, tokens, cost, summaries — source of truth |
| `providers.js` | OpenRouter key, catalog and slug decoding |
| `local.js` | the user's own OpenAI-compatible endpoint — URL, catalog, `lm:` decoding |
| `lanproxy.js` | the loopback relay a LAN endpoint goes through — spawns, keeps or replaces `scripts/lanproxy-worker.py` |
| `openai.js` | OpenAI's own API — key, curated model/price table, `oai:` decoding |
| `codex.js` | the Codex CLI on a ChatGPT subscription — login check, catalog, `codex:` decoding, and the `codex-opencode:` / `codex-pi:` spellings that run the same subscription in those CLIs |
| `grok.js` | the xAI Grok CLI on an X subscription — login check, catalog and usage over its ACP mode, `grok:` decoding, plus `grok-opencode:` / `grok-pi:` |
| `kiro.js` | AWS's Kiro CLI on a Kiro plan — login check (`kiro-cli whoami`), catalog (`--list-models`), `kiro:` decoding. No opencode/pi twins |
| `cursor.js` | the Cursor CLI on a Cursor plan — login check (`cursor-agent status`), catalog (`cursor-agent models`), `cursor:` decoding. No opencode/pi twins |
| `telegram/` | the Telegram bridge — agent events out to one chat, replies back into the agent, and `/ws` `/new` `/agents` to start and list agents from the phone |
| `roles.js` | the four role presets (prompt + model tier) |
| `models.js` | the one model and effort table — values, labels, and which are launch flags |
| `scope.js` | a workspace's areas and the deny rules a scope becomes |
| `git.js` | branch/dirty per workspace and per agent worktree, branch list and checkout |
| `worktree.js` | one git worktree per agent, and landing its branch when the pane closes |
| `usage.js` | the Claude OAuth usage poll |
| `skills.js` | clone/symlink/update GitHub skills, discover local ones |
| `speech.js` | both voice directions — Whisper in, Piper out |
| `attach.js` | the `@` picker's file list, and a clipboard image written for the agent to open |
| `preview.js` | find or start a dev server for the preview dock |
| `template.js` | the standard `CLAUDE.md` copied into new workspaces |
| `coordinator.js` | one headless `claude -p` call that splits a request |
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
  `main.js`): 16ms for a session whose pane is on screen, 250ms for one behind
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

Rationale per module: [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md).
