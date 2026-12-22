# `main/upstreams/`

Who serves a model and how a launch command is built for it — one concern:
a model value → *upstream* (who serves it) × *harness* (what runs it) → the
shell command a tmux pane starts with. `harnesses.js` routes every value; the
rest are the upstreams it routes to and what their launches share.

| File | Owns |
|---|---|
| `harnesses.js` | the model-value grammar (`SPELLINGS`: prefix → upstream × harness), `parse`, `launchCommand` and the launch gates — the one place that routes a model value |
| `cliharness.js` | `cliHarness(spec)`, the login-owned CLI shape (login check, catalog, wrapper launch), plus the Kiro and Cursor specs |
| `openrouter.js` | OpenRouter: key, catalog, spend, prices, the `oc:`/`opencode:`/`pi:` decoders and the clean-agent command |
| `foreign.js` | the opencode and pi command builders and their per-launch config files, for any upstream |
| `launchkit.js` | what every launch borrows: `SAFE_ARG_RE`, `NODE_PATH`, the CLI probe and `missingBin`, `safeSkillDirs`, `adapterPath`, `TRANSCRIPT_DIRS`, `foreignResumeId`, and the shared `cleanCommand` (every `agent/clean.js` launch) and `decoder` (prefixed model value → id) |
| `local.js` | the user's own OpenAI-compatible endpoint — URL, catalog, `lm:` decoding |
| `lanproxy.js` | the loopback relay a LAN endpoint goes through — spawns, keeps or replaces `scripts/lanproxy-worker.py` |
| `openai.js` | OpenAI's own API — key, curated model/price table, `oai:` decoding. A new OpenAI model needs a row in its `MODELS` |
| `codex.js` | the Codex CLI on a ChatGPT subscription — a `cliHarness` spec: `codex debug models`, and the `codex-opencode:` / `codex-pi:` spellings |
| `grok.js` | the xAI Grok CLI on an X (or cursor.com) login — `cliHarness` plus its own login check, catalog (ACP union `grok models`) and usage over its ACP mode |

Requires out of here go to `../config`, `../platform`, `../log`, `../roles`,
`../models` only — nothing in this folder requires the rest of `main/`.
Paths to `agent/` and `scripts/` are `path.join(__dirname, '..', '..', …)`,
with `app.asar` → `app.asar.unpacked` for the packaged build.

## Public interface

What the rest of `main/` requires from here:

- `harnesses` — `launchCommand`, `parse`, `launchRefusal`, `isForeign`, `takesSkills`, `keyEnv`, `CLI`, `SPELLINGS` (`sessions.js`, `ipc/sessions.js`, `ipc/harness.js`)
- `launchkit` — `setTools`, `TOOL_PROBE`, `TRANSCRIPT_DIRS`, `foreignResumeId` (`sessions.js`, `ipc/sessions.js`, `hooks/settings.js`)
- `openrouter`, `local`, `openai`, `codex`, `grok`, `cliharness` (`kiro`, `cursor`) — key/endpoint setters, `status`, `catalog`, `fetchCatalog`, `priceFor` / `isLocal` / `isOurs`, `openrouter.cleanContinueArg`, `grok.usage` (`ipc/config.js`, `ipc/openrouter.js`, `ipc/local.js`, `ipc/openai.js`, `hooks/pricing.js`, `telegram/commands.js`, `sessions.js`)
- `local.warmLanProxy()` — `main.js` at startup; `lanproxy` itself is only required inside this folder

## How to test

`npm test` — `test/harnesses.test.js` (the grammar), `test/launch-commands.test.js`
(every spelling's command, pinned byte for byte by
`test/fixtures/launch-commands.json`: a refactor leaves it unchanged),
`test/openrouter.test.js` (keys, slugs, launchkit), `test/lanproxy.test.js`
(the real Python relay). The launch that actually ran:
`ps -eo args | grep swarmeye_<session>`.
