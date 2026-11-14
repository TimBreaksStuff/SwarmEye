# ARCHITECTURE.md

Module-by-module rationale, moved out of `CLAUDE.md` to keep per-turn agent context small. Read only section for module you touching. Quick-lookup tables (`Where to look`, `Inside features/pane/`, `Files to leave alone`) at bottom — start there when you not know which file own a change.

Every module folder also carry own `README.md` — purpose, public interface, how to test. That the file to read when you working *inside* one folder; this one for how folders relate.

## Main process (`main/`)

One module per concern, wired in `main/main.js`, which own window lifecycle and the monitors — **not** `ipcMain`, which live in `main/ipc/` (task scheduler = `features/scheduler/scheduler.js` in renderer — main only store tasks):

- `ptystream.js` — pty output on its way to the renderer. node-pty burst small chunks and each one forwarded is a renderer wake, so output coalesce per session: ~16ms for a pane on screen, 250ms for one nobody is looking at (same bytes, a fifteenth of the wake-ups). The renderer report which sessions are visible over `sessions:visible`. Was inline in `main.js`, which is a chokepoint file; it is a queue, two timers and one rule, so it is its own module.
- `ipc/` — whole `ipcMain` surface, one file per domain (`config`, `openrouter`, `local`, `telegram`, `workspaces`, `tasks`, `sessions`, `skills`, `system`), wired by `ipc/index.js`. Was one 900-line `registerIpc()` in `main.js`; channels share nothing but the window, so split cost nothing. `index.js` take one `deps` object carrying monitors, pty manager and two send helpers. **`win` a getter on it, never captured** — macOS rebuild window after last one close, and a held reference point at the dead one.

- `sessions.js` — PTY/tmux manager. Agents run in dedicated tmux server (`tmux -f ~/.config/swarmeye/tmux.conf -L swarmeye`), so node-pty host only *attach client*: kill app → detach, agent survive. Session metadata persisted, reconciled against `tmux list-sessions` at boot. On Windows that server only survive while a *Windows-side* WSL client exist — last one exit, WSL power distro down and take every agent with it — so `_ensureKeeper` leave one detached `wsl.exe` behind (`flock` keep it single, it exit itself once no session left). No tmux → spawn `claude` direct (sessions then die with app). `claudeBase()` build every launch command. **Everything appended to system prompt share one `--append-system-prompt`** — `claude` keep only last such flag, second one silently drop first — and every string in it must stay free of quotes, `$`, backticks, backslashes, because interpolated into single-quoted tmux command.
- `config.js` — single persistence layer. `config.json` loaded into module-level cache, written atomically via tmp+rename. New fields go in `DEFAULTS`, backfilled on load. Much of it main's own bookkeeping (per-session usage totals, tmux metadata, OpenRouter key), so `config:get` hand renderer explicit projection of fields it read — no widen back to whole file. **Credentials (`openrouterKey`, `openaiKey`, `localKey`, `telegramToken`) encrypted on disk with `safeStorage`** — every agent run as same OS user as app, so file mode cannot keep one from reading them; only in-memory cache hold plaintext. Value that will not decrypt (Keychain access denied) logged, read as unset, and written back untouched until user replace or clear it — never silently overwritten. New credential field go in `SECRET_KEYS`. **Big or rarely-changing data live in own files**, because every save rewrite whole file synchronously on main thread: `archive.json`, `skills.json`, `openrouter-catalog.json` (all three migrate themselves out of `config.json` on first read), `local-catalog.json`, plus `usage.json`, `usage-snapshot.json`, `runstate.json` and `task-logs/<taskId>.log` (`tasklogs.js`). Put nothing in `config.json` that grow with use.
- `template.js` — the standard `CLAUDE.md`. Config hold **path only**, never the text: template is file user edit in own editor, and copy in `config.json` go stale same moment. `apply(dir)` run once, from `workspace:add`, and never overwrite existing `CLAUDE.md` — that file the repo's from then on. Every failure a quiet skip: it a side effect of adding workspace and must not be able to fail the add.
- `hooks.js` — write `hook-settings.json` that spawned agents run with (`claude --settings ...`); those hooks `cat` their JSON into `hook-state/<sessionId>.json`, which main fs-watch and relay. **Source of truth for agent state** (busy / waiting / done / current tool); sessions reattached from older version and hook failures fall back to output-timing heuristics. Same watcher tail each transcript at every turn boundary for tokens, cost, closing summary. `claudeCmd()` wrap launch in `SWARMEYE_SESSION` / `SWARMEYE_STATE_DIR` env every harness report through (`{settings:false}` for foreign CLIs, which reject claude flags). Anything derived from hook stream belong here: `UsageUpdate` and `ModelUpdate` ride existing `session:state` channel as bookkeeping events renderer's one handler ignore for state purposes — that why none need new IPC. Hook settings written **at launch**, so widen payload only reach agents started after.
- `providers.js` — OpenRouter. One API key unlock whole catalog; model value carry harness, and `cleanSlugOf`/`opencodeSlugOf`/`piSlugOf` are only decoders: bare tier names (`opus`) mean Claude, `oc:<slug>` our own clean agent, `opencode:<slug>` and `pi:<slug>` those CLIs. A catalog model never run *inside* Claude Code: the `or:<slug>` spelling that did, and the tier-alias env prefix behind it, were removed in 3.1.1 — `cleanSlugOf` still decode the old prefix so a persisted session launch as a clean agent instead of failing. Key live in config.json, catalog in own `openrouter-catalog.json`; key never cross IPC (`status()` report counts). Every slug and key charset-checked — land in single-quoted tmux command.

