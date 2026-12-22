# SwarmEye

A desktop cockpit for many parallel [Claude Code](https://claude.com/claude-code) and [OpenRouter](https://openrouter.ai) sessions, each in its own terminal pane, across workspace folders. One app, two platforms: on **Windows** agents run inside WSL, on **macOS** they run natively.

No accounts, no backend, no telemetry. SwarmEye rides your existing Claude Code login; the usage widget reads that OAuth token read-only and talks only to `api.anthropic.com`.

📖 **[Full documentation](docs/README.md)** — features, orchestrator, skills, every option, shortcuts, troubleshooting.

![SwarmEye with four Claude Code agents in a 2x2 grid; one glows amber because it is waiting for a permission prompt, and the left menu lists the agents under each workspace](docs/images/swarmeye.png)

---

## Status

**3.105.0.** Windows (WSL) and macOS. Agents run on Claude Code, on OpenRouter or OpenAI with your own key, on your ChatGPT, SuperGrok / X Premium, Kiro or Cursor plan through that vendor's CLI, or on any OpenAI-compatible server of your own.

Recently added:

- **Closing an agent never loses work.** With git worktrees on, changes that can't be merged stay on their branch and the message says why.
- **One layout for the whole app.** A dark icon rail, a left menu with search (`Ctrl+K`), and matching headers in Settings, Skills, Files, Preview and Notifications.
- **Settings is a full view**, one section at a time, with a **Find a setting** box that searches all of them.
- **Notifications, Files and Preview are columns** beside the grid. All three can be open at once.
- **All agents** (`Ctrl+Shift+A`) shows every workspace's panes in one grid, each in its workspace's colour.
- **Skills update together**, and a skill repo that moved on GitHub is relinked by itself.

See also the [changelog](CHANGELOG.md).

---

## What it does

**Agents.** As many panes as you want, auto-arranged or placed by hand. Launch as Builder, Reviewer, Scout or Planner — a short prompt plus the model that job is worth. `Ctrl+M` copies the agent you're in (same model, CLI, effort, role, permissions). Live state comes from Claude Code's hooks: working (tool and file), waiting on you, or done. A blocked pane glows amber and shows how long it has waited, and `Ctrl+.` jumps to whoever has waited longest. A `▸ n` chip counts Task subagents. Pick `plan` mid-run to stop edits. An Opus pane on a long read-only streak offers `→ Haiku`.

![The launch card: pick how many agents to start and the provider, model, effort, focus, permissions and scope they start with](docs/images/launch-card.png)

**Work.** Each folder is a workspace in the left menu; the selected one is where new agents start. The orchestrator is one lead that plans and a crew of cheaper workers sharing one pane slot; workers start at once up to the agent cap, and the lead hears which rows didn't fit.

![An orchestrator's lead agent reviewing the reports of its two finished workers](docs/images/orchestrator.png)

**Models.** Every Claude tier in every picker — Sonnet, Opus, Haiku, Fable, `opusplan`, `opus[1m]` / `sonnet[1m]` — each labelled so a subscription tier isn't mistaken for OpenRouter. Paste one openrouter.ai key and every picker grows the catalog (Kimi, Qwen, GLM, GPT, Grok, …). Those agents run through your key, with catalog pricing in the cost panel and today's spend / remaining credits in the rail. Each one is a **clean agent** (SwarmEye's own CLI) unless you hand the same model to opencode or pi. The empty-workspace launch card can start a whole swarm on any of the three. Point ⚙ Settings → Model providers at an OpenAI-compatible server of your own — vLLM, Ollama, llama.cpp — and its models join the same pickers under **Local**, run in any of the same three harnesses, cost nothing and never leave your network; a frontier lead with local workers under it is what the orchestrator was built for.

**Code.** Scope an agent to an area (from `.swarmeye/areas.json`) or a folder — it can still read the repo, but Claude Code deny rules block edits outside, even in `auto`. The git chip shows the branch, and lists every branch to check out or create.

![One agent beside the Preview dock, which shows the demo shop it just changed, and the Files dock](docs/images/files-preview.png)

**Around the swarm.** The preview dock is the workspace's localhost dev server, reloading itself when an agent there finishes. The Files dock is the workspace's tree with a plain editor; if an agent changed a file since you opened it, saving asks before overwriting. Skills install from GitHub or show the ones agents wrote. Notifications (optionally spoken) fire when an agent finishes or needs you; approve/deny from the bell. Paste a Telegram bot token under ⚙ Settings → Setup & integrations and the same events reach your phone — reply to one of those messages and your answer is typed into that agent, so a swarm that stops to ask a question doesn't wait for you to be at the machine. The bot takes commands too: `/ws` picks a workspace with a tap, `/new <prompt>` starts an agent there (a reply to its `🚀 started` message is its next prompt), `/agents` lists who is running and whether they are waiting on you, `/usage` shows your Anthropic session and weekly limits plus OpenRouter and Grok spend. Replying `/exit` to an agent quits it and closes its window. The paper plane beside the bell pauses and resumes that forwarding. Agents live in a dedicated tmux server, so quitting only detaches them. Six colour themes, plus a **Native Apple style** on macOS that follows System Settings, and a **Reduce transparency** option that flattens every translucent surface — worth ticking under that style on a big swarm. The app checks GitHub Releases and updates in one click.

The dark icon rail on the window edge holds the logo, the left-menu toggle, Preview, Files, Skills, the bell and Settings; the left menu beside it starts with a search field (Ctrl/⌘+K filters workspaces and agents) and the + New agent button, and its usage card at the bottom shows the real 5-hour and weekly Claude limits, plus OpenRouter spend if you have a key and, once Grok is connected, what your grok sessions on this machine have cost inside the current usage period with the countdown to its reset — figures rather than a percentage, because x.ai reports no allowance number for a subscription. Each workspace there folds open into the agents running inside it — the same working animation the pane header shows, the amber pulse when it wants you, and a one-line summary of its task; click a row to jump to that pane. Drag the left menu's right border — or click it, or the panel button under the mark — to switch between the narrow and the wide one; Skills is the block icon in the icon rail, under Files. Settings (at the foot of the rail) opens the same way, as a full view in the grid's place: a section nav on the left — Appearance, Agents & panes, New agent defaults, Notifications, Setup & integrations, Model providers, Keyboard shortcuts — that remembers the last one you opened, one section on the right, and a **Find a setting** box that searches all of them. Over the grid, a breadcrumb names the workspace a new agent lands in. Each pane has a cost & context panel (fill, spend, cache hit rate, generation speed, tokens per turn) from the transcript — no extra API calls. The speed is the newest turn's output tokens per second: a llama.cpp server's own decode rate for a clean agent, wall-clock across the response for opencode and pi, and nothing at all on Claude Code, which reports no timing. Claude Code's own diff sidebar is closed as each agent starts — it costs a pane half its width — and ⚙ Settings → **Claude diff sidebar** leaves it open instead.

![Settings on the Appearance section: colour themes, usage meters and text sizes](docs/images/settings.png)

---

## Requirements

Both platforms need **Node.js 20+** — preferably an even-numbered LTS, since Electron's installer silently fails to unpack under the newest majors — **Claude Code** installed and logged in with `claude` on the `PATH`, and **tmux** (strongly recommended: without it, quitting kills every running agent).

| | Windows | macOS |
|---|---|---|
| Where agents run | Inside WSL2 | Natively |
| `claude` must be installed | **inside WSL** | on the Mac |
| tmux | inside WSL | `brew install tmux` |
| Node for `npm install` | **Windows** Node, not WSL's | any |
| Python (dictation only) | inside WSL | `xcode-select --install` provides it |

---

## Install

### Windows

1. **Install WSL2** and a Linux distro, if you haven't:
   ```
   wsl --install
   ```

2. **Install Claude Code inside WSL** and log in. From a WSL shell:
   ```
   claude
   ```
   `claude` must be on the PATH *inside WSL* — SwarmEye launches agents there, not on the Windows side.

3. **Install tmux inside WSL** (recommended):
   ```
   sudo apt install -y tmux
   ```

4. **Clone and install.** `npm install` must run with **Windows** Node — from PowerShell or `cmd.exe`, *not* from a WSL shell:
   ```
   git clone https://github.com/TimBreaksStuff/SwarmEye.git
   cd SwarmEye
   npm install
   ```
   From WSL, prefix it: `cmd.exe /c "npm install"`. No Visual Studio build tools are needed — `node-pty` ships prebuilt binaries.

5. **Run** — double-click `SwarmEye.bat`, or `npm start`.

### macOS

```
git clone https://github.com/TimBreaksStuff/SwarmEye.git
cd SwarmEye
bash scripts/setup-mac.sh
```

`setup-mac.sh` checks Xcode CLT, Homebrew, Node, warns if `tmux` or `claude` are missing, runs `npm install`, downloads Electron if npm deferred the postinstall (`Error: Electron failed to install correctly`), and restores the exec bit on node-pty's `spawn-helper` (without it every agent dies with `posix_spawnp failed`). Nothing is installed with `sudo` on your behalf. Safe to re-run; `npm run setup:mac` is the same once dependencies exist.

Then **run** — or double-click `SwarmEye.command`, which repairs a half-finished install before launching:
```
npm start
```

macOS asks for microphone permission the first time you use dictation. The app is unsigned — if Gatekeeper blocks a built `.app`, right-click it and choose **Open** once.

### First run

Click the `+` beside **Workspaces** in the left menu. An empty workspace shows a **launch card**: pick a swarm size (1–12), check **Provider · Model · Effort · Focus · Permissions** (pre-filled from ⚙ Settings — Provider swaps Claude's tiers, the OpenRouter catalog, OpenAI's own models, your ChatGPT subscription through the Codex CLI, your X subscription through the Grok CLI, your Kiro plan through AWS's Kiro CLI (sign in with `kiro-cli login`, then **Connect** in ⚙ Settings → Model providers), your Cursor plan through the Cursor CLI (`cursor-agent login`, then **Connect**), and your own local endpoint, and **Harness** launches the whole swarm on clean, opencode or pi — on OpenRouter and your own endpoint; on either subscription it offers that subscription's own CLI, opencode or pi instead, with opencode and pi using their own login for it (`opencode auth login`, or `/login` inside pi), and **Scope** limits edits to one area or folder), then `Launch N agents`. The `+` beside the search field still adds them one at a time, with the role picker.

Name one markdown file under ⚙ Settings → **Standard CLAUDE.md** and every folder you add from then on gets a copy of it as its `CLAUDE.md` — a folder that already has one keeps it. Claude Code reads that file by itself; OpenRouter agents are handed it in their system prompt.

---

## Voice dictation (optional)

Not part of `npm install` — a Python virtualenv plus a ~465 MB [faster-whisper](https://github.com/SYSTRAN/faster-whisper) model. Everything runs locally; **audio never leaves your machine**.

- **In-app:** ⚙ Settings → **Dictation engine** → **Install**. The mic works afterwards without restarting.
- **Terminal:** `npm run setup:stt` (macOS) or `npm run setup:stt:win` (runs the same script inside WSL). On a slow CPU, `npm run setup:stt -- base` fetches a smaller model.

Both routes install into `~/.local/share/swarmeye/stt` (~680 MB — delete that folder to undo). Missing prerequisites are reported with the exact command to fix them. [How to use it →](docs/README.md#voice-dictation)

---

## Working on SwarmEye

The source is arranged so one change usually means one folder.

```
main/                 the Electron main process, one module per concern
main/ipc/             every ipcMain channel, one file per domain
main/platform.js      the only OS-aware module
renderer/boot.js      the renderer's entry: markup and tables in, then app.js
renderer/features/    one folder per UI area — its JS, its CSS, its markup, its README
renderer/lib/         the shared helpers no single area owns
renderer/styles/      tokens, the chassis, the shared design language
agent/                the foreign harnesses (clean, opencode, pi)
scripts/              setup, publish, and the dev tools below
```

**Every folder in there carries a `README.md`**: what it is for, its public interface, and how to check it by hand. Read that first. [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) explains how the folders relate, has a "where to look" table, and collects the rules that bite — strings that reach a shell command line, stylesheet load order, and `.swarmeye/areas.json` being live data rather than a doc.

`index.html` is the shell and nothing else: an area's markup lives beside its code as `features/<area>/<area>.html`, and `renderer/lib/fragments.js` mounts it before any module runs.

There is no linter. `npm test` runs the unit tests for the main process, the agent CLIs and the pure renderer modules (they live in the source repository's `test/`). For the interface, verifying means running the app and looking; three scripts do the part of looking that a script can:

```
node scripts/check-imports.js                   # every name a renderer module uses resolves
node scripts/boot-check.js                      # exit 1 on any uncaught error
node scripts/style-snapshot.js --cascade a.json # prove a CSS move changed nothing
```

`boot-check` boots the app on a throwaway profile and fails on an uncaught exception, a `console.error`, a resource that would not load, or a renderer that painted but never finished booting — run it after anything structural. `style-snapshot --cascade` dumps, per CSS property, the ordered list of every declaration touching it, so an unchanged sequence proves an unchanged winner for every element, including the ones built at runtime. All three are documented in [`scripts/README.md`](scripts/README.md); the stylesheet rules they enforce are in `renderer/styles/README.md`.

---

## License

[PolyForm Noncommercial 1.0.0](LICENSE) — free to use, copy, modify and share for any noncommercial purpose. Selling SwarmEye or using it in a commercial product is not permitted.
