# `agent/`

Foreign harnesses. A pane does not have to be Claude Code.

| File | What it is |
|---|---|
| `clean.js` | our own dependency-free CLI, OpenAI wire format to openrouter.ai or a local server |
| `opencode-plugin.js` | an adapter loaded into the `opencode` CLI |
| `pi-extension.ts` | an adapter loaded into the `pi` CLI |
| `harness.js` | the shared half of the four wrappers below — arguments, the two artifacts, PATH, spawn, hunt and exit |
| `codex-agent.js` | a wrapper that *runs* the `codex` CLI and tails its rollout |
| `grok-agent.js` | the same for the xAI `grok` CLI — runs it, tails its session log |
| `kiro-agent.js` | the same for AWS's `kiro-cli` — runs `kiro-cli chat`, tails its session files |
| `cursor-agent.js` | the same for the Cursor CLI — runs `cursor-agent`, tails its chat transcript |

## Which upstream each one talks to

`clean.js`, `opencode-plugin.js` and `pi-extension.ts` are not tied to a
server: the CLI around them is pointed at openrouter.ai, at the user's own
endpoint (`main/upstreams/local.js`) — or, since 3.9.0, at one of the two subscriptions.
opencode and pi can sign in to both themselves (`opencode auth login` →
"ChatGPT Pro/Plus" / "SuperGrok Subscription"; `/login` inside pi →
`openai-codex` / `xai`), and those logins are **their own**: the sessions
`codex login` and `grok login` saved do not carry over, and SwarmEye never
reads either CLI's credential store. So a launch on `codex-pi:<slug>` hands pi
nothing but `--provider openai-codex --model <slug>`; if that login is missing,
pi says so in the pane and nothing falls back to anywhere else.

| Model value | What runs |
|---|---|
| `codex:<slug>` / `grok:<slug>` | the subscription's own CLI, via the wrappers below |
| `codex-opencode:` / `grok-opencode:` | `opencode --model openai/<slug>` / `xai/<slug>` (v2: `opencode mini --standalone --model …`) |
| `codex-pi:` / `grok-pi:` | `pi --provider openai-codex` / `--provider xai` |

A pi launch on a subscription keeps the user's own `PI_CODING_AGENT_DIR` — the
local-endpoint launch replaces it with a directory of ours, which would hide
the very login the launch runs on.

## The contract

All three earn an ordinary pane by writing the two artifacts `main/hooks/`
already watches:

1. `hook-state/<sessionId>.json` — the agent's state (busy / waiting / done,
   current tool)
2. a Claude-format transcript JSONL — tokens, cost and the closing summary

Both paths arrive in the environment `main/hooks/` wraps every launch in:
`SWARMEYE_SESSION` and `SWARMEYE_STATE_DIR`.