- `local.js` — the same idea for a server the user runs themselves. One base URL (config.json, optional key, optional context override), its catalog in `local-catalog.json`, and one model value per harness — `lm:<id>` the clean agent pointed by `SWARMEYE_API_URL` at that endpoint instead of openrouter.ai, `lm-opencode:<id>` and `lm-pi:<id>` the same two foreign CLIs `providers.js` launches, each handed the endpoint (`harnessOf` is the decoder; the command builders stay in providers.js, which grew an `endpoint` option rather than a second copy). Separate from `providers.js` because nothing it owns is OpenRouter's: no prices (`isLocal()` is what stop `hooks.priceFor` inventing spend), no spend endpoint, no tier aliases. It borrow `NODE_PATH`/`SAFE_ARG_RE`/`safeSkillDirs`/`missingBin` from providers.js rather than retype them. URL cross IPC (Options show it, the pane chip name the host); key never do.
- `openai.js` — OpenAI's own API, the third upstream. One key (config.json, never crossing IPC), one model value `oai:<id>` — again `agent/clean.js`, pointed by `SWARMEYE_API_URL` at api.openai.com. Unlike the other two its catalog cannot be fetched: `GET /v1/models` carries no prices, no context windows and no capability flag, so `MODELS` in that file is curated and the catalog is the *intersection* of it with what the key can see — a model with no known price is never offered rather than billed at a guess. It is also where the two OpenAI-only wire facts live: `max_completion_tokens` replaces `max_tokens`, and chat-completions refuses tool calling above `reasoning_effort: none` from gpt-5.4 on, which is why `cmd()` pins that level per model. No harness choice — only the clean agent talks to api.openai.com.
- `codex.js` — the OpenAI **Codex CLI**, the fourth upstream and the only one with no credential of its own: `codex login` has put a ChatGPT session in the CLI's config and every launch inherits it, so there is nothing to store or hand over — only a login to *check* (`codex login status` exits 0 when signed in). The catalog is not fetched over HTTP either: `codex debug models` prints the catalog Codex resolved for that login, which is the only authority on what the account may run; `visibility: "hide"` rows are Codex's internal ones and are dropped. Prices are zero for the reason a local model's are — a subscription turn has no per-token bill, and `isCodex()` is what stops `hooks.priceFor` charging 'gpt-5.5' at a Claude tier. `codex:` is a harness *and* an upstream at once — but since 3.9.0 not the only CLI that reaches this subscription: `codex-opencode:<slug>` and `codex-pi:<slug>` run the same ChatGPT plan in opencode or pi, each on a login of its own (`opencode auth login`, `/login` inside pi) that SwarmEye never reads. The command builders are `providers.js`'s, as they are for the local spellings; this module only names the upstream each CLI calls it (`openai/` for opencode, `--provider openai-codex` for pi). `agent/codex-agent.js` is the wrapper (not an adapter — Codex has no plugin API): it runs the CLI as its own child and tails the rollout JSONL into SwarmEye's two artifacts. Nothing is written into `~/.codex` — model, sandbox mode and role prompt ride `-c` session overrides.
- `grok.js` — the xAI **Grok Build CLI**, the fifth upstream and the second of the subscription shape: `grok login` has put an x.ai session in `~/.grok/auth.json` and every launch inherits it, so again there is nothing to store — only a login to *check*. Checking it is where it differs from `codex.js`: Grok has no status command, so the check is a handshake — `grok agent --no-leader stdio` is the CLI's ACP mode, and three extension methods on it (`_x.ai/auth/check_subscription`, `_x.ai/models/list`, `_x.ai/billing`) answer whether this login is authenticated, what it may run *with each model's context window* (`_meta.totalContextTokens`, 500k on grok-4.6), and which usage period the account is on. `grok models`, the printed list this module used to parse, stays as the fallback for a CLI too old to answer them — it names no context window, and a catalog from it carries `ctx: 0`, which the pane reads as "nothing to scale against" rather than as a wrong ceiling. The signed-out list (two public defaults) is still refused rather than saved as if it were the account's own. Prices are zero for the same reason Codex's are, and `isGrok()` is what stops `hooks.priceFor` charging 'grok-4.6' at a Claude tier. `grok-opencode:<slug>` and `grok-pi:<slug>` are this subscription in the two foreign CLIs, the sibling of `codex.js`'s pair (`xai/` for opencode, `--provider xai` for pi). `usage()` is the rail's Grok section: the period from `_x.ai/billing`, and the spend inside it summed out of the `usage.json` every grok session on this machine writes (`costUsdTicks`, 10^10 per USD) — because x.ai reports no allowance figure for a subscription, so there is no percentage that block could honestly draw. `agent/grok-agent.js` is the wrapper: it runs the CLI as its own child and tails `~/.grok/sessions/<cwd>/<id>/updates.jsonl` into SwarmEye's two artifacts — and unlike the Codex one it is written from Grok's documentation rather than from captured files, which `agent/README.md` says exactly where it matters.
- `kiro.js` — AWS's **Kiro CLI**, the sixth upstream and the third of the subscription shape (billed in Kiro credits): `kiro-cli login` owns the session, `kiro-cli whoami` checks it, `kiro-cli chat --list-models -f json` is the catalog. One CLI only — no opencode/pi spellings — so, like `oai:`, the harness picker never applies. `agent/kiro-agent.js` wraps it.
- `cursor.js` — the **Cursor CLI** (`cursor-agent`), the seventh upstream and Kiro's shape exactly: `cursor-agent login` owns the session, `cursor-agent status` checks it (by its text — it exits 0 either way), `cursor-agent models` is the catalog, kept whole. One CLI only, so the harness picker never applies. `agent/cursor-agent.js` wraps it; Cursor's own transcript JSONL is the source, and since it carries no token counts the pane shows no cost and no context meter.
- `telegram/` — the bell, on a phone. Same hook stream `hooks.js` feed the bell, three events of it (waiting / turn finished with its summary / exited), out to one Telegram chat; every message sent remembered as `message_id -> session id`, so a **reply** to one type its text into that agent's pane (`PtyManager.write`) and nothing has to be named. Own folder because it two halves that only touch here: `api.js` (six Bot API calls over plain HTTPS, no dependency, `getUpdates` long-poll so nothing inbound must be reachable) and `telegram.js` (fan-out + routing), plus `commands.js` (`/ws` workspace buttons, `/new <prompt>`, `/agents`). `/new` launch not main's: renderer scheduler own every launch, so main push `telegram:spawn`, `features/telegram/remote.js` make a board task started now and answer the pane's session id — same cap, same prompt injection, and the `🚀 started` message routed to it like any event. A reply is literal keystrokes in an agent maybe running with permissions skipped, so **only the configured chat act on**, chat id adopted once from an explicit `/start` and only while none saved, and token never cross IPC.
- `roles.js` — role presets (short system prompt + model tier that job worth). Four, fixed: the + Agent menu, coordinator and orchestrator all pick from this table, nothing write to it. Prompts must stay free of quotes, `$`, backticks, backslashes — they reach shell command line verbatim.
- `usage.js` — poll Claude OAuth usage API (creds read read-only: macOS Keychain, fall back to `~/.claude/.credentials.json`; on Windows read out of WSL where that copy of Claude Code live), back off on rate limits.
- `worktree.js` — one git worktree per agent, behind the "Isolate agents in git worktrees" option. Whole point: agents in one workspace share one checkout, so orchestrator brief must *tell* its lead never to give two workers the same file — with a tree each, rule structural instead of advisory. Registry lives in own config key (`agentWorktrees`), **not in session metadata**: metadata dropped moment agent exits, and pane that exited by itself still own tree that must be landed when user finally close it. Same reason boot reconcile work — crash leave entries to answer for. Tree cut in `ipc/sessions.js` *before* `spawn()` (it the cwd), so branch carry name minted there too. Retire on pane close: commit leftovers, merge back, remove tree — but merge never forced and conflict never resolved, `merge --abort` then keep branch and say its name. Only what repo already ignores is carried in (`node_modules` symlink, ignored `.env*`), and the symlink must be excluded from the commit — `node_modules/` ignore rule match a directory, not a symlink, so `add -A` would commit it into user's history.
- `platform.js` — OS shim (see above). Everything reaching shell go through it.
- `coordinator.js` — one headless `claude -p --model haiku` call that split multi-part request into task-board tasks with role presets. Not agent: pane would need channel to hand plan back, while everything downstream of plan (scheduler, agent cap, usage gate, prompt injection) already exist on board. Request is arbitrary user text, so it never reach command line — go to temp file, `claude` read as stdin. It the one caller needing explicit `bash -lc`: `claude` install to `~/.local/bin`, which only login shell put on `PATH`, and `exec` give one on macOS but not Windows. Agents never hit this — tmux start their shell as login shell itself.
- `attach.js` (`@`-picker file list via `git ls-files`, repo-relative paths the agent resolve itself; clipboard image saved under `userData/pasted/` as a path the agent can open), `files.js` (explorer dock's list/read/write/create — plain `fs`, every path fenced inside workspace folder after symlink resolve; a save carry the mtime it opened at, so a file an agent rewrote is refused, not clobbered), `preview.js` (probe ports 3000/5173/… for dev server, else start one in own tmux session on same `TMUX` server as agents), `git.js` (branch/dirty per workspace + branch list/checkout behind pane chip), `health.js` (WSL reachability, Windows only), `update.js` (GitHub release check), `skills.js` (clone/symlink/update GitHub skills, plus discovery of skills already on disk), `speech.js` (**both** voice directions — faster-whisper STT in, Piper TTS out, each provisioned by own `scripts/setup-*.sh` into `~/.local/share/swarmeye/`, sharing one `_runSetup`), `names.js` (agent name pool).

## Foreign harnesses (`agent/`)

Pane not have to be Claude Code. `clean.js` our own dependency-free CLI talking OpenAI wire format straight to openrouter.ai — or, when `SWARMEYE_API_URL` name one, to the user's own OpenAI-compatible server (`main/local.js`), which is the only difference between an `oc:` and an `lm:` agent; the other two reach that server the same way their own config does it — a `swarmeye-local` provider block in the file `OPENCODE_CONFIG` name, a `models.json` in the directory `PI_CODING_AGENT_DIR` name (`agent/README.md`); `opencode-plugin.js` and `pi-extension.ts` are adapters loaded into those third-party CLIs. All three earn normal pane by writing two artifacts `hooks.js` already watch — `hook-state/<id>.json` and Claude-format transcript JSONL — so **`hooks.js` need no changes for new harness**. They duplicate those ~40-line writers on purpose, no shared module (each loaded by foreign runtime with own resolver); keep three in sync by hand. The four CLI *wrappers* (`codex`, `grok`, `kiro`, `cursor`) are different: plain `node <file>`, so they share writers, arguments, PATH, spawn, hunt and exit through `agent/harness.js` and keep only their own session-file reader. Contract written up in `agent/README.md`; the plan file both were built from is retired. Transcript `usage` carry three SwarmEye keys beside the Anthropic counts. `swarmeye_tps` / `swarmeye_tps_wall` are the panel's speed reading, because no harness but ours report timing: llama.cpp hand `clean.js` its own decode rate in the stream's last chunk, the two adapters can only clock the response from outside. `swarmeye_context` is the live context size for a harness that measures it itself — `hooks.js` otherwise takes it as input + cache read + cache write of the newest turn, which is right for one model call per turn and wrong for Grok, whose turn is several and whose own `signals.json` names the real figure.

## Renderer (`renderer/`)

No build step, **all ES modules**. `index.html` carry six `<script>` tags: five xterm UMD bundles from `node_modules` (they define `window.Terminal` and friends, which `pane.js` read, so they must come first), then `<script type="module" src="boot.js">`. Nothing else. There used to be twenty more in a hand-sorted order that was load-bearing twice over; every edge is an `import` now and each file say at its own top what it need.

Only six things live at `renderer/` top level: `boot.js`, `app.js`, `index.html`, `styles/`, `lib/`, `fonts/`. **Everything else is `features/<area>/`** — one folder per UI area, holding that area's JS, its CSS, **its markup** and its `README.md`.

**`index.html` is the shell only.** It held the DOM of every feature — the board, the skills screen, the coordinator, the notification panel, a 260-line Options popover — in the file two agents on unrelated features both had to edit. Each area's markup is now `features/<area>/<area>.html`, one or more `<template data-mount="name">`, and the shell keeps a `<div data-fragment="name">` placeholder per block. `lib/fragments.js` replace each placeholder with its template's content, so the resulting DOM is exactly what the inline markup gave. An area needing markup in two places in the shell (notifications: panel and bell popover) use two templates rather than moving one — moving would change which element paint on top where z-index tie. `fetch` over `file://` work in Electron's renderer, verified on 38; that why no build step needed.

**`boot.js` is the entry, not `app.js`.** Feature modules look their elements up and build their selects when evaluated, and a static `import` cannot wait for anything. boot.js `await mountFragments()`, then fill the model/effort tables from `models:list`, then `await import('./app.js')` — a dynamic import is what let the whole feature graph evaluate against a finished DOM and a filled vocabulary. **`main/models.js` own the model and effort tables**, same arrangement as `main/roles.js`: the renderer had a second copy with the labels in it, so a new tier was two edits in two processes. A fragment that fail to mount throw rather than leaving a feature wired to nothing; `boot-check.js` assert `window.__swarmTestState` exist, because a renderer that never booted still paint the shell and otherwise look fine.

**`app.js` is app state, the agent lifecycle, and IPC wiring — and that is all it should be.** What came out of it: `features/workspaces/` (add/remove/rename/reorder/select), `features/shortcuts/` (the keyboard map, the Escape chain's driver, the macOS label pass), and earlier `lib/toast.js` and `lib/keys.js`. What deliberately stays, because moving it would make it worse rather than better:

- **the agent lifecycle** (`mountPane`, `addAgent`, `spawnAgents`, `cloneActiveAgent`, `paneHandlers`, the session IPC handlers). It *is* the state and its transitions; a module for it would take a `ctx` of fifteen and own nothing the state does not.
- **the `ESCAPABLE` list.** Almost every entry pair another area's element with that area's own close function, and `app.js` already import all of them. `features/shortcuts/` drive the list; building it there would mean importing every area into the keyboard map.

`lib/` the shared helpers no single area own — `dom.js`, `tooltip.js`, `confirm.js`, `icons.js`, `resizable.js`, `toast.js`, `keys.js`, and the two sheets `tooltip.css` and `toast.css`. `toast.js` and `keys.js` (`modHeld`) were in `app.js` published on `window`, purely because classic scripts could not import; that reason is gone.

**Cycles are the one real hazard.** `import` is fine in a cycle as long as nothing read across it *at module-evaluation time* — a `const X = (() => {…})()` body run then, so what it touch at top level matter. `board.js` built its mode/model selects from `Pane.MODES` at load; `Pane` import `openrouter.js` which import `board.js`, so `Pane` sat in the temporal dead zone and the renderer died on boot. Fixed by importing the tables from `pane-const.js` (a leaf, import nothing) instead of off the class — which the board, launch card, coordinator, orchestrator, OpenRouter and Options panel now all do. **Read a vocabulary from the file that declare it, not off a class's statics.** `node scripts/boot-check.js` catch this class of failure in one run.

Area stylesheet slot depend on which half it took — see **Styling** below; sheet carrying only `app.css`'s half go *before* `chrome-clean.css`, sheet that took chrome-clean's half too go after. Move only selectors exclusively that area's: shared class it happen to use (`.kbd-title`, also styled by notif-pop and board head) stay in sheet it came from. Watch for rule *later* in `chrome-clean.css` that override one you moving — move flip cascade. `settings.css` hit exactly that with flat-popover treatment, resolved by carrying effective values itself and coming off shared list. **`scripts/style-snapshot.js --cascade` prove a move rather than argue it.**

`features/pane/` is seven files, and **`index.js` is its front door**:

- `pane-theme.js` — xterm palettes, light-theme contrast pass, font size/weight state, and the exported setters that move it.
- `pane-const.js` — ⌨ Options mirrors and their setters, mode/model/effort tables the rest of the app import, tool sets, pure formatters.
- `pane.js` — the class: constructor that build header DOM, buffer scans, terminal lifecycle, statics, the glyph-atlas counters.
- `pane-status.js`, `pane-usage.js`, `pane-git.js` — 31 methods re-attached with `Object.assign(Pane.prototype, {…})`. They import `pane.js` direct, never `index.js`, which would be a cycle.
- `index.js` — import the class, then the three mixins, then re-export. **Import `Pane` from here**: the one in `pane.js` have no `syncStatus`, no usage panel, no git chip. A module's imports evaluate before its body, so this enforce what the `<script>` order used to only ask for.

A `let` one file declare and another assign to worked while these shared a script scope. It is illegal between modules, so the five Options flags and the theme/font state got exported setters in the file that own them, and the atlas counters moved into `pane.js`, the only file that ever touched them. **Class body separate methods by nothing, object literal need commas** — the one real hazard when moving method group; check count of `^  }$` terminators equal count of method headers before and after.

Three full-screen views swap into one slot: agent grid, Task Board (`features/board/board.js`), Skills — each toggle explicitly hide the other two, so a fourth mean touch all of them. **Prefer popover over fourth view**: `features/coordinator/` and the notification panel float over whatever view up, build own root (so `index.html` gain only script tag), cost none of that wiring. New popover do need line in `ESCAPABLE` in `app.js` — ordered list, outermost first, first open one win — and get drag-to-resize from `lib/resizable.js` (CSS `resize: both` do resizing; module only remember size and centre box). Anchor it with `placePop` from `lib/dom.js` and close it with `dismissPop`, never hand-rolled `getBoundingClientRect` maths plus a document listener: ten popovers had own copy before the sweep. `placePop` measure the box, so unhide it *first*; `dismissPop` hand back its teardown, which your own `close()` must call.

`features/preview/preview.js` is `<webview>` dock beside grid, restricted to localhost in renderer *and* re-enforced in `main.js` at attach and at navigate. It expose `onAgentDone(workspaceId)`, called from `app.js`'s `done` status branch: debounced self-reload so agent work show without hand-hitting `⟳`. `lib/confirm.js` own app-wide click-twice-to-confirm state for every destructive control — screens rebuild rows on unrelated events and would otherwise wipe armed button mid-confirm. Reuse it, no second confirm. `lib/icons.js` hold the one 24-box, 1.6-weight stroke set views build buttons from; new chrome use it, not emoji glyph.

**Where logic go.** Self-contained module (`features/openrouter/`) own its matching, rendering, keys, and take app state through `init`/`open` argument rather than reach into `state` itself — `app.js` only file that know both state and what entry should *do*, and also file most likely contended. Renderer-only conveniences costing no IPC stay renderer-only (localStorage, not a config field).

**Render cost.** `syncChrome()` fire on every agent status flip — several a second with busy swarm — and everything it call run on that beat. Anything on that path reconcile nodes in place or guard on signature; never rebuild list with `innerHTML = ''` unconditionally. (Wiped node also orphan tooltip of whatever cursor rest on — Chromium fire no mouseout for removed element.)

**IPC** — whole surface enumerated in `preload.js` (`window.swarm`). Request/response via `invoke`/`ipcMain.handle`; push events (`session:data`, `session:state`, `usage:update`, `git:update`, …) go other way via `webContents.send` and `onX` subscribers. Crossing boundary mean touch the right `main/ipc/<domain>.js` + `preload.js` — so check first whether existing channel already carry what you need (see `hooks.js` above: `UsageUpdate` needed no new IPC at all). Handlers resolve paths **server-side from an id** — `diff` take workspace/session id, `skills` take skill id — so renderer never name path and nothing to escape out of. Options main own are mirrored into renderer modules that need them (`Pane.setShowUsagePanel`, `Pane.setSkipPermissions`, …), not read back over IPC — per-keystroke or per-buffer-scan `getConfig()` never the answer.

## Styling

Loaded in this order, and order is whole design:

1. `styles/tokens.css` — design tokens and three colour themes (Dark, Orange, Light).
2. `styles/app.css` — now only chassis: shell, health banner, reattach pill. 121 lines, down from 4497 (update pill and global search moved to own area sheets).
3. `features/<area>/<area>.css` — one sheet per area (rail, pane, preview, message, board, skills), cut out of `app.css`, linked in `app.css`'s own order.
4. `styles/chrome-clean.css` — current design language: flat opaque `--surface`, no glass or blur, 6/8/10/12px radii, one chip shape in three tones, `:focus-visible` on everything. Hold only what genuinely shared — `.pill`, chips, icon sizing, focus rings. Its 229 per-area rules moved to their area sheet in the ponytail sweep, appended at the sheet's end so they still land where chrome-clean sat; what stayed either span two areas or lose a same-specificity race against a shared rule that follow it.
5. `features/settings/settings.css`, `features/notifications/notifications.css`, `features/orchestrator/orchestrator.css` — areas that took **both** halves, so self-contained and belong after chrome-clean, not before.
6. `styles/native-mac.css` — "Native Apple style", every rule scoped to `:root[data-native="on"]`, so with the option off the sheet cost nothing. Last, because its whole job is overriding everything above, tokens included.

**Position in that list load-bearing.** `chrome-clean.css` exist to override `app.css`, so area sheet carrying only app.css's half must load **before** it (slot 3) or every one of those overrides flip at once. Sheet may move to slot 5 only if it took chrome-clean's half too — then watch for *shared* rule it relied on (`#kbd-pop` and `#notif-pop` both sat on chrome-clean "flat popovers" list, had to carry those two declarations themselves).

Bulk CSS moves verified, not reasoned about: drive app over CDP, record every element computed style across all views and both themes, move rules, record again, require diff empty. Run snapshot **twice on identical code** first — usage bars and toggle states drift between runs, that noise floor tell you which differences real. That how 4048-line split shown computed-identical across 22,532 element records, and the ponytail sweep's 229-rule move across 17,685.

So: **new component styled in its area's `features/<area>/*.css`**; `chrome-clean.css` for what genuinely shared across areas; `app.css` only for chassis. New colours belong in tokens, not inline. Anything text-carrying must clear WCAG AA against `--bg` on Light theme too — whole ramp re-picked in 1.35.1 after it failed.

Anything reaching shell command line (terminal dimensions, model names and slugs, paths, branch names, agent names, session ids) re-validated in `main/` even when renderer already checked — see `toDim` and model regex in `sessions.js`, `SLUG_RE` in `providers.js`.

## Verifying a change unattended

Clicking around is the normal check. When that not enough, launch with `--remote-debugging-port=<port>` and drive renderer over CDP (Windows node 24 have native `WebSocket`, so ~50-line `Runtime.evaluate` / `Page.captureScreenshot` script need no dependency). Two things clicking cannot buy:

- **Synthetic input through real code path** — drop hand-written payload into `hook-state/<sessionId>.json`, fire whole hook pipeline without spending agent turn.
- **The launch command that actually resulted** — `ps -eo args | grep swarmeye_<session>`, only honest proof flag built right.

CDP bind *Windows* loopback, so WSL `curl` to it fail — driver must run under `cmd.exe`. Test negative cases too. Kill only own tmux sessions and PIDs after. Re-connect rather than trust stale CDP target that keep answering after reload.

## Where to look

Renderer split by area so a change costs one or two files. **Find your row, open those, stop.** Don't read neighbour areas or `renderer/styles/`.

Almost every row is now one folder — open it and read its `README.md` first.

| Change… | Open |
|---|---|
| ⌨ Options | `features/settings/` |
| notifications | `features/notifications/` |
| which task starts / launch sequence | `features/scheduler/` |
| task board | `features/board/` |
| left rail / top bar / gauges | `features/rail/` |
| Skills | `features/skills/` |
| preview dock | `features/preview/` |
| file explorer dock | `features/explorer/` (disk side `main/files.js`) |
| the + Agent menu | `features/addagent/` |
| coordinator / orchestrator | `features/coordinator/`, `features/orchestrator/` |
| OpenRouter pickers | `features/openrouter/` |
| the local endpoint row | `features/local/` (its models ride `features/openrouter/`'s model table) |
| the OpenAI key row | `features/openai/` (same — one model table, four upstreams) |
| the Codex CLI row | `features/codex/` (the only provider row with nothing to type) |
| the Grok CLI row | `features/grok/` (the other one with nothing to type) |
| the Kiro CLI row | `features/kiro/` (and the third) |
| the Cursor CLI row | `features/cursor/` (and the fourth) |
| the Telegram bridge row | `features/telegram/` (the bridge itself is `main/telegram/`) |
| the launch card | `features/launcher/` |
| agent scoping | `features/scope/` |
| grid layout, splits, maximise | `features/grid/` |
| the updater | `features/update/` |
| agent worktrees | `main/worktree.js` (renderer half is one Options checkbox) |
| quota warnings | `features/usage/` |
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
| Options mirrors, mode/model/effort tables | `pane-const.js` |
| class: constructor, header DOM, terminal, statics | `pane.js` |

`pane-status` / `usage` / `git` re-attach with `Object.assign(Pane.prototype, {…})` — move a method as cut-and-paste (watch object-literal commas).

**Leave alone** unless the table sent you there:

- `renderer/app.js` — orchestrator. Touch only for cross-cutting wiring.
- `renderer/index.html` — all markup. `grep` for the id, don't read the whole file.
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
