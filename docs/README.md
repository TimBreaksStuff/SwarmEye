# SwarmEye — full documentation

Everything SwarmEye does, in detail. For **installation and setup**, see the [main README](../README.md) — it's kept there so there's only ever one copy of the install steps.

---

## Contents

- [Key features](#key-features)
  - [All agents](#all-agents) · [The launch card](#the-launch-card) · [Cost & context panel](#cost--context-panel) · [Notification center](#notification-center) · [Files dock](#files-dock) · [Preview dock](#preview-dock)
- [Agent worktrees](#agent-worktrees)
- [Scoping an agent to a folder](#scoping-an-agent-to-a-folder)
- [Orchestrator — a lead agent and its workers](#orchestrator--a-lead-agent-and-its-workers)
- [Skills](#skills)
- [OpenRouter models](#openrouter-models)
- [Other providers](#other-providers)
- [Telegram](#telegram)
- [Voice dictation](#voice-dictation)
- [Spoken notifications](#spoken-notifications)
- [Settings reference](#settings-reference)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Where things are stored](#where-things-are-stored)
- [Troubleshooting](#troubleshooting)
- [Architecture notes](#architecture-notes)

---

![SwarmEye with four Claude Code agents in a 2x2 grid; one glows amber because it is waiting for a permission prompt, and the left menu lists the agents under each workspace](images/swarmeye.png)

---

## Key features

### Icon rail, left menu and workspaces

The dark **icon rail** at the window's edge holds the logo, the left-menu toggle, Preview, Files, Skills, the bell and Settings (at its foot). The Telegram button joins it once a bot token is saved.

The **left menu** beside it starts with a search field and the `+` New agent button. Below are **All agents**, the **Workspaces** list with its own `+` for adding a folder, and the [usage card](#usage-widget) at the bottom.

- **The selected workspace** decides where new agents start. The breadcrumb over the grid names it.
- **Each workspace folds open into its agents**: a working animation, an amber pulse when one needs you, and a one-line summary of its task. Click a row to jump to that pane.
- **Right-click a workspace** to start agents in it, change its **Colour**, open its folder, start its dev server, **Rename** it or **Remove** it. Removing kills its running agents after a second click; the folder on disk is never touched.
- **Drag** workspaces to reorder them. `Ctrl+Tab` cycles through them in that order.
- **Search** (`Ctrl+K`) filters workspaces and agents by name or task. Enter opens the first hit, Esc clears.
- **Collapsed**, the menu shows icons only and opens as an overlay while you hover. A workspace is then its number of agents, or its initial when it has none.

### All agents

The **All agents** row (or `Ctrl+Shift+A`) shows every workspace's panes in one grid, each tagged and outlined in its workspace's colour. The view keeps its own layout. New agents ask which workspace to start in, and the Files and Preview docks follow the pane you focus. Click a workspace to go back to it alone.

### Agent panes

The `+` New agent button opens a small picker and starts an agent in a terminal pane in the selected workspace. Each agent gets a random name (Hal Nine Thousand, Artoo Deetoo, Roomba Prime, …) — click to rename. The pool is spelled the way each original is *pronounced* rather than written, because these names are also read out by spoken notifications: `C-3PO` is "See Threepio" in the films' own scripts, `MU-TH-UR` is just "Mother", and a hyphenated model number is what turns an announcement to mush. The grid shows the selected workspace's agents; the others keep running out of sight.

**Role presets** — the picker lists the providers you have set up, starting with **Anthropic Subscription**: a plain agent on your **Default model**. Under them sit four roles:

| Role | Model | What its system prompt says |
|---|---|---|
| **Builder** | Sonnet | Implement exactly what was asked, smallest working diff, this codebase's patterns, then say what changed. |
| **Reviewer** | Opus | Report what's wrong — correctness, then security, then clarity. Don't edit unless asked. One line per finding. |
| **Scout** | Haiku | Locate things and report where they are: paths with line numbers, call sites. Read only, keep it short. |
| **Planner** | Opus | Turn the request into an ordered plan: files touched, steps, risks. Read only, don't write the code. |

A role is launched as `--append-system-prompt`, so it costs no turn and never lands in the conversation as a message; its model tier is a default that the role picks *instead of* the Settings default. The pane header wears the role as a chip, `→`/`↓` splits inherit it, and a restart re-applies it (the system prompt belongs to the process, not to the resumed conversation). `Ctrl+N` always starts a plain agent.

**Those four are the table.** They are fixed — the `+ Agent` menu and the orchestrator both pick from the same list and nothing writes to it. Each prompt reaches the agent inside `--append-system-prompt` on a command line that is wrapped in single quotes for tmux, which is why the prompts stay free of quotes, `$`, backticks and backslashes.

Each pane header carries:

- **Status dot + live state** — see below.
- **Mode dropdown** — the outlined pill, `manual` (Claude asks before edits), `accept edits`, `plan`, `auto` (bypass permissions). Claude has no set-mode command for a running session, so SwarmEye reads the mode from Claude's own footer and taps `Shift+Tab` through the cycle until yours is active; it stays in sync if you switch modes by hand. `auto` requires the Settings toggle below.
- **Model chip** — which model the agent is actually replying with (`Sonnet 5`, `Opus 4.8`, …), read from the session transcript after each turn. It starts out reading the tier the agent was *launched* on (`Opus`, or the model an OpenRouter agent was picked with) and sharpens to the exact version after the first turn; an agent launched on your account default has nothing to show until then. A `/model` switch you run yourself shows up instantly. **Click it to change model** — the Claude tiers and, with a key saved, the whole OpenRouter catalog, in one filterable list; see [Switching model inside an agent](#openrouter-models).
- **Git chip** — the folder's branch (`⎇ main`), amber with a dot when there are uncommitted changes. Refreshed every 15s; a folder that git can't answer for in time (an unreachable network share, a suspended drive) says so in the tooltip rather than claiming the tree is clean, and one slow workspace no longer holds up the others. The branch list is fetched at most once a minute per workspace, so repeated clicks don't queue up network round-trips. Click it and the popover opens with a **`git diff --stat` summary of the working tree** — staged and unstaged together, which is what "dirty" on the chip actually means — followed by a count of untracked files, which no diff reports. Under that is the branch list (local + remote, fetched fresh from the workspace's git remote): pick one to check it out, or `+ new branch…` to create one off the current HEAD; checkout errors (e.g. uncommitted changes in the way) show as a toast. The diff is read in parallel with the branch fetch, so it is up long before the network call finishes, and a long stat is elided in the middle with git's own "N files changed" line always kept.
- **Buttons** — clear context · mic (dictation) · `⛶` maximize · `→`/`↓` place a new agent beside/below (only with auto-organize off) · `✕` close (click twice while running). Clear and mic show on the pane you are working in; maximize and close appear on any pane under the pointer, so the panes you are not looking at stay quiet. In-pane search has no button: it opens with `Ctrl+Shift+F`.
- **The name never gives way.** A permission prompt shows as a short question (`Allow Edit?`, the full sentence in its tooltip), and the agent's name stays readable beside it.
- **Quick-respond** — while a pane is waiting on a numbered permission prompt (Claude's `1. Yes` / `2. No` style), it grows `✓` approve and `✕` deny buttons right next to the status text — no need to click into the terminal. Shift-click `✓` prefers a "don't ask again" / "allow all" option over a plain yes, if the prompt offers one. The same two buttons show up on `waiting` entries in the Notifications column. They appear only while a yes/no menu is genuinely on screen: an agent that is merely waiting for you to type something — the commonest kind of `waiting`, and the only kind there is in bypass-permissions mode — says so without offering buttons that have nothing to answer. If the prompt is answered elsewhere between the buttons being drawn and clicked, nothing is sent and a toast says so instead of guessing.

### The launch card

![The launch card: pick how many agents to start and what they start with](images/launch-card.png)

**Opening a workspace with no agents in it** shows the **launch card** over a honeycomb field instead of an empty grid. Pick a swarm size on the segmented control — 1, 2, 4, 6, 8, 10, 12 — and `Launch N agents` opens that many panes at once. Sizes above the agent slots you have left are struck through, and a line under the control says how many are left, with a link to the limit in Settings. Tiles are keyboard-first: Tab into the group, arrows move between the ones still selectable, and `Ctrl`/`⌘` plus a size picks it outright.

Under the divider are the settings those agents start with, each **pre-filled from the matching ⚙ Settings default**:

| Field | Settings row | How it reaches the agent |
|---|---|---|
| **Provider** | — (derived from the model) | picks which list the Model field shows: Claude's tiers, the OpenRouter catalog, OpenAI, ChatGPT Subscription (Codex), SuperGrok / X Premium (Grok), Kiro (AWS), Cursor, or your local endpoint. Greyed out options require their setup in ⚙ Settings; a non-Claude default model opens the card on that provider |
| **Harness** | — (the picker's own remembered toggle) | shown for providers that offer alternative CLIs — OpenRouter (clean, opencode, pi) and the subscription providers (subscription/CLI, opencode, pi). Kiro and Cursor have no harness choice. A change here is a one-off for that launch, not a default. |
| **Model** | Default model | a `--model` launch flag, so it can't bleed into Claude's own saved default (an OpenRouter model rides the env prefix instead) |
| **Effort** | Default effort | an `--effort` launch flag, same reasoning as model (`ultracode`/`auto`, which the flag can't express, are typed as `/effort` once the session is up). Greyed out on OpenRouter — those models ignore it |
| **Focus** | Default focus mode | `/focus` typed — but only when Claude's footer disagrees, since it's a toggle |
| **Permissions** | Default agent permissions | the same `Shift+Tab` cycling the Settings default already used |
| **Scope** | — | limits edits to one area or folder; see [Scoping an agent to a folder](#scoping-an-agent-to-a-folder) |

Changing a field is a **one-off for that launch**: ⚙ Settings stays the one place a default is set, and the card goes back to those values the next time it appears. `default` in a field means "let Claude decide" and overrides the Settings value with nothing at all — so a card set to `default` launches a bare `claude` even when Settings says Opus.

Roles are still the `+ Agent` picker's job, and `+ Agent` / `Ctrl+N` are unchanged — they apply the model and the permission mode only, so a plain agent costs no extra startup turns. The panes are started one after another so the agent cap sees each of them, and only the first takes keyboard focus. Sizes that would break the cap are dimmed and skipped by the keyboard, the selection drops to the largest one still reachable, and with no slots left the button reads `Agent limit reached`. The cap counts every workspace, so three agents running elsewhere under a cap of ten leaves only 1, 2, 4 and 6 offered.

With no workspace selected the card is replaced by a `No agents here_` hint, since there is nowhere to put the agents.

### The grid

**The grid** auto-arranges (1 → 2×1 → 2×2 → 3×2 → 3×3 → 4×3) and refits terminals on resize. Turn **Auto-organize agent windows** off in Settings to place agents yourself instead: the grid becomes a free canvas on which every pane owns a rectangle of its own. Each pane grows `→` and `↓` buttons that open the next agent beside or below it — out of the free space on that side, or out of half of that one pane when there is none — and handles on its right edge, its bottom edge and the corner between them. Dragging one of those resizes **that pane and nothing else**: no other pane moves, shrinks or slides down, and closing a pane leaves every pane that stays exactly where it was. Gaps and overlaps are yours to arrange, the arrangement scales with the window, and switching auto-organize back on tidies the lot into the even grid again. The focused pane wears an accent border. A single open agent fills the whole main area. With auto-organize on, drag the gaps between panes to resize rows and columns; the grid's own bottom and right edges are handles too, so a single row of panes side by side can be made shorter than the window, and a single column of them narrower (what an edge drags out is empty space, and dragging it back gives the size up again). Drag a pane by its header onto the **middle** of another to swap them, or onto one of its **edges** to move it to that side — dropping the lower of two stacked panes on the upper one's right edge puts them side by side, and the bar down the edge under the cursor shows where it will land. With auto-organize on the grid still computes its own shape, so a drop there only reorders the panes; with it off the dragged pane takes a rectangle beside the target and the target itself is left alone — your arrangement is remembered per workspace while the app runs. Terminals render on the GPU (WebGL, DOM fallback) and URLs in output are clickable. A pane in a workspace you haven't looked at for a minute **gives its GPU context back** — a browser page can only hold about sixteen at once, and every pane in every workspace holds one — and takes it again the moment you switch back. Nothing else changes: the agent, its output and its scrollback are untouched, since only the renderer is swapped for xterm's DOM one while nobody is watching. The GPU renderer keeps its rasterised characters in a texture atlas, and a long, colourful answer in a big pane can fill it — past which xterm merges pages and, on the version shipped here, loses some of the glyphs it merged, so a screen draws with (say) every bold `f` blank. SwarmEye rebuilds the atlas before that point, and again on every resize, so it corrects itself. That rebuild covers every open pane at once, because xterm hands all terminals sharing a font, size and theme the *same* atlas: a pane that did not ask for the clear would otherwise keep drawing from the coordinates its glyphs used to sit on, and paint shredded pieces of other characters. The buffer was never affected either way, only the GPU's cache of already-drawn characters.

**Drag & drop** any file onto a terminal to paste its path — converted to WSL form on Windows (`C:\Users\me\shot.png` → `/mnt/c/Users/me/shot.png`) so Claude can read it. Multiple files paste space-separated; paths with spaces are quoted. **Paste a screenshot** the same way: Cmd+V / Ctrl+V, right-click or Shift+Insert of an image writes it under the app's user-data folder (not the workspace) and pastes that path. The local opencode catalog marks models as image-capable so a vision endpoint is not refused.

### Copying an agent (`Ctrl+M`)

`Ctrl+N` starts a new agent from your Settings defaults, as it always has. **`Ctrl+M`** gives you a copy of the agent you are working in instead: same model *and the CLI behind it* — Claude Code, clean, opencode or pi — same effort, same role, and the permission mode that pane is currently in. Setting up an opencode agent on the model you want and then filling the workspace with four more of it is four keypresses, with no trip through a picker and no chance of the Settings default quietly launching something else.

The copy is the **focused pane** when it belongs to the selected workspace, otherwise the newest live agent there; with nothing running to copy it just does what `Ctrl+N` does. A bare harness (clean, opencode, pi) has no permission mode to carry, and the copy is a *launch* config, not the conversation: the new agent starts empty, like every other new agent.

### Live agent state (Claude Code hooks)

Every agent SwarmEye spawns reports its real state through Claude Code's hook system, rather than SwarmEye guessing from output timing:

- **Working** — the dot goes lime and a pulsing equalizer runs at the left edge of the [cost & context panel](#cost--context-panel). No word in the header: the motion says it. With the panel switched off the equalizer sits in the header instead, so the signal is never lost with the row.
- **Waiting on you** — a permission prompt or a question rings the whole pane frame in amber with a soft glow, shows the reason, and puts the age of the wait beside it (`waiting 4m`).
- **Done** — the pane shows `done` in the accent and a soft accent frame, without the glow, until you look at it.

In the left menu, a blocked agent's row pulses amber and a finished one shows a still accent dot.

If the window isn't focused, the taskbar flashes (dock bounces on macOS) and the event lands in the notification bell. Clicking into a pane clears its attention state. Hovering the agent name or its status dot shows the task prompt that started it.

### The attention queue (`Ctrl+.`)

With several agents running, the work is answering whoever is blocked — and finding them meant scanning every pane for a dot that had changed colour. Two things fix that:

- A pane blocked on you carries **how long it has been blocked** (`waiting <1m`, `waiting 4m`, `waiting 1h 12m`). A 40-second block and a 40-minute one no longer look identical.
- **`Ctrl+.`** focuses whoever has waited longest. Press it again for the next one down, and again to come back round. It crosses workspaces — the right workspace is selected on the way — and closes Skills first, so the agent is actually on screen. With nobody waiting it says so and changes nothing.

The ring around a waiting pane replaces the old dot-only signal: a 10px dot is invisible in peripheral vision at eight panes, which is the only vision spare while reading another pane. It is amber, the one loud pane on screen — finished and focused panes have frames of their own without the glow — and it clears the moment you click into the pane.

### Subagents

Claude Code can spawn its own `Task` subagents, and in a terminal they are invisible: everything a subagent does scrolls past as one line of its parent's output. A pane running them carries a `▸ n` chip counting the live ones; hovering it names them.

That is as fine-grained as it can be — a subagent runs in its own context and fires no hooks of its own, so "it is still running" is the most that is knowable from here. Several subagents run in parallel, and each is matched to its own completion rather than to whichever finished first.

### Asking an agent to stop editing

Picking **plan** in the pane header's mode dropdown stops an agent editing mid-run, without restarting it.

That is the same `Shift+Tab` cycle the dropdown drives for every other mode, verified against Claude's footer, and plan mode is a rule the agent cannot talk itself out of. What is different about `plan` is the fallback: when the switch cannot be made (a dialog is up, or the agent is mid-turn), SwarmEye sends the agent a plain-English request to stop editing instead, and the dropdown then reads **`plan (asked)`** in amber rather than claiming a mode it did not get — a request, not a rule; the agent can still write. Picking any other mode lifts it, in words if that is how it was asked — and so does moving the mode inside the agent with `Shift+Tab`, since Claude's footer is then the newer answer: reaching plan mode by hand turns the request into the rule it asked for, anything else takes it back.

This used to be a separate `read-only` chip beside the dropdown. Two controls set one state and could disagree — the dropdown re-reads Claude's footer every scan, the chip held what you asked for — so the fallback moved into the dropdown and the chip went.

Real per-tool enforcement (deny `Edit` outright for one agent) would have to be set at launch, since that is when an agent's settings are written.

### Model right-sizing

Matching the model to the job is the biggest cost lever there is — cost per token differs by an order of magnitude across tiers — and until now SwarmEye only documented it. When a pane running **Opus** makes **12 read-only tool calls in a row** (`Read`, `Grep`, `Glob`, `NotebookRead`, `WebFetch`, `WebSearch`), its header grows a `→ Haiku` button.

- **Two clicks**, the same confirm every destructive control uses. The tooltip says which agent, how long the streak is, and what will happen, before you commit.
- The agent is **restarted with `--continue`**, so the conversation is kept and it picks up where it left off. The thread so far is re-sent once at the cheaper rate, so the saving starts from the next turn rather than retroactively.
- It is a **streak, not a turn count**. Anything that could touch a file — including `Bash`, which can do anything — resets it to zero and withdraws the offer, so an agent that reads for a while and then starts building is never nudged to downgrade mid-edit.
- **Reviewers and Planners never get it.** Those roles run on Opus *because* they read and judge; a long read-only streak from them is the job being done right.

The same plumbing means a restart can move any agent between tiers: `session:restart` now carries a model, validated against the same whitelist every launch uses.

### Cost & context panel

Off by default — turn on **Show cost & context panel** in ⚙ Settings and every Claude pane grows a one-row footer under its terminal. It answers the two questions you can't get from the terminal itself: *how close is this agent to compacting?* and *what is it costing me?*

It carries:

- **Context meter** — a bar plus `used / window` in tokens. This is the size of the prompt the agent's newest turn actually sent, so it tracks the live conversation, not a running total. The bar and its figures turn red past 100k tokens, or at 90% of a smaller window, giving you warning before Claude Code compacts. It scales against the 200k window, re-scaling itself to 1M for a session that exceeds it. An OpenRouter agent instead scales against its own model's context window, straight from the catalog — the same figure its launch environment caps the CLI at, so a 262k or 1M model reads honestly rather than pinned to Claude's 200k. Sub-agent (sidechain) turns run in their own window and never move it.
- **Spend** — estimated cost for this agent at list prices. Its tooltip breaks out input, output, cache-read and cache-write tokens. Cost is computed per transcript entry from that entry's own model and its 1-hour/5-minute cache-write split, so it's exact rather than averaged — but list prices don't know about promotional rates, so treat it as a close estimate.
- **Cache hit rate** — the share of input served from the prompt cache, which bills at a tenth of normal input. High is good and mostly automatic; a number that collapses is a sign something is invalidating the cached prefix.
- **Generation speed** — the newest turn's output tokens per second. A llama.cpp server reports its own rate to a clean agent; opencode and pi are timed across the whole response. Claude Code reports no timing, so its panes show none.
- **Provider / effort / model** — the panel's right edge, read as one run: `Anthropic / HIGH / Opus 4.8`. The **provider** is which upstream this agent talks to — `Anthropic`, `OpenRouter`, or `OpenRouter · clean` / `· opencode` / `· pi` for a foreign harness — and is fixed when the agent is launched (an OpenRouter agent rides an env prefix, so it can't change mid-session). The **model** is the live one, same source and same picker as the header chip. This is the only place the provider is shown, so a mixed swarm is a reason to leave the panel on.

Everything comes from the session transcript Claude Code already writes; SwarmEye reads only the bytes appended since the previous turn, so this costs one small file read per turn and no API calls. A `≈` in front of the cost means the session was already long when SwarmEye started counting and the total is a floor.

The panel costs one row of terminal height in every pane, which is why it's opt-in. It never grows a second row: in a pane too narrow to hold every reading the quieter ones drop out — the provider word first, then the cache hit rate — rather than wrap.

### Sessions survive restarts

Agents run inside a dedicated tmux server (socket `swarmeye`, its own config at `~/.config/swarmeye/tmux.conf` — your `~/.tmux.conf` is never loaded). Closing SwarmEye only **detaches**; on next launch surviving agents are reattached automatically. Pane `✕` kills an agent for real. A copy of SwarmEye started on its own `--user-data-dir` gets its own socket, so a development or test instance can never reattach to — or clean up — the agents of the one you actually use.

Startup also tidies the server it owns: an agent that never received a prompt has nothing to come back to and is killed rather than restored as a blank pane, and a `swarmeye_*` session no session metadata points at — a leak, unreachable from any pane but still holding its workspace and, on Windows, a WSL process — is killed too. A session another SwarmEye is attached to is never touched, which is what keeps the two instances above independent.

There is no restart button on a pane, so a stray click can't throw a session away. Picking another model or scope from the pane's chips restarts the agent and continues its conversation (`claude --continue`) in the same folder. An **exited** agent stays visible and dimmed so you can read its scrollback. If only the connection died while the agent survived, the badge says **detached** and reattaching reconnects without restarting — with a **⟳ Reattach all** button in the breadcrumb row when several are detached. On Windows, if WSL itself stops answering, a red `⚠ WSL unreachable` banner shows until it's back.

### Notification center

The bell in the icon rail opens a **Notifications** column beside the grid, like Files and Preview. All three can be open side by side.

Each event is a card: finished, needs input, exited or detached, with the agent, its workspace, the time, the model and mode, how long it ran, and the prompt. **Open agent** jumps to the pane and **Dismiss** removes the card. A permission prompt that is still open can be approved or denied from its card.

- The bell shows how many events are new. On macOS the dock icon carries the same count. Opening the column marks them read.
- The same event on the same agent raises a `×N` on its card instead of adding another. The list keeps the newest 50.
- Day headings group the cards. Chips narrow them to **All / Needs input / Done / Exited** (which includes detached agents). **Clear all** empties the list.
- The history **survives a restart** of the app.

A short synthesized sound plays with a "turn finished" notification (configurable — see Settings). An agent **blocking on you** plays a different, falling two-tone instead, so the ear can tell a blocked agent from a finished one; it follows the same mute and the same `None` setting.

**Desktop notifications** (on by default) go one step further: while the SwarmEye window isn't focused, an agent finishing its turn or blocking on you raises a real OS notification naming the agent, its workspace and what happened — the thing that reaches you with SwarmEye minimized behind an editor, which neither the bell nor the taskbar flash can do. Clicking it restores and focuses the window. The OS toast is deliberately silent, since SwarmEye already plays the sound you picked; and the `attention` event that always precedes a `done` is suppressed, so a finished turn produces one notification rather than two. Turn it off with **Desktop notifications** in ⚙ Settings.

**Double-clicking the bell mutes it** — no OS notifications and no spoken announcements until you double-click it again. It is a temporary silence, not a setting: both options in ⚙ Settings are left exactly as you had them, so unmuting restores them. The bell greys out and shows a slashed bell while muted, and the state survives a restart. Everything that doesn't interrupt stays on — the unread count, the notification panel, the taskbar flash and the sound.

### Files dock

![One agent beside the Preview dock, which shows the demo shop it just changed, and the Files dock](images/files-preview.png)

The folder button in the icon rail opens the workspace's tree beside the grid. `.git` and everything your `.gitignore` covers stay hidden.

- **Filter files…** narrows the tree by name, across the top level and the folders you have open.
- **Click a file** to edit it as plain text; `Ctrl+S` saves. Binary files and files over 1 MB are not opened.
- **If an agent changed the file** since you opened it, saving asks whether to overwrite it or load the agent's version.
- **New file** and **New folder** go into the selected folder.
- The tree is not live: use Refresh to see files an agent just added.

### Preview dock

The Preview button in the icon rail docks a browser to the right of the grid, with an address field and buttons for back, forward, reload, opening in your usual browser and closing. With **Auto** ticked, it reloads 1.5 seconds after an agent in that workspace finishes a turn. Drag its left edge to resize (remembered), and each **workspace keeps its own address**, so switching to the API repo doesn't leave the web app's page up. Typing a bare port is enough — `3000` becomes `http://localhost:3000`.

**It starts the dev server for you.** Opening the dock doesn't assume anything is already running: the main process probes the address this workspace last had up and loads it if it answers. If it doesn't, or the workspace never had one, it starts the workspace's own dev server — `npm run dev`, or `start`, or `serve`, whichever `package.json` has first — in its own tmux session (`swarmeye_preview_<workspace>`) on the same tmux server as the agents. It then watches that pane for the address the server prints and loads it, which is what makes a Vite that hopped to the next free port still work. No other port is searched, because whatever answers there may belong to another project. So a server that you or an agent started by hand is not found the first time: type its address once (`3000` is enough) and the workspace remembers it. That session outlives the app like any agent's does; a workspace with no dev script, or a server that prints no address within ~15s, says so in the dock, and typing an address by hand always overrides all of this.

It is deliberately **local-only**. The URL box refuses anything that isn't `localhost` / `127.0.0.1`, and the main process enforces the same rule twice more — at attach, and on the top-level document request of any navigation the page starts on its own — in the webview's own session partition, so nothing else in the app is filtered. A page that fails to load says so ("is the dev server running?") rather than showing a browser error page. Subresources are left alone: a local page can still pull a font or a script from wherever it normally would.

### Usage widget

At the bottom of the left menu — two mini bars when collapsed, two labelled bars with percentages and a reset countdown under an **Anthropic usage** heading when expanded. These are the real limits from Claude's OAuth usage API (the same data as `/usage` in Claude Code): 5-hour session utilization (accent) and weekly (amber). A bar turns amber at 75% and red at 90%.

**OpenRouter Usage** — with a key saved, a second heading and two more rows sit below (the collapsed menu carries the Credits bar too, as one more mini bar under the Claude pair; its tooltip names it):

| Row | Bar | Right-hand figure |
| --- | --- | --- |
| **Today** | none — a share of the credits you happen to have bought says nothing | today's spend in dollars |
| **Credits** | credits used as a share of credits bought | what is left, `$2.08 left` |

**Grok usage** — once Grok is connected, a third block shows what your grok sessions on this machine cost in the current usage period and today, with the countdown to its reset. It has no percentage, because x.ai reports no allowance for a subscription.

Each block can be switched off under ⚙ Settings → Appearance → **Usage meters in left menu**. All three are on by default.

**Credits** takes the same amber-at-75%, red-at-90% colouring as the Claude bars. The figures come from OpenRouter's `key` and `credits` endpoints on a five-minute poll (click the block to re-read it), and the tooltip adds the week and the month. A key with no readable account balance falls back to that key's own spend limit; with neither, the dollar figures still show and the bars stay empty. No key saved means neither the heading nor the bars appear at all.

Polls every 90 seconds and backs off exponentially if rate-limited — the endpoint is touchy. Click to refresh manually; repeated clicks within 3 seconds replay the last reading rather than hammering it. The last successful reading survives restarts and shows as `remembered from before restart` until the first live fetch lands.

**Rate-limit warning** — a gauge you aren't looking at can't warn you, and with a swarm running you burn quota several times faster than one session does, so the failure mode is a batch of agents dying mid-turn at once. When a window crosses **75%** or **90%** — the same two thresholds the gauges change colour at — a toast says so, with the reset countdown: *"⚠ 5-hour usage 92% — agents may start failing · resets in 34m"*. It fires once per crossing, not on every poll; dropping back under a threshold (or the window resetting) re-arms it, and a stale or failed reading stays quiet rather than treating "no data" as 0%.

Credentials are read read-only — the macOS Keychain (falling back to `~/.claude/.credentials.json`), or from inside WSL on Windows. Nothing is stored or sent anywhere except `api.anthropic.com`.

---

## Agent worktrees

Agents in the same workspace share one checkout by default, which is why a swarm has to be told to keep off each other's files. Turn on **Isolate agents in git worktrees** in Settings and that stops being a rule to remember:

- Every agent launched from then on gets its **own git worktree and its own branch**, cut from whatever the workspace has checked out. The branch is named `swarmeye/<agent>-<id>`, so `git branch --list 'swarmeye/*'` is the whole answer to "what did the swarm leave behind".
- The tree lives in the app's data folder, not next to your repo — nothing new appears in `git status` and nothing to clean up by hand.
- A fresh checkout has none of the files git ignores, so two are carried over as it is made: `node_modules` is symlinked to the workspace's (only if the repo ignores it) and any ignored `.env*` file at the top level is copied in. A `.env.example` that is under version control is left alone — it is already in the checkout.
- **Closing the pane lands the work.** Whatever the agent left uncommitted is committed on its branch, and that branch is merged back into the one it was cut from. The toast says so: *merged swarmeye/nova-4f2a into main (3 commits)*.
- An agent that changed nothing leaves nothing: its tree and branch are removed without a word.
- A merge that cannot be made safely is **never forced**. If the workspace has moved to another branch since the agent started, you have an unfinished merge of your own open there, or the merge hits a conflict or local edits in the way, the branch is kept and the toast names it: *kept branch swarmeye/nova-4f2a — the merge did not apply cleanly*. The checkout is left exactly as it was; the branch is yours to merge or delete. The same goes when the base branch is gone, or when the agent's last changes could not be committed or sit on no branch: nothing is deleted, and its worktree stays too.
- A restart keeps the agent in its tree — the conversation being resumed belongs to that folder.
- A tree whose agent didn't survive (a crash, a kill from outside the app, a pane closed while SwarmEye was shut) is landed the same way at the next launch.

The pane's branch chip shows the agent's own branch rather than the workspace's, so you can see at a glance which agents are off on their own.

Workspaces that aren't git repositories are unaffected — so are repos with no commit yet, and a checkout sitting on a detached HEAD, since none of them has a branch to come back to. Those agents run in the workspace folder exactly as before.

Flipping the option decides the agents launched **from then on**; the ones already running keep the folder they were started in.

**Two things it does not do yet.** The preview dock still serves the workspace's checkout, not the selected agent's tree. And an agent's worktree is its own checkout, so a dev server it starts and a build it runs are its own too — a workspace-level `node_modules` shared by symlink is the one thing they have in common.

---

## Scoping an agent to a folder

Scoping stops agents duplicating each other's **work**: an agent scoped to
`renderer/` may edit only inside that folder, so a swarm can be split across a
repo by area.

Pick one in the **Scope** field of the launch card that fills an empty
workspace — it applies to every agent in that launch — or set one on a running
agent from its pane's **scope chip**, which offers the same list. `whole
workspace` is the default and means no boundary at all.

Two kinds of thing to pick, under a heading each:

- **Areas** — what the workspace itself says it is made of, from
  `.swarmeye/areas.json` (see below). An area is usually several paths at
  once, because that is how work actually arrives: "Skills screen" is a view file
  *and* its stylesheet.
- **Folders** — every directory in the workspace, from `git ls-files`, so the
  list follows `.gitignore` and never offers `node_modules`. Four levels deep.

Every Claude pane's header carries a scope chip: the area or folder name once
the agent is bounded, with the exact paths in its tooltip, or a dimmed
`⊘ unscoped` while it isn't. **Click the chip to switch, add or lift the
boundary on a running agent** — the same list opens, `whole workspace` lifts
it. The pick is a restart that continues the conversation (the deny rules were
read by claude at startup and cannot change under the running process — the
same mechanism as switching model from its chip), so picking the boundary the
agent already has does nothing. Bare-harness agents (clean, opencode, pi)
carry no chip: there is no permission layer to deny with.

### Defining areas

`.swarmeye/areas.json` — a name-to-paths map the
repo carries, so it is versioned with the code and an agent can rewrite it:

```json
{
  "Agent pane": ["renderer/features/pane"],
  "Skills screen": ["renderer/features/skills"],
  "IPC surface": ["main/ipc", "preload.js"],
  "Main process": ["main"]
}
```

Each path is a folder or a single file, relative to the workspace. A workspace
without the file simply has no Areas heading. Anything malformed — a path that
isn't there, a name with no paths — is dropped on its own rather than voiding
the file, and the list is re-read on every open.

An area gets **only its own paths**. Files several areas share — `index.html`
holding all the markup, `app.js` holding the wiring — are denied to every
scoped agent, because two agents editing exactly those is what this prevents.
An agent that needs one line in a shared file will tell you instead of taking
it.

**Reads are not restricted.** An agent scoped to one folder still has to read
the rest of the repo to work in it — grep it, follow an import, read a
neighbouring module. Only edits, writes and file creation are bounded.

The boundary is a set of Claude Code permission `deny` rules written into that
agent's own settings file at launch: one walk down from the workspace root,
denying every entry that is neither one of the scope's paths nor on the way to
one. That matters in three ways:

- **It holds in `auto` mode.** Deny rules are evaluated before anything else,
  so bypass permissions does not lift them. An edit outside the folder comes
  back as *Permission denied* and the agent is told to ask you instead.
- **It is fixed for the running process.** Widening or narrowing goes through
  a restart: the scope chip's picker does exactly that, continuing the
  conversation. A restart keeps it inside the same folder, and either way the
  rules are rebuilt against the tree as it is then; if the folder has since
  been deleted, the restart refuses rather than coming back unbounded.
- **Entries that did not exist at launch are not covered.** The rules name what
  was there, so an agent can still create a *brand-new* top-level file or
  folder outside its scope. Everything that already exists — which is what two
  agents actually collide over — is denied.

A scope needs a Claude agent: clean, opencode and pi agents have no permission
layer to deny with, so asking for one refuses the launch instead of pretending.

---

## Orchestrator — a lead agent and its workers

![An orchestrator's lead agent reviewing the reports of its two finished workers](images/orchestrator.png)

`+ Agent → Orchestrator` starts **one agent that plans and delegates** instead of doing the work. You give it the job, pick the model it thinks on, and pick a second model its workers run on — a strong lead reading the code, cheap workers writing it.

The card has three fields: the job, **lead** (any Claude tier or OpenRouter model) and **workers** (the same list, plus a **Harness** select when the pick is an OpenRouter model). Launching starts the lead on its brief, so it appears in the grid as a normal pane you can talk to — the only difference is that it carries a `workers: <model>` chip in its header.

**How it delegates.** The lead is told, in its opening brief, to write `.swarmeye/plan.json` in the workspace: a JSON array of `{ text, role }` objects. SwarmEye watches that file, **consumes it** (reads it, then deletes it) and starts one worker agent per row, on the worker model, with the role preset the row named. Writing the file again is what starts the next wave — there is nothing else to learn and no command to remember, which is why a file was chosen over a CLI or a scraped transcript.

**There is no queue.** Every row starts at once, up to the agent cap (**Max simultaneous agents**). The rows that don't fit are not held anywhere: the lead is told how many were not started and why, and can write them again once some workers have finished. Each worker closes when its turn ends.

**How it hears back.** As each worker finishes, one line is typed into the lead's pane naming the job and quoting what the worker said last — its closing summary when one has landed, otherwise the last thing it printed. Reports are never typed while the lead is mid-turn, and several finishing together arrive as one message rather than three. The last one adds *(that was the last one still running)*, which is the lead's cue to review the work and either start another wave or stop. A worker whose agent exits before it finishes is reported too, so the lead isn't left waiting for a report that will never come — nothing restarts it.

**Its workers don't notify you.** The bell, the OS toast and the spoken announcement are for agents you started yourself; a worker was started by a lead and reports to that lead, so a wave of them doesn't bury the notification list or talk over you. The lead announces itself normally, for the whole crew — and the grid's crew switcher still shows every worker.

**How many workers one job may have.** Twelve, however many waves the lead writes — it is told the number in its brief, and a wave past the budget is refused with a line saying so rather than silently dropped. A workspace also has one lead at a time: they share a single plan file, so launching a second orchestrator there hands it that file, and the first keeps its pane and crew but stops delegating.

**One cell for the whole crew.** A lead and every worker it starts share a single pane slot rather than filling the grid: the pane header carries a select — at its left end, right after the status dot — naming the lead and each worker, and picking one puts that agent's terminal in the slot. The others are still running the whole time — they are simply not mounted, the same way the panes of a workspace you aren't looking at aren't — so ten workers make no difference to the layout. Each entry reads its agent's state, and the choice survives a restart. The agent cap still counts every worker.

**Changing the worker model mid-run.** Click the `workers:` chip on the lead's pane for the same filterable picker `+ Agent` uses — Claude tiers and the OpenRouter catalog in one list. It applies to waves started from then on; workers already running are untouched.

A wave is capped at **8 rows**, and the lead is told so: each row costs a whole agent. It is also told the rule that keeps a parallel swarm from tearing the working copy apart — never give two workers the same file — because all of them share one checkout.

Watching stops when the lead's pane goes, so a plan file written after that starts nothing. If the app is restarted while a swarm is running, the lead is picked back up with its agents (they live in tmux) and keeps delegating.

---

## Skills

The block icon in the icon rail, under Files, opens a full-screen view for managing Claude Code skills.

**Installing from GitHub** — **Add skill** clones a repo URL into SwarmEye's skills folder, reading each `SKILL.md` frontmatter for a name and description. Skills are grouped into one card per source repo: its header has a collapse chevron, the `owner/repo` name (links to GitHub), the skill count, the `branch@commit` the repo is on (shown once; a skill on a different ref shows its own beside its name) and a **Remove all** button. Each row lists ON, SKILL and LOADING in columns, with copy and remove at the right.

**Finding one** — the filter box above the list matches a skill's name, description, invoke command, source repo or on-disk folder. The counts beside the box (Installed, Auto-loaded, Active at start, Updates) keep counting the whole library while you type, so "12 installed" stays honest; `Esc` in the box clears the filter rather than closing the screen.

Each installed skill has three switches:

- **Enabled** — symlinks the skill into `~/.claude/skills/<id>/` so Claude Code and opencode auto-discover it (invocable as `/skill-name`, or picked up when the model judges it relevant — no prompt injection involved). A pi launch is handed the same folder, because pi does not scan that directory itself. Off, a copy button instead copies a one-liner to symlink it into just one project.
- **Active in new sessions** — auto-invokes the skill the moment every new agent starts, instead of waiting for the model to notice it. Its row is tinted and carries an **Active** badge. **Claude agents only**: it works by typing `/skill-name` into the pane, which means nothing to a clean, opencode or pi agent.
- **In OpenRouter agents** — the equivalent for exactly those three ([below](#skills-in-an-openrouter-agent)): the skill's full `SKILL.md` is loaded into the agent's system prompt at launch.

Toggling only affects agents launched **afterward** — Claude Code reads its skill list once at session start, so a running agent needs a restart.

Opening the screen kicks off a background `git fetch` per skill; anything behind its remote gets an update button (the circular arrow) in its row, and the **Updates** count turns amber (`git pull --ff-only`). **Update all (N)** in the header pulls every flagged repo in one go and says in one toast what updated, what failed and what was relinked.

If a repo's URL stops working, SwarmEye asks the GitHub API where it went. A renamed or transferred repo is relinked on its own: the clone's `origin` and the stored URL point at the new address, and a toast says so. A repo GitHub answers 404 for (deleted, or private) gets a red **source gone** chip on its card; the installed copy keeps working, nothing is deleted.

**Skills your agents wrote** — the screen also scans `~/.claude/skills/` and each workspace's `<workspace>/.claude/skills/`, listing what it finds in its own card marked `on disk`. These have no enable switch (a skill sitting in a folder Claude Code reads is already loaded) but keep "Active in new sessions", "In OpenRouter agents" and a `🗑` that deletes the folder from disk. A workspace-local skill only auto-invokes in agents running in that workspace, since its slash command doesn't resolve elsewhere.

> On Windows, only the workspace-local folders are scanned. The global `~/.claude/skills` there belongs to the copy of Claude Code inside WSL, which the Windows-side home directory doesn't point at.

---

## OpenRouter models

One key from [openrouter.ai](https://openrouter.ai/) puts the whole OpenRouter catalog — Kimi, Qwen, GLM, DeepSeek, GPT, Grok, Gemini and the rest — into every place SwarmEye picks a model. Claude agents are untouched: this adds a second kind of agent beside them, in the same grid, mixed freely.

**Setup** — paste the key into ⚙ Settings → Model providers → **OpenRouter API key** and **Save**. SwarmEye fetches the catalog (a few hundred models, with each one's prices and context window), the row flips to a model count with `↻` refresh and a click-twice `✕` forget, and an **OpenRouter** group appears in the model pickers — the Settings default and the orchestrator card — while the empty-workspace card's **Provider** field unlocks its OpenRouter choice. No restart needed.

Every picker names who pays for the row: the Claude tiers read **Anthropic Subscription: Sonnet**, **…: Opus** and so on, and a catalog row carries its bare slug (`x-ai/grok-code-fast`). The same wording is used wherever the *provider* itself is chosen — `+ Agent`'s first row, the `Ctrl+N` menu, the launch card's **Provider** field and the Settings *New agent shortcut* setting. The launch card's **Model** field is the one exception: the Provider field beside it already names who pays, so its rows read just `Sonnet`, `Opus`, `default`.

**Starting one** — `+ Agent → OpenRouter` opens a filterable catalog picker (hover a model for its context window and per-million prices); picking a model starts a plain agent on it, with your default permission mode. `Ctrl+N` joins in too: with a key saved it first asks **Claude or another provider** in a small menu — a *remember for future agents* checkbox makes the answer stick, and ⚙ Settings → **New agent shortcut** holds the same choice (ask every time / Claude / other provider). **`Ctrl+M`** skips all of that and copies the agent you are working in instead — see [Copying an agent](#copying-an-agent-ctrlm). The other route is any of the model selects above: an OpenRouter pick in the Settings default makes every new agent an OpenRouter agent, one on the orchestrator card applies to that job's lead or workers (with its own **Harness** field beside it, so workers can run opencode or pi too) — and the launch card asks directly, with its **Provider** field swapping the Model list between Claude's tiers and the catalog for that launch. Choosing OpenRouter there also reveals a **Harness** field — *clean · opencode · pi*, the same three the picker offers — so a whole swarm can be launched on one of them in a click. It opens on the harness the picker last remembered, but a change made in the card counts for that launch only: like every other field on it, it is back to your defaults the next time the card appears.

**How those agents run** — every OpenRouter agent is a **clean agent** (next section): SwarmEye's own minimal CLI talking straight to openrouter.ai, no Claude Code involved at all. There is no route that puts a catalog model *inside* Claude Code any more; a session saved back when there was one restarts as a clean agent on the same model.

### Clean agents — no Claude Code at all

An OpenRouter pick starts SwarmEye's own minimal agent CLI (`agent/clean.js`) instead of Claude Code: a dependency-free program that talks the native OpenAI format straight to openrouter.ai. Nothing Anthropic runs in that pane — no Claude binary, no Claude system prompt colouring answers (ask it what model it is and it answers honestly), no traffic to anyone but OpenRouter. The system prompt is ~200 tokens instead of Claude Code's many thousands, paid every turn.

What it has: four tools (`bash`, read, write, exact-string replace), streamed output with the model's reasoning shown dim, and a permission gate — every bash/write asks `[y]es [n]o [a]lways` in the pane, `a` remembers per tool, and the Settings skip-permissions toggle launches it with the gate off. `/model <slug>` switches the model mid-conversation (any catalog slug, no restart), `/clear` starts the conversation over, `/help` lists the rest. A pane restart with resume — the model-chip switch included — continues the conversation where it left off. The pane is a full citizen: status, the cost & context panel with catalog prices, and orchestrator workers all work — the panel's provider label reads **OpenRouter · clean**.

#### Skills in an OpenRouter agent

**Enabled skills** are already discoverable in [opencode and pi](#opencode-and-pi-agents--somebody-elses-cli-same-pane) — name and description only, the body loaded when the task matches. The **In OpenRouter agents** switch next to *Active in new sessions* is the other switch, for clean as well as those two: ticked, that skill's full `SKILL.md` is loaded into the agent's system prompt at launch (workspace-local skills only into agents of their workspace) — and, like an active skill on Claude agents, its text is paid on every turn, so give the tick only to skills that earn it.

*Active in new sessions* cannot do this job: it types `/skill-name` into the pane, and none of the three has a slash-command mechanism to answer it — the line would simply be submitted to the model as a prompt. Each takes the skill its own way instead (the clean agent's `--skill`, an `instructions` entry in the config file opencode is launched with, a repeated `--append-system-prompt` for pi), but the effect is the same in all three, and only ever a *path* is handed over — the harness reads the file itself, so nothing of the skill's text touches a command line.

What it deliberately lacks (the point is *lean*): MCP, subagents, auto-compaction — a conversation that outgrows the model's window errors plainly and `/clear` is the reset. Task start modes and `/focus` don't apply; the gate and the skip-permissions toggle are the whole permission model. Its transcripts live in the user-data folder under `clean-transcripts/` rather than in `~/.claude/projects`.

### opencode and pi agents — somebody else's CLI, same pane

The clean agent is not the only way to run a catalog model without Claude Code. The same picker can launch **[opencode](https://opencode.ai)** or **[pi](https://pi.dev)** — two third-party coding CLIs — inside a SwarmEye pane, with SwarmEye supplying the OpenRouter key and the model. The toggle sits at the top of the model list: **clean · opencode · pi**, and it is remembered, so picking a model after that launches it in the harness you chose. Both binaries are expected on the agent shell's `PATH` (`npm i -g opencode-ai`, `npm i -g @earendil-works/pi-coding-agent`); SwarmEye checks for them once at startup, in the very shell a launch gets, and a pane asked for one that isn't there says so and waits on the message rather than falling back to something you didn't pick. That shell is a login shell but not an interactive one, so it never reads your `.bashrc` — a binary installed only onto the `PATH` you set there counts as missing (the clean agent's `node` is the exception: nvm's install is looked up directly).

They are **full citizens, not embedded terminals**. Each runs with a small SwarmEye adapter — an opencode plugin, a pi extension — that translates the tool's own events into exactly the files the rest of the app already reads, so busy/waiting/done status, the cost & context panel at catalog prices, and a completed task's closing summary all work as they do for any agent. The panel's provider label reads **OpenRouter · opencode** or **OpenRouter · pi**. Neither tool's own configuration is touched: opencode is pointed at a config file SwarmEye writes per launch, and pi takes its extension as a launch flag, so the setup you use outside SwarmEye is left exactly as it is. One tmux setting exists for their sake and every agent's: SwarmEye's own `tmux.conf` sets `extended-keys on` (tmux 3.2+), because tmux will not forward a modified key like `Shift+Enter` to anything running under it otherwise — pi says as much in every pane it starts in. It is applied to an already-running server too, so it lands at the next app start rather than needing your agents killed.

Two differences worth knowing before you pick one. **pi has no permission prompts at all** — its author considers them security theatre — so a pi agent always runs its tools unattended, whatever the skip-permissions option says; the provider label in its cost panel says so in its tooltip. **opencode** does have permissions, and follows the option: on, it launches with `--auto`; off, it asks before edits and shell commands, and the pane reads *waiting* while the question is on screen. pi also accepts a system prompt, so role presets reach it; opencode has no flag for one, so a role there supplies only its model.

**Restarting one keeps its conversation.** Each harness names its own conversation, and only that name can reopen it, so the adapter parks the id beside the transcript and a restart-with-resume hands it back — `--session` for both, plus the pane's previous id so the *same* transcript keeps growing and the cost panel carries on rather than resetting to zero. A restart without resume starts clean, and a pane that never got far enough to have an id simply launches fresh instead of failing.

**Enabled skills reach them** without a second switch. opencode already scans `~/.claude/skills` (and the workspace's `.claude/skills`); SwarmEye also names those folders in the config it writes, so a worktree launch still sees a workspace-local skill. pi does not scan that directory, so each enabled folder is passed as `--skill`. Either way the model is told the skill's name and description and loads the full `SKILL.md` only when the task matches — the same discovery Claude Code does, not the full text on every turn.

**The full text** is still the *In OpenRouter agents* switch, [described above](#skills-in-an-openrouter-agent). opencode takes that as `instructions` in the config file SwarmEye writes for it, pi as a repeated `--append-system-prompt`; the full `SKILL.md` is in the system prompt from the agent's first turn, and a restart brings it back.

What they deliberately lack in this version: they are **manual panes only** — SwarmEye cannot inject a prompt into their TUIs yet. Their transcripts are kept beside the clean agent's, under `opencode-transcripts/` and `pi-transcripts/`. Expect the first launch of either to sit quiet for up to a minute while it fetches its own runtime bits.

**Switching model inside an agent** — click the pane's **model chip** (or the model at the right edge of its cost panel). That opens the same filterable picker `+ Agent` uses, listing the Claude tiers and every catalog model; picking one restarts the agent on it and continues the conversation, so an OpenRouter pane can move anywhere in the catalog and back onto a Claude tier. It is a restart rather than a typed command on purpose: `/model` saves your pick as Claude Code's default for *new* sessions, so an OpenRouter slug chosen that way becomes the default of the next **Claude** agent you start, which then fails with *"There's an issue with the selected model … it may not exist or you may not have access to it"*. A launch flag can't leak like that. The agent has to be attached — a detached pane reconnects instead.

**Costs** — the cost panel prices OpenRouter turns from the catalog's exact per-token rates, including each model's published cache rates. The expanded rail carries today's spend and the credits left as a labelled **OpenRouter Usage** block under the Claude bars, refreshed every five minutes from OpenRouter's key API; its tooltip adds the week and the month — see [Usage widget](#usage-widget).

Worth knowing:

- **Switch model from the pane's model chip.** It works for every agent and is a restart that continues the conversation. In a clean agent, `/model <slug>` also switches without a restart. Proof the pick took: the model on the chip, the rail's OpenRouter Usage bars moving, or your [openrouter.ai activity page](https://openrouter.ai/activity).
- The effort picker's `ultracode`/`auto` levels and the `→ Haiku` right-sizing offer are Claude-only and never touch OpenRouter panes.
- Claude's 5-hour/weekly usage bars don't apply to these agents — the rail's **OpenRouter Usage** block is their budget view.
- The key lives in `config.json` in your user-data folder, encrypted with the operating system's key store (Windows DPAPI, macOS Keychain). It is never sent to the renderer, and never sent anywhere but openrouter.ai.
- **OpenRouter's `~vendor/model-latest` aliases are left out of the catalog.** Eleven of the ~345 models it publishes are rolling pointers — `~moonshotai/kimi-latest` answers as whatever Moonshot's newest model is that week — so the model you picked is not the model you get, and each one duplicates a concrete entry already in the list. They are filtered on the way out of the saved catalog, so an older one is cleaned up without a `↻` refresh.
- Some catalog models carry account-level gates on OpenRouter's side (Meta's Muse models, for example, need the 18+ confirmation in your OpenRouter account settings) — those fail at launch until toggled there.

---

## Other providers

Each of these is set up once under ⚙ Settings → Model providers. Its models then join the same pickers as Claude's and OpenRouter's.

| Provider | Setup | What pays |
|---|---|---|
| **OpenAI** | paste an API key | your OpenAI account, per token |
| **ChatGPT Subscription** | `codex login`, then **Connect** | your ChatGPT plan |
| **SuperGrok / X Premium** | `grok login`, then **Connect** | your X subscription |
| **Kiro** | `kiro-cli login`, then **Connect** | your Kiro credits |
| **Cursor** | `cursor-agent login`, then **Connect** | your Cursor plan |
| **Local** | the address of an OpenAI-compatible server (vLLM, Ollama, llama.cpp) | nobody; nothing leaves your network |

- **Harness:** OpenAI models run in the clean agent. Local models run in clean, opencode or pi. ChatGPT and Grok run in their own CLI, opencode or pi. Kiro and Cursor run only in their own CLI.
- **Cost:** plans and local servers show no price per turn. Cursor reports no token counts, so its panes have no context meter.

---

## Telegram

Paste a bot token from @BotFather under ⚙ Settings → Setup & integrations → **Telegram bridge**, then send the bot `/start` from the chat you want to use. Only that chat is answered.

- **Events:** an agent that waits on you, finishes or exits sends a message. **Reply** to it and your text is typed into that agent. Replying `/exit` quits the agent and closes its pane.
- **`/ws`** picks a workspace, **`/new <prompt>`** starts an agent there, **`/agents`** lists who is running, **`/usage`** shows your limits and spend.
- **Pause:** the paper plane in the icon rail stops and resumes forwarding.

---

## Voice dictation

Install it first — see [Voice dictation in the main README](../README.md#voice-dictation-optional).

Click the mic button in a pane's header to start listening, click again to stop; each finished phrase is pasted at the prompt.

Language is auto-detected per phrase (German and English mix freely), with punctuation and capitalization included. Interim text updates about once a second, and a phrase finalizes when you pause. Everything runs locally via [faster-whisper](https://github.com/SYSTRAN/faster-whisper) — audio never leaves your machine.

---

## Spoken notifications

The other direction: SwarmEye telling *you* something. Turn **Spoken notifications** on in ⚙ Settings and every turn that ends while you aren't watching that pane is said out loud — one short sentence naming the agent and the workspace it is working in, e.g. *"Bender finished in Payments API."* A session with no workspace name says *"Bender finished."*

That is the whole announcement. It carries nothing from the agent's closing message, so it is said on the turn boundary itself rather than waiting for the transcript read behind it, and it is the same shape every time — which is what makes it recognisable across a room without listening to it. It is also deliberately short: about two seconds, because a busy swarm cuts one announcement off with the next, and a long one is only ever heard in fragments.

A workspace name is a folder name rather than a phrase, and it is the only free text in that sentence, so two shapes are fixed before it is read: a sort prefix is dropped (`03 - SwarmEye` would otherwise be said as "zero three dash SwarmEye") and a camelCase run is split (`DisruptiveNegotiations` comes out as one mangled word). Everything else a folder can be called is left alone.

It needs the **Voice engine** row installed first — a [Piper](https://github.com/OHF-Voice/piper1-gpl) venv plus one voice, about 110 MB, installed into `~/.local/share/swarmeye/tts` (inside WSL on Windows) by `scripts/setup-tts.sh`. That means `python3` has to be present on the shell's side of the boundary, the same prerequisite dictation already has; the script says so and names the fix if it is missing. (Up to 1.48.0 the engine came from the old `rhasspy/piper` release tarballs instead. Those never worked on an Apple Silicon Mac: the `aarch64` asset contains an x86_64 binary, and neither macOS asset ships the three dylibs that binary links against, so every announcement died with `bad CPU type in executable`. Re-running the installer replaces the tarball in place.) `npm run setup:tts` (`setup:tts:win` from a Windows shell) does the same thing from the command line, and takes a voice name if you want a different one: any of the ~50 English voices at [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices), e.g. `npm run setup:tts en_GB-alba-medium`. The default is `en_US-hfc_female-medium`.

Synthesis runs locally and takes about a third of a second per announcement; nothing is uploaded, and no audio device is needed inside WSL — the sound is generated as raw samples and played by the app itself. Only *finished* turns speak. "Needs attention" deliberately stays silent: it already flashes the taskbar, raises a toast and rings the bell, and a busy swarm would talk without pause. Several agents finishing at once announce the newest rather than queueing.

---

## Settings reference

![Settings on the Appearance section: colour themes, usage meters and text sizes](images/settings.png)

The button at the foot of the icon rail opens Settings in the grid's place. The nav on the left has seven sections: **Appearance**, **Agents & panes**, **New agent defaults**, **Notifications**, **Setup & integrations**, **Model providers** and **Keyboard shortcuts**. It opens on the one you used last.

**Find a setting** searches every section by label and description. `Esc` clears it, and `Esc` again closes the view. **Reset** (click twice) restores every default; installs, keys and logins are kept.

The card under the nav shows the running version and **Check for updates**, which asks GitHub right away instead of waiting for the six-hourly check. A newer release can be downloaded and installed from there. A check that fails says why. Updating needs a packaged build, not one run from source.

| Setting | Default | What it does |
|---|---|---|
| **Usage meters: Anthropic** | on | Shows the **Anthropic Usage** section — the Session and Weekly bars. Off removes the heading and the bars from the rail in both menu sizes; the data keeps being polled, so the rate-limit warnings still fire. |
| **Usage meters: Grok** | on | Shows the **Grok usage** section — spend in the current usage period and today, and the countdown to the reset. Hidden until Grok is connected. |
| **Usage meters: OpenRouter** | on | Shows the **OpenRouter Usage** section — today's spend and the credits left. Off removes it and stops its five-minute poll — the only OpenRouter spend request the app makes. Without a saved OpenRouter key the section is hidden whatever this says. |
| **Icon rail size** | 100% | Scales the dark icon rail, 70–160%. |
| **Left menu text size** | 100% | Scales the left menu's text, 70–160%; the menu keeps its width. |
| **Skills & Settings text size** | 100% | Scales the Skills and Settings views, 70–160%. |
| **Agent pane text size** | 100% | Terminal text size in every agent pane, 70–160%; 100% is 13px. `Ctrl +`/`−` in a pane changes the same setting. |
| **Agent header & footer text size** | 100% | Scales the text in each agent window's header, command row and cost & context footer, 70–160%. Buttons and bar heights keep their size. |
| **Agent pane text weight** | Semibold on Windows, Normal on macOS | Stroke weight of the terminal text — Light, Normal, Medium or Semibold. The default differs per platform because DirectWrite lays down lighter stems than macOS's CoreText, so the weight that looks right on a Mac reads thin on Windows. Live-updates every open pane. |
| **Max simultaneous agents** | 10 | Cap on running agents, 1–30. An orchestrator wave and Telegram's `/new` are refused past it — nothing queues. |
| **Isolate agents in git worktrees** | off | Every agent launched from then on gets its own git worktree and branch, so a swarm can work one repo without fighting over files. Closing its pane commits whatever it left and merges that branch back; a merge that can't be made safely leaves the branch for you and says so. See [Agent worktrees](#agent-worktrees). |
| **Allow auto mode (bypass permissions)** | off | Launches agents with `--allow-dangerously-skip-permissions` so `auto` becomes selectable in the mode cycle — *without* starting them in bypass mode. Also auto-accepts the one-time "Running in Bypass Permissions mode" dialog, which the flag itself does not cover. Claude Code's question whether you trust a folder is yours to answer, once per folder. Picking `auto` as the default permission below turns this on automatically, as it's a hard prerequisite. |
| **Show cost & context panel** | off | Adds a one-row footer to every Claude pane — context fullness, spend, cache hit rate, generation speed, and the provider/effort/model it runs on. See [Cost & context panel](#cost--context-panel). Costs one row of terminal height per pane. |
| **Claude diff sidebar** | off | Claude Code opens its own git-diff panel down the side of the terminal, which takes half the pane. Off closes it once as each agent starts. |
| **Show last command in pane header** | off | Adds a permanent second header row to every pane carrying the most recently submitted command — the prompt an orchestrator or Telegram agent started on, until you type a new line, which then takes over. |
| **Auto-organize agent windows** | on | On: new agents are laid out into the automatic square-ish grid. Off: a free canvas — every pane grows `→` / `↓` buttons that place the next agent beside or below it, plus right/bottom/corner resize handles that move that pane alone. Nothing a pane does moves any other pane. |
| **Space between agent panes** | on | On: panes carry a small gap and a draggable divider between them, with room around the edges. Off: they sit flush against each other and the window edges. |
| **Default agent permissions** | manual | Applied to agents started with `+ Agent` / `Ctrl+N`, orchestrator leads and workers, and Telegram's `/new`; presets the launch card. |
| **Default model** | default | Applied to agents started with `+ Agent` / `Ctrl+N` and Telegram's `/new`; presets the launch card. `Ctrl+M` ignores it and copies the active agent's model instead. |
| **New agent shortcut** | ask every time | What `Ctrl+N` launches once another provider is set up: *ask every time* opens a small menu under the New agent button (its *remember for future agents* checkbox writes this same setting), *Claude* skips the question, and *other provider* goes straight to the model picker. With only Claude set up, `Ctrl+N` launches Claude directly whatever this says. `Ctrl+M` copies the active agent and never consults this. |
| **Default effort** | default | Applied to every new agent; presets the launch card. |
| **Default focus mode** | off | Presets the launch card's focus checkbox. |
| **Desktop notifications** | on | Raises a real OS notification — naming the agent, its workspace and what happened — when an agent finishes a turn or needs you while the SwarmEye window isn't focused. Clicking it brings the window back. See [Notification center](#notification-center). |
| **Notification sound** | Chime | Played when an agent finishes a turn — Chime, Ping, Pop, Blip or None. |
| **Spoken notifications** | off | Says which agent just finished and the workspace it was in, for turns that end while you aren't watching that pane. Needs the voice engine below; see [Spoken notifications](#spoken-notifications). |
| **Dictation engine** | not installed | Shows install state and installs the local Whisper engine — see [Voice dictation](#voice-dictation). Not part of **Reset**. |
| **Voice engine** | not installed | Shows install state and installs the local Piper voice used by spoken notifications (~110 MB) — see [Spoken notifications](#spoken-notifications). Not part of **Reset**. |
| **Telegram bridge** | not set up | Connects a bot that sends agent events to one Telegram chat and types your replies into the agent. See [Telegram](#telegram). |
| **OpenRouter API key** | unset | Paste a key and **Save** to fetch the model catalog and unlock the **OpenRouter** group in every model picker; the row then shows the model count with `↻` (re-fetch the catalog) and a click-twice `✕` (forget the key and catalog). See [OpenRouter models](#openrouter-models). Not part of **Reset**. |
| **OpenAI key, local endpoint, Codex / Grok / Kiro / Cursor** | not set up | The other providers. See [Other providers](#other-providers). |
| **Native Apple style** (macOS only) | off | Dresses the app as a Mac app: the system font in the chrome and in agent panes, macOS greys, corner radii and controls, and a light/dark appearance that follows System Settings. An extra icon-rail button appears while it is on — **Auto / Light / Dark** — where Auto is that System Settings default and the other two override it. The window frame itself (traffic lights over the icon rail, a translucent sidebar) needs a relaunch, which the row's **Restart** button does. |
| **Reduce transparency** (under Native Apple style) | off | Flattens every translucent surface, the window material included — worth ticking on a big swarm or a slow GPU. Shown only while Native Apple style is on, the one style that still has glass to remove. |
| **Standard CLAUDE.md** | none | Pick one markdown file to serve as the standard `CLAUDE.md`. Every folder added as a workspace from then on gets a copy, unless it already has a `CLAUDE.md` of its own — which is never overwritten. Only the path is stored, so editing that file is enough; Claude Code reads the copy by itself, and OpenRouter agents are given it too. |
| **Colour theme** | Dark | Restyles the whole cockpit *and* every terminal's ANSI palette. Six themes: the two dark pages first — Dark and Orange — then Light and three light variants that change only the accent hue: Light Blue, Purple and Teal. Any light one goes dark with **Theme background overlay** off. |
| **Theme background overlay** | on | The selected theme colours everything, including the faint background grid, the app background, the left bar and the agent panes. Off: the grid is hidden and the whole chassis — background, left bar, pane and terminal surfaces — stays the default dark shade, and only the theme's own colours (borders, text, accents, terminal ramp) still follow the theme. Light swaps to a light-on-dark ramp when it is off, so its near-black text stays readable. Hidden under **Native Apple style**, whose palette replaces it. |

---

## Keyboard shortcuts

On macOS the modifier is **`Cmd`** wherever `Ctrl` appears below — except `Ctrl+Tab` and `Ctrl+I`, which stay `Ctrl` on both platforms (`Cmd+Tab` is the macOS app switcher, and `Ctrl+I` types a literal tab). The in-app list relabels itself to match.

| Shortcut | Action |
|---|---|
| `Tab` | Next agent in this workspace |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous workspace |
| `Ctrl+N` | New agent |
| `Ctrl+K` | Search workspaces and agents |
| `Ctrl+Shift+A` | All agents — every workspace in one grid |
| `Ctrl+M` | New agent copying the active one — model, harness, effort, role, permission mode |
| `Ctrl+.` | Go to whoever has been blocked longest (again: the next one down) |
| `Ctrl+X` | Close focused agent (again within 5s: confirm kill) |
| `Ctrl+R` | Dictate — mic in the focused pane |
| `Ctrl+Shift+1…9`, `0` | Focus visible pane N (again: maximize) |
| `Ctrl+Shift+M` | Maximize / restore focused pane |
| `Ctrl+Shift+F` | Search in focused pane |
| `Ctrl +` / `Ctrl −` / `Ctrl 0` | Font size of the focused pane |
| `Ctrl+I` | Type a literal tab into the terminal |
| `Esc` | Close the search, menu or view on top |

`Shift+Tab` always reaches the terminal — Claude Code uses it to cycle permission modes.

---

## Where things are stored

| | Windows | macOS |
|---|---|---|
| Config, logs, hook state | `%APPDATA%\swarmeye\` | `~/Library/Application Support/SwarmEye/` |
| Dictation engine | `~/.local/share/swarmeye/stt` (inside WSL) | `~/.local/share/swarmeye/stt` |
| Voice engine | `~/.local/share/swarmeye/tts` (inside WSL) | `~/.local/share/swarmeye/tts` |
| Past conversations (read-only, Claude Code's) | `~/.claude/projects/` (inside WSL) | `~/.claude/projects/` |
| tmux config | `~/.config/swarmeye/tmux.conf` (inside WSL) | `~/.config/swarmeye/tmux.conf` |

With [agent worktrees](#agent-worktrees) on, each agent's checkout is a folder under `worktrees/` in that same app data folder, removed as soon as its work is landed.

One thing lives in the workspace itself rather than in the app: `.swarmeye/areas.json`, the areas the [scope picker](#scoping-an-agent-to-a-folder) offers. It is the repo's file — commit it if the rest of the team should have it.

Workspaces, sessions and settings live in `config.json`, written atomically. API keys and the Telegram token in it are encrypted with the operating system's key store. Data that grows or changes often has its own file, so a routine write never rewrites everything: `skills.json`, the model catalogs, `usage.json` (per-agent cost and context totals) and `usage-snapshot.json` (the last reading from Claude's usage API, so the widget has a number to show before the first poll of a new run answers).

---

## Troubleshooting

**Agents die when I quit.** tmux isn't installed where agents run — inside WSL on Windows, on the Mac otherwise. SwarmEye warns before quitting when this is the case.

**`posix_spawnp failed` on macOS.** SwarmEye re-asserts the executable bit on `node-pty`'s bundled `spawn-helper` at startup, so this self-heals on relaunch. If it persists, fix it by hand:
```
chmod +x node_modules/node-pty/prebuilds/darwin-*/spawn-helper
```

**Everything says "detached" at once (Windows).** WSL stopped answering — the `⚠ WSL unreachable` banner confirms it. Agents usually come back with WSL; their metadata is kept.

**`auto` mode does nothing.** Turn on **Allow auto mode (bypass permissions)** in Settings and restart the agent — Claude only offers bypass in its cycle when launched with the flag.

**Dictation says "not installed".** It's an opt-in install — see [Voice dictation](#voice-dictation).

**Debug logging.** Set `SWARMEYE_DEBUG=1` before launching to append renderer console messages and usage snapshots to `swarmeye.log`; `SWARMEYE_TEST=1` additionally dumps renderer state once the window loads. Crash diagnostics are always on regardless: renderer/GPU crashes, unresponsive windows and uncaught main-process errors are logged, a crashed renderer auto-reloads, and local minidumps (never uploaded) are written to `Crashpad/`.

---

## Architecture notes

- One Electron app for both platforms. `main/platform.js` is the only module that knows which OS it's on: agents and every helper command (git, find, ln, whisper) run in a POSIX shell — reached through `wsl.exe` on Windows, the login shell on macOS. The command strings are identical on both; only the argv carrying them differs. The renderer's single platform check picks the shortcut modifier and relabels the shortcut list.
- Sessions run under tmux (`tmux -L swarmeye new-session -A -s swarmeye_<id> claude`); the node-pty terminal only hosts the attach client, which is what makes restarts safe. Session metadata is persisted and reconciled against `tmux list-sessions` at boot; stale entries self-heal.
- `node-pty@1.1.0` is pinned: it ships N-API prebuilds for win32 (ConPTY included) and darwin, so no Visual Studio build tools, Xcode toolchain or electron-rebuild are needed.
- Agent state comes from Claude Code hooks: spawned agents run with `--settings <userData>/hook-settings.json`, whose hooks `cat` their JSON into `hook-state/<sessionId>-<token>.json`; the main process fs-watches that directory and relays events to the renderer. Agents reattached from an older version, or hook failures, fall back to output-timing heuristics.
- The model chip isn't a hook field — verified absent from the real payload — so on every `Stop` event SwarmEye tails the session's transcript JSONL for the newest assistant `message.model`.
- No bundler; xterm.js and its addons (fit, webgl, search, web-links) load straight from `node_modules` as UMD.
- `renderer/lib/resizable.js` is the shared half of a drag-the-corner popover: the stylesheet does the resizing (`resize: both` plus a min/max pair, which is also what clamps a restored size into a window that has since shrunk), and the module only remembers the size and centres the box on whatever size it comes back as. Position is set in JS rather than by a centring transform, because a transform-centred box grows in both directions under the grip and the cursor slides off it.
- The preview dock is an Electron `<webview>` in its own session partition. Main allows it at all (`webviewTag`), strips node access and any preload from it at attach, and pins its top-level document to `localhost` — at attach, at `will-navigate`, and at the main-frame request itself, which is the one that also catches a `src` set from the renderer.
- Main process modules: `platform.js` (OS shim), `sessions.js` (PTY/tmux), `usage.js` (usage poller), `config.js` (persistence), `hooks/` (hook settings + state watcher), `git.js`, `health.js` (WSL probe, Windows only), `update.js`, `skills.js`, `speech.js`, `names.js`, `upstreams/` (model providers and launch commands), `worktree.js`, `files.js`, `telegram/`; the full list is in [`main/README.md`](../main/README.md). The IPC surface is enumerated in `preload.js`.