That transcript's `message.usage` carries three keys of SwarmEye's own beside
the Anthropic token counts. Two are the panel's t/s reading: `swarmeye_tps`
(output tokens per second on that response) and `swarmeye_tps_wall` (`false` =
the server reported it, `true` = the harness timed it from the outside — see
`swarmeyeTps` in `main/hooks/transcript.js`). The third is `swarmeye_context`, the live
context size in tokens, for a harness that knows it better than `hooks/` can
work it out: `hooks/` otherwise takes the newest turn's input + cache read +
cache write, which is the prompt when a turn is one model call and an
overcount when it is several (Grok's is). All three are omitted when there is
nothing to report; a harness that never writes them simply has no reading.

So **`hooks/` needs no change for a new harness.** The writers live in two
kinds of place. The four CLI wrappers (`codex`, `grok`, `kiro`, `cursor`) are
plain `node <file>` processes and share them through `harness.js`, together
with everything else that is not reading the CLI's own session file — a new
wrapper is `harness('<name>')`, its log parser, and one `run({ … })`.
`clean.js`, `opencode-plugin.js` and `pi-extension.ts` keep their own copies on
purpose: the last two are loaded by a foreign runtime with its own resolver, so
they cannot share a module. Keep those in sync by hand. `test/harness.test.js`
pins the shared half's contract.

## `codex-agent.js` — the one that is not an adapter

Codex has no plugin or extension API to load anything into. What it has is a
**rollout**: an append-only JSONL record of the session, written as it goes. So
this one is a *wrapper* rather than an adapter — it spawns `codex` as its own
child with `stdio: 'inherit'` (the TUI owns the pane's tty exactly as if it had
been launched directly) and tails that rollout beside it, translating it into
the same two artifacts.

The rollout lives at
`$CODEX_HOME/sessions/<YYYY>/<MM>/<DD>/rollout-<ts>-<thread id>.jsonl`. Three
things about it are load-bearing and were verified against real files, not
documentation:

- **Those date folders are local time; every timestamp inside is UTC.** So
  "today's folder" is not a safe shortcut and the whole tree is scanned. The
  session is identified by its first line — a `session_meta` whose `cwd` is the
  one this process is running in.
- **The same fact appears in two line types.** Assistant text, tool results and
  token counts are each written as both a `response_item` and an `event_msg`;
  counting both double-counts. Text and usage are taken from one side only.
- **`token_usage_record.payload.usage` is the per-response slice**, while the
  `turn_token_usage` / `thread_token_usage` beside it are running totals.
  Summing the first is right; summing either of the others is not.

Codex also writes synthetic user turns of its own — an environment-context
block and a developer-role skills preamble — so only a `response_item` whose
`content_item_kinds` says `user.text` is treated as something the person typed.

Nothing is written into the user's `~/.codex`: the model, the sandbox mode and
the role prompt ride `-c key=value` session overrides, which apply to that one
invocation. `-c developer_instructions=…` is the closest thing to an
append-system-prompt flag; there is no `--append-system-prompt` here, and
**SwarmEye skills do not reach a Codex agent** — there is no flag that carries
their text the way the other three harnesses' do.

## `grok-agent.js` — the same wrapper, one subscription over

Grok has no plugin API either, and it does persist every session as it goes, so
this is `codex-agent.js`'s shape again: spawn `grok` with `stdio: 'inherit'`
and tail what it writes into the same two artifacts. What it writes lives at

```
~/.grok/sessions/<url-encoded cwd>/<session id>/
  summary.json    title, timestamps, `current_model_id`, message count
  updates.jsonl   the ACP session-update stream — conversation + tool calls
  usage.json      tokens and cost per session and per turn (`grok usage` prints it)
  signals.json    session signals — including `contextTokensUsed`
```

Nothing is written into the user's `~/.grok`: the model (`--model`), the
permission mode (`--permission-mode bypassPermissions` for SwarmEye's skip-
permissions) and the role preset (`--rules`, which *appends* to the system
prompt where `--system-prompt-override` would replace it) all ride flags that
apply to this invocation alone. `--resume <uuid>` reopens Grok's own session,
whose id is the session directory's name.

**The token and context readings are now verified against a signed-in session;
the turn boundary is still inferred.** The first version of this file was
written before a login existed, against Grok's own bundled documentation
(`~/.grok/README.md`) alone. What a real session then showed:

- **tokens come from `usage.json`**, not from sniffing `signals.json` for
  spellings — `session.inputTokens` / `outputTokens` / `cachedReadTokens` /
  `cacheCreationTokens`, as session totals, so a turn takes the delta.
  `inputTokens` is the whole prompt with its cache hits inside it, so the cache
  buckets come back out of it before the transcript is written; otherwise every
  cached token would be counted twice.
- **the context reading is `signals.contextTokensUsed`**, written out as
  `swarmeye_context`. It is the only honest one: a Grok turn is several model
  calls, and adding their prompts together says 200k where the window holds
  31k.
- **the model is `summary.current_model_id`** (`model` is read too, which is
  what this file assumed before).

What is still inferred, from the documentation alone:

- **the line wrapper.** A line of `updates.jsonl` may be the bare update, the
  `{ update: … }` around it, or the whole `session/update` notification; all
  three are unwrapped, because reading a shape that is not there costs nothing.
- **the end of a turn.** There is no end-of-turn record in the update stream
  (`stopReason` is the return value of `session/prompt`, which a tail never
  sees), so a turn closes after 2.5s of quiet. This is the part most likely to
  be wrong.
The launch line itself *is* verified: `grok` accepts those flags, and the
wrapper writes `SessionStart` before the CLI has done anything.

## `kiro-agent.js` — the third wrapper

Kiro has no plugin API either, and it writes every session to disk, so this is
the same shape again: spawn `kiro-cli chat` with `stdio: 'inherit'`, tail its
files. Verified against real sessions (kiro-cli 2.24.1, default v2 engine):

```
~/.kiro/sessions/cli/<session id>.jsonl   one line per message: Prompt,
                                          AssistantMessage (text + toolUse), ToolResults
~/.kiro/sessions/cli/<session id>.json    cwd, created_at, and user_turn_metadatas —
                                          one entry appended when a turn ends
```

- **The session is found by `cwd` + `created_at`** — the `.json` exists as
  soon as the TUI starts. A restart passes `--resume-id <uuid>` and reads that
  file by name.
- **The end of a turn is exact**: a new `user_turn_metadatas` entry. It carries
  the model, the final text and `context_usage_percentage`, which × the
  model's `context_window_tokens` is written as `swarmeye_context`.
- **No tokens, no cost.** Every token count in the file is 0 — Kiro meters
  credits — so the transcript's usage is zeros and the pane reads `$0.00`.
- **Busy shows on tool calls only.** Kiro writes the `Prompt` line together
  with the first reply, not at submit, so a text-only turn goes from done to
  done with nothing in between. Kiro's own `userPromptSubmit` hook would close
  that, at the price of an agent config written into `~/.kiro`.
- **No role prompt.** `kiro-cli chat` has no flag to append a system prompt;
  role presets and SwarmEye skills do not reach a Kiro agent.
- Skip-permissions is `--trust-all-tools`. Kiro asks once to confirm that mode
  in the pane — *Yes, and don't ask again* settles it.
- Kiro CLI's opt-in v3 engine (`--v3`) keeps its sessions elsewhere; the
  wrapper reads the default v2 store only.

## `cursor-agent.js` — the fourth wrapper

The Kiro shape again, and the simplest of the four: Cursor already writes a
transcript close to Claude's. Verified against real chats (cursor-agent
2026.10.01, interactive TUI):

```
cursor-agent create-chat                 prints a fresh chat id
cursor-agent --resume <id>               opens the TUI on that chat
~/.cursor/projects/<cwd slug>/agent-transcripts/<id>/<id>.jsonl
    {role, message:{content:[text | tool_use]}} per message,
    {"type":"turn_ended"} when a turn finishes
```

- **The chat id is made before launch** (`create-chat`), so the transcript
  is found by name under any project folder — no guessing at Cursor's cwd
  slug, no race between two panes in one folder. A restart passes the parked
  id back as `--resume`.
- **The end of a turn is exact**: the `turn_ended` line.
- **Progress is counted in message lines, not bytes.** Closing or reopening a
  chat rewrites the whole file (old `turn_ended` lines go), so a byte offset
  would land mid-line.
- **No tokens, no cost, no context.** Nothing readable carries a count (the
  chat's `store.db` is encrypted); usage is zeros, the pane reads `$0.00`
  and hides its context meter.
- **No "waiting" state.** A tool_use line is written once the tool has run, so
  a pending approval shows as busy.
- **No role prompt** — no flag for one. Skip-permissions is `--force`; the
  pane's folder is passed `--trust`.
- The installer also links `~/.local/bin/agent`, which can shadow another
  CLI of that name (Grok's); the wrapper only ever calls `cursor-agent`.

## `clean.js` endpoints

Two, chosen by environment:

| Env | Effect |
|---|---|
| *(none)* | `https://openrouter.ai/api/v1/chat/completions`, `OPENROUTER_API_KEY` required |
| `SWARMEYE_API_URL` | that URL instead — any OpenAI-compatible server (vLLM, Ollama, llama.cpp) |
| `SWARMEYE_API_KEY` | bearer token, optional on a local server; wins over `OPENROUTER_API_KEY` |

On the local endpoint the request drops OpenRouter's `usage: { include: true }`
for the standard `stream_options: { include_usage: true }`, omits the
`Authorization` header when no key is set, and reads a thinking model's
`delta.reasoning_content` as well as `delta.reasoning`. Both keys are stripped
from the environment every tool run inherits.

llama.cpp adds a `timings` summary to the same final chunk `include_usage`
asks for, and `predicted_per_second` there is the `swarmeye_tps` a clean agent
reports — the server's decode rate, prompt processing excluded, and no request
field is sent to ask for it (`timings_per_token` only repeats the block on
every chunk). Any other server reports no timings, and the reading falls back
to what this process measured between sending the request and the last chunk.
The two adapters can only ever do the latter: opencode and pi own the HTTP
call, so a local server's timings never reach them.

## The foreign CLIs on a local endpoint

Neither third-party CLI knows about the user's server, so a local launch
declares one provider called `swarmeye-local` in the config that CLI reads and
names its model `swarmeye-local/<id>`. Both files are written per launch by
`main/upstreams/foreign.js` and carry the whole local catalog, so two panes starting at
once cannot hide each other's model. Neither carries the key: it is read from
the environment the session gets over the tmux socket.

| CLI | How it is told | Key |
|---|---|---|
| opencode | `OPENCODE_CONFIG` — a `provider.swarmeye-local` block, `@ai-sdk/openai-compatible` on the endpoint's `baseURL` | `{env:SWARMEYE_API_KEY}` |
| pi | `PI_CODING_AGENT_DIR` — a config directory of ours holding `models.json` (`api: openai-completions`) | `$SWARMEYE_API_KEY` |

pi's config directory is deliberately not the user's `~/.pi/agent`: a local
pane sees none of their pi settings, extensions or logins, and needs none —
the adapter and the skills ride explicit flags. `compat` turns off the
`developer` role and `reasoning_effort`, which OpenAI-compatible servers
usually do not implement. opencode's `limit` is all-or-nothing, so a model
whose context the endpoint never reported is left for opencode to size. Local
opencode models also declare `attachment: true` and `modalities.input: image`,
because the catalog has no modality field and opencode otherwise refuses a
pasted image even when the HTTP endpoint accepts one.

## How to test

Launch a pane on that harness (`oc:`, `opencode:` or `pi:` model value, their
local twins `lm:`, `lm-opencode:` and `lm-pi:`, `oai:` for OpenAI's own API, or
`codex:` for the Codex CLI, `kiro:` for the Kiro CLI, `cursor:` for the Cursor CLI) and watch the status dot and the cost panel: if
both move, the two artifacts are being written correctly. `main/upstreams/harnesses.js`
routes every prefix; `main/upstreams/openrouter.js`
decodes the OpenRouter prefixes, `main/upstreams/local.js` the local ones,
`main/upstreams/openai.js` `oai:` and `main/upstreams/codex.js` `codex:`.

A Grok pane needs `grok login` first — and until someone has watched one work
signed in, treat its status line and cost panel as unproven (above).

A Codex pane can be checked without a ChatGPT login at all: point `CODEX_HOME`
at an empty directory, put a stub `codex` on `PATH` that copies a captured
rollout whose `session_meta.cwd` matches into its `sessions/` and then sleeps,
and run `codex-agent.js` — it will produce the hook-state file and the
transcript from that rollout alone. The copy has to come from the stub: a
rollout already there at launch is taken for another agent's and ignored.
